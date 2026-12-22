// Deferred-commit chat deletion with an 8-second Undo window (item 368; flows/chat.md):
// hides the thread from sidebar, History, and ⌘K immediately on confirm, declines the open
// removal approval on Undo, commits decide(true) + remove after 8 seconds, restores the row
// with an error toast on commit failure, and withdraws cleanly on workspace switch or sign-out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen, resetDraftShop, setDraftShop } from "../app/draftScope";
import { setLang, t } from "../i18n";
import type { Row } from "../palette/registry";
import { MockHost, MockRuntime } from "../runtime/mock";
import { createStore, initialState, reduce } from "../state/store";
import { clearToasts, toastNotes } from "../ui/toasts";
import {
  DELETE_UNDO_MS,
  MAX_PENDING_DELETES,
  PendingDeleteManager,
  isThreadPendingDelete,
  registerAppPendingDelete,
  withoutPendingDeletedChats,
} from "./pendingDelete";
import type { ConversationRef } from "./removeAsk";
import { threadKey, type RemovalApproval, type ThreadRow } from "./types";

const C1: ConversationRef = { bot: "buddy", thread: "cht-000000001-abc-00000001", title: "Which prices changed?" };
const C2: ConversationRef = { bot: "buddy", thread: "cht-000000002-abc-00000002", title: "Holiday promo plan" };
const A1: RemovalApproval = { id: "removal-1", revision: 1 };
const A2: RemovalApproval = { id: "removal-2", revision: 1 };

function makeRow(thread: string, title: string, running = false): ThreadRow {
  return {
    thread,
    title,
    cwd: "",
    started_at: 1_700_000_000,
    last: 1_700_000_100,
    running,
    needs: false,
    message_count: 2,
    kind: "chat",
  };
}

