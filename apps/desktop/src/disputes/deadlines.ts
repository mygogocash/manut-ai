// Marketplace dispute deadline data and Asia/Bangkok clock arithmetic (item 390, S4).
//
// All deadline rules live as pure data in this single file, each with its source URL, publication date (when known),
// and the date it was checked. A manual deadline entered by the owner from the seller centre always wins over any
// rule. When neither a manual deadline nor the required timestamp is known (or the rule depends solely on the
// marketplace notice), the deadline is explicitly "unknown" and never guessed.
//
// Clock rules:
// - All calculations run in Asia/Bangkok (fixed UTC+07:00, no DST), independent of the computer's own time zone.
// - A day is a full 24 hours from the known timestamp.
// - With only a date (`YYYY-MM-DD`), counting starts at 00:00 Asia/Bangkok of that date (erring towards earlier).
// - Working days and working hours exclude Saturday and Sunday in Asia/Bangkok; public holidays count as working days.
// - Every rule errs towards the earlier deadline.
import { formatMoney, parseMoney } from "@manut/format";
import type { DisputeCase, DisputeStep, Marketplace } from "./types";

export const BANGKOK_ZONE = "Asia/Bangkok";
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
/** Maximum integer satang accepted for a dispute amount (1 billion THB, matching `disputes.rs`). */
export const MAX_AMOUNT_SATANG = 100_000_000_000;
export const MAX_ORDER_NUMBER_CHARS = 120;
export const MAX_NOTES_CHARS = 1000;

/** Brand names shown verbatim in every language (never altered by locale). */
export const MARKETPLACE_NAME: Readonly<Record<Marketplace, string>> = {
  shopee: "Shopee",
  lazada: "Lazada",
  tiktok_shop: "TikTok Shop",
};

export type AnchorField = "requestAt" | "noticeAt" | "refundAt" | "returnSentAt" | "returnArrivedAt" | "staffAskedAt";

export type DeadlineRuleSpec =
  | { readonly kind: "unknown" }
  | { readonly kind: "calendar_days"; readonly days: number }
  | { readonly kind: "working_days"; readonly days: number }
  | { readonly kind: "working_hours"; readonly hours: number };

export interface DeadlineRule {
  readonly id: DisputeStep;
  readonly marketplace: Marketplace;
  readonly anchor: AnchorField | null;
  readonly rule: DeadlineRuleSpec;
  readonly sourceUrl: string;
  /** Source page revision date when stated on the source page, or null. */
  readonly sourceDate: string | null;
  /** Date this rule was checked (YYYY-MM-DD). */
  readonly checkedDate: string;
  /** True when the source is a third-party seller service rather than the marketplace itself. */
  readonly thirdParty: boolean;
  /** False when the source page could not be fetched directly during verification (e.g. JS-only SPA). */
  readonly rechecked: boolean;
}

/**
 * Single data table of marketplace dispute deadlines.
 * Verified on 26 Dec 2026: Shopee Help Center 77253, Shopee Help Center 140783, MyCloud Fulfillment blog,
 * TikTok Shop Seller University 4227429091264258 and 7386791368197889 matched this table directly.
 * Verified in a rendered browser on 27 Dec 2026: Lazada Seller Center Help Center 1000134477 (last updated
 * 5 June 2026, covering returns sent straight to the seller) matched all three Lazada rows.
 */
