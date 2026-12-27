// Pure preference, offer-cadence, and versioned local-record rules for reports to the Manut team (item 401).
// Every persisted record carries a version and refuses a newer one, failing closed to `"never"` on unreadable
// or newer-version local state so a user who chose Never never gets prompted after a downgrade or partial corruption.
import { isReportArea, isReportStuckAt, isReportType, type ReportArea, type ReportStuckAt, type ReportType } from "./lists";
import { parseReport, REPORT_FORMAT_VERSION, type ManutReport } from "./format";

/** Allowed Settings choices for sending problem reports to the Manut team. Default on a fresh computer is `"ask"`. */
export const REPORT_PREFERENCES = ["ask", "never"] as const;
export type ReportPreference = (typeof REPORT_PREFERENCES)[number];
export const DEFAULT_REPORT_PREFERENCE: ReportPreference = "ask";

/** Situations where Manut may offer a report card. */
export const REPORT_TRIGGERS = ["job_failed", "answer_corrected", "cannot_do"] as const;
export type ReportTrigger = (typeof REPORT_TRIGGERS)[number];

/** At most 3 report offers in one app session. */
export const REPORT_MAX_OFFERS_PER_SESSION = 3;
/** The same problem is offered at most once per 24 hours on one computer. */
export const REPORT_SAME_PROBLEM_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** Maximum number of distinct daily cooldown entries kept on disk so local storage stays bounded. */
export const REPORT_MAX_COOLDOWN_ENTRIES = 200;
/** Maximum number of sent report copies retained locally on one computer. */
export const REPORT_MAX_LOCAL_HISTORY = 200;

export const REPORT_LOCAL_STORE_VERSION = 1 as const;

/** Versioned record for a single copy of a sent report kept on this computer so the person can inspect or delete it. */
export interface SentReportCopy {
  readonly version: typeof REPORT_LOCAL_STORE_VERSION;
  readonly id: string;
  readonly sentAtMs: number;
  readonly report: ManutReport;
}

/** Versioned local state on this computer: preference, per-problem daily cooldown timestamps, and sent copies. */
export interface ReportLocalState {
  readonly version: typeof REPORT_LOCAL_STORE_VERSION;
  readonly preference: ReportPreference;
  /** Map of canonical problem fingerprint -> last offered timestamp in epoch ms. */
  readonly offeredAtByProblem: Readonly<Record<string, number>>;
  readonly sent: readonly SentReportCopy[];
}

export type ReportLocalStateRead =
  | { readonly ok: true; readonly state: ReportLocalState; readonly droppedCopies: number }
  | {
      readonly ok: false;
      readonly error: "invalid_json" | "invalid_shape" | "unsupported_version";
      /** Fail-closed preference when the persisted record cannot be read or is a newer version. */
      readonly fallbackPreference: "never";
    };

const PREFERENCE_SET: ReadonlySet<string> = new Set(REPORT_PREFERENCES);
const TRIGGER_SET: ReadonlySet<string> = new Set(REPORT_TRIGGERS);

export function isReportPreference(value: unknown): value is ReportPreference {
  return typeof value === "string" && PREFERENCE_SET.has(value);
}

export function isReportTrigger(value: unknown): value is ReportTrigger {
  return typeof value === "string" && TRIGGER_SET.has(value);
}

/** Default empty local state on a fresh computer ("Ask me each time", no cooldowns, no sent copies). */
export function emptyReportLocalState(preference: ReportPreference = DEFAULT_REPORT_PREFERENCE): ReportLocalState {
  return {
    version: REPORT_LOCAL_STORE_VERSION,
    preference,
    offeredAtByProblem: {},
    sent: [],
  };
}

/**
 * Stable problem key used for the once-a-day deduplication rule on one computer. Derived solely from closed ids and
 * a scrubbed error code (never free text or private details).
 */