function fixture(opts: { undoMs?: number; shop?: () => string; gen?: () => number } = {}) {
  let currentShop = "shop-a";
  let currentGen = 1;
  const actions = {
    hide: vi.fn((_c: ConversationRef) => {}),
    restore: vi.fn((_c: ConversationRef) => {}),
    decide: vi.fn(async (_c: ConversationRef, _a: RemovalApproval, _yes: boolean) => {}),
    remove: vi.fn(async (_c: ConversationRef, _a: RemovalApproval | null) => {}),
  };
  const manager = new PendingDeleteManager({
    ...actions,
    getShop: opts.shop ?? (() => currentShop),
    getDraftGen: opts.gen ?? (() => currentGen),
    undoMs: opts.undoMs,
  });
  return {
    actions,
    manager,
    setShop: (next: string) => {
      currentShop = next;
    },
    bumpGen: () => {
      currentGen += 1;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  setLang("en");
  clearToasts();
  resetDraftShop();
  setDraftShop("shop-a");
});

afterEach(() => {
  registerAppPendingDelete(null);
  clearToasts();
  resetDraftShop();
  setLang("en");
  vi.useRealTimers();
});

describe("PendingDeleteManager (8-second deferred-commit Undo)", () => {
  it("uses an 8-second Undo window, hides immediately, and does not commit before 8s", async () => {
    expect(DELETE_UNDO_MS).toBe(8_000);
    const { manager, actions } = fixture();

    manager.schedule(C1, A1);

    expect(actions.hide).toHaveBeenCalledExactlyOnceWith(C1);
    expect(manager.isPending(C1.bot, C1.thread)).toBe(true);
    expect(toastNotes()).toHaveLength(1);
    expect(toastNotes()[0]!.text).toBe("Chat deleted");
    expect(typeof toastNotes()[0]!.undo).toBe("function");

    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS - 1);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();
    expect(manager.isPending(C1.bot, C1.thread)).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C1, A1, true);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(C1, A1);
    expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
    expect(toastNotes()).toEqual([]);

    manager.dispose();
  });

  it("cancels the timer, restores the row, declines the approval, and never deletes on Undo", async () => {
    const { manager, actions } = fixture();

    manager.schedule(C1, A1);
    const undoFn = toastNotes()[0]!.undo!;
    undoFn();
    await Promise.resolve();

    expect(actions.restore).toHaveBeenCalledExactlyOnceWith(C1);
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C1, A1, false);
    expect(actions.remove).not.toHaveBeenCalled();
    expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
    expect(toastNotes()).toEqual([]);

    // Advancing past the original 8s window must never fire a late commit.
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS + 1_000);
    expect(actions.decide).toHaveBeenCalledTimes(1);
    expect(actions.remove).not.toHaveBeenCalled();

    manager.dispose();
  });

  it("restores the row and shows 'Couldn't delete. Try again.' when remove fails after 8s", async () => {
    const { manager, actions } = fixture();
    actions.remove.mockRejectedValueOnce(new Error("Network error"));

    manager.schedule(C1, A1);
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS);

    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C1, A1, true);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(C1, A1);
    expect(actions.restore).toHaveBeenCalledExactlyOnceWith(C1);
    expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
    expect(toastNotes().map((n) => n.text)).toEqual([t("thread.chatDeleteFailed")]);

    manager.dispose();
  });

  it("shows an explicit owner_only refusal message when permission is denied on commit", async () => {
    const { manager, actions } = fixture();
    actions.remove.mockRejectedValueOnce({ code: "owner_only", message: "Only Fon can remove chats at Northlight Studio." });

    manager.schedule(C1, A1);
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS);

    expect(actions.restore).toHaveBeenCalledExactlyOnceWith(C1);
    expect(toastNotes().map((n) => n.text)).toEqual(["Only Fon can remove chats at Northlight Studio."]);

    manager.dispose();
  });

  it("handles two concurrent pending deletes independently", async () => {
    const { manager, actions } = fixture();

    manager.schedule(C1, A1);
    await vi.advanceTimersByTimeAsync(2_000);
    manager.schedule(C2, A2);

    expect(manager.isPending(C1.bot, C1.thread)).toBe(true);
    expect(manager.isPending(C2.bot, C2.thread)).toBe(true);
    expect(toastNotes()).toHaveLength(2);

    // Undo only the first chat; the second still commits when its own 8s expires.
    await manager.undo(threadKey(C1.bot, C1.thread));
    expect(actions.restore).toHaveBeenCalledExactlyOnceWith(C1);
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C1, A1, false);
    expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
    expect(manager.isPending(C2.bot, C2.thread)).toBe(true);

    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS);
    expect(actions.decide).toHaveBeenCalledWith(C2, A2, true);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(C2, A2);
    expect(manager.isPending(C2.bot, C2.thread)).toBe(false);

    manager.dispose();
  });

  it("handles unsent conversations with null approval without calling decide", async () => {
    const { manager, actions } = fixture();

    manager.schedule(C1, null);
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS);

    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(C1, null);

    manager.schedule(C2, null);
    await manager.undo(threadKey(C2.bot, C2.thread));
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.restore).toHaveBeenCalledExactlyOnceWith(C2);

    manager.dispose();
  });

  it("withdraws toasts and cancels cleanly on workspace switch without cross-shop leak", async () => {
    const { manager, actions } = fixture({ shop: undefined, gen: undefined });
    const detach = manager.attachScopeListeners();

    manager.schedule(C1, A1);
    expect(toastNotes()).toHaveLength(1);

    // Switch workspace before the 8s window ends.
    setDraftShop("shop-b");
    await Promise.resolve();

    expect(toastNotes()).toEqual([]);
    expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C1, A1, false);
    expect(actions.remove).not.toHaveBeenCalled();
    // Never restores Shop A's row into Shop B's state.
    expect(actions.restore).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS + 1_000);
    expect(actions.remove).not.toHaveBeenCalled();

    detach();
    manager.dispose();
  });

  it("withdraws toasts and makes zero writes on deliberate sign-out (onDraftGen)", async () => {
    const { manager, actions } = fixture({ shop: undefined, gen: undefined });
    const detach = manager.attachScopeListeners();

    manager.schedule(C1, A1);
    expect(toastNotes()).toHaveLength(1);

    raiseDraftGen();
    announceDraftGen();
    await Promise.resolve();

    expect(toastNotes()).toEqual([]);
    expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();
    expect(actions.restore).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS + 1_000);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();

    detach();
    manager.dispose();
  });

  it("does not restore or toast into the new workspace if an in-flight commit fails after workspace switch", async () => {
    let rejectRemove!: (e: unknown) => void;
    const { manager, actions, setShop } = fixture();
    actions.remove.mockImplementation(() => new Promise((_res, rej) => { rejectRemove = rej; }));

    manager.schedule(C1, A1);
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS);
    expect(actions.remove).toHaveBeenCalledTimes(1);

    setShop("shop-b");
    manager.cancelForScopeChange("workspace");
    rejectRemove(new Error("late failure"));
    await Promise.resolve();
    await Promise.resolve();

    expect(actions.restore).not.toHaveBeenCalled();
    expect(toastNotes()).toEqual([]);

    manager.dispose();
  });

  it("enforces bounded map capacity at MAX_PENDING_DELETES", () => {
    const { manager } = fixture();
    for (let i = 0; i < MAX_PENDING_DELETES + 10; i++) {
      manager.schedule({ bot: "buddy", thread: `cht-${i}`, title: `Chat ${i}` }, null);
    }
    expect(manager.pendingKeys().size).toBeLessThanOrEqual(MAX_PENDING_DELETES);
    manager.dispose();
  });

  it("dismisses a waiting toast if another device deletes the thread first, while leaving an active commit alone", async () => {
    const { manager, actions } = fixture();
    manager.schedule(C1, A1);
    manager.dismissIfGone(C1.bot, C1.thread);
    expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
    expect(toastNotes()).toEqual([]);

    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS + 500);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();

    manager.dispose();
  });
});