export const DEADLINE_RULES: readonly DeadlineRule[] = [
  {
    id: "shopee_answer_request",
    marketplace: "shopee",
    anchor: null,
    rule: { kind: "unknown" },
    sourceUrl: "https://help.shopee.co.th/portal/4/article/77253",
    sourceDate: "2026-11-05",
    checkedDate: "2026-12-26",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "shopee_return_decision",
    marketplace: "shopee",
    anchor: "returnArrivedAt",
    rule: { kind: "calendar_days", days: 2 },
    sourceUrl: "https://help.shopee.co.th/portal/4/article/140783",
    sourceDate: null,
    checkedDate: "2026-12-26",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "shopee_return_other_carrier",
    marketplace: "shopee",
    anchor: "returnSentAt",
    rule: { kind: "calendar_days", days: 8 },
    sourceUrl: "https://www.mycloudfulfillment.com/blog/education/how-to-win-shopee-dispute-with-mycloud-fulfillment",
    sourceDate: "2026-11-20",
    checkedDate: "2026-12-26",
    thirdParty: true,
    rechecked: true,
  },
  {
    id: "shopee_return_never_came",
    marketplace: "shopee",
    anchor: "noticeAt",
    rule: { kind: "calendar_days", days: 7 },
    sourceUrl: "https://help.shopee.co.th/portal/4/article/77253",
    sourceDate: "2026-11-05",
    checkedDate: "2026-12-26",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "tiktok_answer_request",
    marketplace: "tiktok_shop",
    anchor: "requestAt",
    rule: { kind: "working_days", days: 1 },
    sourceUrl: "https://seller-th.tiktok.com/university/essay?knowledge_id=4227429091264258&lang=en",
    sourceDate: "2026-03-27",
    checkedDate: "2026-12-26",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "tiktok_return_decision",
    marketplace: "tiktok_shop",
    anchor: "returnArrivedAt",
    rule: { kind: "calendar_days", days: 2 },
    sourceUrl: "https://seller-th.tiktok.com/university/essay?knowledge_id=4227429091264258&lang=en",
    sourceDate: "2026-03-27",
    checkedDate: "2026-12-26",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "tiktok_appeal_early_refund",
    marketplace: "tiktok_shop",
    anchor: "refundAt",
    rule: { kind: "calendar_days", days: 7 },
    sourceUrl: "https://seller-th.tiktok.com/university/essay?knowledge_id=7386791368197889&lang=en",
    sourceDate: "2026-08-01",
    checkedDate: "2026-12-26",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "lazada_answer_request",
    marketplace: "lazada",
    anchor: "requestAt",
    rule: { kind: "calendar_days", days: 2 },
    sourceUrl: "https://sellercenter.lazada.co.th/helpcenter/s/faq/knowledge?categoryId=1000028126&m_station=faq&questionId=1000134477",
    sourceDate: "2026-06-05",
    checkedDate: "2026-12-27",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "lazada_return_decision",
    marketplace: "lazada",
    anchor: "returnArrivedAt",
    rule: { kind: "calendar_days", days: 2 },
    sourceUrl: "https://sellercenter.lazada.co.th/helpcenter/s/faq/knowledge?categoryId=1000028126&m_station=faq&questionId=1000134477",
    sourceDate: "2026-06-05",
    checkedDate: "2026-12-27",
    thirdParty: false,
    rechecked: true,
  },
  {
    id: "lazada_add_evidence",
    marketplace: "lazada",
    anchor: "staffAskedAt",
    rule: { kind: "working_hours", hours: 24 },
    sourceUrl: "https://sellercenter.lazada.co.th/helpcenter/s/faq/knowledge?categoryId=1000028126&m_station=faq&questionId=1000134477",
    sourceDate: "2026-06-05",
    checkedDate: "2026-12-27",
    thirdParty: false,
    rechecked: true,
  },
];

const RULE_BY_STEP: Readonly<Record<DisputeStep, DeadlineRule>> = Object.fromEntries(
  DEADLINE_RULES.map((r) => [r.id, r]),
) as Record<DisputeStep, DeadlineRule>;

export function ruleForStep(step: DisputeStep): DeadlineRule {
  return RULE_BY_STEP[step];
}

export function stepsForMarketplace(marketplace: Marketplace): readonly DeadlineRule[] {
  return DEADLINE_RULES.filter((r) => r.marketplace === marketplace);
}

export function defaultStepForMarketplace(marketplace: Marketplace): DisputeStep {
  if (marketplace === "shopee") return "shopee_return_decision";
  if (marketplace === "tiktok_shop") return "tiktok_return_decision";
  return "lazada_return_decision";
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const BANGKOK_LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const EXPLICIT_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

function validCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= maxDay;
}

/**
 * Parse a date or date-time string into Unix epoch milliseconds using Asia/Bangkok (`UTC+07:00`) whenever no
 * explicit offset is present. Date-only strings (`YYYY-MM-DD`) resolve to `00:00:00+07:00` of that date, erring
 * towards the earlier deadline. Never depends on the computer's local time zone.
 */
export function parseBangkokTime(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;

  const dOnly = DATE_ONLY.exec(text);
  if (dOnly) {
    const y = Number(dOnly[1]);
    const m = Number(dOnly[2]);
    const d = Number(dOnly[3]);
    if (!validCalendarDate(y, m, d)) return null;
    return Date.UTC(y, m - 1, d, 0, 0, 0) - BANGKOK_OFFSET_MS;
  }

  const local = BANGKOK_LOCAL.exec(text);
  if (local) {
    const y = Number(local[1]);
    const m = Number(local[2]);
    const d = Number(local[3]);
    const hh = Number(local[4]);
    const mm = Number(local[5]);
    const ss = Number(local[6] ?? "0");
    if (!validCalendarDate(y, m, d) || hh > 23 || mm > 59 || ss > 59) return null;
    return Date.UTC(y, m - 1, d, hh, mm, ss) - BANGKOK_OFFSET_MS;
  }

  const withOff = EXPLICIT_OFFSET.exec(text);
  if (withOff) {
    const y = Number(withOff[1]);
    const m = Number(withOff[2]);
    const d = Number(withOff[3]);
    const hh = Number(withOff[4]);
    const mm = Number(withOff[5]);
    const ss = Number(withOff[6] ?? "0");
    const ms = Number((withOff[7] ?? "0").padEnd(3, "0"));
    if (!validCalendarDate(y, m, d) || hh > 23 || mm > 59 || ss > 59) return null;
    let offsetMs = 0;
    if (withOff[8] !== "Z") {
      const sign = withOff[9] === "+" ? 1 : -1;
      const oh = Number(withOff[10]);
      const om = Number(withOff[11]);
      if (oh > 23 || om > 59) return null;
      offsetMs = sign * (oh * 60 + om) * 60_000;
    }
    return Date.UTC(y, m - 1, d, hh, mm, ss, ms) - offsetMs;
  }

  return null;
}

