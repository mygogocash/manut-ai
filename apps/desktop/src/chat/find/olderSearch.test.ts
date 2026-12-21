// On-demand older-page search controller for in-chat Find (UX U03, #1131).
// Covers: finding a match before the first loaded page, bounded batch limit (+1), honest failure & offline recovery
// without dropping existing matches, repeated-cursor loop protection, single-flight deduplication, and stale-response
// invalidation across chat switches, workspace switches, query changes, sign-out, close, and pending afterPage paint
// (CodeRabbit rules 1-6, 8).
import { describe, expect, it, vi } from "vitest";
import {
  FIND_OLDER_PAGE_BATCH,
  makeOlderSearchController,
  type OlderSearchScope,
  type OlderSearchState,
} from "./olderSearch";

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface RigOptions {
  cursors?: (string | undefined)[];
  matchAtPage?: number;
  offline?: boolean;
  failAtPage?: number;
  errorMessage?: string;
}

function makeRig(opts: RigOptions = {}) {
  const cursors: (string | undefined)[] = opts.cursors ?? ["c1", "c2", undefined];
  let cursorIdx = 0;
  let scope: OlderSearchScope = {
    chat: "fold:buddy:t1",
    shop: "shop-a",
    signOutGen: 1,
    query: "deposit",
    caseSensitive: false,
  };
  let offline = opts.offline ?? false;
  let loads = 0;
  const states: OlderSearchState[] = [];
  const signals: AbortSignal[] = [];
  const waiters: ReturnType<typeof deferred>[] = [];
  const afterWaiters: ReturnType<typeof deferred>[] = [];
  let holdLoad = false;
  let holdAfter = false;
  const focusCalls: number[] = [];

  const ctrl = makeOlderSearchController({
    scope: () => ({ ...scope }),
    cursor: () => cursors[cursorIdx],
    isOffline: () => offline,
    loadPage: async (signal) => {
      signals.push(signal);
      loads += 1;
      if (holdLoad) {
        const d = deferred();
        waiters.push(d);
        await d.promise;
      }
      if (opts.failAtPage === loads) {
        throw new Error(opts.errorMessage ?? "Server unavailable");
      }
      if (cursorIdx < cursors.length - 1) cursorIdx += 1;
    },
    afterPage: async () => {
      if (holdAfter) {
        const d = deferred();
        afterWaiters.push(d);
        await d.promise;
      }
    },
    focusNewMatch: () => {
      focusCalls.push(loads);
      return opts.matchAtPage === loads;
    },
    onState: (s) => states.push(s),
    offlineMessage: () => "Offline error",
    fallbackError: () => "Fallback error",
  });

  return {
    ctrl,
    states,
    signals,
    waiters,
    afterWaiters,
    focusCalls,
    loads: () => loads,
    last: () => states[states.length - 1],
    setScope: (patch: Partial<OlderSearchScope>) => {
      scope = { ...scope, ...patch };
    },
    setOffline: (on: boolean) => {
      offline = on;
    },
    setHold: (on: boolean) => {
      holdLoad = on;
    },
    setHoldAfter: (on: boolean) => {
      holdAfter = on;
    },
    setFailAt: (page: number | undefined) => {
      opts.failAtPage = page;
    },
  };
}

