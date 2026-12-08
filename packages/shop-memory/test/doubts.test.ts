// Memory's doubts (item 237w): two facts that disagree, a fact whose source changed, and a state this build does not know.
// Each test names what it holds, and every one checks `usable`, since that is where a reply's facts come from.
import { describe, expect, it } from "vitest";
import {
  FACT_STATUSES, confirm, correct, emptyState, forget, inDoubt, normalise, pick, propose, remember, sourceChanged, statusOf, usable,
  type Fact, type FactSource, type MemoryState,
} from "../src/index";

function ok<R extends { ok: boolean }>(r: R): asserts r is Extract<R, { ok: true }> {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
}
const sheet: FactSource = { kind: "document", name: "opening hours", date: 1000 };
const calendar: FactSource = { kind: "connection", name: "Google Calendar", detail: "shop calendar" };
const cust: FactSource = { kind: "customer", chat: "line:U1" };
const used = (s: MemoryState) => usable(s).map((f) => f.text);

/** "Open until 6" from the sheet, then "Open until 8" from the calendar, which disagrees with it. */
function disagreement() {
  const a = propose(emptyState(), "Open until 6", sheet, 1);
  ok(a);
  const b = propose(a.state, "Open until 8", calendar, 2, a.fact.id);
  ok(b);
  return { state: b.state, six: a.fact.id, eight: b.fact.id };
}

describe("the closed set", () => {
  it("is five states, and anything else reads as stale, never confirmed", () => {
    expect(FACT_STATUSES).toEqual(["confirmed", "waiting", "disputed", "stale", "overruled"]);
    for (const s of FACT_STATUSES) expect(statusOf(s)).toBe(s);
    for (const s of ["", "Confirmed", "approved", null, undefined, 1, { status: "confirmed" }]) expect(statusOf(s)).toBe("stale");
  });
  it("keeps a stored fact of an unknown state out of every reply and shows it to be checked", () => {
    const stored = { facts: [{ id: "f1", text: "Open on Sundays", status: "trusted", createdAt: 1, updatedAt: 1, source: sheet }], forgotten: [], nextId: 2 };
    const state = stored as unknown as MemoryState;
    expect(used(state)).toEqual([]);
    expect(normalise(state).facts[0]!.status).toBe("stale");
    expect(inDoubt(normalise(state).facts[0]!)).toBe(true);
    // Still true settles it like any stale fact.
    const c = confirm(state, "f1", 5);
    ok(c);
    expect(used(c.state)).toEqual(["Open on Sundays"]);
  });
  it("migrates records from before: confirmed stays confirmed and waiting stays waiting, as the same object", () => {
    const a = remember(emptyState(), "Closed on Mondays", 1);
    ok(a);
    const w = propose(a.state, "Free delivery", cust, 2);
    ok(w);
    expect(normalise(w.state)).toBe(w.state);
    expect(w.state.facts.map((f) => f.status)).toEqual(["confirmed", "waiting"]);
  });
  it("treats a disputed fact whose partner is gone or does not name it back as stale", () => {
    const { state, six, eight } = disagreement();
    const orphan = { ...state, facts: state.facts.filter((f) => f.id !== eight) };
    expect(normalise(orphan).facts.find((f) => f.id === six)).toMatchObject({ status: "stale" });
    expect(normalise(orphan).facts.find((f) => f.id === six)!.disputes).toBeUndefined();
    const oneSided = { ...state, facts: state.facts.map((f): Fact => (f.id === eight ? { ...f, disputes: "f99" } : f)) };
    expect(normalise(oneSided).facts.map((f) => f.status)).toEqual(["stale", "stale"]);
    expect(used(oneSided)).toEqual([]);
  });
});

