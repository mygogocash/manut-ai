// The places that take the person to a lane or a terminal reach the window that holds it (item 163l): the store's jump to an ask and its
// open of a session, which Needs you, Home, the ask key, a row and the palette all use, and a terminal link. A lane or terminal shown in
// the second window brings that window forward and main stays where it is; one main shows is taken to as it always was; and a window that
// cannot come forward gives its lane back first, so what was asked for is where main shows it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getSessions } from "../sessions/sessions";
import { followTermLink } from "../sessions/termLinkOpen";
import { getStore } from "../state/store";
import { holdAsks, resetAskDisplay } from "./askDisplay";
import { displayState } from "./displayState";
import { setForwarder, type Forwarder } from "./holder";
import { resetTermPlacement, setTermPlacement } from "./termPlacement";

const calls: string[] = [];
const reset = () => {
  displayState.set({ phase: "main", laneId: null, away: false, note: null, focused: false });
  resetAskDisplay();
  resetTermPlacement();
  setForwarder(null);
  calls.length = 0;
};
beforeEach(reset);
afterEach(reset);

/** A shell that holds the window for the targets the test names, and notes everything it is asked. */
function shell(over: Partial<Forwarder> & { holds?: string[]; second?: boolean } = {}) {
  const { holds = [], second = true, ...rest } = over;
  setForwarder({
    forward: async (target) => {
      const key = target.kind === "lane" ? target.laneId : target.kind === "session-terminal" ? target.sessionId : "panel";
      calls.push(`forward ${target.kind} ${key}`);
      return holds.includes(key);
    },
    main: async () => void calls.push("main"),
    held: async () => second,
    giveBack: async () => {
      calls.push("giveBack");
      displayState.set({ phase: "main", laneId: null, away: false });
      resetAskDisplay();
    },
    ...rest,
  });
}
const inWindow = (lane: string, chat: string) => {
  displayState.set({ phase: "secondary", laneId: lane, away: true });
  holdAsks(chat);
};

describe("the store's jump to an ask", () => {
  it("brings the window that holds the lane forward, and sets no focus in main for a card main does not draw", async () => {
    shell({ holds: ["lane-1"] });
    inWindow("lane-1", "agent:lane-1");
    const before = getStore().getState().ui;
    await getStore().actions.jumpToAsk("agent:lane-1", "approval-r1@1");
    expect(calls).toEqual(["forward lane lane-1"]);
    expect(getStore().getState().ui.focusAsk).toBe(before.focusAsk);
    expect(getStore().getState().ui.session).toBe(before.session);
    expect(getStore().getState().ui.view).toBe(before.view);
  });

  it("gives the lane back when its window cannot come forward, and then shows the card in main", async () => {
    shell({ holds: [] });
    inWindow("lane-1", "agent:lane-1");
    await getStore().actions.jumpToAsk("agent:lane-1", "approval-r1@1");
    expect(calls).toEqual(["forward lane lane-1", "giveBack"]);
    expect(getStore().getState().ui.focusAsk).toMatchObject({ bot: "agent:lane-1", id: "approval-r1@1" });
  });

  it("is what it was for a chat main shows: the shell is not asked, and the mark is set before anything awaits", () => {
    shell({ holds: ["lane-1"] });
    inWindow("lane-1", "agent:lane-1");
    // another chat's ask, while a different lane is in the window
    void getStore().actions.jumpToAsk("agent:lane-2", "approval-r2@1");
    expect(getStore().getState().ui.focusAsk).toMatchObject({ bot: "agent:lane-2", id: "approval-r2@1" });
    expect(calls).toEqual([]);
  });
});

