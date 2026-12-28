import { describe, expect, it } from "vitest";
import { moved } from "./flip";

describe("moved", () => {
  it("reports the rows that changed place, by how far they must travel back", () => {
    const m = moved(new Map([["a", 0], ["b", 40], ["c", 80]]), new Map([["b", 0], ["a", 40], ["c", 80]]));
    expect(m.get("a")).toBe(-40);
    expect(m.get("b")).toBe(40);
    expect(m.has("c")).toBe(false);
  });

  it("leaves a new row alone and ignores a sub-pixel change", () => {
    expect(moved(new Map([["a", 0]]), new Map([["a", 0.4], ["n", 40]])).size).toBe(0);
  });

  it("continues smoothly from the painted position when a second remove interrupts an in-flight slide", () => {
    // After remove 1, row c rested at 44 while still visually +20px below (at 64).
    // Remove 2 moves c's resting top to 0, so c must start from +64px (0 + 64 = 64) with no jump.
    const m = moved(new Map([["c", 44], ["d", 88]]), new Map([["c", 0], ["d", 44]]), new Map([["c", 20], ["d", 20]]));
    expect(m.get("c")).toBe(64);
    expect(m.get("d")).toBe(64);
  });

  it("reverses cleanly from the painted position when Undo runs mid-slide", () => {
    // Row c rested at 44 with +20px residual (painted at 64). Undo pushes c back to 88, so it reverses from -24px (88 - 24 = 64).
    const m = moved(new Map([["c", 44]]), new Map([["c", 88]]), new Map([["c", 20]]));
    expect(m.get("c")).toBe(-24);
  });

  it("finishes a still-sliding row whose resting top did not change", () => {
    const m = moved(new Map([["b", 44]]), new Map([["b", 44]]), new Map([["b", 18]]));
    expect(m.get("b")).toBe(18);
  });
});
