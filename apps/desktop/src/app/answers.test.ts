// The person's own answers, kept for Needs you's "You answered N today" (item 362). The clock and the zone are always given, never the
// host's: every instant is a literal UTC time and every zone is named, so no test depends on where or when the suite runs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetShop, sessionFor } from "../runtime/http";
import { clearHalfDone } from "./signOutClear";
import {
  ANSWERS_KEEP_MS,
  ANSWERS_KEPT_PER_WORKSPACE,
  ANSWERS_KEPT_WORKSPACES,
  ANSWERS_KEY,
  ANSWERS_MAX_STORED_CHARS,
  answerTicket,
  answeredToday,
  answersVersion,
  clearAnswers,
  dayStartIn,
  nextDayStartIn,
  recordAnswer,
  reloadAnswers,
  subscribeAnswers,
} from "./answers";

const memory = new Map<string, string>();
const BANGKOK = "Asia/Bangkok";
const NEW_YORK = "America/New_York";
const HOUR = 3_600_000;
/** 11 December 2026, 13:00 in Bangkok (UTC+7, no clock change): its day began at 2026-12-10T17:00Z. */
const NOW = Date.UTC(2026, 11, 11, 6, 0, 0);

beforeEach(() => {
  memory.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  });
  reloadAnswers();
});
afterEach(() => vi.unstubAllGlobals());

/** What the stored text holds, by workspace, as ask ids: what a person's next start would read. */
function stored(): Record<string, string[]> {
  const raw = memory.get(ANSWERS_KEY);
  if (raw === undefined) return {};
  const parsed = JSON.parse(raw) as { w: [string, [string, number][]][] };
  return Object.fromEntries(parsed.w.map(([workspace, mine]) => [workspace, mine.map(([id]) => id)]));
}

describe("the day an answer belongs to is the workspace's, in its own zone", () => {
  it("starts at local midnight in the zone given, so the same instant is a different day in another zone", () => {
    expect(dayStartIn(BANGKOK, NOW)).toBe(Date.UTC(2026, 11, 10, 17, 0, 0));
    // 06:00Z is 01:00 on 11 December in New York (UTC-5), whose day began five hours before
    expect(dayStartIn(NEW_YORK, NOW)).toBe(Date.UTC(2026, 11, 11, 5, 0, 0));
    // one second before midnight there is still the day before; the midnight itself starts the next
    expect(dayStartIn(BANGKOK, Date.UTC(2026, 11, 10, 16, 59, 59))).toBe(Date.UTC(2026, 11, 9, 17, 0, 0));
    expect(dayStartIn(BANGKOK, Date.UTC(2026, 11, 10, 17, 0, 0))).toBe(Date.UTC(2026, 11, 10, 17, 0, 0));
  });

  it("follows a clock change: a 23-hour day starts at its own midnight and the next one at the new offset's", () => {
    // New York, 8 March 2026: the clocks go forward at 02:00, so the day is 23 hours, from 05:00Z (EST) to 04:00Z (EDT)
    const noon = Date.UTC(2026, 2, 8, 16, 0, 0);
    expect(dayStartIn(NEW_YORK, noon)).toBe(Date.UTC(2026, 2, 8, 5, 0, 0));
    expect(nextDayStartIn(NEW_YORK, noon)).toBe(Date.UTC(2026, 2, 9, 4, 0, 0));
    // and the day after is a normal one on the new offset
    expect(dayStartIn(NEW_YORK, Date.UTC(2026, 2, 9, 4, 0, 0))).toBe(Date.UTC(2026, 2, 9, 4, 0, 0));
  });

  it("starts a day whose midnight does not exist at its first moment, never in the day before", () => {
    // Santiago, 6 September 2026: at midnight the clocks go to 01:00, so the day's first moment is 01:00 (04:00Z)
    expect(dayStartIn("America/Santiago", Date.UTC(2026, 8, 6, 15, 0, 0))).toBe(Date.UTC(2026, 8, 6, 4, 0, 0));
    expect(dayStartIn("America/Santiago", Date.UTC(2026, 8, 6, 3, 59, 0))).toBe(Date.UTC(2026, 8, 5, 4, 0, 0));
  });

  it("falls back to this computer's midnight for a zone this platform does not know, and never throws", () => {
    const d = new Date(NOW);
    expect(dayStartIn("Not/A_Zone", NOW)).toBe(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime());
  });
});

