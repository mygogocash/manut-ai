// windows/panePlacement.ts (item 163k): the placeholder in a bottom-panel pane's slot follows the mover, and never leads it. It is up only
// while the terminal is in the second window, so a terminal that cannot move, or a window that cannot be made, leaves the panel as it
// was with nothing flickering in and out, and a terminal that is coming back is drawn again at once.
import { describe, expect, it, vi } from "vitest";
import type { PaneAddress } from "../terminal/state";
import { followPlacement, type PanelPlacement } from "./panePlacement";
import type { Placement, TerminalMover } from "./terminalMove";
import type { TerminalTarget } from "./protocol";

/** A mover that is only ever as told, so each rule is read at the state it is about. */
function fakeMover() {
  let placement: Placement = "main";
  let shown: TerminalTarget | null = null;
  const listeners = new Set<() => void>();
  const back = vi.fn(async () => undefined);
  const mover: Pick<TerminalMover, "placement" | "shown" | "subscribe" | "back"> = {
    placement: () => placement,
    shown: () => shown,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    back,
  };
  return {
    mover,
    back,
    listeners,
    go(to: Placement, target: TerminalTarget | null = shown) {
      placement = to;
      shown = to === "main" ? null : target;
      for (const fn of listeners) fn();
    },
  };
}

/** The panel, as far as the mover reaches it: the pane that is away now, every change in order, and the button's handler. */
function fakePanel() {
  const seen: (PaneAddress | null)[] = [];
  let away: PaneAddress | null = null;
  let handler: (() => void) | null = null;
  const panel: PanelPlacement = {
    place: (at) => {
      away = at;
      seen.push(at);
    },
    onReturn: (fn) => {
      handler = fn;
      return () => {
        if (handler === fn) handler = null;
      };
    },
  };
  return { panel, seen, away: () => away, press: () => handler?.(), hasButton: () => handler !== null };
}

const pane: TerminalTarget = { kind: "panel-pane", tabId: 2, paneId: 5 };

describe("the placeholder in a pane's slot", () => {
  it("is up only while the pane is in the second window: not while it is copied, nor while it is coming back", () => {
    const m = fakeMover();
    const p = fakePanel();
    followPlacement(m.mover, p.panel);
    m.go("opening", pane);
    expect(p.away()).toBeNull();
    m.go("secondary");
    expect(p.away()).toEqual({ tabId: 2, paneId: 5 });
    m.go("returning");
    expect(p.away()).toBeNull();
    m.go("main");
    expect(p.away()).toBeNull();
    // and it was set exactly once in all of it, which is while the pane was in the window
    expect(p.seen.filter((at) => at !== null)).toEqual([{ tabId: 2, paneId: 5 }]);
  });

  it("is never set for a terminal that cannot move or a window that cannot be made, which go from opening straight back to main", () => {
    const m = fakeMover();
    const p = fakePanel();
    followPlacement(m.mover, p.panel);
    m.go("opening", pane);
    m.go("main");
    expect(p.seen.every((at) => at === null)).toBe(true);
  });

  it("is not a session terminal's: a session has no slot in the panel, and sets none", () => {
    const m = fakeMover();
    const p = fakePanel();
    followPlacement(m.mover, p.panel);
    m.go("opening", { kind: "session-terminal", sessionId: "2" });
    m.go("secondary");
    expect(p.away()).toBeNull();
    expect(p.seen.every((at) => at === null)).toBe(true);
  });

  it("goes from one pane to another, or to a session, with the first back at once", () => {
    const m = fakeMover();
    const p = fakePanel();
    followPlacement(m.mover, p.panel);
    m.go("opening", pane);
    m.go("secondary");
    m.go("returning");
    m.go("main");
    m.go("opening", { kind: "panel-pane", tabId: 2, paneId: 6 });
    m.go("secondary");
    expect(p.away()).toEqual({ tabId: 2, paneId: 6 });
    m.go("returning");
    m.go("main");
    m.go("opening", { kind: "session-terminal", sessionId: "s" });
    m.go("secondary");
    expect(p.away()).toBeNull();
  });
});

describe("the placeholder's button", () => {
  it("asks the mover to bring the pane back, once for each press, and is let go with the rest", () => {
    const m = fakeMover();
    const p = fakePanel();
    const stop = followPlacement(m.mover, p.panel);
    expect(p.hasButton()).toBe(true);
    p.press();
    p.press();
    expect(m.back).toHaveBeenCalledTimes(2);
    stop();
    expect(p.hasButton()).toBe(false);
    // the placeholder no longer follows the mover either
    m.go("opening", pane);
    m.go("secondary");
    expect(p.away()).toBeNull();
    expect(m.listeners.size).toBe(0);
  });
});
