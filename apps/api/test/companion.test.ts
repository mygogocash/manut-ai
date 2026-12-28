import type { ApprovalRequest } from "@manut/approval-core";
import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoute } from "../src/chat";
import { MAX_COMPANION_SEGMENTS, MAX_TASK_FILES, MAX_TASK_FILE_BYTES, MAX_TASK_MESSAGES, MAX_THREAD_MESSAGES, MAX_THREADS } from "../src/chat-store";
import { ShopFeed } from "../src/feed";
import worker, { type Env } from "../src/index";
import type { ChatRequest, ModelProvider } from "../src/model-provider";
import { tenantCall } from "../src/tenant-data";
import { objectOf, plant, plantedId, plantedThread } from "./chat-fixtures";
import { bindings, call, joinHelper, linkedOwner, setFlags, setupShop, shopConsents, stubLine, type Shop } from "./people-fixtures";

// The shop's lifelong conversation with Manut (item 342a; docs/decisions/342a-companion-thread.md), through the real Worker
// and objects in workerd: one companion a shop, kept as segments that roll over past a thread's 1,000 messages in the same
// transaction as the write, the model's history crossing the boundary, the companion's own cap refused and never trimmed,
// segments outside MAX_THREADS, exported with their links and removed only through the removal approval, marked in the
// thread list, and the shop's live feed told of every kept exchange and removal and of nothing refused.

const standIn = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const enc = encodeURIComponent;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Thread = { id: string; title: string; messageCount: number; companion?: true; segment?: number; continues?: string };
type Message = { id: string; from: "owner" | "buddy"; text: string };
type Sent = { thread: Thread; message: Message; answer: Message; error?: string; maxSegments?: number };
type Companion = { current: Thread | null; earlier: Thread[]; canSend: boolean };

async function send<T = Record<string, unknown>>(headers: Record<string, string>, method: string, path: string,
  body?: unknown): Promise<{ status: number; body: T }> {
  const request = new Request(`https://api.manut.test${path}`, { method,
    headers: { ...headers, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 250) + 1}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const context = createExecutionContext();
  const response = await worker.fetch(request, standIn, context);
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as T };
}

const message = (headers: Record<string, string>, body: unknown) => send<Sent>(headers, "POST", "/v1/chat/messages", body);
const companion = (headers: Record<string, string>) => send<Companion>(headers, "GET", "/v1/chat/companion");

/// The chat's route as the Worker calls it, with a model provider of the test's.
async function direct(headers: Record<string, string>, body: unknown, provider: ModelProvider) {
  const request = new Request("https://api.manut.test/v1/chat/messages", { method: "POST",
    headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
  const response = await chatRoute(request, new URL(request.url), standIn, async () => ({ buddyChat: true }), { provider });
  return { status: response!.status, body: (await response!.json()) as Sent };
}

/// A provider that keeps every request and answers one line.
function recording(): { requests: ChatRequest[]; provider: ModelProvider } {
  const requests: ChatRequest[] = [];
  return { requests, provider: { id: "quiet", missing: null, async complete(request) {
    requests.push(structuredClone(request));
    return { text: "Noted.", stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 10 } };
  } } };
}

async function chattingShop(name = "Northlight Studio"): Promise<{ shop: Shop; owner: Awaited<ReturnType<typeof linkedOwner>> }> {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, owner };
}

async function chatKeys(tenant: string): Promise<string[]> {
  return runInDurableObject(objectOf(tenant), async (_instance, state) => [...(await state.storage.list({ prefix: "chat-msg:" })).keys()]);
}

async function yesRemoval(headers: Record<string, string>, thread: Thread) {
  const opened = await send<{ request: ApprovalRequest }>(headers, "POST", "/v1/chat/threads/removal", { id: thread.id, title: thread.title });
  expect(opened.status).toBe(200);
  const request = opened.body.request;
  expect((await send(headers, "POST", "/v1/chat/threads/removal/decision",
    { approval: request.id, seenRevision: request.revision, approve: true })).status).toBe(200);
  return { id: thread.id, approval: request.id };
}