describe("recording and counting answers", () => {
  it("ignores an answer ahead of the clock until its time comes", () => {
    recordAnswer("shop-a", "later", NOW + 1);
    reloadAnswers();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(answeredToday("shop-a", NOW + 1, BANGKOK)).toBe(1);
  });

  it("counts the answers since midnight in the zone, and the same answers count differently in another zone", () => {
    const before = Date.UTC(2026, 11, 10, 16, 59, 59); // 23:59:59 on 10 December in Bangkok
    const atMidnight = Date.UTC(2026, 11, 10, 17, 0, 0); // 00:00:00 on 11 December
    const later = Date.UTC(2026, 11, 11, 5, 0, 0); // midnight in New York
    recordAnswer("shop-a", "ask-1", before);
    recordAnswer("shop-a", "ask-2", atMidnight);
    recordAnswer("shop-a", "ask-3", later);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(2);
    expect(answeredToday("shop-a", NOW, NEW_YORK)).toBe(1);
  });

  it("is one count for an ask however many times its answer is delivered, and the first moment is kept", () => {
    const told = vi.fn();
    const stop = subscribeAnswers(told);
    const v = answersVersion();
    recordAnswer("shop-a", "ask-1", Date.UTC(2026, 11, 10, 16, 0, 0)); // yesterday in Bangkok
    recordAnswer("shop-a", "ask-1", Date.UTC(2026, 11, 11, 5, 0, 0)); // a replay, later: it is not a new answer, nor a move to today
    recordAnswer("shop-a", "ask-1", Date.UTC(2026, 11, 11, 5, 0, 1));
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(stored()).toEqual({ "shop-a": ["ask-1"] });
    expect(answersVersion()).toBe(v + 1);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
    recordAnswer("shop-a", "ask-2", NOW);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("keeps each workspace's answers apart, whatever the names of the workspace and the ask are", () => {
    recordAnswer("shop-a", "ask-1", NOW);
    recordAnswer("shop-b", "ask-1", NOW);
    recordAnswer("shop-b", "ask-2", NOW);
    recordAnswer("", "ask-1", NOW);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
    expect(answeredToday("shop-b", NOW, BANGKOK)).toBe(2);
    expect(answeredToday("", NOW, BANGKOK)).toBe(1);
    expect(answeredToday("shop-c", NOW, BANGKOK)).toBe(0);
    // names an object would take for its own
    recordAnswer("__proto__", "constructor", NOW);
    recordAnswer("__proto__", "__proto__", NOW);
    expect(answeredToday("__proto__", NOW, BANGKOK)).toBe(2);
    expect(answeredToday("constructor", NOW, BANGKOK)).toBe(0);
    expect(answeredToday("toString", NOW, BANGKOK)).toBe(0);
    expect(typeof ({} as { toString: unknown }).toString).toBe("function");
  });

  it("ignores a moment that is not a number", () => {
    recordAnswer("shop-a", "ask-1", Number.NaN);
    recordAnswer("shop-a", "ask-2", Number.POSITIVE_INFINITY);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(memory.has(ANSWERS_KEY)).toBe(false);
  });
});

describe("the limits of what is kept", () => {
  it("keeps the newest answers of a workspace, and drops the oldest at the limit plus one", () => {
    for (let i = 0; i <= ANSWERS_KEPT_PER_WORKSPACE; i += 1) recordAnswer("shop-a", `ask-${i}`, NOW - 3_600_000 + i * 1_000);
    const kept = stored()["shop-a"]!;
    expect(kept).toHaveLength(ANSWERS_KEPT_PER_WORKSPACE);
    expect(kept).not.toContain("ask-0");
    expect(kept).toContain("ask-1");
    expect(kept).toContain(`ask-${ANSWERS_KEPT_PER_WORKSPACE}`);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(ANSWERS_KEPT_PER_WORKSPACE);
  });

  it("keeps exactly the limit when there are exactly that many", () => {
    for (let i = 0; i < ANSWERS_KEPT_PER_WORKSPACE; i += 1) recordAnswer("shop-a", `ask-${i}`, NOW - 3_600_000 + i * 1_000);
    expect(stored()["shop-a"]).toHaveLength(ANSWERS_KEPT_PER_WORKSPACE);
    expect(stored()["shop-a"]).toContain("ask-0");
  });

  it("keeps the workspaces answered in most recently, and drops the quietest at the limit plus one", () => {
    for (let i = 0; i <= ANSWERS_KEPT_WORKSPACES; i += 1) recordAnswer(`shop-${i}`, "ask", NOW - 3_600_000 + i * 1_000);
    const names = Object.keys(stored());
    expect(names).toHaveLength(ANSWERS_KEPT_WORKSPACES);
    expect(names).not.toContain("shop-0");
    expect(names).toContain("shop-1");
    expect(names).toContain(`shop-${ANSWERS_KEPT_WORKSPACES}`);
  });

  it("keeps an answer for two days exactly and forgets it one millisecond later", () => {
    recordAnswer("shop-a", "old", NOW);
    recordAnswer("shop-a", "at-the-limit", NOW + ANSWERS_KEEP_MS);
    expect(stored()["shop-a"]).toEqual(["old", "at-the-limit"]);
    recordAnswer("shop-a", "past-it", NOW + ANSWERS_KEEP_MS + 1);
    expect(stored()["shop-a"]).toEqual(["at-the-limit", "past-it"]);
  });

  it("holds two days, which is always more than today in any zone", () => {
    // the day that began longest ago is the one whose zone is furthest ahead of the instant; none is more than 26 hours old
    expect(ANSWERS_KEEP_MS).toBeGreaterThanOrEqual(26 * HOUR);
  });
});

describe("what is stored", () => {
  it("drops oldest entries across full buckets so long ids survive a reload", () => {
    // Seed both count caps in one write, then grow as many keys as fit to 120 characters.
    const w = Array.from({ length: ANSWERS_KEPT_WORKSPACES }, (_, shop) => [
      String(shop), Array.from({ length: ANSWERS_KEPT_PER_WORKSPACE }, (_, i) => [String(i), NOW - 10_000 + i * ANSWERS_KEPT_WORKSPACES + shop] as const),
    ] as const);
    const encode = () => JSON.stringify({ v: 1, w });
    let room = ANSWERS_MAX_STORED_CHARS - encode().length;
    for (const [, entries] of w) {
      for (const [i, [id, at]] of entries.entries()) {
        const extra = Math.min(room, 120 - id.length);
        entries[i] = [id.padStart(id.length + extra, "a"), at];
        room -= extra;
      }
    }
    memory.set(ANSWERS_KEY, encode());
    expect(memory.get(ANSWERS_KEY)).toHaveLength(ANSWERS_MAX_STORED_CHARS);
    reloadAnswers();
    const last = String(ANSWERS_KEPT_WORKSPACES - 1);
    const newest = "x".repeat(120);
    recordAnswer(last, newest, NOW);
    expect(memory.get(ANSWERS_KEY)!.length).toBeLessThanOrEqual(ANSWERS_MAX_STORED_CHARS);
    expect(stored()["0"]).not.toContain(w[0]![1][0]![0]);
    expect(stored()[last]).toContain(newest);
    reloadAnswers();
    expect(answeredToday(last, NOW, BANGKOK)).toBe(ANSWERS_KEPT_PER_WORKSPACE);
    expect(answeredToday("0", NOW, BANGKOK)).toBe(ANSWERS_KEPT_PER_WORKSPACE - 1);
  });

  it("is read again by the next start: the same count, from the saved text alone", () => {
    recordAnswer("shop-a", "ask-1", NOW);
    recordAnswer("shop-a", "ask-2", NOW - HOUR);
    reloadAnswers();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(2);
  });

  it("reads nothing from text it did not write, and then writes its own", () => {
    for (const bad of ["{not json", "[]", "null", '{"v":2,"w":[["shop-a",[["x",1]]]]}', '{"v":1,"w":"no"}']) {
      memory.set(ANSWERS_KEY, bad);
      reloadAnswers();
      expect(answeredToday("shop-a", NOW, BANGKOK), bad).toBe(0);
    }
    recordAnswer("shop-a", "ask-1", NOW);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
    expect(stored()).toEqual({ "shop-a": ["ask-1"] });
  });

  it("takes the entries that are well formed and skips the others", () => {
    memory.set(ANSWERS_KEY, JSON.stringify({ v: 1, w: [["shop-a", [["ok", NOW], ["no-time", "now"], [5, NOW], ["nan", null]]], 7, ["shop-b", "no"], ["shop-c", []]] }));
    reloadAnswers();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
    expect(answeredToday("shop-b", NOW, BANGKOK)).toBe(0);
  });

  it("reads text of exactly the limit and not text one unit longer", () => {
    const body = (pad: string) => JSON.stringify({ v: 1, w: [["shop-a", [["ask-1", NOW]]]], pad });
    const room = ANSWERS_MAX_STORED_CHARS - body("").length;
    memory.set(ANSWERS_KEY, body("x".repeat(room)));
    expect(memory.get(ANSWERS_KEY)!.length).toBe(ANSWERS_MAX_STORED_CHARS);
    reloadAnswers();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
    memory.set(ANSWERS_KEY, body("x".repeat(room + 1)));
    reloadAnswers();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
  });

  it("holds the count for this run when the storage refuses the write", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => undefined,
    });
    reloadAnswers();
    expect(() => recordAnswer("shop-a", "ask-1", NOW)).not.toThrow();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
  });
});

