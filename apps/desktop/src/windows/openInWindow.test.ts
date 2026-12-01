// The one way a person opens a lane or a terminal in its own window (item 163n, openInWindow.ts): nothing opens while the switch is off,
// whoever asks, and with it on the one second window gives back what it shows before it shows another target. The display, the mover and
// the panel are stood in, so the order of what is asked of them is read off one log.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log: string[] = [];
let phase: "main" | "opening" | "secondary" | "returning" = "main";
let laneShown: string | null = null;
let showAnswer: { ok: true } | { ok: false; reason: string; words: string } = { ok: true };

vi.mock("./display", () => ({
  getDisplay: () => ({
    open: async (laneId: string) => {
      log.push(`open ${laneId}`);
      return { ok: true };
    },
    giveBack: async (note: unknown) => {
      log.push(`giveBack ${String(note)}`);
      phase = "main";
      laneShown = null;
    },
  }),
}));
vi.mock("./displayState", () => ({ displayState: { get: () => ({ phase, laneId: laneShown }) } }));
vi.mock("./owner", () => ({
  ownerTerminalMover: () => ({
    yieldWindow: async () => void log.push("yieldWindow"),
    show: async (t: { kind: string }) => {
      log.push(`show ${JSON.stringify(t)}`);
      return showAnswer;
    },
  }),
}));
vi.mock("../terminal/state", () => ({ getTermPanel: () => ({ tabs: [{ key: 3, panes: [{ id: 1 }, { id: 2 }] }] }) }));

const { openFromKey, openLaneInItsWindow, openTerminalInItsWindow, terminalTargetAt } = await import("./openInWindow");
const { forgetSecondWindowSetting, setSecondWindowOn } = await import("./secondWindowSetting");
const { dismissWindowNote, windowNote } = await import("./openRefusal");

/** An element of the page inside the terminal that `attrs` names, as `closest` finds it. */
const inside = (attrs: Record<string, Record<string, string>>) => ({
  closest: (selector: string) => {
    const found = Object.entries(attrs).find(([s]) => s === selector);
    return found ? { getAttribute: (name: string) => found[1][name] ?? null } : null;
  },
});
const sessionTerminal = inside({ '[data-testid="terminal"][data-session]': { "data-session": "s-7" } });
const panelPane = inside({ '[data-testid="termpanel-terminal"][data-pane]': { "data-pane": "2" } });

beforeEach(() => {
  log.length = 0;
  phase = "main";
  laneShown = null;
  showAnswer = { ok: true };
  forgetSecondWindowSetting();
  dismissWindowNote();
});
afterEach(() => setSecondWindowOn(false));

describe("with the switch off, as it is by default", () => {
  it("opens no lane and no terminal, whichever entry asks, and asks nothing of the display or the mover", async () => {
    expect(await openLaneInItsWindow("lane-1")).toBe(false);
    expect(await openTerminalInItsWindow({ kind: "session-terminal", sessionId: "s-7" })).toBe(false);
    expect(openFromKey(sessionTerminal as unknown as Element, "lane-1")).toBe(false);
    expect(openFromKey(null, "lane-1")).toBe(false);
    await Promise.resolve();
    expect(log).toEqual([]);
    expect(windowNote()).toBeNull();
  });
});

describe("with the switch on", () => {
  beforeEach(() => setSecondWindowOn(true));

  it("opens a lane after the window gives up a terminal it shows, and a lane already there is not given back but brought forward", async () => {
    expect(await openLaneInItsWindow("lane-1")).toBe(true);
    expect(log).toEqual(["yieldWindow", "open lane-1"]);
    log.length = 0;
    phase = "secondary";
    laneShown = "lane-1";
    await openLaneInItsWindow("lane-1");
    expect(log).toEqual(["yieldWindow", "open lane-1"]);
  });

  it("gives another lane back first, with no note since the person asked, and then opens the one asked for", async () => {
    phase = "secondary";
    laneShown = "lane-2";
    await openLaneInItsWindow("lane-1");
    expect(log).toEqual(["yieldWindow", "giveBack null", "open lane-1"]);
  });

  it("gives a lane back before it shows a terminal, and says in the main window why a terminal stays here", async () => {
    phase = "secondary";
    laneShown = "lane-2";
    expect(await openTerminalInItsWindow({ kind: "panel-pane", tabId: 3, paneId: 2 })).toBe(true);
    expect(log).toEqual(["giveBack null", 'show {"kind":"panel-pane","tabId":3,"paneId":2}']);
    expect(windowNote()).toBeNull();
    showAnswer = { ok: false, reason: "images", words: "This terminal cannot be shown in another window right now." };
    expect(await openTerminalInItsWindow({ kind: "session-terminal", sessionId: "s-7" })).toBe(false);
    expect(windowNote()).toBe("This terminal cannot be shown in another window right now.");
  });

  it("names a terminal by its typed target, a session's or a panel pane's with the tab that holds it, and nothing else", () => {
    expect(terminalTargetAt(sessionTerminal as unknown as Element)).toEqual({ kind: "session-terminal", sessionId: "s-7" });
    expect(terminalTargetAt(panelPane as unknown as Element)).toEqual({ kind: "panel-pane", tabId: 3, paneId: 2 });
    expect(terminalTargetAt(inside({ '[data-testid="termpanel-terminal"][data-pane]': { "data-pane": "9" } }) as unknown as Element)).toBeNull();
    expect(terminalTargetAt(inside({}) as unknown as Element)).toBeNull();
    expect(terminalTargetAt(null)).toBeNull();
  });

  it("takes the key for the terminal that has the keyboard, else the lane in view, and for nothing else", async () => {
    expect(openFromKey(sessionTerminal as unknown as Element, "lane-1")).toBe(true);
    await vi.waitFor(() => expect(log).toContain('show {"kind":"session-terminal","sessionId":"s-7"}'));
    log.length = 0;
    expect(openFromKey(inside({}) as unknown as Element, "lane-1")).toBe(true);
    await vi.waitFor(() => expect(log).toContain("open lane-1"));
    expect(openFromKey(null, null)).toBe(false);
  });
});