export function reportProblemKey(input: {
  readonly trigger: ReportTrigger;
  readonly type: ReportType;
  readonly area: ReportArea;
  readonly stuckAt: ReportStuckAt;
  readonly errorCode: string | null;
}): string {
  return `${input.trigger}:${input.type}:${input.area}:${input.stuckAt}:${input.errorCode ?? "none"}`;
}

export type OfferDecision =
  | { readonly offer: true }
  | { readonly offer: false; readonly reason: "preference_never" | "session_cap" | "daily_cooldown" };

/**
 * Decides whether Manut may offer a report card right now:
 * - Never when preference is `"never"`.
 * - Never after 3 offers in this session (or when `sessionOfferCount` is non-finite/negative).
 * - Never for the same problem key within 24 hours on this computer.
 */
export function shouldOfferReport(params: {
  readonly preference: ReportPreference;
  readonly sessionOfferCount: number;
  readonly problemKey: string;
  readonly offeredAtByProblem: Readonly<Record<string, number>>;
  readonly nowMs: number;
}): OfferDecision {
  if (params.preference === "never") return { offer: false, reason: "preference_never" };
  if (
    !Number.isFinite(params.sessionOfferCount) ||
    params.sessionOfferCount < 0 ||
    params.sessionOfferCount >= REPORT_MAX_OFFERS_PER_SESSION
  ) {
    return { offer: false, reason: "session_cap" };
  }
  const last = Object.hasOwn(params.offeredAtByProblem, params.problemKey)
    ? params.offeredAtByProblem[params.problemKey]
    : undefined;
  if (
    typeof last === "number" &&
    Number.isFinite(last) &&
    Number.isFinite(params.nowMs) &&
    params.nowMs - last < REPORT_SAME_PROBLEM_COOLDOWN_MS
  ) {
    return { offer: false, reason: "daily_cooldown" };
  }
  return { offer: true };
}

/** Records an offer timestamp for `problemKey`, pruning expired entries and capping map size. */
export function recordProblemOffer(
  offeredAtByProblem: Readonly<Record<string, number>>,
  problemKey: string,
  nowMs: number,
): Record<string, number> {
  const entries = Object.entries(offeredAtByProblem).filter(
    ([key, at]) => key !== problemKey && Number.isFinite(at) && nowMs - at < REPORT_SAME_PROBLEM_COOLDOWN_MS,
  );
  entries.push([problemKey, nowMs]);
  entries.sort((a, b) => b[1] - a[1]);
  const bounded = entries.slice(0, REPORT_MAX_COOLDOWN_ENTRIES);
  return Object.fromEntries(bounded);
}

/** Appends one sent copy to the local history, newest first, bounded to `REPORT_MAX_LOCAL_HISTORY`. */
export function appendSentCopy(
  sent: readonly SentReportCopy[],
  entry: { readonly id: string; readonly sentAtMs: number; readonly report: ManutReport },
): SentReportCopy[] {
  const next: SentReportCopy = {
    version: REPORT_LOCAL_STORE_VERSION,
    id: entry.id,
    sentAtMs: entry.sentAtMs,
    report: entry.report,
  };
  return [next, ...sent.filter((item) => item.id !== entry.id)].slice(0, REPORT_MAX_LOCAL_HISTORY);
}

/**
 * Reads a persisted `ReportLocalState` JSON string.
 * - Refuses any top-level version newer than `REPORT_LOCAL_STORE_VERSION` and returns `fallbackPreference: "never"`.
 * - When the top-level version and `preference` are valid, preserves `preference` even if an individual saved
 *   copy in `sent[]` or a cooldown entry is corrupt (dropping the bad copy and reporting `droppedCopies`) so one
 *   malformed history record can never reset a person's `"never"` preference back to `"ask"`.
 */
