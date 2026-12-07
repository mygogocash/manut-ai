import { describe, expect, it } from "vitest";
import { DEFAULT_CAP_SATANG } from "../src/model-price";
import {
  MAX_SELF_SERVE_FREE_CAP_SATANG,
  SELF_SERVE_FREE_CAP_OFF,
  selfServeFreeCap,
  waitingTeamCap,
} from "../src/self-serve-cap";

// Item 305b: the free cap's design, with the var unset everywhere. A waiting team spends nothing until the owner sets
// a number, and then never more than that number or its counted-in cap, whichever is smaller.
describe("selfServeFreeCap", () => {
  it("is off when the var is unset, so a waiting team keeps waiting", () => {
    expect(selfServeFreeCap({})).toEqual({ ok: true, capSatang: SELF_SERVE_FREE_CAP_OFF });
    expect(SELF_SERVE_FREE_CAP_OFF).toBe(0);
  });

  it("reads a whole number of satang, quoted or bare, up to a paying shop's default month", () => {
    expect(selfServeFreeCap({ SELF_SERVE_FREE_CAP_SATANG: "2000" })).toEqual({ ok: true, capSatang: 2_000 });
    expect(selfServeFreeCap({ SELF_SERVE_FREE_CAP_SATANG: 2_000 })).toEqual({ ok: true, capSatang: 2_000 });
    expect(selfServeFreeCap({ SELF_SERVE_FREE_CAP_SATANG: "0" })).toEqual({ ok: true, capSatang: 0 });
    expect(MAX_SELF_SERVE_FREE_CAP_SATANG).toBe(DEFAULT_CAP_SATANG);
    expect(selfServeFreeCap({ SELF_SERVE_FREE_CAP_SATANG: String(MAX_SELF_SERVE_FREE_CAP_SATANG) })).toEqual({
      ok: true,
      capSatang: MAX_SELF_SERVE_FREE_CAP_SATANG,
    });
  });

  it("names the setting for one satang past the maximum and for anything that is not a whole number", () => {
    const refused = { ok: false, setting: "SELF_SERVE_FREE_CAP_SATANG" };
    expect(selfServeFreeCap({ SELF_SERVE_FREE_CAP_SATANG: MAX_SELF_SERVE_FREE_CAP_SATANG + 1 })).toEqual(refused);
    expect(selfServeFreeCap({ SELF_SERVE_FREE_CAP_SATANG: String(MAX_SELF_SERVE_FREE_CAP_SATANG + 1) })).toEqual(refused);
    for (const value of ["20.00", "2,000", "-1", "", " 2000", "฿20", 20.5, -1]) {
      expect(selfServeFreeCap({ SELF_SERVE_FREE_CAP_SATANG: value })).toEqual(refused);
    }
  });
});

describe("waitingTeamCap", () => {
  const counted = { capSatang: DEFAULT_CAP_SATANG, source: "default" as const };

  it("keeps the team waiting while the free cap is off", () => {
    expect(waitingTeamCap(0, counted)).toBeNull();
    // Not a whole number is never a cap: the team waits rather than spending against a guess.
    expect(waitingTeamCap(Number.NaN, counted)).toBeNull();
    expect(waitingTeamCap(1.5, counted)).toBeNull();
    expect(waitingTeamCap(-1, counted)).toBeNull();
  });

  it("holds a waiting team to the free cap when it is the smaller", () => {
    expect(waitingTeamCap(2_000, counted)).toEqual({ capSatang: 2_000, source: "free" });
  });

  it("lets an operator's lower override win, zero included", () => {
    expect(waitingTeamCap(2_000, { capSatang: 500, source: "override" })).toEqual({ capSatang: 500, source: "override" });
    expect(waitingTeamCap(2_000, { capSatang: 0, source: "override" })).toEqual({ capSatang: 0, source: "override" });
  });

  it("never raises a team's room above its counted-in cap", () => {
    expect(waitingTeamCap(MAX_SELF_SERVE_FREE_CAP_SATANG, { capSatang: 1_000, source: "default" })).toEqual({
      capSatang: 1_000,
      source: "default",
    });
    expect(waitingTeamCap(1_000, { capSatang: 1_000, source: "default" })).toEqual({ capSatang: 1_000, source: "default" });
  });
});
