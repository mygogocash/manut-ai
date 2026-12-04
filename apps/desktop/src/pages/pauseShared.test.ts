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
