import { APPROVAL_KINDS, revokeAllowance, type ApprovalKind, type ApprovalRecord, type StandingAllowance } from "@manut/approval-core";
import { describe, expect, it } from "vitest";
import {
  addToTally,
  allowanceOffer,
  declineTally,
  EMPTY_TALLY,
  OFFER_AFTER_UNCHANGED,
  OFFER_REST_MS,
  OFFER_SEEN_LIMIT,
  spendTally,
  tallyOf,
  tallyOutcome,
  type OfferTally,
} from "../src";

// Item 237p: when the owner is offered a routine's standing allowance, and how each settled ask counts towards it.

const NOW = Date.UTC(2026, 11, 9, 5, 0);
const DAY = 24 * 60 * 60 * 1000;
const NIGHT = { id: "rt-night", action: "reply", timeZone: "Asia/Bangkok", member: "nam",
  trigger: { kind: "window", from: "21:00", to: "08:00" } };

const tallyOfN = (n: number): OfferTally =>
  Array.from({ length: n }, (_, i) => `req-${i}`).reduce((t, id) => addToTally(t, id, "unchanged"), EMPTY_TALLY);
const READY = tallyOfN(OFFER_AFTER_UNCHANGED);

function record(over: { kind?: ApprovalKind; revision?: number; seen?: number; option?: string; by?: string;
  status?: "decided" | "pending" | "withdrawn" } = {}): ApprovalRecord {
  const request = { id: "req-1", kind: over.kind ?? "reply", revision: over.revision ?? 1, createdAt: NOW,
    options: [{ id: "approve", label: "Send", effect: "approve" as const }, { id: "decline", label: "Don't", effect: "decline" as const }] };
  if (over.status === "pending") return { status: "pending", request };
  if (over.status === "withdrawn") return { status: "withdrawn", request, withdrawnAt: NOW };
  return { status: "decided", request, decision: { requestId: "req-1", optionId: over.option ?? "approve",
    seenRevision: over.seen ?? over.revision ?? 1, decidedBy: over.by ?? "acct-owner", role: "owner", decidedAt: NOW } };
}

describe("what a settled ask counts as", () => {
  it("counts a reply a person approved as first asked", () => {
    expect(tallyOutcome(record())).toBe("unchanged");
  });

  it("never counts an ask the owner changed first (237n's Change revises it) as unchanged", () => {
    expect(tallyOutcome(record({ revision: 2 }))).toBe("changed");
    expect(tallyOutcome(record({ revision: 3, seen: 3 }))).toBe("changed");
  });

  it("counts a decline as a decline", () => {
    expect(tallyOutcome(record({ option: "decline" }))).toBe("declined");
  });

  it("counts nothing for any kind but a reply: money, posts, payment confirmations, messages and commands", () => {
    const others = APPROVAL_KINDS.filter((k) => k !== "reply");
    expect(others).toEqual(["message", "money", "public_post", "payment_confirmation", "command"]);
    for (const kind of others) expect(tallyOutcome(record({ kind })), kind).toBeNull();
  });

  it("counts nothing the allowance settled, nor an ask still waiting or withdrawn", () => {
    expect(tallyOutcome(record({ by: "allowance:alw-1" }))).toBeNull();
    expect(tallyOutcome(record({ status: "pending" }))).toBeNull();
    expect(tallyOutcome(record({ status: "withdrawn" }))).toBeNull();
  });
});

describe("the tally", () => {
  it("counts each ask once, however often its settle is reported", () => {
    const once = addToTally(EMPTY_TALLY, "req-a", "unchanged");
    const twice = addToTally(once, "req-a", "unchanged");
    expect(twice).toBe(once);
    expect(twice.approved).toEqual(["req-a"]);
  });

  it("starts again on a changed or declined ask, and a late second report of that reset changes nothing", () => {
    const four = tallyOfN(4);
    for (const outcome of ["changed", "declined"] as const) {
      const reset = addToTally(four, "req-x", outcome);
      expect(reset.approved).toEqual([]);
      const after = addToTally(reset, "req-y", "unchanged");
      expect(addToTally(after, "req-x", outcome).approved, outcome).toEqual(["req-y"]);
    }
  });

  it("keeps at most OFFER_SEEN_LIMIT ids, dropping the oldest", () => {
    const full = tallyOfN(OFFER_SEEN_LIMIT + 1);
    expect(full.seen).toHaveLength(OFFER_SEEN_LIMIT);
    expect(full.seen[0]).toBe("req-1");
    expect(full.approved).toHaveLength(OFFER_SEEN_LIMIT);
  });

  it("a decline empties the count and remembers when; a grant spends the count", () => {
    expect(declineTally(READY, NOW)).toEqual({ approved: [], seen: READY.seen, declinedAt: NOW });
    expect(spendTally(READY).approved).toEqual([]);
    expect(spendTally(READY).seen).toEqual(READY.seen);
  });

  it("reads back only what it stored, and anything else as empty", () => {
    expect(tallyOf(READY)).toEqual(READY);
    expect(tallyOf(null)).toEqual(EMPTY_TALLY);
    expect(tallyOf({ approved: [1, "a", ""], seen: "x", declinedAt: Number.NaN })).toEqual({ approved: ["a"], seen: [] });
  });
});