describe("the store's open of a session", () => {
  it("brings the window forward for the lane that is in it, and main stays where it is", async () => {
    const ss = getSessions();
    const mine = ss.startTerminal("shell", "/w/main")!;
    const other = ss.startTerminal("shell", "/w/other")!;
    getStore().actions.openSession(mine);
    expect(getStore().getState().ui.session).toBe(mine);
    shell({ holds: [other] });
    displayState.set({ phase: "secondary", laneId: other, away: true });
    getStore().actions.openSession(other);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([`forward lane ${other}`]);
    expect(getStore().getState().ui.session).toBe(mine);
  });

  it("brings the window forward for a terminal that is in it (item 266), and gives it back and opens it in main when the window cannot come forward", async () => {
    const ss = getSessions();
    const mine = ss.startTerminal("shell", "/w/main")!;
    const other = ss.startTerminal("shell", "/w/other")!;
    getStore().actions.openSession(mine);
    let returned = 0;
    const { onSessionReturn } = await import("./termPlacement");
    onSessionReturn(() => void (returned += 1));
    setTermPlacement({ sessionId: other });
    shell({ holds: [other] });
    getStore().actions.openSession(other);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([`forward session-terminal ${other}`]);
    expect(getStore().getState().ui.session).toBe(mine);
    shell({ holds: [] });
    calls.length = 0;
    getStore().actions.openSession(other);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([`forward session-terminal ${other}`]);
    expect(returned).toBe(1);
    expect(getStore().getState().ui.session).toBe(other);
  });

  it("opens it in main, after giving it back, when its window cannot come forward", async () => {
    const ss = getSessions();
    const mine = ss.startTerminal("shell", "/w/main")!;
    const other = ss.startTerminal("shell", "/w/other")!;
    getStore().actions.openSession(mine);
    shell({ holds: [] });
    displayState.set({ phase: "secondary", laneId: other, away: true });
    getStore().actions.openSession(other);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([`forward lane ${other}`, "giveBack"]);
    expect(getStore().getState().ui.session).toBe(other);
  });

  it("moves no window for main's own change of view, such as the next session once the open one closes, and shows the lane as main shows it", async () => {
    const ss = getSessions();
    const lane = ss.startTerminal("shell", "/w/lane")!;
    const open = ss.startTerminal("shell", "/w/open")!;
    shell({ holds: [lane] });
    displayState.set({ phase: "secondary", laneId: lane, away: true });
    getStore().actions.openSession(lane, { automatic: true });
    expect(getStore().getState().ui.session).toBe(lane);
    getStore().actions.openSession(open);
    expect(getStore().getState().ui.session).toBe(open);
    // closing the session in view moves main to its neighbour, which is the lane in the window: nothing comes forward for it
    ss.close(open);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getStore().getState().ui.session).toBe(lane);
    expect(calls).toEqual([]);
  });

  it("opens every other session, and closes the open one with null, at once and with the shell never asked", () => {
    const ss = getSessions();
    const a = ss.startTerminal("shell", "/w/a")!;
    shell({ holds: [a] });
    displayState.set({ phase: "secondary", laneId: "some-other-lane", away: true });
    getStore().actions.openSession(a);
    expect(getStore().getState().ui.session).toBe(a);
    getStore().actions.openSession(null);
    expect(getStore().getState().ui.session).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("a terminal link", () => {
  it("brings the window forward for a terminal shown in the second window, and opens nothing in main", async () => {
    const ss = getSessions();
    const a = ss.startTerminal("shell", "/w/a")!;
    const b = ss.startTerminal("shell", "/w/b")!;
    getStore().actions.openSession(b);
    shell({ holds: [a] });
    await followTermLink(ss.getState().list.find((r) => r.id === a)!.linkId!);
    expect(calls).toEqual([`forward session-terminal ${a}`]);
    expect(getStore().getState().ui.session).toBe(b);
  });

  it("opens a terminal main shows in main, and brings main forward only while the second window is held", async () => {
    const ss = getSessions();
    const a = ss.startTerminal("shell", "/w/a")!;
    const b = ss.startTerminal("shell", "/w/b")!;
    shell({ holds: [], second: true });
    await followTermLink(ss.getState().list.find((r) => r.id === a)!.linkId!);
    expect(getStore().getState().ui.session).toBe(a);
    // the shell left raising main to the page for this link, since a second window was held
    expect(calls).toEqual([`forward session-terminal ${a}`, "main"]);
    calls.length = 0;
    // with one window the shell raised main itself, so the page asks for nothing more
    shell({ holds: [], second: false });
    await followTermLink(ss.getState().list.find((r) => r.id === b)!.linkId!);
    expect(getStore().getState().ui.session).toBe(b);
    expect(calls).toEqual([`forward session-terminal ${b}`]);
  });

  // Item 163p, the lead's review of 163l: a link to a lane the window holds raised the window (the store's open of a session) and then raised main
  // over it, since the page brought main forward for any link it opened itself while the window was held.
  it("brings only the window forward for a lane the window holds, and not main over it", async () => {
    const ss = getSessions();
    const a = ss.startTerminal("shell", "/w/a")!;
    const b = ss.startTerminal("shell", "/w/b")!;
    getStore().actions.openSession(b);
    // the shell holds the window for the lane a, which is not a terminal's target
    shell({ forward: async (target) => (calls.push(`forward ${target.kind} ${target.kind === "lane" ? target.laneId : "-"}`), target.kind === "lane" && target.laneId === a) });
    inWindow(a, `agent:${a}`);
    await followTermLink(ss.getState().list.find((r) => r.id === a)!.linkId!);
    expect(calls).toEqual(["forward session-terminal -", `forward lane ${a}`]);
    expect(calls).not.toContain("main");
    // main did not move to it either
    expect(getStore().getState().ui.session).toBe(b);
  });

  it("opens a lane whose window cannot come forward in main, which comes forward, after the lane is given back", async () => {
    const ss = getSessions();
    const a = ss.startTerminal("shell", "/w/a")!;
    const b = ss.startTerminal("shell", "/w/b")!;
    getStore().actions.openSession(b);
    shell({ holds: [] });
    inWindow(a, `agent:${a}`);
    await followTermLink(ss.getState().list.find((r) => r.id === a)!.linkId!);
    expect(calls).toEqual([`forward session-terminal ${a}`, `forward lane ${a}`, "giveBack", "main"]);
    expect(getStore().getState().ui.session).toBe(a);
  });

  it("shows the note for a terminal this computer does not have, in main, which comes forward for it while the window is held", async () => {
    shell({ holds: [], second: true });
    await followTermLink("zzzzzzzzzz");
    // no session was asked about: the id names none, so the shell has nothing to bring forward for it
    expect(calls).toEqual(["main"]);
    calls.length = 0;
    await followTermLink("../../etc");
    expect(calls).toEqual(["main"]);
  });
});
