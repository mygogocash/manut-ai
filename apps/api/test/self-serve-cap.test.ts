import { describe, expect, it } from "vitest";
import { DEFAULT_CAP_SATANG } from "../src/model-price";
import {
  freeCapOrOff,
  isFreeCap,
  MAX_SELF_SERVE_FREE_CAP_SATANG,
  SELF_SERVE_FREE_CAP_OFF,
  selfServeFreeCap,
  shownCap,
  teamCap,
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

// Item 305c: the wiring's pure pieces. The meter asks `teamCap`; every reader asks `shownCap`.
describe("freeCapOrOff", () => {
  it("is the number when the var reads, and off when it is unset or cannot be read", () => {
    expect(freeCapOrOff({})).toBe(SELF_SERVE_FREE_CAP_OFF);
    expect(freeCapOrOff({ SELF_SERVE_FREE_CAP_SATANG: "2000" })).toBe(2_000);
    expect(freeCapOrOff({ SELF_SERVE_FREE_CAP_SATANG: MAX_SELF_SERVE_FREE_CAP_SATANG })).toBe(MAX_SELF_SERVE_FREE_CAP_SATANG);
    for (const value of [MAX_SELF_SERVE_FREE_CAP_SATANG + 1, "20001", "2,000", "-1", "", 2.5, "x"]) {
      expect(freeCapOrOff({ SELF_SERVE_FREE_CAP_SATANG: value }), String(value)).toBe(SELF_SERVE_FREE_CAP_OFF);
    }
  });
});

describe("isFreeCap", () => {
  it("takes a whole number from off to the maximum, and nothing else", () => {
    for (const value of [0, 1, MAX_SELF_SERVE_FREE_CAP_SATANG]) expect(isFreeCap(value), String(value)).toBe(true);
    for (const value of [-1, MAX_SELF_SERVE_FREE_CAP_SATANG + 1, 1.5, "2000", null, undefined, NaN]) {
      expect(isFreeCap(value), String(value)).toBe(false);
    }
  });
});

describe("teamCap", () => {
  const base = { capOverride: null, defaultCapSatang: DEFAULT_CAP_SATANG };

  it("gives a counted-in team the cap it always had, whatever the free cap", () => {
    expect(teamCap({ ...base, teamWaits: false, freeCapSatang: 2_000 })).toEqual({ capSatang: DEFAULT_CAP_SATANG,
      source: "default", freeCap: false });
    expect(teamCap({ ...base, capOverride: { capSatang: 0 }, teamWaits: false, freeCapSatang: 0 })).toEqual({ capSatang: 0,
      source: "override", freeCap: false });
  });

  it("is null for a waiting team while the free cap is off, so the meter refuses not_counted_in", () => {
    expect(teamCap({ ...base, teamWaits: true, freeCapSatang: SELF_SERVE_FREE_CAP_OFF })).toBeNull();
  });

  it("holds a waiting team to the smaller of the free cap and its counted-in cap", () => {
    expect(teamCap({ ...base, teamWaits: true, freeCapSatang: 2_000 })).toEqual({ capSatang: 2_000, source: "free",
      freeCap: true });
    expect(teamCap({ ...base, capOverride: { capSatang: 500 }, teamWaits: true, freeCapSatang: 2_000 })).toEqual({
      capSatang: 500, source: "override", freeCap: true });
  });
});

describe("shownCap", () => {
  it("shows a waiting team the counted-in cap, as before item 305c, while the free cap is off or unreadable", () => {
    for (const env of [{}, { SELF_SERVE_FREE_CAP_SATANG: "0" }, { SELF_SERVE_FREE_CAP_SATANG: "nope" }]) {
      expect(shownCap(env, DEFAULT_CAP_SATANG, { capOverride: null, teamWaits: true })).toEqual({
        capSatang: DEFAULT_CAP_SATANG, source: "default", freeCap: false });
    }
  });

  it("shows the free cap the meter holds a waiting team to, and nothing new for a counted-in one", () => {
    const env = { SELF_SERVE_FREE_CAP_SATANG: "2000" };
    expect(shownCap(env, DEFAULT_CAP_SATANG, { capOverride: null, teamWaits: true })).toEqual({ capSatang: 2_000,
      source: "free", freeCap: true });
    expect(shownCap(env, DEFAULT_CAP_SATANG, { capOverride: null })).toEqual({ capSatang: DEFAULT_CAP_SATANG,
      source: "default", freeCap: false });
  });
});