describe("when the allowance is offered", () => {
  const offer = (over: Partial<Parameters<typeof allowanceOffer>[0]> = {}) =>
    allowanceOffer({ role: "owner", routine: NIGHT, tally: READY, now: NOW, ...over });

  it("is offered to the owner after the named count of unchanged approvals in a row, and not one before", () => {
    expect(offer()).toEqual({ offer: true });
    expect(offer({ tally: tallyOfN(OFFER_AFTER_UNCHANGED - 1) })).toEqual({ offer: false, why: "too_few" });
    expect(allowanceOffer({ role: "owner", routine: NIGHT, now: NOW })).toEqual({ offer: false, why: "too_few" });
  });

  it("is never offered to a helper", () => {
    expect(offer({ role: "helper" })).toEqual({ offer: false, why: "not_owner" });
  });

  it("is never offered for a routine that sends, pays, deletes, briefs or drafts", () => {
    for (const action of ["send", "pay", "delete", "brief", "draft"]) {
      expect(offer({ routine: { ...NIGHT, action } }), action).toEqual({ offer: false, why: "not_a_reply_routine" });
    }
  });

  it("is never offered for a daytime window, a trigger that is not a window, or a night window wider than 12 hours", () => {
    expect(offer({ routine: { ...NIGHT, trigger: { kind: "window", from: "09:00", to: "17:00" } } }))
      .toEqual({ offer: false, why: "not_a_night_window" });
    expect(offer({ routine: { ...NIGHT, trigger: { kind: "window", from: "19:59", to: "08:00" } } }))
      .toEqual({ offer: false, why: "not_a_night_window" });
    expect(offer({ routine: { ...NIGHT, trigger: { kind: "window", from: "00:01", to: "00:00" } } }))
      .toEqual({ offer: false, why: "not_a_night_window" });
    expect(offer({ routine: { ...NIGHT, trigger: { kind: "window", from: "20:00", to: "08:00" } } }))
      .toEqual({ offer: true });
    expect(offer({ routine: { ...NIGHT, trigger: { kind: "daily" } } }))
      .toEqual({ offer: false, why: "not_a_night_window" });
    expect(offer({ routine: { ...NIGHT, timeZone: "Not/AZone" } })).toEqual({ offer: false, why: "not_a_night_window" });
  });

  it("is never offered to a member whose work is money, a public post, a payment, a command, or nothing outside the app", () => {
    // Pim publishes posts, Ton confirms payments and asks refunds, Kit runs commands, Buddy writes nothing outside the app.
    for (const member of ["pim", "ton", "kit", "buddy", "nobody"]) {
      expect(offer({ routine: { ...NIGHT, member } }), member).toEqual({ offer: false, why: "not_a_reply_member" });
    }
  });

  it("is not offered while an allowance holds, and rests after it is turned off", () => {
    const on: StandingAllowance = { id: "alw-1", scope: "order_status_reply", routineId: NIGHT.id,
      window: { from: "21:00", to: "08:00", timeZone: "Asia/Bangkok" }, grantedBy: "owner", grantedAt: NOW - 40 * DAY };
    expect(offer({ allowance: on })).toEqual({ offer: false, why: "already_allowed" });
    const off = revokeAllowance(on, NOW - DAY);
    expect(offer({ allowance: off })).toEqual({ offer: false, why: "resting" });
    expect(offer({ allowance: off, now: NOW - DAY + OFFER_REST_MS })).toEqual({ offer: true });
  });

  it("rests for OFFER_REST_MS after a Not now, to the millisecond", () => {
    const declined = { ...READY, declinedAt: NOW };
    expect(offer({ tally: declined, now: NOW + OFFER_REST_MS - 1 })).toEqual({ offer: false, why: "resting" });
    expect(offer({ tally: declined, now: NOW + OFFER_REST_MS })).toEqual({ offer: true });
  });
});
