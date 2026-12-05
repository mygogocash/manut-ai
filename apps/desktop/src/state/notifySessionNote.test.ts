// What a coding session's own notes (its program ended badly, could not start, or its terminal rang) do while the lane is shown in the second
// window (item 163p, the lead's review of 163l): `notifySessionNote` read only main's own view, so a lane's bell notified the person who was
// looking at that lane in the window. It asks `secondaryWatching` now, as every chat event does (`watchingChat`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => ({ notes: [] as { title: string; bot: string }[], mainWatched: false }));
vi.mock("../lib/notify", async (original) => ({
  ...(await original<typeof import("../lib/notify")>()),
  showNote: async (note: { title: string; bot: string }) => void shown.notes.push(note),
  // the main window is not the one in front: only the second window's own keyboard can be what the person is looking at
  windowWatched: () => shown.mainWatched,
}));

const { HOLD_MS } = await import("../lib/notify");
const { notifySessionNote, setSessionKeyLookup } = await import("./store");
const { holdAsks, resetAskDisplay } = await import("../windows/askDisplay");
const { displayState } = await import("../windows/displayState");
const termPlacement = await import("../windows/termPlacement");

const state = { ui: { view: "chat", session: null } } as never;
const bell = { kind: "bell", name: "web-app · Claude Code", agent: true } as const;
const failed = { kind: "failed", name: "web-app · Claude Code", error: "could not start" } as const;
/** The lane `agent:lane-1` is in the second window: its asks are held there, and `focused` is whether the person is in that window. */
const laneInWindow = (focused: boolean) => {
  holdAsks("agent:lane-1");
  displayState.set({ phase: "secondary", laneId: "lane-1", away: true, focused });
};

beforeEach(() => {
  vi.useFakeTimers();
  shown.notes.length = 0;
  shown.mainWatched = false;
  setSessionKeyLookup((id) => (id === "lane-1" ? "agent:lane-1" : id === "lane-2" ? "agent:lane-2" : null));
});
afterEach(() => {
  vi.useRealTimers();
  resetAskDisplay();
  displayState.set({ phase: "main", laneId: null, away: false, focused: false });
});

describe("a session's note while its lane is in the second window", () => {
  it("is not shown when the person is in that window, for a bell (which waits for the question that follows it) or for a failed start", async () => {
    laneInWindow(true);
    notifySessionNote("lane-1", bell, state);
    notifySessionNote("lane-1", failed, state);
    await vi.advanceTimersByTimeAsync(HOLD_MS + 100);
    expect(shown.notes).toEqual([]);
  });

  it("is shown when the window does not have the keyboard, since nothing is in front of the person", async () => {
    laneInWindow(false);
    notifySessionNote("lane-1", failed, state);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown.notes.map((n) => n.bot)).toEqual(["lane-1"]);
    notifySessionNote("lane-1", bell, state);
    await vi.advanceTimersByTimeAsync(HOLD_MS + 100);
    expect(shown.notes.map((n) => n.bot)).toEqual(["lane-1", "lane-1"]);
  });

  it("is shown for another lane than the one the person is looking at in the window", async () => {
    laneInWindow(true);
    notifySessionNote("lane-2", failed, state);
    notifySessionNote("lane-2", bell, state);
    await vi.advanceTimersByTimeAsync(HOLD_MS + 100);
    expect(shown.notes.map((n) => n.bot)).toEqual(["lane-2", "lane-2"]);
  });

  it("is shown as it always was for a session no window holds", async () => {
    notifySessionNote("lane-1", failed, state);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown.notes.map((n) => n.bot)).toEqual(["lane-1"]);
  });
});

describe("a session's note while its terminal is in the second window (item 266)", () => {
  const { setTermPlacement, resetTermPlacement } = termPlacement;
  afterEach(resetTermPlacement);

  it("is not shown when the person is in that window, and is shown when they are not or it is another session's terminal", async () => {
    setTermPlacement({ sessionId: "term-1", focused: true });
    notifySessionNote("term-1", failed, state);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown.notes).toEqual([]);
    notifySessionNote("term-2", failed, state);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown.notes.map((n) => n.bot)).toEqual(["term-2"]);
    setTermPlacement({ sessionId: "term-1", focused: false });
    notifySessionNote("term-1", failed, state);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown.notes.map((n) => n.bot)).toEqual(["term-2", "term-1"]);
  });
});

describe("a session's terminal in the second window while main is on that session (CodeRabbit on #552)", () => {
  it("still notifies, since main shows only the placeholder and the person sees nothing of it", async () => {
    shown.mainWatched = true;
    const inMain = { ui: { view: "session", session: "7" } } as never;
    notifySessionNote("7", failed, inMain);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown.notes).toHaveLength(0);
    termPlacement.setTermPlacement({ sessionId: "7" });
    notifySessionNote("7", failed, inMain);
    await vi.advanceTimersByTimeAsync(10);
    expect(shown.notes).toHaveLength(1);
    termPlacement.resetTermPlacement();
  });
});
