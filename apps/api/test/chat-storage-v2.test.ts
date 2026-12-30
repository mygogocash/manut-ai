import type { ApprovalRequest } from "@manut/approval-core";
import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoute } from "../src/chat";
import {
  chatOrderCursor,
  MAX_TASK_FILE_BYTES,
  MAX_TASK_FILES,
  MAX_TASK_MESSAGES,
  MAX_TEXT_FILE_BYTES,
  MAX_THREADS,
  SEARCH_MAX_KEYS,
  searchChat,
  threadFileBytes,
  THREADS_PAGE_DEFAULT,
  THREADS_PAGE_MAX,
  type ChatMeta,
  type ThreadRecord,
} from "../src/chat-store";
import { codeKey, emailAccount } from "../src/email-code";
import { testOutbox } from "../src/email-sender";
import worker, { type Env } from "../src/index";
import type { ModelProvider } from "../src/model-provider";
import { tenantDelete, tenantExport } from "../src/tenant-data";
import { objectOf, plantLegacy, plantedId, plantedThread } from "./chat-fixtures";
import {
  admin,
  asSession,
  bindings,
  linkedOwner,
  setFlags,
  setupShop,
  shopConsents,
  stubLine,
  type Shop,
} from "./people-fixtures";
import { sourceWorker } from "./source-worker";

// Item 383f Phase 1 (docs/design/team-first/more-than-500-chats.md): per-chat storage, lazy atomic carryover of 500
// legacy chats, order/pin/counter preservation, cursor paging across timestamp ties, MAX_THREADS = 500 enforcement,
// bounded V2 search including companion-only hits, web-session proxy query forwarding, and dual-schema tenant wipe.

const standIn = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const enc = encodeURIComponent;
const API = "https://api.manut.test";

type Thread = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  companion?: true;
  segment?: number;
  continues?: string;
  pinned?: true;
  titleCustom?: true;
};

type ListPage = { threads: Thread[]; next: string | null; orderRev: number };

