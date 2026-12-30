// A member's power set to Never, and back to Asks first (item 237m): `decide` reads the member's kept record at the moment of
// use, refuses a Never before any ask is made, reads a missing or unreadable record as nothing set to Never, and no record can
// make a write answer Allowed.
import { describe, expect, it } from "vitest";
import { MAX_NEVER_POWERS, PRACTICE_DAYS, chosenAnswer, decide, memberPowerStates, newConnection, neverOf, offeredNow, powersOf, withChoice } from "../src";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 1, 9, 0);
// long after practice mode, so a write asks rather than drafts
const LATER = T0 + (PRACTICE_DAYS + 1) * DAY;
const conn = newConnection(T0);

describe("decide with a member's choices", () => {
  it("refuses a power set to Never, with no ask and no kind of ask", () => {
    const d = decide("nam", "reply_customers", conn, LATER, undefined, { never: ["reply_customers"] });
    expect(d).toEqual({ answer: "refused", reason: "never" });
    expect("kind" in d).toBe(false);
  });

  it("refuses a Never before it looks at the connection, so a power with nothing connected still makes no ask", () => {
    expect(decide("pim", "publish_posts", null, LATER, undefined, { never: ["publish_posts"] })).toEqual({ answer: "refused", reason: "never" });
    // and in practice mode, which would otherwise make a draft
    expect(decide("pim", "publish_posts", conn, T0 + 1, undefined, { never: ["publish_posts"] })).toEqual({ answer: "refused", reason: "never" });
  });

  it("asks first for a power the record does not name, and for the same power once it is back to Asks first", () => {
    expect(decide("nam", "reply_customers", conn, LATER, undefined, { never: ["place_orders"] })).toEqual({ answer: "ask", kind: "reply" });
    const set = withChoice(undefined, "nam", "reply_customers", "never");
    if (!set.ok) throw new Error(set.reason);
    expect(decide("nam", "reply_customers", conn, LATER, undefined, set.choices).answer).toBe("refused");
    const back = withChoice(set.choices, "nam", "reply_customers", "ask");
    if (!back.ok) throw new Error(back.reason);
    expect(back.choices).toEqual({ never: [] });
    expect(decide("nam", "reply_customers", conn, LATER, undefined, back.choices)).toEqual({ answer: "ask", kind: "reply" });
  });

  it("reads a missing or unreadable record as Asks first, never as Allowed", () => {
    const unreadable: unknown[] = [
      undefined,
      null,
      "never",
      42,
      [],
      {},
      { never: "reply_customers" },
      { never: [1, 2] },
      { never: ["reply_customers", null] },
      { never: Array.from({ length: MAX_NEVER_POWERS + 1 }, () => "reply_customers") },
    ];
    for (const raw of unreadable) {
      expect(decide("nam", "reply_customers", conn, LATER, undefined, raw), JSON.stringify(raw)).toEqual({ answer: "ask", kind: "reply" });
    }
    // the limit itself is read
    const atLimit = { never: Array.from({ length: MAX_NEVER_POWERS }, () => "reply_customers") };
    expect(decide("nam", "reply_customers", conn, LATER, undefined, atLimit).answer).toBe("refused");
  });

  it("never answers Allowed for a write, whatever the record says", () => {
    for (const raw of [{ never: [] }, { allowed: ["reply_customers"] }, { never: [], allowed: ["reply_customers"] }, { reply_customers: "allowed" }]) {
      expect(decide("nam", "reply_customers", conn, LATER, undefined, raw).answer).toBe("ask");
    }
    expect(withChoice(undefined, "nam", "reply_customers", "allowed")).toEqual({ ok: false, reason: "not_offered" });
    expect(withChoice(undefined, "ton", "ask_refund", "allowed")).toEqual({ ok: false, reason: "not_offered" });
  });

  it("keeps the rules that come first: an unknown member, and another member's job", () => {
    expect(decide("nobody", "reply_customers", conn, LATER, undefined, { never: ["reply_customers"] })).toEqual({ answer: "refused", reason: "unknown_member" });
    // a Never on Nam's record is about Nam's own powers; Pim's publishing is not Nam's to do
    expect(decide("nam", "publish_posts", conn, LATER, undefined, { never: ["publish_posts"] })).toEqual({ answer: "not_my_job", member: "pim" });
  });
});

describe("choosing an answer", () => {
  it("offers Asks first and Never for a write, and only Allowed for a read", () => {
    const [read, , write] = powersOf("nam");
    expect(read!.access).toBe("read");
    expect(write!.access).toBe("write");
    expect(["allowed", "ask", "never"].map((a) => offeredNow(write!, a as "allowed"))).toEqual([false, true, true]);
    expect(["allowed", "ask", "never"].map((a) => offeredNow(read!, a as "allowed"))).toEqual([true, false, false]);
    expect(withChoice(undefined, "nam", "read_orders", "never")).toEqual({ ok: false, reason: "not_offered" });
  });

  it("refuses an unknown member or a power the member does not have", () => {
    expect(withChoice(undefined, "nobody", "reply_customers", "never")).toEqual({ ok: false, reason: "unknown_member" });
    expect(withChoice(undefined, "nam", "publish_posts", "never")).toEqual({ ok: false, reason: "unknown_capability" });
  });

  it("gives the same record when the same choice is made twice, in the roster's order, with nothing kept that is not the member's", () => {
    const one = withChoice({ never: ["publish_posts", "change_orders"] }, "nam", "reply_customers", "never");
    if (!one.ok) throw new Error(one.reason);
    expect(one.choices).toEqual({ never: ["reply_customers", "change_orders"] });
    const two = withChoice(one.choices, "nam", "reply_customers", "never");
    expect(two).toEqual(one);
  });

  it("says each power's answer as the record has it", () => {
    const [read, , write] = powersOf("nam");
    expect(chosenAnswer(write!, { never: ["reply_customers"] })).toBe("never");
    expect(chosenAnswer(write!, { never: ["bogus"] })).toBe("ask");
    expect(chosenAnswer(read!, undefined)).toBe("allowed");
    expect(neverOf({ never: ["a", "a"] }).size).toBe(1);
  });

  it("exposes write-only choices [ask, never] and zero controls for reads across memberPowerStates", () => {
    const states = memberPowerStates("nam", { never: ["reply_customers", "read_orders"], allowed: ["place_orders"] });
    const reads = states.filter((s) => s.capability.access === "read");
    const writes = states.filter((s) => s.capability.access === "write");
    expect(reads.length).toBeGreaterThan(0);
    expect(writes.length).toBeGreaterThan(0);
    for (const r of reads) {
      expect(r.answer).toBe("allowed");
      expect(r.choices).toEqual([]);
      expect(r.hasControl).toBe(false);
    }
    for (const w of writes) {
      expect(w.choices).toEqual(["ask", "never"]);
      expect(w.hasControl).toBe(true);
      expect(w.answer).not.toBe("allowed");
    }
    expect(states.find((s) => s.capability.id === "reply_customers")?.answer).toBe("never");
    expect(states.find((s) => s.capability.id === "place_orders")?.answer).toBe("ask");
  });
});
