// Which window holds a lane or a terminal, for the places that take the person to it (item 163l): the window that holds it comes forward and
// main is not moved, a lane main shows is taken to as it always was, and a window that cannot come forward gives its lane back first.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { holdAsks, resetAskDisplay } from "./askDisplay";
import { displayState } from "./displayState";
import { bringChatForward, bringForward, bringLaneForward, bringMainForward, laneAway, returnBeforeScopeChange, secondaryWatching, secondWindowHeld, setForwarder, type Forwarder } from "./holder";
import type { Target } from "./protocol";

const reset = () => {
  displayState.set({ phase: "main", laneId: null, away: false, note: null, focused: false });
  resetAskDisplay();
  setForwarder(null);
};
beforeEach(reset);
afterEach(reset);

/** A forwarder that notes what it was asked, and answers as the test says. */
function forwarder(over: Partial<Forwarder> = {}) {
  const calls: string[] = [];
  const next: Forwarder = {
    forward: async (target: Target) => (calls.push(`forward ${JSON.stringify(target)}`), true),
    main: async () => void calls.push("main"),
    held: async () => (calls.push("held"), true),
    giveBack: async () => void calls.push("giveBack"),
    ...over,
  };
  setForwarder(next);
  return calls;
}
const inWindow = (laneId = "lane-1", chat = "agent:lane-1") => {
  displayState.set({ phase: "secondary", laneId, away: true });
  return holdAsks(chat);
};

describe("taking the person to a lane", () => {
  it("brings the window forward when the lane is in it, and moves nothing else", async () => {
    const calls = forwarder();
    inWindow();
    expect(laneAway("lane-1")).toBe(true);
    expect(await bringLaneForward("lane-1")).toBe(true);
    expect(await bringChatForward("agent:lane-1")).toBe(true);
    expect(calls).toEqual(['forward {"kind":"lane","laneId":"lane-1"}', 'forward {"kind":"lane","laneId":"lane-1"}']);
  });

  it("is false for a lane main shows, with the shell never asked and nothing given back", async () => {
    const calls = forwarder();
    // nothing is away
    expect(await bringLaneForward("lane-1")).toBe(false);
    expect(await bringChatForward("agent:lane-1")).toBe(false);
    // another lane is in the window, and another chat holds the asks
    inWindow("lane-2", "agent:lane-2");
    expect(laneAway("lane-1")).toBe(false);
    expect(await bringLaneForward("lane-1")).toBe(false);
    expect(await bringChatForward("agent:lane-1")).toBe(false);
    expect(calls).toEqual([]);
  });

  it("gives the lane back first when its window cannot come forward, so the card is shown where main shows it", async () => {
    const calls = forwarder({ forward: async () => false });
    inWindow();
    expect(await bringLaneForward("lane-1")).toBe(false);
    expect(calls).toEqual(["giveBack"]);
    // a shell that did not answer is the same as a window it does not hold
    const failing = forwarder({ forward: async () => Promise.reject("not_available") });
    expect(await bringChatForward("agent:lane-1")).toBe(false);
    expect(failing).toEqual(["giveBack"]);
    // and a lane that could not be given back is still not taken to a window that is not there
    forwarder({ forward: async () => false, giveBack: async () => Promise.reject(new Error("busy")) });
    expect(await bringLaneForward("lane-1")).toBe(false);
  });

  it("is false with no forwarder at all, as in a page with no shell", async () => {
    inWindow();
    expect(await bringLaneForward("lane-1")).toBe(false);
    expect(await bringForward({ kind: "session-terminal", sessionId: "s1" })).toBe(false);
    await expect(bringMainForward()).resolves.toBeUndefined();
    expect(await secondWindowHeld()).toBe(false);
  });
});

describe("taking the person to a terminal, or to main", () => {
  it("asks the shell about exactly the target it was given, and believes only a true", async () => {
    const calls = forwarder();
    const terminal: Target = { kind: "session-terminal", sessionId: "s1" };
    expect(await bringForward(terminal)).toBe(true);
    expect(calls).toEqual(['forward {"kind":"session-terminal","sessionId":"s1"}']);
    for (const answer of [false, undefined, "yes", 1] as unknown as boolean[]) {
      forwarder({ forward: async () => answer });
      expect(await bringForward(terminal), String(answer)).toBe(false);
    }
    forwarder({ forward: async () => Promise.reject(new Error("no")) });
    expect(await bringForward(terminal)).toBe(false);
  });

  it("brings main forward and says whether the second window is held, never throwing", async () => {
    const calls = forwarder();
    await bringMainForward();
    expect(await secondWindowHeld()).toBe(true);
    expect(calls).toEqual(["main", "held"]);
    forwarder({ main: async () => Promise.reject(new Error("no window")), held: async () => Promise.reject(new Error("no shell")) });
    await expect(bringMainForward()).resolves.toBeUndefined();
    expect(await secondWindowHeld()).toBe(false);
  });
});

describe("looking at a lane in the second window", () => {
  it("is watching only while the window holds that chat's lane and has the keyboard", () => {
    expect(secondaryWatching("agent:lane-1")).toBe(false);
    const give = inWindow();
    // in the window, and the person is elsewhere
    expect(secondaryWatching("agent:lane-1")).toBe(false);
    displayState.set({ focused: true });
    expect(secondaryWatching("agent:lane-1")).toBe(true);
    // not another chat's lane
    expect(secondaryWatching("agent:other")).toBe(false);
    give();
    expect(secondaryWatching("agent:lane-1")).toBe(false);
  });
});

// Item 163m: the store's switch of shop asks here first, and the display's answer is what it goes by.
describe("before a switch of shop", () => {
  it("may go on with no forwarder, with a forwarder that has no window to settle, and when the display cannot say", async () => {
    expect(await returnBeforeScopeChange()).toBe(true);
    forwarder();
    expect(await returnBeforeScopeChange()).toBe(true);
    forwarder({
      scopeChanging: async () => {
        throw new Error("the display did not answer");
      },
    });
    expect(await returnBeforeScopeChange()).toBe(true);
  });

  it("waits for the display to bring the lane back, and says the switch should wait when the display says so", async () => {
    let answer!: (ok: boolean) => void;
    const calls = forwarder({ scopeChanging: () => new Promise<boolean>((resolve) => (answer = resolve)) });
    let settled: boolean | undefined;
    void returnBeforeScopeChange().then((ok) => (settled = ok));
    await Promise.resolve();
    expect(settled).toBeUndefined();
    answer(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    // it moves no window and brings nothing forward of its own
    expect(calls).toEqual([]);
  });
});
