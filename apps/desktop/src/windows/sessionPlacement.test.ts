// windows/sessionPlacement.ts (item 266): a TERMINALS session's pane in main follows the mover, and never leads it; the session is counted as
// looked at only while the window that holds exactly its terminal has the keyboard; the placeholder's Return brings the terminal back; and the
// row and the notifications ask the same leaf (termPlacement.ts, holder.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DisplayView } from "./displayShell";
import { bringSessionForward, bringTerminalForward, secondaryWatchingTerminal, sessionAwayAnywhere, setForwarder } from "./holder";
import type { Target, TerminalTarget } from "./protocol";
import { followSession, FOCUS_WATCH_MS, type FocusSource } from "./sessionPlacement";
import { resetTermPlacement, returnSessionTerminal, sessionAway } from "./termPlacement";
import type { Placement, TerminalMover } from "./terminalMove";

function fakeMover() {
  let placement: Placement = "main";
  let shown: TerminalTarget | null = null;
  const listeners = new Set<() => void>();
  const back = vi.fn(async () => undefined);
  const mover: Pick<TerminalMover, "placement" | "shown" | "subscribe" | "back"> = {
    placement: () => placement,
    shown: () => shown,
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    back,
  };
  return {
    mover,
    back,
    go(to: Placement, target: TerminalTarget | null = shown) {
      placement = to;
      shown = to === "main" ? null : target;
      for (const fn of [...listeners]) fn();
    },
  };
}

const session: TerminalTarget = { kind: "session-terminal", sessionId: "7" };
const view = (over: Partial<DisplayView> = {}): DisplayView => ({ target: session, lifecycle: "ready", displayGeneration: 1, viewed: true, focused: false, ...over });

/** A shell that says what the test says, and a hint the test can send. */
function fakeShell(first: DisplayView | null = view()) {
  const now = { value: first as DisplayView | null };
  let wake: (() => void) | null = null;
  let unlistened = 0;
  const source: FocusSource = {
    read: async () => now.value,
    listen: async (fn) => {
      wake = fn;
      return () => void (unlistened += 1);
    },
  };
  return { source, now, hint: () => wake?.(), unlistened: () => unlistened };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetTermPlacement();
});
afterEach(() => {
  vi.useRealTimers();
  resetTermPlacement();
  setForwarder(null);
});

