// The screen a second window draws (item 163f), from what its view client holds: loading, disconnected, failed, and ready. Run on
// the pure rule with a table of every refusal, and over the real view client and the shell stand-in, so the words a screen follows are
// the shell's own answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PATIENCE_MS, createSecondaryModel, screenOf, type Screen, type ViewSource } from "./secondaryModel";
import { isRefusal, PROTOCOL_VERSION, type Refusal, type Snapshot } from "./protocol";
import { assignedTo, FakeShell, lane } from "./testkit";
import { createViewClient, type ViewState } from "./viewClient";

const REFUSALS: readonly Refusal[] = [
  "malformed", "unsupported_version", "too_large", "stale_owner", "stale_scope", "wrong_target", "stale_display", "stale_sequence",
  "sequence_gap", "snapshot_required", "expired", "deadline_too_far", "operation_conflict", "queue_full", "not_available",
];
const snapshot = (title = "Lane", sequence = 1): Snapshot => ({
  kind: "snapshot",
  identity: { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: lane(), sequence },
  view: { kind: "lane", title, draft: "", offset: 0, hasMore: false, items: [] },
});
const waiting = (reason: Refusal, had: Snapshot | null = null): ViewState => ({ snapshot: had, ready: false, reason });
const ready = (s: Snapshot = snapshot()): ViewState => ({ snapshot: s, ready: true, reason: null });
const kinds = (state: ViewState) => [screenOf(state, true).kind, screenOf(state, false).kind];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the screen for a state", () => {
  // The refusals that waiting cannot clear: the window's assignment is not the shell's current one, or what main sent cannot be read.
  const FINAL: readonly Refusal[] = ["malformed", "unsupported_version", "too_large", "stale_owner", "stale_scope", "wrong_target", "stale_display"];

  it("knows every refusal of the protocol and no other", () => {
    expect(REFUSALS.every(isRefusal)).toBe(true);
    expect(new Set(REFUSALS).size).toBe(15);
    expect(isRefusal("something_else")).toBe(false);
    for (const reason of REFUSALS) for (const had of [null, snapshot()]) expect(["loading", "disconnected", "failed", "ready"]).toContain(screenOf(waiting(reason, had), true).kind);
  });

  it("is loading only while the shell says main has published nothing yet, and only for as long as there is patience", () => {
    expect(kinds(waiting("snapshot_required"))).toEqual(["loading", "disconnected"]);
  });

  it("is failed for exactly the refusals that waiting cannot clear, with or without patience and with or without an earlier snapshot", () => {
    for (const reason of REFUSALS) {
      for (const had of [null, snapshot()]) {
        const [patient, spent] = kinds(waiting(reason, had));
        expect([reason, patient === "failed", spent === "failed"]).toEqual([reason, FINAL.includes(reason), FINAL.includes(reason)]);
      }
    }
  });

  it("is disconnected at once for every other refusal while it has no view, since the shell has said it cannot answer and there is nothing to wait out", () => {
    for (const reason of REFUSALS.filter((r) => r !== "snapshot_required" && !FINAL.includes(r))) {
      expect(kinds(waiting(reason)), reason).toEqual(["disconnected", "disconnected"]);
    }
  });

  it("keeps the lane it has, saying it is waiting, for every refusal that waiting can clear: a person is typing in it, and it is not replaced by a message", () => {
    for (const reason of REFUSALS.filter((r) => !FINAL.includes(r))) {
      expect(screenOf(waiting(reason, snapshot("Fix the cart")), true), reason).toEqual({ kind: "ready", title: "Fix the cart", stale: true });
      expect(screenOf(waiting(reason, snapshot("Fix the cart")), false), reason).toEqual({ kind: "ready", title: "Fix the cart", stale: true });
    }
    // having shown a view before, a window that is told main has nothing is not loading again either
    expect(kinds(waiting("snapshot_required", snapshot()))).toEqual(["ready", "ready"]);
    // a view that is not a lane's has nothing to keep until the terminal view of item 163j
    const terminal: Snapshot = { ...snapshot(), view: { kind: "terminal", offset: 0, totalBytes: 0, data: "", columns: 80, rows: 24 } };
    expect(kinds(waiting("not_available", terminal))).toEqual(["disconnected", "disconnected"]);
  });

  it("is ready with the lane's title once main has answered, whatever the patience, and a title only for a lane", () => {
    expect(screenOf(ready(snapshot("Fix the cart")), true)).toEqual({ kind: "ready", title: "Fix the cart", stale: false });
    expect(screenOf(ready(snapshot("Fix the cart")), false)).toEqual({ kind: "ready", title: "Fix the cart", stale: false });
    const terminal: Snapshot = { ...snapshot(), view: { kind: "terminal", offset: 0, totalBytes: 0, data: "", columns: 80, rows: 24 } };
    expect(screenOf(ready(terminal), true)).toEqual({ kind: "ready", title: "", stale: false });
  });
});

/** A source whose state a test sets, and which counts its listeners. */
function source(initial: ViewState) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    set(next: ViewState) {
      state = next;
      for (const fn of [...listeners]) fn();
    },
    listeners,
    src: { getSnapshot: () => state, subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)) } satisfies ViewSource,
  };
}