describe("one companion a shop", () => {
  it("answers none before the first message and makes nothing, then one segment every companion message goes to", async () => {
    const { shop, owner } = await chattingShop();
    expect(await companion(owner.headers)).toEqual({ status: 200, body: { current: null, earlier: [], canSend: true } });
    expect(await chatKeys(shop.tenant)).toEqual([]);
    expect((await send(owner.headers, "GET", "/v1/chat/companion?x=1")).status).toBe(400);
    expect((await send(owner.headers, "POST", "/v1/chat/companion", {})).status).toBe(405);

    const first = await message(owner.headers, { thread: "companion", text: "Good morning Manut" });
    expect(first.status).toBe(200);
    expect(first.body.thread).toMatchObject({ companion: true, segment: 1, messageCount: 2, title: "Good morning Manut" });
    expect(first.body.thread.continues).toBeUndefined();
    const second = await message(owner.headers, { thread: "companion", text: "What is on today?" });
    expect(second.body.thread).toMatchObject({ id: first.body.thread.id, messageCount: 4 });
    // Naming the segment by its id goes to the companion too.
    const third = await message(owner.headers, { thread: first.body.thread.id, text: "Thanks" });
    expect(third.body.thread).toMatchObject({ id: first.body.thread.id, messageCount: 6 });
    expect((await companion(owner.headers)).body).toMatchObject({ current: { id: first.body.thread.id, companion: true },
      earlier: [] });
    // A task thread is not the companion.
    const task = await message(owner.headers, { text: "Draft the price list" });
    expect(task.body.thread.companion).toBeUndefined();
    expect(task.body.thread.id).not.toBe(first.body.thread.id);
  });

  it("says whether a message would be accepted, so Voice and Call are not offered while the chat switch is off (CodeRabbit, #531)", async () => {
    const { owner } = await chattingShop();
    expect((await companion(owner.headers)).body.canSend).toBe(true);
    expect((await setFlags({ buddyChat: false })).status).toBe(200);
    const off = await companion(owner.headers);
    expect(off.status).toBe(200);
    expect(off.body.canSend).toBe(false);
    // The send route's own answer is the one the field warns of.
    expect((await message(owner.headers, { thread: "companion", text: "Hello" })).status).toBe(403);
  });

  it("is refused to a helper, to anyone without a session, and to a companion value of any other shape", async () => {
    const { shop, owner } = await chattingShop();
    expect((await send({}, "GET", "/v1/chat/companion")).status).toBe(401);
    const helper = await joinHelper(shop);
    expect(await companion(helper.headers)).toMatchObject({ status: 403, body: { error: "owner_only" } });
    expect(await message(helper.headers, { thread: "companion", text: "Hi" })).toMatchObject({ status: 403,
      body: { error: "owner_only" } });
    for (const thread of ["Companion", "companion ", "companion:2", 1]) {
      expect(await message(owner.headers, { thread, text: "Hi" })).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    }
    // The companion is never named in a removal: a segment is removed by its id.
    expect((await send(owner.headers, "POST", "/v1/chat/threads/removal", { id: "companion", title: "x" })).status).toBe(404);
  });

  it("is named whole only by what is said in it: the workspace's object refuses every other write that does", async () => {
    const { shop, owner } = await chattingShop();
    const { thread } = (await message(owner.headers, { thread: "companion", text: "Hi" })).body;
    const actor = { kind: "owner" };
    for (const [path, body] of [["/chat/pin", { pinned: true, actor }], ["/chat/rename", { title: "Ours", actor }],
      ["/chat/title/admit", { nowMs: Date.now() }], ["/chat/title/release", { claim: "claim-1" }]] as const) {
      const answer = await tenantCall(bindings, shop.tenant, path, { method: "POST",
        headers: { "content-type": "application/json", "x-chat": "1" }, body: JSON.stringify({ tenant: shop.tenant, thread: "companion", ...body }) });
      expect([path, answer.status, await answer.json()]).toEqual([path, 400, { error: "invalid_request" }]);
    }
    expect((await companion(owner.headers)).body.current).toEqual(thread);
  });
});

