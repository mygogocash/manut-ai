// Unit tests for S4 marketplace deadline rules, Asia/Bangkok clock arithmetic, timezone independence, and integer satang amounts (item 390).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addCalendarDaysBangkok,
  addWorkingHoursBangkok,
  classifyUrgency,
  computeDeadline,
  DEADLINE_RULES,
  formatBangkokDateTime,
  formatDisputeAmount,
  MARKETPLACE_NAME,
  normalizeBangkokInput,
  parseBangkokTime,
  parseDisputeAmountSatang,
  ruleForStep,
  sortDisputeCases,
  type CaseDeadlineFields,
} from "./deadlines";
import { DISPUTE_STEPS, type DisputeCase, type DisputeStep } from "./types";

function baseFields(step: DisputeStep, over: Partial<CaseDeadlineFields> = {}): CaseDeadlineFields {
  const rule = ruleForStep(step);
  return {
    marketplace: rule.marketplace,
    step,
    requestAt: null,
    noticeAt: null,
    refundAt: null,
    returnSentAt: null,
    returnArrivedAt: null,
    staffAskedAt: null,
    manualDeadline: null,
    ...over,
  };
}

function makeCase(id: string, over: Partial<DisputeCase> = {}): DisputeCase {
  return {
    version: 1,
    id,
    marketplace: "shopee",
    step: "shopee_return_decision",
    orderNumber: `ORD-${id}`,
    reason: "wrong_item",
    requestAt: "2026-12-26T09:00",
    noticeAt: null,
    refundAt: null,
    returnSentAt: null,
    returnArrivedAt: "2026-12-26T10:00",
    staffAskedAt: null,
    manualDeadline: null,
    outcome: "open",
    outcomeAt: null,
    amountSatang: null,
    notes: "",
    reminded: { deadlineIso: null, buckets: [] },
    createdAt: "2026-12-26T02:00:00Z",
    updatedAt: "2026-12-26T02:00:00Z",
    ...over,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("deadline rules table (all rows)", () => {
  it("covers every step with source URL and checked date", () => {
    expect(DEADLINE_RULES.map((r) => r.id)).toEqual([...DISPUTE_STEPS]);
    for (const r of DEADLINE_RULES) {
      expect(r.sourceUrl).toMatch(/^https:\/\//);
      expect(r.checkedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // Only Shopee other-carrier is a third-party seller service source.
    expect(DEADLINE_RULES.filter((r) => r.thirdParty).map((r) => r.id)).toEqual(["shopee_return_other_carrier"]);
    // All three Lazada rows were verified in a rendered browser on 27 Dec 2026.
    for (const r of DEADLINE_RULES.filter((row) => row.marketplace === "lazada")) {
      expect(r.checkedDate).toBe("2026-12-27");
      expect(r.rechecked).toBe(true);
    }
    expect(MARKETPLACE_NAME).toEqual({
      shopee: "Shopee",
      lazada: "Lazada",
      tiktok_shop: "TikTok Shop",
    });
  });

  it("Shopee: answer a request is unknown until typed from seller centre", () => {
    const unknown = computeDeadline(baseFields("shopee_answer_request", { requestAt: "2026-12-26T09:00" }));
    expect(unknown.kind).toBe("unknown");
    const typed = computeDeadline(
      baseFields("shopee_answer_request", { requestAt: "2026-12-26T09:00", manualDeadline: "2026-12-27 18:00" }),
    );
    expect(typed.kind).toBe("known");
    if (typed.kind === "known") {
      expect(typed.source).toBe("manual");
      expect(formatBangkokDateTime(typed.deadlineMs)).toBe("2026-12-27 18:00");
    }
  });

  it("Shopee: accept or dispute a return is 2 days (48h) after parcel arrives", () => {
    const eff = computeDeadline(baseFields("shopee_return_decision", { returnArrivedAt: "2026-12-26T15:24" }));
    expect(eff.kind).toBe("known");
    if (eff.kind === "known") {
      expect(eff.source).toBe("rule");
      expect(formatBangkokDateTime(eff.deadlineMs)).toBe("2026-12-28 15:24");
    }
  });

  it("Shopee: other carrier is 8 days from buyer dispatch and flagged as third-party source", () => {
    const eff = computeDeadline(baseFields("shopee_return_other_carrier", { returnSentAt: "2026-12-20" }));
    expect(eff.kind).toBe("known");
    if (eff.kind === "known") {
      expect(eff.rule.thirdParty).toBe(true);
      expect(formatBangkokDateTime(eff.deadlineMs)).toBe("2026-12-28 00:00");
    }
  });

  it("Shopee: return never came is 7 days from Shopee's notice (not requestAt)", () => {
    // Request date alone must NOT be used as the notice date.
    const withoutNotice = computeDeadline(baseFields("shopee_return_never_came", { requestAt: "2026-12-18T09:00" }));
    expect(withoutNotice.kind).toBe("unknown");
    if (withoutNotice.kind === "unknown") {
      expect(withoutNotice.missingAnchor).toBe("noticeAt");
    }

    const eff = computeDeadline(
      baseFields("shopee_return_never_came", {
        requestAt: "2026-12-18T09:00",
        noticeAt: "2026-12-20T11:15",
      }),
    );
    expect(eff.kind).toBe("known");
    if (eff.kind === "known") {
      expect(formatBangkokDateTime(eff.deadlineMs)).toBe("2026-12-27 11:15");
    }
  });

  it("TikTok Shop: answer a request is 1 working day (weekends excluded, public holidays counted)", () => {
    // Friday 14:00 Bangkok -> skips Sat & Sun -> Monday 14:00 Bangkok.
    const acrossWeekend = computeDeadline(baseFields("tiktok_answer_request", { requestAt: "2026-12-25T14:00" }));
    expect(acrossWeekend.kind).toBe("known");
    if (acrossWeekend.kind === "known") {
      expect(formatBangkokDateTime(acrossWeekend.deadlineMs)).toBe("2026-12-28 14:00");
    }
    // Public holiday (1 Jan 2026, Thursday) counts as a working day -> Friday 2 Jan 2026 10:00 Bangkok.
    const onHoliday = computeDeadline(baseFields("tiktok_answer_request", { requestAt: "2026-01-01T10:00" }));
    expect(onHoliday.kind).toBe("known");
    if (onHoliday.kind === "known") {
      expect(formatBangkokDateTime(onHoliday.deadlineMs)).toBe("2026-01-02 10:00");
    }
  });

  it("TikTok Shop: accept or reject a return is 2 calendar days", () => {
    const eff = computeDeadline(baseFields("tiktok_return_decision", { returnArrivedAt: "2026-12-25T20:00" }));
    expect(eff.kind).toBe("known");
    if (eff.kind === "known") {
      expect(formatBangkokDateTime(eff.deadlineMs)).toBe("2026-12-27 20:00");
    }
  });

  it("TikTok Shop: appeal an early refund is 7 calendar days from when the refund was processed (not requestAt)", () => {
    const withoutRefund = computeDeadline(
      baseFields("tiktok_appeal_early_refund", { requestAt: "2026-12-20T08:00" }),
    );
    expect(withoutRefund.kind).toBe("unknown");
    if (withoutRefund.kind === "unknown") {
      expect(withoutRefund.missingAnchor).toBe("refundAt");
    }

    // Request on 20 Dec, early refund processed on 24 Dec -> real deadline is 31 Dec, not 27 Dec.
    const eff = computeDeadline(
      baseFields("tiktok_appeal_early_refund", {
        requestAt: "2026-12-20T08:00",
        refundAt: "2026-12-24T08:00",
      }),
    );
    expect(eff.kind).toBe("known");
    if (eff.kind === "known") {
      expect(formatBangkokDateTime(eff.deadlineMs)).toBe("2026-12-31 08:00");
    }
  });

  it("Lazada: answer a request and decide on a return are 2 days each", () => {
    const req = computeDeadline(baseFields("lazada_answer_request", { requestAt: "2026-12-26T09:30" }));
    const ret = computeDeadline(baseFields("lazada_return_decision", { returnArrivedAt: "2026-12-26T16:45" }));
    expect(req.kind === "known" && formatBangkokDateTime(req.deadlineMs)).toBe("2026-12-28 09:30");
    expect(ret.kind === "known" && formatBangkokDateTime(ret.deadlineMs)).toBe("2026-12-28 16:45");
  });

  it("Lazada: add evidence when staff ask is 24 working hours, weekends not counted", () => {
    // Friday 23:30 Bangkok -> 0.5h Fri + skip Sat/Sun + 23.5h Mon -> Monday 23:30 Bangkok.
    const acrossMidnightAndWeekend = computeDeadline(
      baseFields("lazada_add_evidence", { staffAskedAt: "2026-12-25T23:30" }),
    );
    expect(acrossMidnightAndWeekend.kind).toBe("known");
    if (acrossMidnightAndWeekend.kind === "known") {
      expect(formatBangkokDateTime(acrossMidnightAndWeekend.deadlineMs)).toBe("2026-12-28 23:30");
    }
    // Saturday 10:00 Bangkok -> weekend skipped -> Monday 00:00 + 24h -> Tuesday 00:00 Bangkok (errs earlier).
    const onSaturday = computeDeadline(baseFields("lazada_add_evidence", { staffAskedAt: "2026-12-26T10:00" }));
    expect(onSaturday.kind).toBe("known");
    if (onSaturday.kind === "known") {
      expect(formatBangkokDateTime(onSaturday.deadlineMs)).toBe("2026-12-29 00:00");
    }
  });
});

describe("Asia/Bangkok clock edges, timezone independence, manual override, missing and changed deadlines", () => {
  it("counts across midnight accurately and never touches the computer's local time zone", () => {
    // Poison every local-time Date getter so any accidental reliance on host timezone fails loudly.
    const forbid = () => {
      throw new Error("Host local timezone Date API must never be used for Asia/Bangkok math");
    };
    vi.spyOn(Date.prototype, "getTimezoneOffset").mockImplementation(forbid);
    vi.spyOn(Date.prototype, "getFullYear").mockImplementation(forbid);
    vi.spyOn(Date.prototype, "getMonth").mockImplementation(forbid);
    vi.spyOn(Date.prototype, "getDate").mockImplementation(forbid);
    vi.spyOn(Date.prototype, "getDay").mockImplementation(forbid);
    vi.spyOn(Date.prototype, "getHours").mockImplementation(forbid);
    vi.spyOn(Date.prototype, "getMinutes").mockImplementation(forbid);

    // 2026-12-26 23:45 Bangkok = 2026-12-26T16:45:00.000Z.
    const start = parseBangkokTime("2026-12-26T23:45");
    expect(start).toBe(Date.UTC(2026, 11, 26, 16, 45, 0));
    const plus2d = addCalendarDaysBangkok(start!, 2);
    expect(plus2d).toBe(Date.UTC(2026, 11, 28, 16, 45, 0));
    expect(formatBangkokDateTime(plus2d)).toBe("2026-12-28 23:45");

    // Date-only counts from 00:00 Asia/Bangkok (errs towards earlier deadline).
    const dateOnly = parseBangkokTime("2026-12-26");
    expect(dateOnly).toBe(Date.UTC(2026, 11, 25, 17, 0, 0));
    expect(formatBangkokDateTime(dateOnly!)).toBe("2026-12-26 00:00");

    // Date-only Friday + 24 working hours = Saturday 00:00 Bangkok (all 24h of Friday count, erring earlier).
    const friDateOnly = parseBangkokTime("2026-12-25")!;
    expect(formatBangkokDateTime(addWorkingHoursBangkok(friDateOnly, 24))).toBe("2026-12-26 00:00");

    // Space-separated input normalizes cleanly to ISO T for storage.
    expect(normalizeBangkokInput("2026-12-28 18:00")).toBe("2026-12-28T18:00");
    expect(normalizeBangkokInput("2026-12-28")).toBe("2026-12-28");
    expect(normalizeBangkokInput("2026-02-30")).toBeNull();

    // Invalid dates are refused instead of rolled over by Date.UTC.
    expect(parseBangkokTime("2026-02-30")).toBeNull();
    expect(parseBangkokTime("2026-13-01")).toBeNull();
    expect(parseBangkokTime("not-a-date")).toBeNull();
  });

  it("typed manual deadline always wins over a rule, and missing anchor returns unknown without guessing", () => {
    const manualWins = computeDeadline(
      baseFields("shopee_return_decision", {
        returnArrivedAt: "2026-12-26T10:00",
        manualDeadline: "2026-12-27T12:00",
      }),
    );
    expect(manualWins.kind).toBe("known");
    if (manualWins.kind === "known") {
      expect(manualWins.source).toBe("manual");
      expect(formatBangkokDateTime(manualWins.deadlineMs)).toBe("2026-12-27 12:00");
    }

    // Missing returnArrivedAt for shopee_return_decision must stay unknown (never fall back to requestAt or now).
    const missing = computeDeadline(baseFields("shopee_return_decision", { requestAt: "2026-12-26T09:00" }));
    expect(missing.kind).toBe("unknown");
    if (missing.kind === "unknown") {
      expect(missing.missingAnchor).toBe("returnArrivedAt");
    }
  });

  it("sorts nearest deadline first, then unknown, then closed", () => {
    const now = parseBangkokTime("2026-12-27T12:00")!;
    const pastDue = makeCase("past", { manualDeadline: "2026-12-27T10:00" });
    const soon = makeCase("soon", { manualDeadline: "2026-12-27T15:00" });
    const later = makeCase("later", { manualDeadline: "2026-12-29T10:00" });
    const unknown = makeCase("unk", { step: "shopee_answer_request", returnArrivedAt: null });
    const closed = makeCase("done", { manualDeadline: "2026-12-26T08:00", outcome: "won" });

    const ordered = sortDisputeCases([closed, later, unknown, soon, pastDue]);
    expect(ordered.map((c) => c.id)).toEqual(["past", "soon", "later", "unk", "done"]);

    expect(classifyUrgency("open", computeDeadline(pastDue), now)).toBe("past_due");
    expect(classifyUrgency("open", computeDeadline(soon), now)).toBe("urgent");
    expect(classifyUrgency("open", computeDeadline(later), now)).toBe("ok");
    expect(classifyUrgency("open", computeDeadline(unknown), now)).toBe("unknown");
    expect(classifyUrgency("won", computeDeadline(closed), now)).toBe("closed");
  });

  it("parses and formats amounts strictly in integer satang", () => {
    expect(parseDisputeAmountSatang("")).toBeNull();
    expect(parseDisputeAmountSatang("0")).toBe(0);
    expect(parseDisputeAmountSatang("0.00")).toBe(0);
    expect(parseDisputeAmountSatang("1,290.50")).toBe(129_050);
    expect(parseDisputeAmountSatang("฿499")).toBe(49_900);
    expect(parseDisputeAmountSatang("-10")).toBe("invalid");
    expect(parseDisputeAmountSatang("12.345")).toBe("invalid");
    expect(parseDisputeAmountSatang("abc")).toBe("invalid");
    expect(formatDisputeAmount(129_050)).toBe("฿1,290.50");
    expect(formatDisputeAmount(0)).toBe("฿0.00");
    expect(formatDisputeAmount(null)).toBeNull();
  });
});