describe("the placeholder in a session's pane", () => {
  it("is up only while the terminal is in the second window: not while it is copied, nor while it is coming back", async () => {
    const { mover, go } = fakeMover();
    const off = followSession(mover, fakeShell().source);
    go("opening", session);
    expect(sessionAway("7")).toBe(false);
    go("secondary");
    expect(sessionAway("7")).toBe(true);
    expect(sessionAway("8")).toBe(false);
    go("returning");
    expect(sessionAway("7")).toBe(false);
    go("main");
    expect(sessionAway("7")).toBe(false);
    off();
  });

  it("is not set by a bottom-panel pane, whose own placeholder is the panel's", () => {
    const { mover, go } = fakeMover();
    const off = followSession(mover, fakeShell().source);
    go("secondary", { kind: "panel-pane", tabId: 7, paneId: 7 });
    expect(sessionAway("7")).toBe(false);
    off();
  });

  it("brings the terminal back through the mover when its Return is pressed", () => {
    const { mover, back, go } = fakeMover();
    const off = followSession(mover, fakeShell().source);
    go("secondary", session);
    returnSessionTerminal();
    expect(back).toHaveBeenCalledTimes(1);
    off();
    returnSessionTerminal();
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe("a terminal in the second window as looked at", () => {
  it("is so while that window has the keyboard, read at once, on a hint and on the timer, and not before", async () => {
    const shell = fakeShell(view({ focused: false }));
    const { mover, go } = fakeMover();
    const off = followSession(mover, shell.source);
    go("secondary", session);
    await vi.advanceTimersByTimeAsync(0);
    expect(secondaryWatchingTerminal("7")).toBe(false);
    shell.now.value = view({ focused: true });
    shell.hint();
    await vi.advanceTimersByTimeAsync(0);
    expect(secondaryWatchingTerminal("7")).toBe(true);
    expect(secondaryWatchingTerminal("8")).toBe(false);
    // a hint that was lost is read on the timer
    shell.now.value = view({ focused: false });
    await vi.advanceTimersByTimeAsync(FOCUS_WATCH_MS + 10);
    expect(secondaryWatchingTerminal("7")).toBe(false);
    off();
  });

  it("is not so for a window that holds something else, a revoked one, or a shell that is silent", async () => {
    const shell = fakeShell(view({ focused: true, target: { kind: "session-terminal", sessionId: "other" } }));
    const { mover, go } = fakeMover();
    const off = followSession(mover, shell.source);
    go("secondary", session);
    await vi.advanceTimersByTimeAsync(0);
    expect(secondaryWatchingTerminal("7")).toBe(false);
    shell.now.value = view({ focused: true, lifecycle: "revoked" });
    await vi.advanceTimersByTimeAsync(FOCUS_WATCH_MS + 10);
    expect(secondaryWatchingTerminal("7")).toBe(false);
    shell.now.value = null;
    await vi.advanceTimersByTimeAsync(FOCUS_WATCH_MS + 10);
    expect(secondaryWatchingTerminal("7")).toBe(false);
    off();
  });

  it("stops being so, and stops asking the shell, once the terminal is back", async () => {
    const shell = fakeShell(view({ focused: true }));
    const { mover, go } = fakeMover();
    const off = followSession(mover, shell.source);
    go("secondary", session);
    await vi.advanceTimersByTimeAsync(0);
    expect(secondaryWatchingTerminal("7")).toBe(true);
    go("returning");
    expect(secondaryWatchingTerminal("7")).toBe(false);
    expect(shell.unlistened()).toBe(1);
    shell.now.value = view({ focused: true });
    await vi.advanceTimersByTimeAsync(FOCUS_WATCH_MS * 3);
    expect(secondaryWatchingTerminal("7")).toBe(false);
    off();
  });
});

describe("the places that take the person to a session", () => {
  const holds = (calls: string[], yes: boolean) =>
    setForwarder({
      forward: async (target: Target) => (calls.push(target.kind === "session-terminal" ? `forward ${target.sessionId}` : target.kind), yes),
      main: async () => undefined,
      held: async () => yes,
      giveBack: async () => undefined,
    });

  it("bring the window forward for a terminal in it, and say nothing for one that is not", async () => {
    const { mover, go } = fakeMover();
    const off = followSession(mover, fakeShell().source);
    const calls: string[] = [];
    holds(calls, true);
    expect(await bringTerminalForward("7")).toBe(false);
    expect(calls).toEqual([]);
    go("secondary", session);
    expect(sessionAwayAnywhere("7")).toBe(true);
    expect(await bringSessionForward("7")).toBe(true);
    expect(calls).toEqual(["forward 7"]);
    off();
  });

  it("give the terminal back when its window cannot come forward, so the session is shown in main", async () => {
    const { mover, back, go } = fakeMover();
    const off = followSession(mover, fakeShell().source);
    holds([], false);
    go("secondary", session);
    expect(await bringTerminalForward("7")).toBe(false);
    expect(back).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("what the focus watcher does when things go wrong (CodeRabbit on #552)", () => {
  it("stops counting the terminal as looked at when the shell can no longer be read", async () => {
    const shell = fakeShell(view({ focused: true }));
    const { mover, go } = fakeMover();
    const off = followSession(mover, shell.source);
    go("secondary", session);
    await vi.advanceTimersByTimeAsync(0);
    expect(secondaryWatchingTerminal("7")).toBe(true);
    shell.source.read = async () => {
      throw new Error("gone");
    };
    await vi.advanceTimersByTimeAsync(FOCUS_WATCH_MS + 10);
    expect(secondaryWatchingTerminal("7")).toBe(false);
    off();
  });

  it("marks the session seen when its window has the keyboard, and not before", async () => {
    const shell = fakeShell(view({ focused: false }));
    const { mover, go } = fakeMover();
    const seen = vi.fn();
    const off = followSession(mover, shell.source, seen);
    go("secondary", session);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).not.toHaveBeenCalled();
    shell.now.value = view({ focused: true });
    shell.hint();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toHaveBeenCalledWith("7");
    off();
  });

  it("gives back only the requested terminal when a late refusal finds the window holding another", async () => {
    const { mover, back, go } = fakeMover();
    const off = followSession(mover, fakeShell().source);
    let refuse: (yes: boolean) => void = () => undefined;
    setForwarder({ forward: () => new Promise<boolean>((r) => (refuse = r)), main: async () => undefined, held: async () => false, giveBack: async () => undefined });
    go("secondary", session);
    const asked = bringTerminalForward("7");
    go("secondary", { kind: "session-terminal", sessionId: "8" });
    refuse(false);
    expect(await asked).toBe(false);
    expect(back).not.toHaveBeenCalled();
    off();
  });
});