export function parseReportLocalState(raw: string): ReportLocalStateRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid_json", fallbackPreference: "never" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: "invalid_shape", fallbackPreference: "never" };
  }
  const obj = parsed as Record<string, unknown>;
  const version = obj.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: "invalid_shape", fallbackPreference: "never" };
  }
  if (version > REPORT_LOCAL_STORE_VERSION) {
    return { ok: false, error: "unsupported_version", fallbackPreference: "never" };
  }
  if (!isReportPreference(obj.preference)) {
    return { ok: false, error: "invalid_shape", fallbackPreference: "never" };
  }

  const offeredAtByProblem: Record<string, number> = {};
  if (
    typeof obj.offeredAtByProblem === "object" &&
    obj.offeredAtByProblem !== null &&
    !Array.isArray(obj.offeredAtByProblem)
  ) {
    for (const [k, v] of Object.entries(obj.offeredAtByProblem as Record<string, unknown>)) {
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      if (Object.keys(offeredAtByProblem).length < REPORT_MAX_COOLDOWN_ENTRIES) {
        offeredAtByProblem[k] = v;
      }
    }
  }

  const sent: SentReportCopy[] = [];
  let droppedCopies = 0;
  if (Array.isArray(obj.sent)) {
    for (const item of obj.sent.slice(0, REPORT_MAX_LOCAL_HISTORY)) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        droppedCopies += 1;
        continue;
      }
      const copy = item as Record<string, unknown>;
      if (typeof copy.version === "number" && Number.isInteger(copy.version) && copy.version > REPORT_LOCAL_STORE_VERSION) {
        return { ok: false, error: "unsupported_version", fallbackPreference: "never" };
      }
      if (typeof copy.version !== "number" || !Number.isInteger(copy.version) || copy.version < 1) {
        droppedCopies += 1;
        continue;
      }
      if (
        typeof copy.id !== "string" ||
        !copy.id ||
        typeof copy.sentAtMs !== "number" ||
        !Number.isFinite(copy.sentAtMs)
      ) {
        droppedCopies += 1;
        continue;
      }
      const parsedReport = parseReport(copy.report);
      if (!parsedReport.ok) {
        if (parsedReport.error === "unsupported_version") {
          return { ok: false, error: "unsupported_version", fallbackPreference: "never" };
        }
        droppedCopies += 1;
        continue;
      }
      sent.push({
        version: REPORT_LOCAL_STORE_VERSION,
        id: copy.id,
        sentAtMs: copy.sentAtMs,
        report: parsedReport.report,
      });
    }
  }

  return {
    ok: true,
    state: {
      version: REPORT_LOCAL_STORE_VERSION,
      preference: obj.preference,
      offeredAtByProblem,
      sent,
    },
    droppedCopies,
  };
}

/**
 * Reads only the user's report preference with fail-closed semantics:
 * - `null` (fresh computer, no saved record yet) -> `DEFAULT_REPORT_PREFERENCE` (`"ask"`).
 * - Any corrupt or newer-version stored record -> `"never"`.
 */
export function readReportPreferenceFailClosed(raw: string | null): ReportPreference {
  if (raw === null) return DEFAULT_REPORT_PREFERENCE;
  const parsed = parseReportLocalState(raw);
  return parsed.ok ? parsed.state.preference : parsed.fallbackPreference;
}

/** Validates a partial draft's closed-list ids before offering a card. */
export function coerceTriggerDefaults(input: {
  readonly type?: unknown;
  readonly area?: unknown;
  readonly stuckAt?: unknown;
}): { readonly type: ReportType; readonly area: ReportArea; readonly stuckAt: ReportStuckAt } {
  return {
    type: isReportType(input.type) ? input.type : "other",
    area: isReportArea(input.area) ? input.area : "other",
    stuckAt: isReportStuckAt(input.stuckAt) ? input.stuckAt : "other",
  };
}

// Re-export version constant reference for callers checking wire/store compatibility together.
export const REPORT_WIRE_VERSION = REPORT_FORMAT_VERSION;