describe("rollover", () => {
  it("fills a segment to exactly 1,000 messages and keeps the next exchange in a new segment that continues it", async () => {
    const { shop, owner } = await chattingShop();
    const first = (await message(owner.headers, { thread: "companion", text: "Hello" })).body.thread;
    await plant(shop.tenant, (threads) => threads.map((one) => (one.id === first.id ? { ...one, count: MAX_THREAD_MESSAGES - 2 } : one)));
    const last = await message(owner.headers, { thread: "companion", text: "The last that fits" });
    expect(last.body.thread).toMatchObject({ id: first.id, messageCount: MAX_THREAD_MESSAGES });
    const next = await message(owner.headers, { thread: "companion", text: "The first of the next" });
    expect(next.status).toBe(200);
    expect(next.body.thread).toMatchObject({ companion: true, segment: 2, continues: first.id, messageCount: 2 });
    expect(next.body.message).toMatchObject({ id: "m1", text: "The first of the next" });
    // A message naming the old, full segment goes to the live one, not refused.
    const named = await message(owner.headers, { thread: first.id, text: "Still here" });
    expect(named.body.thread).toMatchObject({ id: next.body.thread.id, messageCount: 4 });
    const read = (await companion(owner.headers)).body;
    expect(read.current).toMatchObject({ id: next.body.thread.id, segment: 2, continues: first.id });
    expect(read.earlier.map((one) => [one.id, one.segment, one.messageCount])).toEqual([[first.id, 1, MAX_THREAD_MESSAGES]]);
    // The earlier segment is as it was: readable, and its messages all there.
    const old = await send<{ messages: Message[] }>(owner.headers, "GET", `/v1/chat/threads/${first.id}`);
    expect(old.status).toBe(200);
    expect(old.body.messages.map((one) => one.text)).toContain("The last that fits");
  });

  it("rolls over for a file when the live segment holds its ten", async () => {
    const { shop, owner } = await chattingShop();
    const first = (await message(owner.headers, { thread: "companion", text: "Hello" })).body.thread;
    await plant(shop.tenant, (threads) => threads.map((one) => (one.id === first.id ? { ...one, files: 10 } : one)));
    const withFile = await message(owner.headers, { thread: "companion", text: "Read this", file: { name: "a.txt", text: "Prices" } });
    expect(withFile.body.thread).toMatchObject({ segment: 2, continues: first.id });
  });

  it("makes one new segment for two messages arriving at the boundary, and keeps both", async () => {
    const { shop, owner } = await chattingShop();
    const first = (await message(owner.headers, { thread: "companion", text: "Hello" })).body.thread;
    await plant(shop.tenant, (threads) => threads.map((one) => (one.id === first.id ? { ...one, count: MAX_THREAD_MESSAGES - 2 } : one)));
    // Both are let through while the segment still has room for one exchange, and answered together.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let asked = 0;
    let bothAsked!: () => void;
    const both = new Promise<void>((resolve) => { bothAsked = resolve; });
    const provider: ModelProvider = { id: "gated", missing: null, async complete() {
      asked += 1;
      if (asked === 2) bothAsked();
      await gate;
      return { text: "Yes.", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } };
    } };
    const a = direct(owner.headers, { thread: "companion", text: "One" }, provider);
    const b = direct(owner.headers, { thread: "companion", text: "Two" }, provider);
    await both;
    release();
    const answers = await Promise.all([a, b]);
    expect(answers.map((one) => one.status)).toEqual([200, 200]);
    const segments = answers.map((one) => one.body.thread.id).sort();
    expect(new Set(segments).size).toBe(2);
    const read = (await companion(owner.headers)).body;
    expect(read.earlier.map((one) => one.id)).toEqual([first.id]);
    expect(read.current).toMatchObject({ segment: 2, continues: first.id, messageCount: 2 });
    const listed = (await send<{ threads: Thread[] }>(owner.headers, "GET", "/v1/chat/threads")).body.threads;
    expect(listed.filter((one) => one.companion)).toHaveLength(2);
  });

  it("gives the model the turns from the segment before, so Manut does not forget at a rollover", async () => {
    const { shop, owner } = await chattingShop();
    const { requests, provider } = recording();
    const first = (await direct(owner.headers, { thread: "companion", text: "My cat is called Mango" }, provider)).body.thread;
    await plant(shop.tenant, (threads) => threads.map((one) => (one.id === first.id ? { ...one, count: MAX_THREAD_MESSAGES } : one)));
    const rolled = await direct(owner.headers, { thread: "companion", text: "What is my cat called?" }, provider);
    expect(rolled.body.thread).toMatchObject({ segment: 2, continues: first.id });
    expect(JSON.stringify(requests.at(-1)!.messages)).toContain("My cat is called Mango");
    // And again once the new segment holds turns of its own: both segments' words reach the model.
    await direct(owner.headers, { thread: "companion", text: "And my dog?" }, provider);
    const later = JSON.stringify(requests.at(-1)!.messages);
    expect(later).toContain("My cat is called Mango");
    expect(later).toContain("What is my cat called?");
  });

  it("reaches back past a short segment a file rollover left, until the read is full", async () => {
    const { shop, owner } = await chattingShop();
    const { requests, provider } = recording();
    const first = (await direct(owner.headers, { thread: "companion", text: "My cat is called Mango" }, provider)).body.thread;
    const full = (id: string) => plant(shop.tenant, (threads) => threads.map((one) => (one.id === id ? { ...one, files: 10 } : one)));
    await full(first.id);
    const second = (await direct(owner.headers, { thread: "companion", text: "Read this", file: { name: "a.txt", text: "x" } }, provider)).body.thread;
    expect(second).toMatchObject({ segment: 2, continues: first.id });
    // The second segment holds one exchange only; the third continues it, and Mango is two segments back.
    await full(second.id);
    const third = await direct(owner.headers, { thread: "companion", text: "Read that", file: { name: "b.txt", text: "y" } }, provider);
    expect(third.body.thread).toMatchObject({ segment: 3, continues: second.id });
    expect(JSON.stringify(requests.at(-1)!.messages)).toContain("My cat is called Mango");
    // And again once the third has turns of its own: the chain is still walked.
    await direct(owner.headers, { thread: "companion", text: "And my dog?" }, provider);
    expect(JSON.stringify(requests.at(-1)!.messages)).toContain("My cat is called Mango");
  });
});

