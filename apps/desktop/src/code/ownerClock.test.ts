// The lane's clock hook (`useOwnerClock` in src/code/ownerButton.tsx, item 251d, CodeRabbit's review of #404): a timer that fires before
// the read is five minutes old on the wall clock must be set again for the time that is left, or Merge stays up past the limit. This app's
// tests have no DOM, so react's two hooks are replaced by a small stand-in that keeps one state and one effect, and runs an effect again
// only when its dependencies changed, as react does.
import { afterEach, describe, expect, it, vi } from "vitest";

const again: { draw: () => void } = { draw: () => {} };
const slot: { state?: number; deps?: unknown[]; clear?: () => void; effect?: () => (() => void) | void } = {};

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: () => number) => {
    slot.state ??= init();
    return [
      slot.state,
      (v: number) => {
        slot.state = v;
        again.draw();
      },
    ];
  },
  useEffect: (effect: () => (() => void) | void, deps: unknown[]) => {
    slot.effect = () => {
      const changed = !slot.deps || deps.some((d, i) => !Object.is(d, slot.deps![i]));
      if (!changed) return;
      slot.clear?.();
      slot.deps = deps;
      slot.clear = effect() as () => void;
    };
  },
}));

import { useOwnerClock } from "./ownerButton";

let until: number | null = null;
// named as a hook only so the lint rule that wants hooks called from hooks is satisfied: this is the stand-in for react drawing the component
const useRender = () => {
  useOwnerClock(until);
  slot.effect?.();
};
again.draw = useRender;

afterEach(() => {
  vi.useRealTimers();
  for (const k of Object.keys(slot)) delete (slot as Record<string, unknown>)[k];
});

describe("the lane's clock sets its timer again when it fires early", () => {
  it("draws once more at the moment, though the wall clock said it was still early the first time", () => {
    vi.useFakeTimers({ now: 1_000 });
    let wall = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => wall);
    until = 6_000;
    useRender();
    expect(vi.getTimerCount()).toBe(1);
    // the timer fires after its 5 seconds, but the wall clock has only moved 3, so the time read is still before `until`
    wall = 4_000;
    vi.advanceTimersByTime(5_000);
    expect(slot.state).toBe(4_000);
    // the hook set a timer again for the 2 seconds that are left
    expect(vi.getTimerCount()).toBe(1);
    wall = 6_000;
    vi.advanceTimersByTime(2_000);
    expect(slot.state).toBe(6_000);
    // and now that the moment has come, with `until` gone for the new draw, it sets nothing
    until = null;
    useRender();
    expect(vi.getTimerCount()).toBe(0);
  });
});