describe("olderSearch controller", () => {
  it("loads prior pages until a match is found and keeps incomplete-history status when more pages remain", async () => {
    const r = makeRig({ cursors: ["p3", "p2", "p1", undefined], matchAtPage: 2 });
    const found = await r.ctrl.searchOlder();
    expect(found).toBe(true);
    expect(r.loads()).toBe(2);
    expect(r.focusCalls).toEqual([1, 2]);
    expect(r.last()).toEqual({
      status: "idle",
      loadedPages: 2,
      batchCapped: false,
      error: null,
      searchedAny: true,
    });
  });

  it("announces completion once all older pages are loaded", async () => {
    const r = makeRig({ cursors: ["p2", "p1", undefined], matchAtPage: 99 });
    const found = await r.ctrl.searchOlder();
    expect(found).toBe(false);
    expect(r.loads()).toBe(2);
    expect(r.last()).toEqual({
      status: "complete",
      loadedPages: 2,
      batchCapped: false,
      error: null,
      searchedAny: true,
    });
  });

  it("stops at FIND_OLDER_PAGE_BATCH (limit + 1 pages available) and allows continuing with a second batch", async () => {
    const cursors: (string | undefined)[] = [
      ...Array.from({ length: FIND_OLDER_PAGE_BATCH + 1 }, (_, i) => `c${i + 1}`),
      undefined,
    ];
    const r = makeRig({ cursors, matchAtPage: FIND_OLDER_PAGE_BATCH + 1 });

    const first = await r.ctrl.searchOlder();
    expect(first).toBe(false);
    expect(r.loads()).toBe(FIND_OLDER_PAGE_BATCH);
    expect(r.last()).toEqual({
      status: "idle",
      loadedPages: FIND_OLDER_PAGE_BATCH,
      batchCapped: true,
      error: null,
      searchedAny: true,
    });

    const second = await r.ctrl.searchOlder();
    expect(second).toBe(true);
    expect(r.loads()).toBe(FIND_OLDER_PAGE_BATCH + 1);
    expect(r.last()).toEqual({
      status: "complete",
      loadedPages: 1,
      batchCapped: false,
      error: null,
      searchedAny: true,
    });
  });

  it("recovers cleanly after a failed page read and succeeds on retry", async () => {
    const r = makeRig({ cursors: ["p2", "p1", undefined], failAtPage: 1, matchAtPage: 2, errorMessage: "Gateway timeout" });
    const first = await r.ctrl.searchOlder();
    expect(first).toBe(false);
    expect(r.last()).toEqual({
      status: "error",
      loadedPages: 0,
      batchCapped: false,
      error: "Gateway timeout",
      searchedAny: false,
    });

    const retry = await r.ctrl.searchOlder();
    expect(retry).toBe(true);
    expect(r.loads()).toBe(2);
    expect(r.last()).toEqual({
      status: "idle",
      loadedPages: 1,
      batchCapped: false,
      error: null,
      searchedAny: true,
    });
  });

  it("reports an honest offline error without calling loadPage", async () => {
    const r = makeRig({ offline: true });
    const found = await r.ctrl.searchOlder();
    expect(found).toBe(false);
    expect(r.loads()).toBe(0);
    expect(r.last()).toEqual({
      status: "error",
      loadedPages: 0,
      batchCapped: false,
      error: "Offline error",
      searchedAny: false,
    });
  });

  it("ignores a second trigger while a load is already in flight (single-flight)", async () => {
    const r = makeRig({ cursors: ["p2", undefined], matchAtPage: 1 });
    r.setHold(true);
    const p1 = r.ctrl.searchOlder();
    const p2 = r.ctrl.searchOlder();
    expect(await p2).toBe(false);
    expect(r.loads()).toBe(1);
    r.waiters[0]!.resolve();
    expect(await p1).toBe(true);
  });

  it("stops cleanly if a broken runtime returns the exact same cursor twice", async () => {
    const r = makeRig({ cursors: ["stuck", "stuck", "stuck"], matchAtPage: 99 });
    const found = await r.ctrl.searchOlder();
    expect(found).toBe(false);
    expect(r.loads()).toBe(1);
    expect(r.last()).toEqual({
      status: "idle",
      loadedPages: 1,
      batchCapped: false,
      error: null,
      searchedAny: true,
    });
  });

  it("drops a late response or late error when switching chats mid-search", async () => {
    const r = makeRig({ cursors: ["p2", undefined], matchAtPage: 1 });
    r.setHold(true);
    const pending = r.ctrl.searchOlder();
    expect(r.last()?.status).toBe("loading");

    r.setScope({ chat: "fold:buddy:t2" });
    r.ctrl.invalidate(true);
    expect(r.signals[0]!.aborted).toBe(true);
    const countAfterSwitch = r.states.length;

    r.waiters[0]!.reject(new Error("Stale failure"));
    expect(await pending).toBe(false);
    expect(r.states.length).toBe(countAfterSwitch);
    expect(r.last()?.error).toBeNull();
    expect(r.focusCalls).toEqual([]);
  });

  it("never calls focusNewMatch when the query or scope changes while afterPage is pending", async () => {
    const r = makeRig({ cursors: ["p2", undefined], matchAtPage: 1 });
    r.setHoldAfter(true);
    const pending = r.ctrl.searchOlder();
    // Wait a microtask for loadPage to complete and enter afterPage.
    await Promise.resolve();
    expect(r.afterWaiters).toHaveLength(1);

    // Query changes while waiting for paint commit.
    r.setScope({ query: "refund" });
    r.ctrl.invalidate();
    const countAfterInvalidate = r.states.length;

    r.afterWaiters[0]!.resolve();
    expect(await pending).toBe(false);
    expect(r.focusCalls).toEqual([]);
    expect(r.states.length).toBe(countAfterInvalidate);
  });

  it("drops a late response when switching workspaces or signing out mid-search", async () => {
    const r = makeRig({ cursors: ["p3", "p2", undefined], matchAtPage: 1 });
    r.setHold(true);
    const pending = r.ctrl.searchOlder();

    r.setScope({ shop: "shop-b" });
    const countBeforeResolve = r.states.length;
    r.waiters[0]!.resolve();
    expect(await pending).toBe(false);
    expect(r.states.length).toBe(countBeforeResolve);

    r.ctrl.invalidate(true);
    const pending2 = r.ctrl.searchOlder();
    r.setScope({ signOutGen: 2 });
    const countBeforeResolve2 = r.states.length;
    r.waiters[1]!.resolve();
    expect(await pending2).toBe(false);
    expect(r.states.length).toBe(countBeforeResolve2);
  });

  it("drops a late completion after the query changes or the controller is disposed", async () => {
    const onState = vi.fn();
    const focusNewMatch = vi.fn(() => true);
    let query = "first";
    const d = deferred();
    const ctrl = makeOlderSearchController({
      scope: () => ({ chat: "fold:buddy:t1", shop: "shop-a", signOutGen: 1, query, caseSensitive: false }),
      cursor: () => "c1",
      isOffline: () => false,
      loadPage: () => d.promise,
      afterPage: async () => undefined,
      focusNewMatch,
      onState,
      offlineMessage: () => "Offline",
      fallbackError: () => "Failed",
    });

    const p = ctrl.searchOlder();
    query = "second";
    ctrl.invalidate();
    const callsAfterInvalidate = onState.mock.calls.length;
    d.resolve();
    expect(await p).toBe(false);
    expect(focusNewMatch).not.toHaveBeenCalled();
    expect(onState).toHaveBeenCalledTimes(callsAfterInvalidate);

    ctrl.dispose();
    expect(await ctrl.searchOlder()).toBe(false);
    expect(onState).toHaveBeenCalledTimes(callsAfterInvalidate);
  });
});