describe("the companion's own cap", () => {
  it("refuses the next message past the last segment, before the model, and trims nothing", async () => {
    const { shop, owner } = await chattingShop();
    await plant(shop.tenant, () => Array.from({ length: MAX_COMPANION_SEGMENTS }, (_, i) =>
      plantedThread(i + 1, { companion: true, segment: i + 1, count: MAX_THREAD_MESSAGES, next: MAX_THREAD_MESSAGES + 1,
        ...(i > 0 ? { continues: plantedId(i) } : {}) })));
    const before = await runInDurableObject(objectOf(shop.tenant), async (_i, state) => JSON.stringify([...(await state.storage.list({ prefix: "chat-" })).entries()]));
    const refused = await message(owner.headers, { thread: "companion", text: "One more" });
    expect(refused).toMatchObject({ status: 409, body: { error: "companion_full", maxSegments: MAX_COMPANION_SEGMENTS } });
    const after = await runInDurableObject(objectOf(shop.tenant), async (_i, state) => JSON.stringify([...(await state.storage.list({ prefix: "chat-" })).entries()]));
    expect(after).toBe(before);
    // A task chat is still free to start.
    expect((await message(owner.headers, { text: "A task" })).status).toBe(200);
  });

  it("keeps companion segments out of MAX_THREADS, both ways", async () => {
    const { shop, owner } = await chattingShop();
    await plant(shop.tenant, () => [
      ...Array.from({ length: MAX_THREADS - 1 }, (_, i) => plantedThread(i + 1)),
      ...Array.from({ length: 3 }, (_, i) => plantedThread(MAX_THREADS + i, { companion: true, segment: i + 1,
        count: i < 2 ? MAX_THREAD_MESSAGES : 2 })),
    ]);
    // Three segments and 499 task threads: the 500th task thread is made, the 501st refused.
    expect((await message(owner.headers, { text: "The five hundredth" })).status).toBe(200);
    expect(await message(owner.headers, { text: "One more" })).toMatchObject({ status: 409, body: { error: "threads_full" } });
    // As many task threads as there may be never block the companion, whether its live segment has room or it rolls over.
    expect((await message(owner.headers, { thread: "companion", text: "Still talking" })).body.thread).toMatchObject({ segment: 3 });
    await plant(shop.tenant, (threads) => threads.map((one) => (one.segment === 3 ? { ...one, count: MAX_THREAD_MESSAGES } : one)));
    expect((await message(owner.headers, { thread: "companion", text: "Next segment" })).body.thread).toMatchObject({ segment: 4 });
  });

  it("goes on when the task chats together hold all they may, and its own messages are none of theirs (item 383c1)", async () => {
    const { shop, owner } = await chattingShop();
    const full = (n: number, extra = {}) => plantedThread(n, { count: MAX_THREAD_MESSAGES, next: MAX_THREAD_MESSAGES + 1, ...extra });
    const tasks = Array.from({ length: MAX_TASK_MESSAGES / MAX_THREAD_MESSAGES }, (_, i) => full(i + 1));
    await plant(shop.tenant, () => [...tasks, plantedThread(900, { companion: true, segment: 1 })]);
    expect((await message(owner.headers, { thread: "companion", text: "Still talking" })).body.thread).toMatchObject({ segment: 1, messageCount: 4 });
    // One task chat gives up two messages, and the companion's many take none of that room.
    await plant(shop.tenant, () => [...tasks.slice(1), full(1, { count: MAX_THREAD_MESSAGES - 2, next: MAX_THREAD_MESSAGES - 1 }),
      full(900, { companion: true, segment: 1 }), full(901, { companion: true, segment: 2 })]);
    expect((await message(owner.headers, { text: "A task" })).status).toBe(200);
    expect(await message(owner.headers, { text: "Another" })).toMatchObject({ status: 409, body: { error: "chats_full" } });
  });

  it("keeps companion files isolated from task-chat file count and byte caps, both ways", async () => {
    const { shop, owner } = await chattingShop();
    // Full task file count and byte budget never blocks a companion file send.
    await plant(shop.tenant, () => [
      plantedThread(1, { files: MAX_TASK_FILES, fileBytes: MAX_TASK_FILE_BYTES }),
      plantedThread(900, { companion: true, segment: 1, files: 1, fileBytes: 500 }),
    ]);
    expect((await message(owner.headers, { thread: "companion", text: "With file", file: { name: "c.txt", text: "notes" } })).status).toBe(200);
    expect(await message(owner.headers, { text: "Task blocked", file: { name: "t.txt", text: "notes" } }))
      .toMatchObject({ status: 409, body: { error: "chat_files_full" } });

    // Companion files do not consume the task-chat file count or byte cap.
    await plant(shop.tenant, () => [
      plantedThread(1, { files: MAX_TASK_FILES - 1, fileBytes: MAX_TASK_FILE_BYTES - 10 }),
      plantedThread(900, { companion: true, segment: 1, files: 10, fileBytes: MAX_TASK_FILE_BYTES }),
      plantedThread(901, { companion: true, segment: 2, files: 10, fileBytes: MAX_TASK_FILE_BYTES }),
    ]);
    expect((await message(owner.headers, { text: "Task fits", file: { name: "t.txt", text: "ok" } })).status).toBe(200);
    expect(await message(owner.headers, { text: "Task now full", file: { name: "t2.txt", text: "ok" } }))
      .toMatchObject({ status: 409, body: { error: "chat_files_full" } });
  });
});

