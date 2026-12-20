// Chat renaming and one-time auto-generated short title across Practice (MockHost), Connected (HttpHost) and the store (item 366).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { BridgeError, BridgeEvent } from "../lib/protocol";
import { createStore } from "../state/store";
import { MAX_CHAT_TITLE } from "../threads/title";
import type { ThreadRow } from "../threads/types";
import { MockHost, type MockEvent } from "./mock/host";
import { HELPED_SHOP, OWN_SHOP } from "./mock/shops";
import { ShopCache } from "./http/cache";
import { CHAT_RENAME_PATH, CHAT_TITLE_PATH } from "./http/chat";
import { HttpHost } from "./http/host";
import { HttpRuntime } from "./http/index";
import { ApiSession } from "./http/session";
import type { FetchLike } from "./http/shell";
import { chatId, fakeApi, memoryCacheStore, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession, T0, useMicrotaskCrypto, type ShopWorkJson } from "./http/testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const SHOP_C = { id: "pilot:shop-c", name: "Baan Suk", ownerName: "Fon", role: "owner" as const };
type Req = (op: string, params?: unknown) => Promise<any>;

async function openedConnected(work: Record<string, Partial<ShopWorkJson>> = {}, hold?: (path: string) => Promise<void> | null) {
  const api = fakeApi();
  const shops = serveShops(api, [SHOP_A, SHOP_B, SHOP_C], {}, () => NOW, work);
  const disk = memoryCacheStore();
  const cache = new ShopCache(disk);
  const fetch: FetchLike = async (url, init) => {
    const answered = api.fetch(url, init);
    const wait = hold?.(new URL(url).pathname);
    if (!wait) return answered;
    const res = await answered;
    await wait;
    return res;
  };
  const session = new ApiSession({ origin: ORIGIN, fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const host = new HttpHost({ session, cache });
  const rt = new HttpRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((ev) => events.push(ev as BridgeEvent));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as Req;
  return { api, shops, host, rt, req, events };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);

beforeEach(() => {
  setLang("en");
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  useMicrotaskCrypto();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Practice (MockHost) chat rename and one-time auto-title", () => {
  it("renames a chat, masks secrets, persists in list/open, and rejects bad input or wrong workspace", async () => {
    const host = new MockHost({ pace: 0 });
    const events: MockEvent[] = [];
    host.subscribe((ev) => events.push(ev));

    const { thread } = host.handle("thread.create", { bot: "nam", key: "k1" }) as { thread: string };
    const renamed = host.handle("thread.rename", { bot: "nam", thread, title: "  October sale  ", shop: OWN_SHOP }) as { thread: string; title: string };
    expect(renamed).toEqual({ thread, title: "October sale" });
    expect(events.some((e) => e.event === "thread.renamed" && e.thread === thread && e.title === "October sale")).toBe(true);
    expect((host.handle("thread.list", { bot: "nam" }) as { threads: ThreadRow[] }).threads[0]!.title).toBe("October sale");
    expect((host.handle("thread.open", { bot: "nam", thread }) as { title: string }).title).toBe("October sale");

    // Secrets are masked before cutting.
    const masked = host.handle("thread.rename", { bot: "nam", thread, title: "Key ghp_abcdefghijklmnopqrstuvwxyz0123456789" }) as { title: string };
    expect(masked.title).toContain("••••");
    expect(masked.title).not.toContain("ghp_");

    // Validation & workspace isolation.
    expect(() => host.handle("thread.rename", { bot: "nam", thread, title: "   " })).toThrow();
    expect(() => host.handle("thread.rename", { bot: "nam", thread, title: "a".repeat(MAX_CHAT_TITLE + 1) })).toThrow();
    expect(() => host.handle("thread.rename", { bot: "nam", thread, title: "line1\nline2" })).toThrow();
    expect(() => host.handle("thread.rename", { bot: "nam", thread, title: "Wrong shop", shop: HELPED_SHOP })).toThrow();

    // Helper shop view refuses rename.
    host.handle("shops.switch", { shop: HELPED_SHOP });
    expect(() => host.handle("thread.rename", { bot: "nam", thread, title: "Blocked" })).toThrow();
  });

  it("writes a short auto-title once, never overwrites a manual rename (even racing), and falls back on error", async () => {
    vi.useFakeTimers();
    let calls = 0;
    let release!: () => void;
    let gate: Promise<void> | null = null;
    const host = new MockHost({
      pace: 0,
      titleRun: async () => {
        calls += 1;
        if (gate) await gate;
        return { title: '"Short Auto Title."', body: "" };
      },
    });
    const makeWithReply = async (key: string, text: string) => {
      const { thread } = host.handle("thread.create", { bot: "nam", key }) as { thread: string };
      host.handle("chat.send", { bot: "nam", session: thread, text });
      await vi.runAllTimersAsync();
      return thread;
    };

    // 1. Writes short title once, second call does nothing.
    const t1 = await makeWithReply("k1", "Help me draft a long October sale plan for regular buyers");
    const first = await (host.handle("thread.auto_title", { bot: "nam", thread: t1 }) as Promise<{ title: string; generated: boolean }>);
    expect(first).toEqual({ thread: t1, title: "Short Auto Title", generated: true });
    expect(calls).toBe(1);
    const second = await (host.handle("thread.auto_title", { bot: "nam", thread: t1 }) as Promise<{ title: string; generated: boolean }>);
    expect(second).toEqual({ thread: t1, title: "Short Auto Title", generated: false });
    expect(calls).toBe(1);

    // 2. Manual rename BEFORE auto-title -> skipped with zero calls.
    const t2 = await makeWithReply("k2", "Check order delays");
    host.handle("thread.rename", { bot: "nam", thread: t2, title: "My Exact Title" });
    const skipped = await (host.handle("thread.auto_title", { bot: "nam", thread: t2 }) as Promise<{ title: string; generated: boolean }>);
    expect(skipped).toEqual({ thread: t2, title: "My Exact Title", generated: false });
    expect(calls).toBe(1);

    // 3. Manual rename RACING while auto-title runs -> late model title is dropped!
    const t3 = await makeWithReply("k3", "Plan weekend menu");
    gate = new Promise<void>((r) => (release = r));
    const pending = host.handle("thread.auto_title", { bot: "nam", thread: t3 }) as Promise<{ title: string; generated: boolean }>;
    host.handle("thread.rename", { bot: "nam", thread: t3, title: "Manual Wins" });
    release();
    gate = null;
    expect(await pending).toEqual({ thread: t3, title: "Manual Wins", generated: false });
    expect((host.handle("thread.open", { bot: "nam", thread: t3 }) as { title: string }).title).toBe("Manual Wins");

    // 4. Failing generator falls back cleanly to initial first words.
    const failingHost = new MockHost({
      pace: 0,
      titleRun: async () => {
        throw new Error("timeout");
      },
    });
    const { thread: t4 } = failingHost.handle("thread.create", { bot: "nam", key: "k4" }) as { thread: string };
    failingHost.handle("chat.send", { bot: "nam", session: t4, text: "First words stay intact" });
    await vi.runAllTimersAsync();
    const fallback = await (failingHost.handle("thread.auto_title", { bot: "nam", thread: t4 }) as Promise<{ title: string; generated: boolean }>);
    expect(fallback).toEqual({ thread: t4, title: "First words stay intact", generated: false });
  });
});

describe("Connected (HttpHost) chat rename, workspace isolation, and auto-title", () => {
  it("renames via POST /v1/chat/threads/rename with expectedShop, refuses failures cleanly, and beats stale list reads", async () => {
    let releaseList!: () => void;
    let holdList = false;
    const { api, shops, req, events } = await openedConnected({}, (path) =>
      holdList && path === "/v1/chat/threads" ? new Promise<void>((r) => (releaseList = r)) : null,
    );
    await req("chat.open", { bot: "buddy" });
    await req("chat.send", { bot: "buddy", text: "Plan the October sale" });
    const id = chatId(1);

    // Start a list read while the old title is on the server, then rename locally before the stale list answer lands.
    holdList = true;
    const staleList = req("thread.list", { bot: "buddy" });
    const res = await req("thread.rename", { bot: "buddy", thread: id, title: "  October Launch  ", shop: SHOP_A.id });
    expect(res).toEqual({ thread: id, title: "October Launch" });
    expect(api.to("POST", CHAT_RENAME_PATH).map((c) => [c.bearer, c.body])).toEqual([
      [OWNER_A, { id, title: "October Launch", expectedShop: SHOP_A.id }],
    ]);
    expect(events.some((e) => (e as { event: string; title?: string }).event === "thread.renamed" && (e as { title?: string }).title === "October Launch")).toBe(true);

    // Stale list read finishes last and must NOT revert the newer renamed title (Rule 1).
    releaseList();
    const listed = (await staleList).threads as ThreadRow[];
    expect(listed.find((r) => r.thread === id)?.title).toBe("October Launch");

    // Wrong workspace refused before sending.
    const wrongShop = await refusal(req("thread.rename", { bot: "buddy", thread: id, title: "Other", shop: SHOP_C.id }));
    expect(wrongShop?.code).toBe("shop_moved");

    // API refusal keeps the prior title untouched (Rule 2).
    shops.chatRenameRefusal = { status: 503, json: { error: "chat_unavailable" } };
    const failed = await refusal(req("thread.rename", { bot: "buddy", thread: id, title: "Should not stick", shop: SHOP_A.id }));
    expect(failed?.code).toBe("unavailable");
    expect((await req("thread.open", { bot: "buddy", thread: id })).title).toBe("October Launch");
  });

  it("applies one-time auto-title on Connected and drops it if the user manually renamed meanwhile", async () => {
    let releaseTitle!: () => void;
    let holdTitle = false;
    const { api, shops, req } = await openedConnected({}, (path) =>
      holdTitle && path === CHAT_TITLE_PATH ? new Promise<void>((r) => (releaseTitle = r)) : null,
    );
    shops.chatTitle = () => "October Sale Plan";

    await req("chat.open", { bot: "buddy" });
    await req("chat.send", { bot: "buddy", text: "Help me plan October sales and LINE copy" });
    const id1 = chatId(1);
    const auto = await req("thread.auto_title", { bot: "buddy", thread: id1, shop: SHOP_A.id });
    expect(auto).toEqual({ thread: id1, title: "October Sale Plan", generated: true });
    expect(api.to("POST", CHAT_TITLE_PATH)).toHaveLength(1);
    // Second call is a no-op with zero extra network requests.
    expect(await req("thread.auto_title", { bot: "buddy", thread: id1, shop: SHOP_A.id }))
      .toEqual({ thread: id1, title: "October Sale Plan", generated: false });
    expect(api.to("POST", CHAT_TITLE_PATH)).toHaveLength(1);

    // Racing manual rename while auto-title is in flight -> manual title wins!
    const created2 = await req("thread.create", { bot: "buddy", key: "k2" });
    await req("chat.send", { bot: "buddy", session: created2.thread, text: "Draft shipping notice" });
    holdTitle = true;
    const pendingAuto = req("thread.auto_title", { bot: "buddy", thread: created2.thread, shop: SHOP_A.id });
    await req("thread.rename", { bot: "buddy", thread: created2.thread, title: "Custom Shipping", shop: SHOP_A.id });
    releaseTitle();
    expect(await pendingAuto).toEqual({ thread: created2.thread, title: "Custom Shipping", generated: false });
    expect((await req("thread.open", { bot: "buddy", thread: created2.thread })).title).toBe("Custom Shipping");
  });

  it("awaits pre-first-send rename sync on post and reverts honestly with an error event if the rename sync fails", async () => {
    // Case 1: rename before first message succeeds -> awaited before chat.send resolves, server holds titleCustom, list() and autoTitle() keep it.
    const ok = await openedConnected();
    ok.shops.chatTitle = () => "Auto Overwrite Attempt";
    const prep1 = await ok.req("thread.create", { bot: "buddy", key: "prep-1" });
    await ok.req("thread.rename", { bot: "buddy", thread: prep1.thread, title: "Custom Before Send", shop: SHOP_A.id });
    expect(ok.api.to("POST", CHAT_RENAME_PATH)).toHaveLength(0);

    await ok.req("chat.send", { bot: "buddy", session: prep1.thread, text: "First message words" });
    expect(ok.api.to("POST", CHAT_RENAME_PATH)).toHaveLength(1);
    expect((await ok.req("thread.list", { bot: "buddy" })).threads.find((r: ThreadRow) => r.thread === prep1.thread)?.title)
      .toBe("Custom Before Send");
    expect(await ok.req("thread.auto_title", { bot: "buddy", thread: prep1.thread, shop: SHOP_A.id }))
      .toEqual({ thread: prep1.thread, title: "Custom Before Send", generated: false });
    expect(ok.api.to("POST", CHAT_TITLE_PATH)).toHaveLength(0);

    // Case 2: rename before first message fails to sync (503) -> message succeeds, title reverts honestly to server's first words, error event emitted.
    const bad = await openedConnected();
    bad.shops.chatRenameRefusal = { status: 503, json: { error: "chat_unavailable" } };
    const prep2 = await bad.req("thread.create", { bot: "buddy", key: "prep-2" });
    await bad.req("thread.rename", { bot: "buddy", thread: prep2.thread, title: "Unsaved Custom Title", shop: SHOP_A.id });

    await bad.req("chat.send", { bot: "buddy", session: prep2.thread, text: "Server first words" });
    expect(bad.api.to("POST", CHAT_RENAME_PATH)).toHaveLength(1);
    expect((await bad.req("thread.open", { bot: "buddy", thread: prep2.thread })).title).toBe("Server first words");
    const syncEvent = bad.events.find(
      (e) => (e as { event: string; thread?: string; error?: string }).event === "thread.renamed" &&
        (e as { thread?: string }).thread === prep2.thread &&
        typeof (e as { error?: string }).error === "string",
    ) as { title?: string; error?: string } | undefined;
    expect(syncEvent?.title).toBe("Server first words");
    expect(syncEvent?.error).toBeTruthy();
    // Auto-title does not run on top of a chat whose pre-send rename failed to sync.
    expect(await bad.req("thread.auto_title", { bot: "buddy", thread: prep2.thread, shop: SHOP_A.id }))
      .toEqual({ thread: prep2.thread, title: "Server first words", generated: false });
    expect(bad.api.to("POST", CHAT_TITLE_PATH)).toHaveLength(0);
  });

  it("does not request auto-title for existing threads with more than 2 messages", async () => {
    const { api, shops, req } = await openedConnected();
    shops.chatTitle = () => "Should Not Run";
    await req("chat.open", { bot: "buddy" });
    await req("chat.send", { bot: "buddy", text: "First exchange" });
    const id = chatId(1);
    await req("chat.send", { bot: "buddy", session: id, text: "Second exchange" });
    expect(await req("thread.auto_title", { bot: "buddy", thread: id, shop: SHOP_A.id }))
      .toEqual({ thread: id, title: "First exchange", generated: false });
    expect(api.to("POST", CHAT_TITLE_PATH)).toHaveLength(0);
  });
});

describe("Store renameThread and automatic titling integration", () => {
  it("preserves thread order/last timestamp on rename and skips auto-title once manually renamed", async () => {
    const autoCalls: string[] = [];
    const listeners = new Set<(ev: BridgeEvent) => void>();
    const bridge = {
      connect: async () => undefined,
      onAny: (fn: (ev: BridgeEvent) => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      onStatus: () => () => undefined,
      request: async (op: string, params: Record<string, unknown> = {}) => {
        if (op === "hello") return { bridge: "mock", version: "1" };
        if (op === "bots.list") return { bots: [{ name: "nam", display_name: "Nam", status: "online", model: "m", provider: "p", reasoning: "", running: false }] };
        if (op === "thread.list") {
          return {
            threads: [
              { thread: "t-old", title: "Old chat", cwd: "", started_at: 1000, last: 1000, running: false, needs: false, message_count: 2 },
              { thread: "t-legacy", title: "Legacy chat", cwd: "", started_at: 1500, last: 1500, running: false, needs: false, message_count: 4 },
              { thread: "t-new", title: "New chat", cwd: "", started_at: 2000, last: 2000, running: false, needs: false, message_count: 2 },
            ],
          };
        }
        if (op === "thread.rename") return { thread: params.thread, title: String(params.title).trim() };
        if (op === "thread.auto_title") {
          autoCalls.push(String(params.thread));
          return { thread: params.thread, title: "Auto Short Name", generated: true };
        }
        return {};
      },
    };
    const store = createStore(bridge as never, { now: () => 5_000_000 });
    await store.actions.init();
    await store.actions.loadThreads("nam");

    const beforeLast = store.getState().threads.nam?.find((r) => r.thread === "t-old")?.last;
    await store.actions.renameThread("nam", "t-old", "Renamed old chat");
    const after = store.getState().threads.nam?.find((r) => r.thread === "t-old");
    expect(after?.title).toBe("Renamed old chat");
    // Renaming an older chat keeps its timestamp so it does not jump into Today.
    expect(after?.last).toBe(beforeLast);

    // turn.end on the manually renamed chat does NOT request auto-title.
    for (const fn of listeners) fn({ event: "turn.end", bot: "nam", session: "t-old", outcome: "done" } as BridgeEvent);
    await vi.runAllTimersAsync();
    expect(autoCalls).toEqual([]);

    // turn.end on a legacy chat with message_count > 2 does NOT request auto-title.
    for (const fn of listeners) fn({ event: "turn.end", bot: "nam", session: "t-legacy", outcome: "done" } as BridgeEvent);
    await vi.runAllTimersAsync();
    expect(autoCalls).toEqual([]);

    // turn.end on a chat not manually renamed requests auto-title once and applies it.
    for (const fn of listeners) fn({ event: "turn.end", bot: "nam", session: "t-new", outcome: "done" } as BridgeEvent);
    await vi.runAllTimersAsync();
    expect(autoCalls).toEqual(["t-new"]);
    expect(store.getState().threads.nam?.find((r) => r.thread === "t-new")?.title).toBe("Auto Short Name");
  });
});
