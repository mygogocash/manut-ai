// Store tests for Needs you's Try again (`rereadAsks`, item 362) and workspace-switch safety on `loadChat` / `peekAsks`:
// re-reading a failed team list, re-reading only failed or unread online member chats (including empty-string errors),
// skipping offline members, peeking unlisted profiles, and dropping late chat reads after a workspace switch.
import { describe, expect, it, vi } from "vitest";
import type { BridgeStatus } from "../lib/bridge";
import type { Bot, BotStatus, BridgeEvent, ChatOpenResult } from "../lib/protocol";
import { asksRead } from "../pages/needsStates";
import { createStore, selectAsks, type BridgeLike } from "./store";

type Call = { op: string; params: Record<string, unknown> };

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const makeBot = (name: string, status: BotStatus = "online", is_default = false): Bot => ({
  name,
  display_name: name[0]!.toUpperCase() + name.slice(1),
  is_default,
  model: "m",
  provider: "p",
  description: "",
  status,
  running: false,
});

function fixture(opts: {
  bots?: Bot[];
  refuseSwitch?: boolean;
  failBotsList?: boolean;
  failChat?: Record<string, string | Error>;
  holdChat?: Record<string, Deferred<ChatOpenResult>>;
  shops?: { id: string; name: string }[];
  currentShop?: string;
} = {}) {
  let event!: (e: BridgeEvent) => void;
  let status!: (s: BridgeStatus) => void;
  let bots = opts.bots ?? [makeBot("nam", "online", true), makeBot("mali", "online"), makeBot("pim", "offline"), makeBot("unlisted", "offline")];
  let failBotsList = opts.failBotsList ?? false;
  const failChat: Record<string, string | Error> = { ...opts.failChat };
  const holdChat: Record<string, Deferred<ChatOpenResult>> = { ...opts.holdChat };
  let currentShop = opts.currentShop ?? "shop-a";
  const shops = opts.shops ?? [
    { id: "shop-a", name: "Shop A" },
    { id: "shop-b", name: "Shop B" },
  ];
  const calls: Call[] = [];

  const bridge: BridgeLike = {
    connect: async () => {
      status("open");
    },
    onAny: (h) => {
      event = h;
      return () => {};
    },
    onStatus: (h) => {
      status = h;
      return () => {};
    },
    request: (async (op: string, params: Record<string, unknown> = {}) => {
      calls.push({ op, params });
      if (op === "hello") return { bridge: "mock", version: "test", hermes: { home: "/scratch" } };
      if (op === "shops.list") return { shops, current: currentShop, mode: "connected" };
      if (op === "shops.switch") {
        if (opts.refuseSwitch) throw new Error("switch refused");
        currentShop = String(params.shop);
        return { ok: true };
      }
      if (op === "bots.list") {
        if (failBotsList) throw new Error("team unreachable");
        return { bots };
      }
      if (op === "chat.open") {
        const bot = String(params.bot);
        if (holdChat[bot]) return holdChat[bot]!.promise;
        if (bot in failChat) {
          const err = failChat[bot]!;
          throw typeof err === "string" ? new Error(err) : err;
        }
        return { session_id: `s-${bot}`, messages: [], running: false, model: "m", provider: "p", reasoning: "high" };
      }
      if (op === "elsewhere.list") return { sessions: [] };
      if (op === "routines.list") return { routines: [] };
      if (op === "automations.list") return { automations: [] };
      if (op === "threads.list") return { threads: [] };
      if (op === "models.options") return { providers: [], current: { model: "m", provider: "p", reasoning: "high" }, reasoning_levels: [] };
      return {};
    }) as BridgeLike["request"],
  };

  const onWatchMissed = vi.fn();
  const store = createStore(bridge, { onWatchMissed, watchSeen: { get: () => 0, set: () => {} }, firstRoster: "all", hiddenBots: () => [], resume: () => null });
  return {
    store,
    calls,
    onWatchMissed,
    emit: (e: BridgeEvent) => event(e),
    setFailBotsList: (v: boolean) => {
      failBotsList = v;
    },
    setBots: (next: Bot[]) => {
      bots = next;
    },
    failChat,
    holdChat,
  };
}