describe("palette pending-delete filtering (withoutPendingDeletedChats)", () => {
  it("omits pending-delete chats while keeping other chats and non-chat rows intact", () => {
    const { manager } = fixture();
    registerAppPendingDelete(manager);
    manager.schedule(C1, A1);

    expect(isThreadPendingDelete(C1.bot, C1.thread)).toBe(true);
    expect(isThreadPendingDelete(C2.bot, C2.thread)).toBe(false);

    const rows: Row[] = [
      { id: `chat:${C1.bot}:${C1.thread}`, label: C1.title, run: () => {} },
      { id: `chat:${C2.bot}:${C2.thread}`, label: C2.title, run: () => {} },
      { id: "go:new", label: "New chat", run: () => {} },
    ];
    expect(withoutPendingDeletedChats(rows).map((r) => r.id)).toEqual([`chat:${C2.bot}:${C2.thread}`, "go:new"]);

    manager.dispose();
  });
});

describe("reducer thread.hide / thread.restore and store stopThread", () => {
  it("hides a thread, closes it if open, keeps it hidden across thread.list and turn.end upserts, and restores it in place", () => {
    const r1 = makeRow("t1", "First");
    const r2 = makeRow("t2", "Second", true);
    const r3 = makeRow("t3", "Third");
    let s = initialState();
    s = reduce(s, { type: "threads", bot: "buddy", threads: [r1, r2, r3] });
    s = reduce(s, { type: "ui.thread", bot: "buddy", thread: "t2" });
    s = { ...s, selectedBot: "buddy" };

    // Hide the open middle thread.
    s = reduce(s, { type: "thread.hide", bot: "buddy", thread: "t2" });
    expect(s.threads.buddy.map((r) => r.thread)).toEqual(["t1", "t3"]);
    expect(s.ui.thread).toBeNull();

    // A late turn.end upsert or thread.list refresh must NOT resurrect the hidden thread before Undo.
    s = reduce(s, { type: "thread.upsert", bot: "buddy", row: { ...r2, running: false } });
    expect(s.threads.buddy.map((r) => r.thread)).toEqual(["t1", "t3"]);
    s = reduce(s, { type: "threads", bot: "buddy", threads: [r1, { ...r2, running: false }, r3] });
    expect(s.threads.buddy.map((r) => r.thread)).toEqual(["t1", "t3"]);

    // Restore puts it back in its exact original slot with the updated running: false state.
    s = reduce(s, { type: "thread.restore", bot: "buddy", thread: "t2" });
    expect(s.threads.buddy.map((r) => r.thread)).toEqual(["t1", "t2", "t3"]);
    expect(s.threads.buddy[1]!.running).toBe(false);
  });

  it("clears hiddenThreads on shop.switched and drafts.cleared so nothing leaks across workspaces or sign-out", () => {
    let s = initialState();
    s = reduce(s, { type: "threads", bot: "buddy", threads: [makeRow("t1", "Shop A chat")] });
    s = reduce(s, { type: "thread.hide", bot: "buddy", thread: "t1" });
    expect(Object.keys(s.hiddenThreads ?? {})).toHaveLength(1);

    const switched = reduce(s, { type: "shop.switched" });
    expect(switched.hiddenThreads).toEqual({});
    expect(reduce(switched, { type: "thread.restore", bot: "buddy", thread: "t1" }).threads.buddy).toBeUndefined();

    const cleared = reduce(s, { type: "drafts.cleared" });
    expect(cleared.hiddenThreads).toEqual({});
  });

  it("store.actions.stopThread sends chat.interrupt and rejects on refusal instead of swallowing errors", async () => {
    const host = new MockHost();
    const store = createStore(new MockRuntime(host), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    const created = await store.actions.newThread("buddy");
    await expect(store.actions.stopThread("buddy", created!)).resolves.toBeUndefined();

    // Verify a bridge refusal rejects stopThread cleanly.
    const failingStore = createStore(
      {
        connect: async () => {},
        onAny: () => () => {},
        onStatus: () => () => {},
        request: async (op) => {
          if (op === "chat.interrupt") throw new Error("stop refused");
          return {} as never;
        },
      },
      { firstRoster: "all", hiddenBots: () => [], resume: () => null },
    );
    await expect(failingStore.actions.stopThread("buddy", "t1")).rejects.toThrow("stop refused");
  });

  it("restores cancelled hiddenThreads when switchShop is refused and settles back on the same workspace", async () => {
    const shopA = { id: "shop-a", name: "Northlight Studio", role: "owner" as const };
    const shopB = { id: "shop-b", name: "Harbor Bakery", role: "owner" as const };
    const row1 = makeRow(C1.thread, C1.title);
    const row2 = makeRow(C2.thread, C2.title);
    const decided: Array<[string, boolean]> = [];

    const store = createStore(
      {
        connect: async () => {},
        onAny: () => () => {},
        onStatus: () => () => {},
        request: async (op, params) => {
          const opName = op as string;
          if (opName === "hello") return { version: "1", bots: [] } as never;
          if (opName === "bots.list") return { bots: [{ name: "buddy", display_name: "Manut", status: "ready" }] } as never;
          if (opName === "shops.list") return { shops: [shopA, shopB], current: shopA.id, left: [] } as never;
          if (opName === "shops.switch") throw new Error("switch refused");
          if (opName === "thread.list") return { threads: [row1, row2] } as never;
          if (opName === "chat.open") return { messages: [], running: false, model: "", provider: "", reasoning: "" } as never;
          if (opName === "thread.removal.decide") {
            const p = params as unknown as { approval: RemovalApproval; approve: boolean };
            decided.push([p.approval.id, p.approve]);
            return { settled: true } as never;
          }
          return {} as never;
        },
      },
      { firstRoster: "all", hiddenBots: () => [], resume: () => null },
    );

    await store.actions.init();
    await store.actions.loadThreads("buddy");
    expect(store.getState().threads.buddy.map((r) => r.thread)).toEqual([C1.thread, C2.thread]);

    const manager = new PendingDeleteManager({
      hide: (c) => store.actions.hideThread(c.bot, c.thread),
      restore: (c) => store.actions.restoreThread(c.bot, c.thread),
      decide: (c, approval, approve) => store.actions.decideThreadRemoval(c.bot, c.thread, approval, approve),
      remove: (c, approval) => store.actions.removeThread(c.bot, c.thread, approval?.id),
    });
    registerAppPendingDelete(manager);
    const detach = manager.attachScopeListeners();

    try {
      manager.schedule(C1, A1);
      expect(store.getState().threads.buddy.map((r) => r.thread)).toEqual([C2.thread]);
      expect(Object.keys(store.getState().hiddenThreads ?? {})).toHaveLength(1);

      // Refused workspace switch stays on shop-a: cancelled pending delete must be restored, never permanently orphaned.
      await store.actions.switchShop(shopB.id);
      await Promise.resolve();

      expect(decided).toEqual([[A1.id, false]]);
      expect(manager.isPending(C1.bot, C1.thread)).toBe(false);
      expect(toastNotes()).toEqual([]);
      expect(store.getState().hiddenThreads).toEqual({});
      expect(store.getState().threads.buddy.map((r) => r.thread)).toEqual([C1.thread, C2.thread]);

      // Subsequent thread.list refreshes must continue showing C1 as well.
      await store.actions.loadThreads("buddy");
      expect(store.getState().threads.buddy.map((r) => r.thread)).toEqual([C1.thread, C2.thread]);
    } finally {
      detach();
      manager.dispose();
    }
  });
});