describe("the model", () => {
  it("starts loading, says main is not answering once the patience is spent, and tells its listeners each change once", () => {
    const s = source(waiting("snapshot_required"));
    const model = createSecondaryModel(s.src);
    const seen: Screen[] = [];
    model.subscribe(() => seen.push(model.getSnapshot()));
    expect(model.getSnapshot().kind).toBe("loading");
    vi.advanceTimersByTime(PATIENCE_MS - 1);
    expect(model.getSnapshot().kind).toBe("loading");
    vi.advanceTimersByTime(1);
    expect(model.getSnapshot().kind).toBe("disconnected");
    expect(seen.map((x) => x.kind)).toEqual(["disconnected"]);
    // the client reading again and hearing the same word changes nothing
    s.set({ ...waiting("snapshot_required") });
    expect(seen).toHaveLength(1);
    // and main answering at last is a screen like any other
    s.set(ready(snapshot("Late lane")));
    expect(model.getSnapshot()).toEqual({ kind: "ready", title: "Late lane", stale: false });
    expect(seen).toHaveLength(2);
    model.stop();
  });

  it("keeps the same object while nothing it draws has changed, which a store hook needs, and tells nothing for a new snapshot of the same title", () => {
    const s = source(ready(snapshot("Lane", 1)));
    const model = createSecondaryModel(s.src);
    const told = vi.fn();
    model.subscribe(told);
    const first = model.getSnapshot();
    s.set(ready(snapshot("Lane", 2)));
    expect(model.getSnapshot()).toBe(first);
    expect(told).not.toHaveBeenCalled();
    s.set(ready(snapshot("Renamed", 3)));
    expect(model.getSnapshot()).toEqual({ kind: "ready", title: "Renamed", stale: false });
    expect(told).toHaveBeenCalledTimes(1);
    model.stop();
  });

  it("recovers by itself: a window that lost main and then hears it again is ready again, with no help from the person", () => {
    const s = source(ready());
    const model = createSecondaryModel(s.src);
    s.set(waiting("not_available", snapshot()));
    expect(model.getSnapshot()).toEqual({ kind: "ready", title: "Lane", stale: true });
    s.set(ready(snapshot("Lane", 2)));
    expect(model.getSnapshot()).toEqual({ kind: "ready", title: "Lane", stale: false });
    s.set(waiting("stale_owner", snapshot()));
    expect(model.getSnapshot().kind).toBe("failed");
    model.stop();
  });

  it("stops listening and drops its timer when it is stopped, and tells nobody afterwards", () => {
    const s = source(waiting("snapshot_required"));
    const model = createSecondaryModel(s.src);
    const told = vi.fn();
    model.subscribe(told);
    expect(s.listeners.size).toBe(1);
    model.stop();
    expect(s.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    s.set(ready());
    vi.advanceTimersByTime(PATIENCE_MS * 2);
    expect(told).not.toHaveBeenCalled();
    expect(model.getSnapshot().kind).toBe("loading");
  });

  it("lets a listener unsubscribe", () => {
    const s = source(waiting("snapshot_required"));
    const model = createSecondaryModel(s.src);
    const told = vi.fn();
    const off = model.subscribe(told);
    off();
    s.set(ready());
    expect(told).not.toHaveBeenCalled();
    model.stop();
  });
});

describe("over the real view client and the shell's own answers", () => {
  const win = globalThis as unknown as { window?: unknown };
  beforeEach(() => {
    win.window = { addEventListener: () => {}, removeEventListener: () => {} };
  });
  afterEach(() => {
    delete win.window;
  });

  it("is loading until main publishes, then ready with the lane's title", async () => {
    const shell = new FakeShell(assignedTo(lane()));
    const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
    const model = createSecondaryModel(client);
    expect(model.getSnapshot().kind).toBe("loading");
    await client.connect();
    expect(model.getSnapshot().kind).toBe("loading");
    expect((await shell.bridgeFor("main").publish(snapshot("Checkout"))).ok).toBe(true);
    await client.resync();
    expect(model.getSnapshot()).toEqual({ kind: "ready", title: "Checkout", stale: false });
    client.stop();
    model.stop();
  });

  it("keeps its lane, waiting, when the shell does not answer, and is whole again when it does; with no lane yet it is disconnected", async () => {
    const shell = new FakeShell(assignedTo(lane()));
    await shell.bridgeFor("main").publish(snapshot("Checkout"));
    const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
    const model = createSecondaryModel(client);
    await client.connect();
    expect(model.getSnapshot().kind).toBe("ready");
    shell.failNext.set("snapshot", 1);
    await client.resync();
    // the view it has stays, saying it waits, and is whole again when the shell answers
    expect(model.getSnapshot()).toEqual({ kind: "ready", title: "Checkout", stale: true });
    await client.resync();
    expect(model.getSnapshot()).toEqual({ kind: "ready", title: "Checkout", stale: false });
    client.stop();
    model.stop();
  });

  it("is failed when the shell says this window's assignment is not the current one", async () => {
    const shell = new FakeShell(assignedTo(lane()));
    await shell.bridgeFor("main").publish(snapshot("Checkout"));
    for (const [over, why] of [
      [{ ownerEpoch: 2 }, "stale_owner"],
      [{ scopeGeneration: 2 }, "stale_scope"],
      [{ displayGeneration: 2 }, "stale_display"],
      [{ target: lane("another") }, "wrong_target"],
    ] as const) {
      const client = createViewClient({ ...shell.assigned, ...over }, shell.bridgeFor("secondary"));
      const model = createSecondaryModel(client);
      await client.connect();
      expect(client.getSnapshot().reason, why).toBe(why);
      expect(model.getSnapshot().kind, why).toBe("failed");
      client.stop();
      model.stop();
    }
  });
});