describe("store.actions.rereadAsks", () => {
  it("re-reads bots.list after a failed start, then opens only online listed members", async () => {
    const f = fixture({
      bots: [makeBot("nam", "online", true), makeBot("mali", "online"), makeBot("pim", "offline")],
      failBotsList: true,
    });
    await f.store.actions.init();
    await f.store.resumed;
    expect(f.store.getState().botsRead).toBe("failed");
    expect(asksRead(f.store.getState(), true)).toBe("failed");

    // A retry while bots.list still fails returns false and opens no chat.
    f.calls.length = 0;
    expect(await f.store.actions.rereadAsks()).toBe(false);
    expect(f.store.getState().botsRead).toBe("failed");
    expect(f.calls.filter((c) => c.op === "chat.open")).toEqual([]);

    // Once bots.list succeeds, rereadAsks lists the team, reads online listed members, and skips offline ones.
    f.setFailBotsList(false);
    f.calls.length = 0;
    expect(await f.store.actions.rereadAsks()).toBe(true);
    expect(f.store.getState().botsRead).toBe("read");
    expect(asksRead(f.store.getState(), true)).toBe("ready");
    const opens = f.calls.filter((c) => c.op === "chat.open");
    expect(opens.map((c) => [c.params.bot, c.params.existing_only ?? false])).toEqual([
      ["nam", false],
      ["mali", false],
    ]);
    // pim is offline so its chat was not opened
    expect(opens.some((c) => c.params.bot === "pim")).toBe(false);
  });

  it("re-reads only failed or unread online member chats (including empty-string openError) and peeks unread unlisted bots", async () => {
    const f = fixture({
      bots: [makeBot("nam", "online", true), makeBot("mali", "online"), makeBot("khao", "online"), makeBot("pim", "offline"), makeBot("extra", "offline")],
      failChat: { mali: "connection lost", khao: "" },
    });
    await f.store.actions.init();
    await f.store.resumed;
    // Remove extra from the roster so it is an unlisted profile with no loaded chat.
    f.store.actions.listBot("extra", false);
    expect(f.store.getState().botsRead).toBe("read");
    expect(f.store.getState().chats.mali?.openError).toBe("connection lost");
    expect(f.store.getState().chats.khao?.openError).toBe("");
    expect(asksRead(f.store.getState(), true)).toBe("failed");

    delete f.failChat.mali;
    delete f.failChat.khao;
    f.calls.length = 0;
    expect(await f.store.actions.rereadAsks()).toBe(true);
    // bots.list was already read, nam was already cleanly loaded, pim is offline.
    expect(f.calls.some((c) => c.op === "bots.list")).toBe(false);
    const opens = f.calls.filter((c) => c.op === "chat.open");
    expect(opens.map((c) => [c.params.bot, c.params.existing_only ?? false])).toEqual([
      ["mali", false],
      ["khao", false],
      ["extra", true],
    ]);
    expect(f.store.getState().chats.mali?.openError).toBeNull();
    expect(f.store.getState().chats.khao?.openError).toBeNull();
    expect(asksRead(f.store.getState(), true)).toBe("ready");
  });

  it.each(["success", "failure"])("keeps a pending start read's %s when the runtime refuses a switch", async (outcome) => {
    const held = deferred<ChatOpenResult>();
    const f = fixture({ refuseSwitch: true, holdChat: { mali: held } });
    const start = f.store.actions.init();
    await vi.waitFor(() => {
      expect(f.calls.some((c) => c.op === "chat.open" && c.params.bot === "mali")).toBe(true);
      expect(f.store.getState().shops.current).toBe("shop-a");
    });
    await f.store.actions.switchShop("shop-b");
    expect(f.calls.some((c) => c.op === "shops.switch")).toBe(true);
    expect(f.store.getState().shops.current).toBe("shop-a");
    if (outcome === "success") held.resolve({ session_id: "original", messages: [], running: false, model: "m", provider: "p", reasoning: "high" });
    else held.reject(new Error("read failed"));
    await start;
    const state = f.store.getState();
    if (outcome === "success") expect(state.chats.mali).toMatchObject({ loaded: true, sessionId: "original" });
    else expect(state.chats.mali?.openError).toBe("read failed");
    expect(asksRead(state, true)).toBe(outcome === "success" ? "ready" : "failed");
  });

  it.each([false, true])("counts missed watch rows from a held peek only if still shown (switch refused: %s)", async (refuseSwitch) => {
    const f = fixture({ refuseSwitch });
    await f.store.actions.init();
    f.store.actions.listBot("unlisted", false);
    const held = deferred<ChatOpenResult>();
    f.holdChat.unlisted = held;
    f.calls.length = 0;
    const retry = f.store.actions.rereadAsks();
    expect(f.calls).toContainEqual({ op: "chat.open", params: { bot: "unlisted", existing_only: true } });
    delete f.holdChat.unlisted;
    await f.store.actions.switchShop("shop-b");
    expect(f.store.getState().shops.current).toBe(refuseSwitch ? "shop-a" : "shop-b");
    held.resolve({
      session_id: "old", running: false, model: "m", provider: "p", reasoning: "high",
      messages: [{ id: "w", role: "assistant", text: "update", ts: 2, watch: { name: "deploys", ts: 2 } }],
    });
    await retry;
    expect(f.store.getState().unread.unlisted ?? 0).toBe(refuseSwitch ? 1 : 0);
    expect(f.onWatchMissed).toHaveBeenCalledTimes(refuseSwitch ? 1 : 0);
  });

  it("drops a late chat.open answer or error from an earlier workspace after a workspace switch", async () => {
    const f = fixture({
      bots: [makeBot("nam", "online", true), makeBot("mali", "online")],
      failChat: { mali: "connection lost" },
    });
    await f.store.actions.init();
    await f.store.resumed;
    expect(f.store.getState().shops.current).toBe("shop-a");
    expect(asksRead(f.store.getState(), true)).toBe("failed");

    // Start a retry in shop-a whose chat.open for mali stays pending.
    const pendingMali = deferred<ChatOpenResult>();
    f.holdChat.mali = pendingMali;
    const retry = f.store.actions.rereadAsks();

    // Switch to shop-b while shop-a's retry is still in flight; clear holdChat so shop-b's own reads resolve cleanly.
    delete f.holdChat.mali;
    delete f.failChat.mali;
    await f.store.actions.switchShop("shop-b");
    expect(f.store.getState().shops.current).toBe("shop-b");
    expect(asksRead(f.store.getState(), true)).toBe("ready");

    // Now shop-a's slow chat.open fails: it must neither mark shop-b's mali as failed nor return true.
    pendingMali.reject(new Error("old workspace error"));
    expect(await retry).toBe(false);
    expect(f.store.getState().chats.mali?.openError ?? null).toBeNull();
    expect(asksRead(f.store.getState(), true)).toBe("ready");
    expect(selectAsks(f.store.getState())).toEqual([]);
  });

  it("also drops a late resolved chat.open from an earlier workspace so old messages never land in the new workspace", async () => {
    const f = fixture({
      bots: [makeBot("nam", "online", true), makeBot("mali", "online")],
      failChat: { mali: "connection lost" },
    });
    await f.store.actions.init();
    await f.store.resumed;

    const pendingMali = deferred<ChatOpenResult>();
    f.holdChat.mali = pendingMali;
    const retry = f.store.actions.rereadAsks();

    delete f.holdChat.mali;
    delete f.failChat.mali;
    await f.store.actions.switchShop("shop-b");
    const sessionBefore = f.store.getState().chats.mali?.sessionId;

    pendingMali.resolve({ session_id: "stale-shop-a-session", messages: [], running: false, model: "m", provider: "p", reasoning: "high" });
    expect(await retry).toBe(false);
    expect(f.store.getState().chats.mali?.sessionId).toBe(sessionBefore);
    expect(f.store.getState().chats.mali?.sessionId).not.toBe("stale-shop-a-session");
  });
});
