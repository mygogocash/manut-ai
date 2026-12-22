// The confirmation's only yes is its destructive press. An early Cancel waits for the ask and records a no.
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { RemoveAsk, type ConversationRef } from "./removeAsk";
afterEach(() => setLang("en"));
const C: ConversationRef = { bot: "buddy", thread: "cht-000000001-abc-00000001", title: "Which prices changed?" };
const A = { id: "approval-1", revision: 1 };
function fixture() {
  const actions = { open: vi.fn(async (_c: ConversationRef) => A as typeof A | null),
    decide: vi.fn(async (_c: ConversationRef, _a: typeof A, _yes: boolean) => {}),
    remove: vi.fn(async (_c: ConversationRef, _a: typeof A | null) => {}) };
  return { actions, q: new RemoveAsk(actions) };
}
describe("the removal approval confirmation", () => {
  it("opens exactly the displayed conversation's ask and never sends yes before its press", async () => {
    const { q, actions } = fixture();
    q.ask(C);
    q.ask({ ...C, thread: "other" });
    await Promise.resolve();
    expect(actions.open).toHaveBeenCalledExactlyOnceWith(C);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();
    await q.confirm();
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C, A, true);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(C, A);
    expect(q.get().asked).toBeNull();
  });
  it.each(["Cancel", "Escape", "outside"])("%s settles a no and deletes nothing", async () => {
    const { q, actions } = fixture();
    q.ask(C);
    await q.cancel();
    await q.confirm();
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C, A, false);
    expect(actions.remove).not.toHaveBeenCalled();
    expect(q.get().asked).toBeNull();
  });
  it("waits for an in-flight open before an early Cancel, with no orphan pending ask", async () => {
    const { q, actions } = fixture();
    let done!: (a: typeof A) => void;
    actions.open.mockImplementation(() => new Promise(resolve => { done = resolve; }));
    q.ask(C);
    const cancel = q.cancel();
    expect(actions.decide).not.toHaveBeenCalled();
    done(A);
    await cancel;
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C, A, false);
    expect(actions.remove).not.toHaveBeenCalled();
  });
  it("ignores repeated confirms and Cancel while the yes is in flight", async () => {
    const { q, actions } = fixture();
    let done!: () => void;
    actions.decide.mockImplementation(() => new Promise(resolve => { done = resolve; }));
    q.ask(C);
    const first = q.confirm();
    await Promise.resolve();
    await q.confirm();
    await q.cancel();
    expect(actions.decide).toHaveBeenCalledTimes(1);
    expect(actions.remove).not.toHaveBeenCalled();
    done();
    await first;
    expect(actions.remove).toHaveBeenCalledTimes(1);
  });
  it("a refusal to settle leaves the row and question, with the runtime's words", async () => {
    const { q, actions } = fixture();
    actions.decide.mockRejectedValue({ code: "approval_expired", message: "Cancel and choose Remove again." });
    q.ask(C);
    await q.confirm();
    expect(actions.remove).not.toHaveBeenCalled();
    expect(q.get()).toEqual({ asked: C, busy: false, error: "Cancel and choose Remove again." });
  });
  it("a consume refusal keeps the question; a second press reuses the same yes, never opens another", async () => {
    const { q, actions } = fixture();
    actions.remove.mockRejectedValue(new Error("No answer."));
    q.ask(C);
    await q.confirm();
    await q.confirm();
    expect(actions.open).toHaveBeenCalledTimes(1);
    expect(actions.decide).toHaveBeenCalledTimes(1);
    expect(actions.remove).toHaveBeenCalledTimes(2);
    expect(q.get().error).toBe("No answer.");
    await q.cancel();
    expect(q.get().asked).toBeNull();
  });
  it.each(["approval_expired", "already_decided", "approval_not_found", "superseded", "approval_mismatch", "approval_owner_mismatch", "signed_out", "not_found", "removed", "unlinked", "owner_only", "no_shop"])("Cancel closes a terminal %s with no pending ask left", async code => {
    const { q, actions } = fixture();
    actions.decide.mockRejectedValue({ code, message: "This confirmation is no longer open." });
    q.ask(C);
    await q.cancel();
    expect(q.get().asked).toBeNull();
    expect(actions.decide).toHaveBeenCalledExactlyOnceWith(C, A, false);
    expect(actions.remove).not.toHaveBeenCalled();
  });
  it("a transient failure to settle Cancel leaves the question to try no again, never yes", async () => {
    const { q, actions } = fixture();
    actions.decide.mockRejectedValueOnce({ code: "offline", message: "No connection." });
    q.ask(C);
    await q.cancel();
    expect(q.get().asked).toBe(C);
    expect(q.get().error).toBe("No connection.");
    await q.cancel();
    expect(actions.decide.mock.calls.map(c => c[2])).toEqual([false, false]);
    expect(actions.remove).not.toHaveBeenCalled();
    expect(q.get().asked).toBeNull();
  });
  it("an unsent conversation is dropped locally, with no decision", async () => {
    const { q, actions } = fixture();
    actions.open.mockResolvedValue(null);
    q.ask(C);
    await q.confirm();
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(C, null);
  });
  it("a failed open cannot be turned into a yes and can be dismissed", async () => {
    const { q, actions } = fixture();
    actions.open.mockRejectedValue(new Error(""));
    q.ask(C);
    await q.confirm();
    expect(q.get().error).toBe(t("rt.chat.removeRefused"));
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();
    await q.cancel();
    expect(q.get().asked).toBeNull();
  });
  it("does nothing without an ask, and notifies subscribers when it opens and closes", async () => {
    const { q, actions } = fixture();
    await q.confirm();
    await q.cancel();
    expect(actions.open).not.toHaveBeenCalled();
    const seen: (string | null)[] = [];
    const off = q.subscribe(() => seen.push(q.get().asked?.thread ?? null));
    q.ask(C);
    await q.cancel();
    off();
    expect(seen[0]).toBe(C.thread);
    expect(seen.at(-1)).toBeNull();
  });

  it("stops a running turn before scheduling deferred delete, and keeps the question open if stop fails", async () => {
    const order: string[] = [];
    const actions = {
      open: vi.fn(async () => A as typeof A | null),
      decide: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
      isRunning: vi.fn(() => true),
      stop: vi.fn(async () => {
        order.push("stop");
      }),
      schedule: vi.fn(() => {
        order.push("schedule");
      }),
    };
    const q = new RemoveAsk(actions);
    const runningRef: ConversationRef = { ...C, running: true };
    q.ask(runningRef);
    await q.confirm();
    expect(order).toEqual(["stop", "schedule"]);
    expect(actions.stop).toHaveBeenCalledExactlyOnceWith(runningRef);
    expect(actions.schedule).toHaveBeenCalledExactlyOnceWith(runningRef, A);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();
    expect(q.get().asked).toBeNull();

    // If stopping fails, the question stays open with the error and never schedules or deletes.
    actions.stop.mockRejectedValueOnce(new Error("Could not stop the turn."));
    q.ask(runningRef);
    await q.confirm();
    expect(q.get()).toEqual({ asked: runningRef, busy: false, error: "Could not stop the turn." });
    expect(actions.schedule).toHaveBeenCalledTimes(1);
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();
  });

  it("resets cleanly on scope change without settling a late in-flight open or stop into the new scope", async () => {
    let resolveStop!: () => void;
    const actions = {
      open: vi.fn(async () => A as typeof A | null),
      decide: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
      isRunning: () => true,
      stop: vi.fn(() => new Promise<void>((res) => { resolveStop = res; })),
      schedule: vi.fn(),
    };
    const q = new RemoveAsk(actions);
    q.ask({ ...C, running: true });
    const confirming = q.confirm();
    await Promise.resolve();
    await Promise.resolve();
    q.resetForScopeChange(false);
    expect(q.get().asked).toBeNull();
    resolveStop();
    await confirming;
    expect(actions.schedule).not.toHaveBeenCalled();
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.remove).not.toHaveBeenCalled();
  });
});
