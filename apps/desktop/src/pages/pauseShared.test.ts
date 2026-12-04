// What the app knows of Pause everyone, shared by the banner over every page and My team (pauseShared.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamState } from "../runtime/mission";
import { sharedPause } from "./pauseShared";

const paused: TeamState = { paused: true, since: 1_000, members: ["nam"], routines: 0, running: [], holds: "team" };
afterEach(() => sharedPause.set(null));

describe("the shared pause state", () => {
  it("is null until somebody reads the team: no banner is drawn for a state nobody has read", () => {
    expect(sharedPause.get()).toBeNull();
  });

  it("holds what was read and tells every listener once per change", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = sharedPause.subscribe(a);
    sharedPause.subscribe(b);
    sharedPause.set(paused);
    expect(sharedPause.get()).toBe(paused);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    // the same state set again is no change
    sharedPause.set(paused);
    expect(a).toHaveBeenCalledTimes(1);
    // a resume is a change, and a listener that left hears nothing more
    offA();
    sharedPause.set({ ...paused, paused: false, since: null });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });

  it("can be put back to unknown, as when the switcher shows a shop the person only helps at", () => {
    sharedPause.set(paused);
    sharedPause.set(null);
    expect(sharedPause.get()).toBeNull();
  });
});

describe("an operation outranks the reads that were on their way when it answered (CodeRabbit, 5 Dec 2026)", () => {
  const resumed: TeamState = { ...paused, paused: false, since: null };

  /** The banner's way of reading: take the mark as the read begins, and put what it found only if it is still the newest word. */
  const read = (found: TeamState) => {
    const at = sharedPause.mark();
    return () => {
      if (sharedPause.since(at)) sharedPause.set(found);
    };
  };

  it("drops a read that began before a Resume answered and was answered after it, so the banner does not come back", () => {
    // whether the read was sent before the Resume or while it was on its way, nothing says which the runtime met first, so the
    // operation's answer stands
    sharedPause.set(paused);
    const answers = read(paused);
    sharedPause.settle(resumed);
    answers();
    expect(sharedPause.get()).toBe(resumed);
  });

  it("keeps a read that began after the operation answered, and one that was answered before it", () => {
    const early = read(paused);
    early();
    expect(sharedPause.get()).toBe(paused);
    sharedPause.settle(resumed);
    read(paused)();
    expect(sharedPause.get()).toBe(paused);
  });

  it("is counted for every operation, so a read is dropped by the second of two that answered while it waited", () => {
    const answers = read(paused);
    sharedPause.settle(resumed);
    sharedPause.settle({ ...resumed, members: ["nam", "pim"] });
    answers();
    expect(sharedPause.get()?.members).toEqual(["nam", "pim"]);
  });

  it("tells the listeners as it settles, once", () => {
    const heard = vi.fn();
    const off = sharedPause.subscribe(heard);
    sharedPause.settle(paused);
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});