describe("export and removal", () => {
  it("exports every segment with its link, and removes one only through the removal approval", async () => {
    const { shop, owner } = await chattingShop();
    const first = (await message(owner.headers, { thread: "companion", text: "Hello" })).body.thread;
    await plant(shop.tenant, (threads) => threads.map((one) => (one.id === first.id ? { ...one, count: MAX_THREAD_MESSAGES } : one)));
    const second = (await message(owner.headers, { thread: "companion", text: "Next" })).body.thread;
    const exported = (await (await call("/v1/tenant/export", { headers: owner.headers })).json()) as
      { chat: { threads: (Thread & { messages: Message[] })[] } };
    expect(exported.chat.threads.map((one) => [one.id, one.companion, one.segment, one.continues ?? null, one.messages[0]!.text]))
      .toEqual([[second.id, true, 2, first.id, "Next"], [first.id, true, 1, null, "Hello"]]);
    // The removal approval is the only way, and it is the one task threads use.
    expect((await send(owner.headers, "POST", "/v1/chat/threads/remove", { id: first.id, approval: "nope" })).status).not.toBe(200);
    expect((await send(owner.headers, "POST", "/v1/chat/threads/remove", await yesRemoval(owner.headers, first))).status).toBe(200);
    expect((await chatKeys(shop.tenant)).filter((key) => key.includes(first.id))).toEqual([]);
    // The live segment stays, its link naming the one removed.
    expect((await companion(owner.headers)).body).toMatchObject({ current: { id: second.id, continues: first.id }, earlier: [] });
    expect((await message(owner.headers, { thread: "companion", text: "Still here" })).body.thread.id).toBe(second.id);
  });
});