describe("signing out forgets every answer, once, from wherever it is called", () => {
  it("clears the memory and the storage and tells the page", () => {
    recordAnswer("shop-a", "ask-1", NOW);
    recordAnswer("shop-b", "ask-2", NOW);
    const told = vi.fn();
    const stop = subscribeAnswers(told);
    const v = answersVersion();
    clearAnswers();
    stop();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(answeredToday("shop-b", NOW, BANGKOK)).toBe(0);
    expect(memory.has(ANSWERS_KEY)).toBe(false);
    expect(answersVersion()).toBe(v + 1);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("is what the app's own forgetting of the shop does, and so is signing out of a session", async () => {
    recordAnswer("shop-a", "ask-1", NOW);
    await forgetShop();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(memory.has(ANSWERS_KEY)).toBe(false);
    recordAnswer("shop-a", "ask-2", NOW);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
    await sessionFor("https://signout-answers.test").signOut();
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(memory.has(ANSWERS_KEY)).toBe(false);
  });

  it("drops an answer that was on its way when it happened, so nothing is written after the wipe", () => {
    const ticket = answerTicket();
    clearAnswers();
    recordAnswer("shop-a", "late", NOW, ticket);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(memory.has(ANSWERS_KEY)).toBe(false);
    // an answer that began after it is the new session's own
    recordAnswer("shop-a", "new", NOW, answerTicket());
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
  });

  it("is cleared immediately by deliberate sign-out (`clearHalfDone`), dropping any in-flight answer", () => {
    recordAnswer("shop-a", "before", NOW);
    const inFlight = answerTicket();
    clearHalfDone({ dispatch: () => undefined });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(memory.has(ANSWERS_KEY)).toBe(false);
    recordAnswer("shop-a", "late", NOW, inFlight);
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
  });
});