const quiet: ModelProvider = {
  id: "quiet",
  missing: null,
  async complete() {
    return { text: "Noted.", stopReason: "end_turn", usage: { inputTokens: 80, outputTokens: 8 } };
  },
};

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function send<T = Record<string, unknown>>(
  headers: Record<string, string>,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const request = new Request(`${API}${path}`, {
    method,
    headers: {
      ...headers,
      "content-type": "application/json",
      "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 250) + 1}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const context = createExecutionContext();
  const response = await worker.fetch(request, standIn, context);
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as T };
}

async function directSend(
  headers: Record<string, string>,
  body: unknown,
  now: () => number,
  provider: ModelProvider = quiet,
) {
  const request = new Request(`${API}/v1/chat/messages`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await chatRoute(request, new URL(request.url), standIn, async () => ({ buddyChat: true }), {
    provider,
    now,
  });
  return { status: response!.status, body: (await response!.json()) as Record<string, unknown> };
}

async function chattingShop(name = "Storage V2 Studio") {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, owner };
}

async function yesRemoval(headers: Record<string, string>, thread: Pick<Thread, "id" | "title">) {
  const opened = await send<{ request: ApprovalRequest }>(headers, "POST", "/v1/chat/threads/removal", {
    id: thread.id,
    title: thread.title,
  });
  expect(opened.status).toBe(200);
  const { id: approval, revision: seenRevision } = opened.body.request;
  expect(
    (await send(headers, "POST", "/v1/chat/threads/removal/decision", { approval, seenRevision, approve: true })).status,
  ).toBe(200);
  return { id: thread.id, approval };
}

async function readStorage(tenant: string) {
  return runInDurableObject(objectOf(tenant), async (_instance, state) => {
    const t = enc(tenant);
    const meta = (await state.storage.get<ChatMeta>(`chat-meta:${t}`)) ?? null;
    const legacy = (await state.storage.get<ThreadRecord[]>(`chat-threads:${t}`)) ?? null;
    const pinned = (await state.storage.get<string[]>(`chat-pinned:${t}`)) ?? null;
    const companion = (await state.storage.get<string[]>(`chat-companion:${t}`)) ?? null;
    const threadKeys = [...(await state.storage.list({ prefix: `chat-thread:${t}:` })).keys()];
    const orderKeys = [...(await state.storage.list({ prefix: `chat-order:${t}:` })).keys()];
    const allChatKeys = [...(await state.storage.list({ prefix: "chat-" })).keys()];
    return { meta, legacy, pinned, companion, threadKeys, orderKeys, allChatKeys };
  });
}

async function walkAllPages(headers: Record<string, string>, limit = THREADS_PAGE_DEFAULT): Promise<{
  pages: ListPage[];
  recencyIds: string[];
  page1PinnedIds: string[];
}> {
  const pages: ListPage[] = [];
  const recencyIds: string[] = [];
  const page1PinnedIds: string[] = [];
  let before: string | null = null;
  for (let i = 0; i < 30; i += 1) {
    const qs: string = before === null ? `?limit=${limit}&includeCompanion=false` : `?before=${encodeURIComponent(before)}&limit=${limit}`;
    const res: { status: number; body: ListPage } = await send<ListPage>(headers, "GET", `/v1/chat/threads${qs}`);
    expect(res.status, qs).toBe(200);
    pages.push(res.body);
    if (i === 0) {
      for (const t of res.body.threads) {
        if (t.pinned) page1PinnedIds.push(t.id);
      }
      // Recency rows on page 1 are those with cursor >= next (or all if next is null).
      const next = res.body.next;
      for (const t of res.body.threads) {
        const cursor = chatOrderCursor({ id: t.id, updatedAt: Date.parse(t.updatedAt) });
        if (next === null || cursor >= next) recencyIds.push(t.id);
      }
    } else {
      for (const t of res.body.threads) recencyIds.push(t.id);
    }
    if (res.body.next === null) break;
    before = res.body.next;
  }
  return { pages, recencyIds, page1PinnedIds };
}

describe("383f Phase 1: MAX_THREADS = 500 invariant and 500-chat legacy carryover", () => {
  it("keeps MAX_THREADS strictly at 500 and enforces it before and after lazy V2 carryover", async () => {
    expect(MAX_THREADS).toBe(500);
    const { shop, owner } = await chattingShop("Cap500");
    await plantLegacy(
      shop.tenant,
      Array.from({ length: MAX_THREADS }, (_, i) => plantedThread(i + 1)),
    );

    // Before migration: 501st chat is refused 409 threads_full and legacy storage remains unmutated.
    let clock = 2_000_000;
    const refusedBefore = await directSend(owner.headers, { text: "501st before migration" }, () => (clock += 100));
    expect(refusedBefore).toMatchObject({ status: 409, body: { error: "threads_full", maxThreads: 500 } });
    const preState = await readStorage(shop.tenant);
    expect(preState.meta).toBeNull();
    expect(preState.legacy).toHaveLength(500);

    // Trigger lazy carryover via a rename on an existing thread (500 chats carried over atomically).
    const renamed = await send<{ thread: Thread }>(owner.headers, "POST", "/v1/chat/threads/rename", {
      id: plantedId(500),
      title: "Latest thread",
    });
    expect(renamed.status).toBe(200);
    const postState = await readStorage(shop.tenant);
    expect(postState.legacy).toBeNull();
    expect(postState.meta).toEqual({
      version: 2,
      orderRev: 0,
      taskThreads: 500,
      taskMessages: 1_000,
      taskFiles: 0,
      taskFileBytes: 0,
    });
    expect(postState.threadKeys).toHaveLength(500);
    expect(postState.orderKeys).toHaveLength(500);

    // After migration: 501st chat is STILL refused 409 threads_full in O(1).
    const refusedAfter = await directSend(owner.headers, { text: "501st after migration" }, () => (clock += 100));
    expect(refusedAfter).toMatchObject({ status: 409, body: { error: "threads_full", maxThreads: 500 } });

    // Removing one thread drops taskThreads to 499, allows 500th, and refuses 501st again.
    const removal = await yesRemoval(owner.headers, { id: plantedId(1), title: "Planted 1" });
    expect((await send(owner.headers, "POST", "/v1/chat/threads/remove", removal)).status).toBe(200);
    expect((await readStorage(shop.tenant)).meta?.taskThreads).toBe(499);
    const created500 = await directSend(owner.headers, { text: "Replacement 500th" }, () => (clock += 100));
    expect(created500.status).toBe(200);
    expect((await readStorage(shop.tenant)).meta?.taskThreads).toBe(500);
    expect(await directSend(owner.headers, { text: "501st again" }, () => (clock += 100))).toMatchObject({
      status: 409,
      body: { error: "threads_full", maxThreads: 500 },
    });
  });

  it("carries over 500 legacy chats + companion segments preserving exact order, pins, custom titles, counters, legacy fileBytes fallback, messages, export, and search", async () => {
    const { shop, owner } = await chattingShop("Carryover500");

    // Build 500 legacy task chats with:
    // - intentional updatedAt ties (threads 100..109 all share updatedAt = 50_000)
    // - pins at oldest (#1), middle (#250), tied (#105), and newest (#500)
    // - custom titles on #1, #105, #499
    // - varied message counts (2, 4, 6, 8)
    // - explicit file counts + fileBytes AND legacy threads with files > 0 without fileBytes (conservative fallback)
    const legacyTasks: ThreadRecord[] = Array.from({ length: MAX_THREADS }, (_, idx) => {
      const n = idx + 1;
      const updatedAt = n >= 100 && n <= 109 ? 50_000 : 10_000 + n * 10;
      const count = 2 + (n % 4) * 2;
      const pinned = n === 1 || n === 105 || n === 250 || n === 500 ? (true as const) : undefined;
      const titleCustom = n === 1 || n === 105 || n === 499 ? (true as const) : undefined;
      const files = n <= 5 ? 2 : n === 6 ? 3 : undefined;
      // Threads 1..5 have explicit fileBytes; thread 6 omits fileBytes so threadFileBytes falls back to 3 * MAX_TEXT_FILE_BYTES.
      const fileBytes = n <= 5 ? n * 123 : undefined;
      return {
        id: plantedId(n),
        title: n === 1 ? "Oldest Pinned Mango" : `Chat ${n}`,
        createdAt: 10_000 + n,
        updatedAt,
        count,
        next: count + 1,
        ...(pinned ? { pinned } : {}),
        ...(titleCustom ? { titleCustom } : {}),
        ...(files !== undefined ? { files } : {}),
        ...(fileBytes !== undefined ? { fileBytes } : {}),
      };
    });

    const legacyCompanions: ThreadRecord[] = [
      plantedThread(901, { title: "Companion Seg 1", companion: true, segment: 1, updatedAt: 12_000, count: 4, next: 5, files: 2, fileBytes: 999 }),
      plantedThread(902, { title: "Companion Seg 2", companion: true, segment: 2, continues: plantedId(901), updatedAt: 99_999, count: 2, next: 3 }),
    ];

    // Store legacy array deliberately out of sorted order to prove sorting and indexing are deterministic.
    await plantLegacy(shop.tenant, [...legacyTasks, ...legacyCompanions]);

    // Plant real message records for #1 (oldest pinned) and companion segment 2 so readThread / export / search verify them.
    await runInDurableObject(objectOf(shop.tenant), async (_i, state) => {
      const t = enc(shop.tenant);
      await state.storage.put({
        [`chat-msg:${t}:${plantedId(1)}:000001`]: { id: "m1", from: "owner", text: "Legacy oldest pinned secret durian", at: 10_001 },
        [`chat-msg:${t}:${plantedId(1)}:000002`]: { id: "m2", from: "buddy", text: "Kept safely", at: 10_010 },
        [`chat-msg:${t}:${plantedId(902)}:000001`]: { id: "m1", from: "owner", text: "Companion-only lychee note", at: 99_998 },
        [`chat-msg:${t}:${plantedId(902)}:000002`]: { id: "m2", from: "buddy", text: "Remembered", at: 99_999 },
      });
    });

    const expectedTaskMessages = legacyTasks.reduce((sum, one) => sum + one.count, 0);
    const expectedTaskFiles = legacyTasks.reduce((sum, one) => sum + (one.files ?? 0), 0);
    const expectedTaskFileBytes = legacyTasks.reduce((sum, one) => sum + threadFileBytes(one), 0);
    expect(expectedTaskFiles).toBe(13);
    expect(expectedTaskFileBytes).toBe((1 + 2 + 3 + 4 + 5) * 123 + 3 * MAX_TEXT_FILE_BYTES);

    // 1. Read-only calls BEFORE migration do not mutate storage and preserve exact paging & pinned inclusion.
    const preUnpaged = await send<ListPage>(owner.headers, "GET", "/v1/chat/threads");
    expect(preUnpaged.status).toBe(200);
    expect(preUnpaged.body.threads).toHaveLength(502);
    expect(preUnpaged.body.next).toBeNull();
    expect(preUnpaged.body.orderRev).toBe(0);

    const preWalk = await walkAllPages(owner.headers, 50);
    expect(preWalk.pages).toHaveLength(10);
    expect(preWalk.recencyIds).toHaveLength(500);
    expect(new Set(preWalk.recencyIds).size).toBe(500);
    // Page 1 must contain ALL 4 pinned chats (including oldest #1!) without losing any of the 50 recency rows.
    expect(preWalk.page1PinnedIds.sort()).toEqual([plantedId(1), plantedId(105), plantedId(250), plantedId(500)].sort());
    // Ties at updatedAt = 50_000 (threads 100..109) must be strictly ordered by descending id (109 down to 100).
    const tieIds = preWalk.recencyIds.filter((id) => {
      const n = Number.parseInt(id.slice(-8), 16);
      return n >= 100 && n <= 109;
    });
    expect(tieIds).toEqual(Array.from({ length: 10 }, (_, i) => plantedId(109 - i)));

    const preExport = await (await tenantExport(standIn, shop.tenant)).json<{ chat: { threads: Thread[] } }>();
    const preSearchCompanion = await asSession<{ hits: { kind: string; id: string }[]; partial: boolean }>(
      owner.headers,
      "POST",
      "/v1/search",
      { q: "lychee", scope: "chat" },
    );
    expect(preSearchCompanion.status).toBe(200);
    expect(preSearchCompanion.body.hits.map((h) => h.id)).toEqual([`${plantedId(902)}/m1`]);

    // Still unmigrated after all those read-only calls!
    expect((await readStorage(shop.tenant)).meta).toBeNull();
    expect((await readStorage(shop.tenant)).legacy).toHaveLength(502);

    // 2. Trigger lazy atomic carryover via first mutating write (`pin` on #2, keeping existing order and orderRev intact).
    const pin2 = await send<{ thread: Thread }>(owner.headers, "POST", "/v1/chat/threads/pin", {
      id: plantedId(2),
      pinned: true,
    });
    expect(pin2.status).toBe(200);
    expect(pin2.body.thread.pinned).toBe(true);

    const migrated = await readStorage(shop.tenant);
    expect(migrated.legacy).toBeNull();
    expect(migrated.meta).toEqual({
      version: 2,
      orderRev: 0,
      taskThreads: 500,
      taskMessages: expectedTaskMessages,
      taskFiles: expectedTaskFiles,
      taskFileBytes: expectedTaskFileBytes,
    });
    expect(migrated.pinned?.sort()).toEqual(
      [plantedId(1), plantedId(2), plantedId(105), plantedId(250), plantedId(500)].sort(),
    );
    expect(migrated.companion?.sort()).toEqual([plantedId(901), plantedId(902)].sort());
    expect(migrated.threadKeys).toHaveLength(502);
    expect(migrated.orderKeys).toHaveLength(500);

    // 3. Post-migration reads match pre-migration exact order, messages, pins, custom titles, export, and search.
    const postWalk = await walkAllPages(owner.headers, 50);
    expect(postWalk.recencyIds).toEqual(preWalk.recencyIds);
    expect(postWalk.page1PinnedIds.sort()).toEqual(
      [plantedId(1), plantedId(2), plantedId(105), plantedId(250), plantedId(500)].sort(),
    );

    const readOldest = await send<{ thread: Thread; messages: { id: string; text: string }[] }>(
      owner.headers,
      "GET",
      `/v1/chat/threads/${plantedId(1)}`,
    );
    expect(readOldest.status).toBe(200);
    expect(readOldest.body.thread).toMatchObject({
      id: plantedId(1),
      title: "Oldest Pinned Mango",
      pinned: true,
      titleCustom: true,
      messageCount: legacyTasks[0]!.count,
    });
    expect(readOldest.body.messages.map((m) => m.text)).toEqual(["Legacy oldest pinned secret durian", "Kept safely"]);

    const postExport = await (await tenantExport(standIn, shop.tenant)).json<{ chat: { threads: Thread[] } }>();
    expect(postExport.chat.threads.map((t) => t.id)).toEqual(preExport.chat.threads.map((t) => t.id));
    expect(postExport.chat.threads.find((t) => t.id === plantedId(1))).toMatchObject({
      pinned: true,
      titleCustom: true,
    });

    // Companion-only search match works after migration!
    const postSearchCompanion = await asSession<{ hits: { kind: string; id: string }[]; partial: boolean }>(
      owner.headers,
      "POST",
      "/v1/search",
      { q: "lychee", scope: "chat" },
    );
    expect(postSearchCompanion.status).toBe(200);
    expect(postSearchCompanion.body.hits.map((h) => h.id)).toEqual([`${plantedId(902)}/m1`]);

    // Subsequent write NEVER recreates legacy `chat-threads:<tenant>`.
    expect(
      (await send(owner.headers, "POST", "/v1/chat/threads/rename", { id: plantedId(3), title: "Renamed 3" })).status,
    ).toBe(200);
    expect((await readStorage(shop.tenant)).legacy).toBeNull();
  });
});

describe("383f Phase 1: commit, pin, rename, auto-title, remove, O(1) caps, search bounds, and wipe", () => {
  it("updates chat-order:, orderRev, and all four chat-meta: counters on commit; leaves orderRev and chat-order: untouched on pin/rename/auto-title; decrements cleanly on remove", async () => {
    const { shop, owner } = await chattingShop("MutationsV2");
    let clock = 5_000_000;
    const tick = () => (clock += 1_000);

    // 1. First task commit creates V2 keys and bumps orderRev to 1.
    const t1 = await directSend(owner.headers, { text: "First task", file: { name: "a.txt", text: "กข" } }, tick);
    expect(t1.status).toBe(200);
    const id1 = (t1.body.thread as Thread).id;
    // "กข" is 6 UTF-8 bytes.
    let state = await readStorage(shop.tenant);
    expect(state.legacy).toBeNull();
    expect(state.meta).toEqual({
      version: 2,
      orderRev: 1,
      taskThreads: 1,
      taskMessages: 2,
      taskFiles: 1,
      taskFileBytes: 6,
    });
    expect(state.orderKeys).toHaveLength(1);
    const firstOrderKey = state.orderKeys[0]!;

    // 2. Pinning leaves chat-order: and orderRev untouched, and updates chat-pinned:.
    expect((await send(owner.headers, "POST", "/v1/chat/threads/pin", { id: id1, pinned: true })).status).toBe(200);
    state = await readStorage(shop.tenant);
    expect(state.meta?.orderRev).toBe(1);
    expect(state.orderKeys).toEqual([firstOrderKey]);
    expect(state.pinned).toEqual([id1]);

    // 3. Renaming leaves chat-order: and orderRev untouched.
    expect((await send(owner.headers, "POST", "/v1/chat/threads/rename", { id: id1, title: "Pinned custom" })).status).toBe(200);
    state = await readStorage(shop.tenant);
    expect(state.meta?.orderRev).toBe(1);
    expect(state.orderKeys).toEqual([firstOrderKey]);

    // 4. Second message on the SAME thread deletes old chat-order: key, writes new one, bumps orderRev to 2, keeps taskThreads=1.
    const t1b = await directSend(
      owner.headers,
      { thread: id1, text: "Second turn", file: { name: "b.txt", text: "abc" } },
      tick,
    );
    expect(t1b.status).toBe(200);
    state = await readStorage(shop.tenant);
    expect(state.meta).toEqual({
      version: 2,
      orderRev: 2,
      taskThreads: 1,
      taskMessages: 4,
      taskFiles: 2,
      taskFileBytes: 9,
    });
    expect(state.orderKeys).toHaveLength(1);
    expect(state.orderKeys[0]).not.toBe(firstOrderKey);

    // 5. Companion commit updates chat-companion: and NEVER changes chat-order:, orderRev, or task counters.
    const comp = await directSend(owner.headers, { thread: "companion", text: "Hi Manut" }, tick);
    expect(comp.status).toBe(200);
    const compId = (comp.body.thread as Thread).id;
    state = await readStorage(shop.tenant);
    expect(state.meta).toEqual({
      version: 2,
      orderRev: 2,
      taskThreads: 1,
      taskMessages: 4,
      taskFiles: 2,
      taskFileBytes: 9,
    });
    expect(state.companion).toEqual([compId]);
    expect(state.orderKeys).toHaveLength(1);

    // 6. Auto-title on a new thread leaves orderRev and chat-order: untouched.
    const t2 = await directSend(owner.headers, { text: "Draft autumn catalog" }, tick);
    expect(t2.status).toBe(200);
    const id2 = (t2.body.thread as Thread).id;
    const revBeforeTitle = (await readStorage(shop.tenant)).meta!.orderRev;
    expect(revBeforeTitle).toBe(3);
    const orderBeforeTitle = (await readStorage(shop.tenant)).orderKeys;
    const titleReq = new Request(`${API}/v1/chat/threads/title`, {
      method: "POST",
      headers: { ...owner.headers, "content-type": "application/json" },
      body: JSON.stringify({ id: id2 }),
    });
    const titleRes = await chatRoute(titleReq, new URL(titleReq.url), standIn, async () => ({ buddyChat: true }), {
      provider: {
        id: "t",
        missing: null,
        async complete() {
          return { text: "Autumn Catalog", stopReason: "end_turn", usage: { inputTokens: 30, outputTokens: 4 } };
        },
      },
      now: tick,
    });
    expect(titleRes!.status).toBe(200);
    expect((await readStorage(shop.tenant)).meta?.orderRev).toBe(revBeforeTitle);
    expect((await readStorage(shop.tenant)).orderKeys).toEqual(orderBeforeTitle);

    // 7. Removing pinned thread t1 deletes chat-thread:, chat-order:, clears chat-pinned:, and decrements all 4 counters.
    const removal = await yesRemoval(owner.headers, { id: id1, title: "Pinned custom" });
    expect((await send(owner.headers, "POST", "/v1/chat/threads/remove", removal)).status).toBe(200);
    state = await readStorage(shop.tenant);
    expect(state.pinned).toBeNull();
    expect(state.orderKeys).toHaveLength(1);
    expect(state.meta).toEqual({
      version: 2,
      orderRev: 3,
      taskThreads: 1,
      taskMessages: 2,
      taskFiles: 0,
      taskFileBytes: 0,
    });

    // 8. Removing companion segment clears chat-companion: without touching task counters.
    const compRemoval = await yesRemoval(owner.headers, { id: compId, title: "Hi Manut" });
    expect((await send(owner.headers, "POST", "/v1/chat/threads/remove", compRemoval)).status).toBe(200);
    state = await readStorage(shop.tenant);
    expect(state.companion).toBeNull();
    expect(state.meta).toEqual({
      version: 2,
      orderRev: 3,
      taskThreads: 1,
      taskMessages: 2,
      taskFiles: 0,
      taskFileBytes: 0,
    });
  });

  it("enforces MAX_TASK_MESSAGES, MAX_TASK_FILES, and MAX_TASK_FILE_BYTES in O(1) directly from V2 chat-meta:", async () => {
    const { shop, owner } = await chattingShop("CapsO1");
    let clock = 7_000_000;
    const tick = () => (clock += 1_000);
    // Migrate first via a normal commit.
    expect((await directSend(owner.headers, { text: "Seed" }, tick)).status).toBe(200);

    // Set V2 meta directly at MAX_TASK_FILES without creating 500 thread records — proves O(1) check reads chat-meta:!
    await runInDurableObject(objectOf(shop.tenant), async (_i, state) => {
      const t = enc(shop.tenant);
      await state.storage.put(`chat-meta:${t}`, {
        version: 2,
        orderRev: 1,
        taskThreads: 1,
        taskMessages: 2,
        taskFiles: MAX_TASK_FILES,
        taskFileBytes: 100,
      } satisfies ChatMeta);
    });
    expect(
      await directSend(owner.headers, { text: "Blocked by file count", file: { name: "x.txt", text: "a" } }, tick),
    ).toMatchObject({ status: 409, body: { error: "chat_files_full", maxFiles: MAX_TASK_FILES } });

    // Check MAX_TASK_FILE_BYTES via chat-meta: directly.
    await runInDurableObject(objectOf(shop.tenant), async (_i, state) => {
      const t = enc(shop.tenant);
      await state.storage.put(`chat-meta:${t}`, {
        version: 2,
        orderRev: 1,
        taskThreads: 1,
        taskMessages: 2,
        taskFiles: 1,
        taskFileBytes: MAX_TASK_FILE_BYTES - 2,
      } satisfies ChatMeta);
    });
    expect(
      await directSend(owner.headers, { text: "Blocked by bytes", file: { name: "x.txt", text: "abc" } }, tick),
    ).toMatchObject({ status: 409, body: { error: "chat_files_full", maxFileBytes: MAX_TASK_FILE_BYTES } });

    // Check MAX_TASK_MESSAGES via chat-meta: directly.
    await runInDurableObject(objectOf(shop.tenant), async (_i, state) => {
      const t = enc(shop.tenant);
      await state.storage.put(`chat-meta:${t}`, {
        version: 2,
        orderRev: 1,
        taskThreads: 1,
        taskMessages: MAX_TASK_MESSAGES,
        taskFiles: 0,
        taskFileBytes: 0,
      } satisfies ChatMeta);
    });
    expect(await directSend(owner.headers, { text: "Blocked by messages" }, tick)).toMatchObject({
      status: 409,
      body: { error: "chats_full", maxMessages: MAX_TASK_MESSAGES },
    });
  });

  it("validates query params on GET /v1/chat/threads and supports paged GET /v1/web/chat/threads with before/limit", async () => {
    const email = `paging-${crypto.randomUUID()}@northlight.example`;
    const shop: Shop = await setupShop("Paging Web Studio");
    await shopConsents(shop.tenant);
    const codeKeyName = codeKey(await emailAccount(email));
    await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_i, state) => {
      await state.storage.delete(codeKeyName);
    });
    expect(
      (
        await sourceWorker.fetch(`${API}/v1/auth/email/code`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email }),
        })
      ).status,
    ).toBe(200);
    const code = /sign-in code is (\d{6})\./.exec(testOutbox().filter((m) => m.to === email).at(-1)?.text ?? "")![1]!;
    const deviceId = `device-${crypto.randomUUID()}`;
    const exchanged = await (
      await sourceWorker.fetch(`${API}/v1/auth/exchange`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "email", email, code, deviceId }),
      })
    ).json<{ tenant: string; accessToken: string; refreshToken: string }>();
    const owner = await linkedOwner(shop, {
      ...exchanged,
      deviceId,
      headers: { authorization: `Bearer ${exchanged.accessToken}` },
    });

    // Plant 15 threads: #15..#11 at 31_500..31_100, #10..#6 tied at 20_000, #5..#1 at 10_500..10_100; oldest (#1) pinned.
    await plantLegacy(shop.tenant, [
      ...Array.from({ length: 15 }, (_, idx) => {
        const n = idx + 1;
        const updatedAt = n >= 11 ? 30_000 + n * 100 : n >= 6 ? 20_000 : 10_000 + n * 100;
        return plantedThread(n, {
          updatedAt,
          ...(n === 1 ? { pinned: true as const } : {}),
        });
      }),
      plantedThread(99, { companion: true, segment: 1, updatedAt: 99_999 }),
    ]);
    // Migrate to V2 via pin on #2.
    expect((await send(owner.headers, "POST", "/v1/chat/threads/pin", { id: plantedId(2), pinned: true })).status).toBe(200);

    // Query parameter validation on GET /v1/chat/threads.
    for (const bad of [
      "limit=0",
      `limit=${THREADS_PAGE_MAX + 1}`,
      "limit=500",
      "limit=abc",
      "limit=1.5",
      "limit=5&limit=6",
      "before=bad",
      "before=12345:cht-000000001-000-00000001",
      "includeCompanion=maybe",
      "unknown=1",
      "tenant=x",
    ]) {
      expect([bad, (await send(owner.headers, "GET", `/v1/chat/threads?${bad}`)).status]).toEqual([bad, 400]);
    }
    // includeCompanion=false omits companion on page 1; omitted includes it.
    const withComp = await send<ListPage>(owner.headers, "GET", "/v1/chat/threads?limit=5");
    expect(withComp.body.threads.some((t) => t.companion)).toBe(true);
    const withoutComp = await send<ListPage>(owner.headers, "GET", "/v1/chat/threads?limit=5&includeCompanion=false");
    expect(withoutComp.body.threads.some((t) => t.companion)).toBe(false);
    // Page 1 has 5 recency rows + 2 older pinned rows (#1 and #2) = 7 rows, and next points to the 5th recency row (#11), NOT #1.
    expect(withoutComp.body.threads).toHaveLength(7);
    expect(withoutComp.body.next).toBe(chatOrderCursor({ id: plantedId(11), updatedAt: 31_100 }));

    // Web session sign-in and paged proxy GET /v1/web/chat/threads?shop=&before=&limit=
    const jar = new Map<string, string>();
    const webSend = async (method: string, path: string, body?: unknown) => {
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      const context = createExecutionContext();
      const response = await worker.fetch(
        new Request(`${API}${path}`, {
          method,
          headers: {
            "x-manut-web": "1",
            origin: API,
            "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 250) + 1}`,
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
            ...(cookie ? { cookie } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }),
        standIn,
        context,
      );
      await waitOnExecutionContext(context);
      for (const line of response.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const at = pair!.indexOf("=");
        if (/Max-Age=0(;|$)/.test(line)) jar.delete(pair!.slice(0, at));
        else jar.set(pair!.slice(0, at), pair!.slice(at + 1));
      }
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };

    await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_i, state) => {
      await state.storage.delete(codeKeyName);
    });
    expect(
      (
        await sourceWorker.fetch(`${API}/v1/auth/email/code`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email }),
        })
      ).status,
    ).toBe(200);
    const webCode = /sign-in code is (\d{6})\./.exec(testOutbox().filter((m) => m.to === email).at(-1)?.text ?? "")![1]!;
    expect((await webSend("POST", "/v1/web/sign-in", { email, code: webCode })).status).toBe(200);
    expect((await webSend("POST", "/v1/web/shops", {})).status).toBe(200);

    // Empty `before=` serves page 1 seamlessly through shopGet.
    const webPage1 = await webSend(
      "GET",
      `/v1/web/chat/threads?shop=${enc(shop.tenant)}&before=&limit=5&includeCompanion=false`,
    );
    expect(webPage1.status).toBe(200);
    const p1 = webPage1.body as unknown as ListPage;
    expect(p1.next).toBe(withoutComp.body.next);
    expect(p1.orderRev).toBe(0);

    // Page 2 crosses all 5 tied updatedAt=20_000 chats cleanly.
    const webPage2 = await webSend(
      "GET",
      `/v1/web/chat/threads?shop=${enc(shop.tenant)}&before=${enc(p1.next!)}&limit=5`,
    );
    expect(webPage2.status).toBe(200);
    const p2 = webPage2.body as unknown as ListPage;
    expect(p2.threads.map((t) => t.id)).toEqual([plantedId(10), plantedId(9), plantedId(8), plantedId(7), plantedId(6)]);
    expect(p2.next).toBe(chatOrderCursor({ id: plantedId(6), updatedAt: 20_000 }));

    // Page 3 finishes the remaining 5 chats with next: null.
    const webPage3 = await webSend(
      "GET",
      `/v1/web/chat/threads?shop=${enc(shop.tenant)}&before=${enc(p2.next!)}&limit=5`,
    );
    expect(webPage3.status).toBe(200);
    const p3 = webPage3.body as unknown as ListPage;
    expect(p3.threads.map((t) => t.id)).toEqual([plantedId(5), plantedId(4), plantedId(3), plantedId(2), plantedId(1)]);
    expect(p3.next).toBeNull();
  });

  it("counts V2 companion and task thread-record reads against SEARCH_MAX_KEYS and returns partial: true when bounded", async () => {
    const { shop, owner } = await chattingShop("BoundedSearchV2");
    await plantLegacy(shop.tenant, [
      ...Array.from({ length: 400 }, (_, i) => plantedThread(i + 1, { count: 4, next: 5, updatedAt: 10_000 + i })),
      plantedThread(950, { companion: true, segment: 1, title: "Companion orchid", count: 2, next: 3, updatedAt: 500_000 }),
    ]);
    await runInDurableObject(objectOf(shop.tenant), async (_i, state) => {
      const t = enc(shop.tenant);
      // Put 4 messages in each of the top 300 threads (> SEARCH_MAX_KEYS = 1_000 total reads).
      const batch: Record<string, unknown> = {
        [`chat-msg:${t}:${plantedId(950)}:000001`]: { id: "m1", from: "owner", text: "companion marigold", at: 499_999 },
        [`chat-msg:${t}:${plantedId(950)}:000002`]: { id: "m2", from: "buddy", text: "ok", at: 500_000 },
      };
      for (let n = 101; n <= 400; n += 1) {
        for (let m = 1; m <= 4; m += 1) {
          batch[`chat-msg:${t}:${plantedId(n)}:${String(m).padStart(6, "0")}`] = {
            id: `m${m}`,
            from: m % 2 === 1 ? "owner" : "buddy",
            text: `msg ${n}-${m}`,
            at: 10_000 + n,
          };
        }
      }
      const entries = Object.entries(batch);
      for (let i = 0; i < entries.length; i += 128) {
        await state.storage.put(Object.fromEntries(entries.slice(i, i + 128)));
      }
    });
    // Migrate to V2.
    expect((await send(owner.headers, "POST", "/v1/chat/threads/pin", { id: plantedId(1), pinned: true })).status).toBe(200);

    // Search for a non-existent term hits SEARCH_MAX_KEYS across thread-record + message reads and stops with partial: true.
    const result = await runInDurableObject(objectOf(shop.tenant), (_i, state) =>
      searchChat(state.storage.kv, shop.tenant, "nowhere-token", 10, Date.now),
    );
    expect(result.partial).toBe(true);
    expect(result.keysRead).toBeLessThanOrEqual(SEARCH_MAX_KEYS);
    expect(result.keysRead).toBeGreaterThan(0);

    // Companion-only match (title and message) is found after migration.
    const companionHit = await runInDurableObject(objectOf(shop.tenant), (_i, state) =>
      searchChat(state.storage.kv, shop.tenant, "marigold", 10, Date.now),
    );
    expect(companionHit.hits).toEqual([
      expect.objectContaining({ kind: "message", threadId: plantedId(950), messageId: "m1" }),
    ]);

    // Exact multiple of SEARCH_ORDER_PAGE (25 threads) sets orderDone without false partial: true and counts companion + order keys.
    const exact25 = await chattingShop("Exact25SearchV2");
    await plantLegacy(
      exact25.shop.tenant,
      Array.from({ length: 25 }, (_, i) => plantedThread(i + 1, { count: 1, next: 2, updatedAt: 50_000 + i })),
    );
    await runInDurableObject(objectOf(exact25.shop.tenant), async (_i, state) => {
      const t = enc(exact25.shop.tenant);
      const batch: Record<string, unknown> = {};
      for (let n = 1; n <= 25; n += 1) {
        batch[`chat-msg:${t}:${plantedId(n)}:000001`] = {
          id: "m1",
          from: "owner",
          text: n === 1 ? "oldest-exact25-needle" : `row ${n}`,
          at: 50_000 + n,
        };
      }
      await state.storage.put(batch);
    });
    expect((await send(exact25.owner.headers, "POST", "/v1/chat/threads/pin", { id: plantedId(1), pinned: true })).status).toBe(200);
    const exactResult = await runInDurableObject(objectOf(exact25.shop.tenant), (_i, state) =>
      searchChat(state.storage.kv, exact25.shop.tenant, "oldest-exact25-needle", 10, Date.now),
    );
    expect(exactResult.partial).toBe(false);
    expect(exactResult.hits).toEqual([
      expect.objectContaining({ kind: "message", threadId: plantedId(1), messageId: "m1" }),
    ]);
    // 1 companion key + 25 order keys + 25 thread records + 25 messages = 76 total keys read.
    expect(exactResult.keysRead).toBe(76);

    // Already-buffered message strictly newer than the peeked 26th order key is inspected without fetching page 2 even
    // after 25 newer threads drain `orderQueue` completely.
    const bufferedShop = await chattingShop("BufferedSearchV2");
    await plantLegacy(bufferedShop.shop.tenant, [
      plantedThread(1, { count: 2, next: 3, updatedAt: 900_024 }),
      ...Array.from({ length: 24 }, (_, i) => plantedThread(i + 2, { count: 0, next: 1, updatedAt: 900_000 + i })),
      ...Array.from({ length: 10 }, (_, i) => plantedThread(i + 26, { count: 0, next: 1, updatedAt: 10_000 + i })),
    ]);
    await runInDurableObject(objectOf(bufferedShop.shop.tenant), async (_i, state) => {
      const t = enc(bufferedShop.shop.tenant);
      await state.storage.put({
        [`chat-msg:${t}:${plantedId(1)}:000001`]: { id: "m1", from: "owner", text: "buffered-newer-hit", at: 899_000 },
        [`chat-msg:${t}:${plantedId(1)}:000002`]: { id: "m2", from: "buddy", text: "plain reply", at: 900_024 },
      });
    });
    expect((await send(bufferedShop.owner.headers, "POST", "/v1/chat/threads/pin", { id: plantedId(1), pinned: true })).status).toBe(200);
    const bufferedHit = await runInDurableObject(objectOf(bufferedShop.shop.tenant), (_i, state) =>
      searchChat(state.storage.kv, bufferedShop.shop.tenant, "buffered-newer-hit", 1, Date.now),
    );
    expect(bufferedHit.partial).toBe(false);
    expect(bufferedHit.hits).toEqual([
      expect.objectContaining({ kind: "message", threadId: plantedId(1), messageId: "m1" }),
    ]);
    // 1 companion + 26 page-1 order keys (25 + 1 peek) + 25 thread records (T1..T25) + 2 messages = 54; zero page-2 order reads!
    expect(bufferedHit.keysRead).toBe(54);

    // orderStamp clamps non-finite, negative, and >15-digit values safely into 15-digit cursors.
    for (const bad of [Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, -100, 1e16]) {
      expect(chatOrderCursor({ id: plantedId(1), updatedAt: bad })).toMatch(/^\d{15}:cht-/);
    }
  });

  it("wipes zero-leftover chat keys both before migration (legacy) and after migration (V2)", async () => {
    // 1. Pre-migration legacy shop wipe.
    const legacyShop = await chattingShop("WipeLegacy");
    await plantLegacy(legacyShop.shop.tenant, [
      plantedThread(1, { pinned: true }),
      plantedThread(2, { companion: true, segment: 1 }),
    ]);
    expect((await readStorage(legacyShop.shop.tenant)).allChatKeys.length).toBeGreaterThan(0);
    expect((await tenantDelete(standIn, legacyShop.shop.tenant)).status).toBe(200);
    expect((await readStorage(legacyShop.shop.tenant)).allChatKeys).toEqual([]);

    // 2. Post-migration V2 shop wipe (includes chat-meta:, chat-pinned:, chat-companion:, chat-thread:, chat-order:, chat-msg:).
    const v2Shop = await chattingShop("WipeV2");
    let clock = 9_000_000;
    const tick = () => (clock += 1_000);
    const created = await directSend(v2Shop.owner.headers, { text: "V2 task" }, tick);
    expect(created.status).toBe(200);
    expect(
      (await send(v2Shop.owner.headers, "POST", "/v1/chat/threads/pin", { id: (created.body.thread as Thread).id, pinned: true })).status,
    ).toBe(200);
    expect((await directSend(v2Shop.owner.headers, { thread: "companion", text: "V2 companion" }, tick)).status).toBe(200);
    const beforeWipe = await readStorage(v2Shop.shop.tenant);
    expect(beforeWipe.meta?.version).toBe(2);
    expect(beforeWipe.pinned).toHaveLength(1);
    expect(beforeWipe.companion).toHaveLength(1);
    expect(beforeWipe.threadKeys).toHaveLength(2);
    expect(beforeWipe.orderKeys).toHaveLength(1);

    expect((await tenantDelete(standIn, v2Shop.shop.tenant)).status).toBe(200);
    expect((await readStorage(v2Shop.shop.tenant)).allChatKeys).toEqual([]);

    // Operator deletion of an unmigrated shop also leaves zero keys.
    const opShop = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", { name: "OpWipeV2", ownerName: "Dao" });
    expect(opShop.status).toBe(200);
    await plantLegacy(opShop.body.tenant, [plantedThread(1, { pinned: true })]);
    expect((await admin("POST", "/v1/admin/pilot/deletions", { tenant: opShop.body.tenant, confirmName: "OpWipeV2" })).status).toBe(200);
    expect((await readStorage(opShop.body.tenant)).allChatKeys).toEqual([]);
  });
});