describe("the thread list", () => {
  it("marks companion segments, and only them", async () => {
    const { owner } = await chattingShop();
    await message(owner.headers, { text: "A task" });
    await message(owner.headers, { thread: "companion", text: "Hello" });
    const listed = (await send<{ threads: Thread[] }>(owner.headers, "GET", "/v1/chat/threads")).body.threads;
    expect(listed.map((one) => [one.title, one.companion ?? false, one.segment ?? null])).toEqual([
      ["Hello", true, 1], ["A task", false, null]]);
  });
});

describe("the live feed", () => {
  it("is told of a kept exchange and a removal, and of nothing refused", async () => {
    const { shop, owner } = await chattingShop();
    const touch = vi.spyOn(ShopFeed.prototype, "touch");
    const sent = await message(owner.headers, { thread: "companion", text: "Hello" });
    expect(sent.status).toBe(200);
    expect(touch).toHaveBeenCalledTimes(1);
    // A refusal at the admit, and a request refused before the object, tell nothing.
    await plant(shop.tenant, () => Array.from({ length: MAX_COMPANION_SEGMENTS }, (_, i) =>
      plantedThread(i + 1, { companion: true, segment: i + 1, count: MAX_THREAD_MESSAGES })));
    expect((await message(owner.headers, { thread: "companion", text: "Full" })).status).toBe(409);
    expect((await message(owner.headers, { thread: "nope", text: "Bad" })).status).toBe(400);
    expect(touch).toHaveBeenCalledTimes(1);
    // Asking and deciding a removal tell nothing; the removal itself does.
    const removal = await yesRemoval(owner.headers, plantedThread(1) as unknown as Thread);
    expect(touch).toHaveBeenCalledTimes(1);
    expect((await send(owner.headers, "POST", "/v1/chat/threads/remove", removal)).status).toBe(200);
    expect(touch).toHaveBeenCalledTimes(2);
  });
});