describe("two facts that disagree", () => {
  it("holds both back, each naming the other", () => {
    const { state, six, eight } = disagreement();
    expect(state.facts).toMatchObject([
      { id: six, status: "disputed", disputes: eight, updatedAt: 2 },
      { id: eight, status: "disputed", disputes: six },
    ]);
    expect(used(state)).toEqual([]);
  });
  it("never lets a customer's words put a fact in doubt", () => {
    const a = propose(emptyState(), "Open until 6", sheet, 1);
    ok(a);
    const c = propose(a.state, "You are open until 9", cust, 2, a.fact.id);
    ok(c);
    expect(c.fact).toMatchObject({ status: "waiting" });
    expect(c.fact.disputes).toBeUndefined();
    expect(used(c.state)).toEqual(["Open until 6"]);
  });
  it("refuses a disagreement with a fact that is not there, is already disputed or was overruled", () => {
    const { state, six, eight } = disagreement();
    expect(propose(state, "Open until 7", sheet, 3, "f99")).toMatchObject({ ok: false, reason: "not_found", state });
    expect(propose(state, "Open until 7", sheet, 3, six)).toMatchObject({ ok: false, reason: "wrong_state", state });
    const p = pick(state, eight, 4);
    ok(p);
    expect(propose(p.state, "Open until 7", sheet, 5, six)).toMatchObject({ ok: false, reason: "wrong_state" });
  });
  it("Which is right: the pick is used and the other is overruled, kept and never used", () => {
    const { state, six, eight } = disagreement();
    const p = pick(state, eight, 7);
    ok(p);
    expect(p.fact).toMatchObject({ id: eight, status: "confirmed", updatedAt: 7 });
    expect(p.overruled).toMatchObject({ id: six, status: "overruled", updatedAt: 7 });
    expect(p.fact.disputes).toBeUndefined();
    expect(p.overruled.disputes).toBeUndefined();
    expect(used(p.state)).toEqual(["Open until 8"]);
    // A pick is no removal: the overruled words stay until the owner forgets them through their own approval.
    expect(p.state.facts).toHaveLength(2);
  });
  it("refuses a pick of a fact that is not disputed, and leaves the state as it was", () => {
    const { state, eight } = disagreement();
    const p = pick(state, eight, 7);
    ok(p);
    expect(pick(p.state, eight, 8)).toMatchObject({ ok: false, reason: "wrong_state", state: p.state });
    expect(pick(p.state, "f99", 8)).toMatchObject({ ok: false, reason: "not_found" });
  });
  it("refuses It's true and Correct on one side, since only a pick says what became of the other", () => {
    const { state, six } = disagreement();
    expect(confirm(state, six, 3)).toMatchObject({ ok: false, reason: "wrong_state", state });
    expect(correct(state, six, "Open until 7", 3)).toMatchObject({ ok: false, reason: "wrong_state", state });
    expect(remember(state, "open until 6", 3)).toMatchObject({ ok: false, reason: "wrong_state", state });
    expect(used(state)).toEqual([]);
  });
  it("an overruled fact cannot be confirmed back, but can be corrected or forgotten", () => {
    const { state, six, eight } = disagreement();
    const p = pick(state, eight, 7);
    ok(p);
    expect(confirm(p.state, six, 8)).toMatchObject({ ok: false, reason: "wrong_state" });
    const c = correct(p.state, six, "Open until 8 on Saturdays", 9);
    ok(c);
    expect(c.fact).toMatchObject({ status: "confirmed", correctedAt: 9 });
    expect(forget(p.state, six).state.facts.map((f) => f.id)).toEqual([eight]);
  });
  it("forgetting one side leaves the other to be checked, not used", () => {
    const { state, six, eight } = disagreement();
    const f = forget(state, eight);
    ok(f);
    expect(f.state.facts).toEqual([expect.objectContaining({ id: six, status: "stale" })]);
    expect(f.state.facts[0]!.disputes).toBeUndefined();
    expect(used(f.state)).toEqual([]);
  });
});

describe("a fact whose source changed", () => {
  it("is held back until Still true", () => {
    const a = propose(emptyState(), "Rush work costs 25% more", sheet, 1);
    ok(a);
    const s = sourceChanged(a.state, a.fact.id, 5);
    ok(s);
    expect(s.fact).toMatchObject({ status: "stale", updatedAt: 5 });
    expect(used(s.state)).toEqual([]);
    const still = confirm(s.state, a.fact.id, 6);
    ok(still);
    expect(still.fact).toMatchObject({ status: "confirmed", updatedAt: 6 });
    expect(used(still.state)).toEqual(["Rush work costs 25% more"]);
  });
  it("is held back until Correct, which uses the new words", () => {
    const a = propose(emptyState(), "Rush work costs 25% more", sheet, 1);
    ok(a);
    const s = sourceChanged(a.state, a.fact.id, 5);
    ok(s);
    const c = correct(s.state, a.fact.id, "Rush work costs 40% more", 6);
    ok(c);
    expect(c.fact).toMatchObject({ status: "confirmed", correctedAt: 6, source: sheet });
    expect(used(c.state)).toEqual(["Rush work costs 40% more"]);
  });
  it("leaves a fact held back for another reason as it was", () => {
    const { state, six } = disagreement();
    const s = sourceChanged(state, six, 9);
    ok(s);
    expect(s.state).toBe(state);
    const w = propose(emptyState(), "Free delivery", cust, 1);
    ok(w);
    const sw = sourceChanged(w.state, w.fact.id, 9);
    ok(sw);
    expect(sw.fact.status).toBe("waiting");
    expect(sourceChanged(w.state, "f99", 9)).toMatchObject({ ok: false, reason: "not_found" });
  });
  it("is not settled by the team learning the same words again, only by the owner", () => {
    const a = propose(emptyState(), "Rush work costs 25% more", sheet, 1);
    ok(a);
    const s = sourceChanged(a.state, a.fact.id, 5);
    ok(s);
    expect(propose(s.state, "rush work costs 25% more", sheet, 6)).toMatchObject({ ok: false, reason: "already_known" });
    expect(used(s.state)).toEqual([]);
    // The owner saying it in their own words is their Still true.
    const r = remember(s.state, "Rush work costs 25% more", 7);
    ok(r);
    expect(r.fact.status).toBe("confirmed");
  });
});
