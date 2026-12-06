// The pace of a live region's words (item 324, the flow's "updated at most every 5s").
import { describe, expect, it } from "vitest";
import { PACE_MS, paceWait } from "./paced";

describe("paceWait", () => {
  it("is five seconds, the flow's own number", () => {
    expect(PACE_MS).toBe(5000);
  });

  it("waits out what is left of the interval after the last word", () => {
    expect(paceWait(1000, 1000)).toBe(5000);
    expect(paceWait(1000, 3500)).toBe(2500);
    expect(paceWait(1000, 5999)).toBe(1);
  });

  it("says the word at once once the interval has passed, and never waits a negative time", () => {
    expect(paceWait(1000, 6000)).toBe(0);
    expect(paceWait(1000, 60_000)).toBe(0);
  });

  it("takes another interval where the caller wants one", () => {
    expect(paceWait(0, 1000, 2000)).toBe(1000);
  });
});
