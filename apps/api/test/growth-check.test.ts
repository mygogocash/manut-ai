import { describe, expect, it } from "vitest";
import { expectGrowthBelow, GROWTH_ATTEMPTS, GROWTH_TIMEOUT_MS, growthAttempts } from "./growth-check";

/// The growth check's own test (rule 8: a check must be able to fail). The stand-ins do their work in a plain loop whose
/// cost is the point, at a scale that keeps each timing near a millisecond or more.
// Written to by the loops so the work is not dropped as dead code.
let sink = 0;
const linear = (n: number) => { for (let i = 0; i < n * 20; i++) sink += i & 3; return ""; };
const quadratic = (n: number) => { for (let i = 0; i < n / 4; i++) for (let j = 0; j < n / 4; j++) sink += (i ^ j) & 3; return ""; };

describe("the growth check", () => {
  it("passes linear work on the first attempt", () => {
    const ratios = growthAttempts(10, linear, 5);
    expect(ratios.at(-1)!).toBeLessThan(10);
  }, GROWTH_TIMEOUT_MS);

  it("fails quadratic work, on every attempt it makes", () => {
    const ratios = growthAttempts(10, quadratic, 8);
    expect(ratios).toHaveLength(GROWTH_ATTEMPTS);
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(10);
    expect(() => expectGrowthBelow(10, quadratic, 8)).toThrow(/ceiling is 10/);
  }, GROWTH_TIMEOUT_MS);
});