/**
 * Normalize a typed Bangkok date/time for storage in the shell: validates via `parseBangkokTime` and converts any
 * single space separator (`YYYY-MM-DD HH:mm`) into canonical ISO `T` (`YYYY-MM-DDTHH:mm`). Returns `null` if invalid.
 */
export function normalizeBangkokInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (parseBangkokTime(trimmed) === null) return null;
  return trimmed.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, "$1T$2");
}

/** Format an epoch instant as `YYYY-MM-DD HH:mm` in Asia/Bangkok, independent of host time zone. */
export function formatBangkokDateTime(ms: number): string {
  const bkk = new Date(ms + BANGKOK_OFFSET_MS);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  const d = String(bkk.getUTCDate()).padStart(2, "0");
  const hh = String(bkk.getUTCHours()).padStart(2, "0");
  const mm = String(bkk.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

/** Format an epoch instant as `YYYY-MM-DDTHH:mm` in Asia/Bangkok for form inputs. */
export function toBangkokInputValue(ms: number): string {
  return formatBangkokDateTime(ms).replace(" ", "T");
}

/** Add whole calendar days (24 full hours each) to `startMs`. */
export function addCalendarDaysBangkok(startMs: number, days: number): number {
  return startMs + days * DAY_MS;
}

/**
 * Add `hours` working hours starting at `startMs` in Asia/Bangkok, excluding Saturday (6) and Sunday (0).
 * Public holidays count as working days. If `startMs` lands on a weekend, counting begins at Monday 00:00 Bangkok
 * (erring towards the earlier deadline). Independent of the host's time zone.
 */
export function addWorkingHoursBangkok(startMs: number, hours: number): number {
  let bkk = startMs + BANGKOK_OFFSET_MS;
  let remaining = hours * HOUR_MS;

  while (remaining > 0) {
    const dayNum = Math.floor(bkk / DAY_MS);
    // 1970-01-01 was Thursday (4); 0 = Sunday, 6 = Saturday.
    const dow = (((dayNum + 4) % 7) + 7) % 7;
    const nextDayStart = (dayNum + 1) * DAY_MS;
    if (dow === 0 || dow === 6) {
      bkk = nextDayStart;
      continue;
    }
    const availToday = nextDayStart - bkk;
    if (remaining <= availToday) {
      bkk += remaining;
      remaining = 0;
    } else {
      remaining -= availToday;
      bkk = nextDayStart;
    }
  }

  return bkk - BANGKOK_OFFSET_MS;
}

export type EffectiveDeadline =
  | {
      readonly kind: "known";
      readonly deadlineMs: number;
      readonly deadlineIso: string;
      readonly source: "manual" | "rule";
      readonly rule: DeadlineRule;
    }
  | {
      readonly kind: "unknown";
      readonly rule: DeadlineRule;
      readonly missingAnchor: AnchorField | null;
    };

export type CaseDeadlineFields = Pick<
  DisputeCase,
  "marketplace" | "step" | "requestAt" | "noticeAt" | "refundAt" | "returnSentAt" | "returnArrivedAt" | "staffAskedAt" | "manualDeadline"
>;

/**
 * Compute the effective deadline for a case.
 * A valid manual deadline typed from the seller centre always wins over any marketplace rule.
 * With neither a manual deadline nor a computable rule + anchor timestamp, returns `{ kind: "unknown" }` and never
 * guesses a deadline.
 */
export function computeDeadline(c: CaseDeadlineFields): EffectiveDeadline {
  const rule = ruleForStep(c.step);
  const manualMs = parseBangkokTime(c.manualDeadline);
  if (manualMs !== null) {
    return {
      kind: "known",
      deadlineMs: manualMs,
      deadlineIso: new Date(manualMs).toISOString(),
      source: "manual",
      rule,
    };
  }
  if (rule.rule.kind === "unknown" || rule.anchor === null) {
    return { kind: "unknown", rule, missingAnchor: null };
  }
  const anchorRaw = c[rule.anchor];
  const anchorMs = parseBangkokTime(anchorRaw);
  if (anchorMs === null) {
    return { kind: "unknown", rule, missingAnchor: rule.anchor };
  }
  let deadlineMs: number;
  if (rule.rule.kind === "calendar_days") {
    deadlineMs = addCalendarDaysBangkok(anchorMs, rule.rule.days);
  } else if (rule.rule.kind === "working_days") {
    deadlineMs = addWorkingHoursBangkok(anchorMs, rule.rule.days * 24);
  } else {
    deadlineMs = addWorkingHoursBangkok(anchorMs, rule.rule.hours);
  }
  return {
    kind: "known",
    deadlineMs,
    deadlineIso: new Date(deadlineMs).toISOString(),
    source: "rule",
    rule,
  };
}

export type DisputeUrgency = "closed" | "waiting" | "unknown" | "past_due" | "urgent" | "soon" | "ok";

export function classifyUrgency(
  outcome: DisputeCase["outcome"],
  deadline: EffectiveDeadline,
  nowMs: number,
): DisputeUrgency {
  if (outcome === "sent_waiting") return "waiting";
  if (outcome !== "open") return "closed";
  if (deadline.kind === "unknown") return "unknown";
  const remaining = deadline.deadlineMs - nowMs;
  if (remaining <= 0) return "past_due";
  if (remaining <= 6 * HOUR_MS) return "urgent";
  if (remaining <= 24 * HOUR_MS) return "soon";
  return "ok";
}

/** Visual countdown progress fill (0..100%) for an open case with a known deadline (item U12).
 *  Always paired with explicit text, never used as the sole indicator. */
export function deadlineProgress(
  outcome: DisputeCase["outcome"],
  deadline: EffectiveDeadline,
  nowMs: number,
): { readonly percent: number; readonly tone: "bad" | "wait" | "ok" } | null {
  if (outcome !== "open" || deadline.kind !== "known") return null;
  if (!Number.isFinite(deadline.deadlineMs) || !Number.isFinite(nowMs)) return null;
  const remaining = deadline.deadlineMs - nowMs;
  if (remaining <= 0) return { percent: 100, tone: "bad" };
  // Window is 48 hours so urgent (<6h) fills >= 87%, soon (<24h) fills 50..87%, and ok (>24h) stays <= 50%.
  const windowMs = 48 * HOUR_MS;
  const elapsed = Math.max(0, windowMs - remaining);
  const percent = Math.max(10, Math.min(96, Math.round((elapsed / windowMs) * 100)));
  const tone = remaining <= 6 * HOUR_MS ? "bad" : remaining <= 24 * HOUR_MS ? "wait" : "ok";
  return { percent, tone };
}

/**
 * Sort cases with the nearest deadline first:
 * 1. Open cases with a known deadline (past due and soonest first, ascending `deadlineMs`)
 * 2. Open cases with unknown deadline (newest `updatedAt` first)
 * 3. Sent-and-waiting cases (newest `updatedAt` first)
 * 4. Closed cases at the bottom (newest `updatedAt` first)
 */
export function sortDisputeCases(cases: readonly DisputeCase[]): DisputeCase[] {
  const rank = (o: DisputeCase["outcome"]): number => (o === "open" ? 0 : o === "sent_waiting" ? 1 : 2);
  return [...cases].sort((a, b) => {
    const ra = rank(a.outcome);
    const rb = rank(b.outcome);
    if (ra !== rb) return ra - rb;
    if (ra === 0) {
      const da = computeDeadline(a);
      const db = computeDeadline(b);
      if (da.kind === "known" && db.kind === "known") {
        if (da.deadlineMs !== db.deadlineMs) return da.deadlineMs - db.deadlineMs;
      } else if (da.kind !== db.kind) {
        return da.kind === "known" ? -1 : 1;
      }
    }
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

const ZERO_MONEY = /^฿?\s*0(?:\.0{1,2})?$/;

/**
 * Parse a typed THB amount into integer satang (never a float).
 * Blank input returns `null`; explicit zero returns `0`; positive values delegate to `@manut/format`'s `parseMoney`.
 * Anything negative, over `MAX_AMOUNT_SATANG`, or malformed returns `"invalid"`.
 */
export function parseDisputeAmountSatang(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (ZERO_MONEY.test(trimmed)) return 0;
  const satang = parseMoney(trimmed);
  if (satang === null || satang > MAX_AMOUNT_SATANG) return "invalid";
  return satang;
}

/** Format an integer satang amount for display using `@manut/format`, or return null when absent/invalid. */
export function formatDisputeAmount(satang: number | null): string | null {
  if (satang === null || !Number.isSafeInteger(satang) || satang < 0) return null;
  return formatMoney(satang, { always: true });
}
