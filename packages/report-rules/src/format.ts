// Versioned wire format, strict parser, and canonical byte-for-byte serializer for reports to the Manut team
// (item 401). Both the desktop card and `POST /v1/reports` share this contract so:
// - every new record carries a version and a reader refuses any newer version;
// - free words in a closed list, unknown fields, and payloads over 4 KB are refused;
// - the exact JSON bytes drawn on the card are the exact bytes sent on the wire.
import { maskSpans } from "@manut/mask-secrets";
import { isReportArea, isReportStuckAt, isReportType, type ReportArea, type ReportStuckAt, type ReportType } from "./lists";
import { MAX_ERROR_CODE_CHARS, scrubErrorCode, scrubReportText, type ScrubSensitiveInput } from "./scrub";
import { EMAIL, FEEDBACK_TEXT_MAX_CHARS, JWT, matchPatternSpans, scrubModelId, TOKEN_PREFIX } from "./telemetryScrub";

/** Current wire format version. Any reader seeing a higher version refuses the record. */
export const REPORT_FORMAT_VERSION = 1 as const;
/** Maximum code points in each of the three free-text fields (`expected`, `happened`, `workaround`). */
export const REPORT_MAX_TEXT_CHARS = FEEDBACK_TEXT_MAX_CHARS;
/** Hard wire body cap in UTF-8 bytes for `POST /v1/reports` (4 KB). */
export const REPORT_MAX_BODY_BYTES = 4096;
/** Maximum length of `errorCode`. */
export const REPORT_MAX_ERROR_CODE_CHARS = MAX_ERROR_CODE_CHARS;
/** Maximum length of `appVersion`. */
export const REPORT_MAX_APP_VERSION_CHARS = 32;
/** Maximum length of `model`. */
export const REPORT_MAX_MODEL_CHARS = 128;
/** Days the server keeps report texts before deleting them and retaining only aggregate counts. */
export const REPORT_RETENTION_DAYS = 90;

/** The exact keys allowed on a v1 report object, in canonical serialization order. */
export const REPORT_FIELD_KEYS = [
  "version",
  "type",
  "area",
  "stuckAt",
  "errorCode",
  "appVersion",
  "model",
  "expected",
  "happened",
  "workaround",
] as const;

const REPORT_KEY_SET: ReadonlySet<string> = new Set(REPORT_FIELD_KEYS);

/** One report sent from the app to `POST /v1/reports`. Never holds chat text, files, customer ids, amounts, or keys. */
export interface ManutReport {
  readonly version: typeof REPORT_FORMAT_VERSION;
  readonly type: ReportType;
  readonly area: ReportArea;
  readonly stuckAt: ReportStuckAt;
  readonly errorCode: string | null;
  readonly appVersion: string;
  readonly model: string | null;
  readonly expected: string;
  readonly happened: string;
  readonly workaround: string;
}

/** Raw caller draft before scrubbing and validation. */
export interface ReportDraft {
  readonly type: ReportType;
  readonly area: ReportArea;
  readonly stuckAt: ReportStuckAt;
  readonly errorCode?: string | null;
  readonly appVersion?: string;
  readonly model?: string | null;
  readonly expected?: string;
  readonly happened?: string;
  readonly workaround?: string;
}

export type ReportValidationError =
  | "body_too_large"
  | "invalid_json"
  | "not_object"
  | "unknown_field"
  | "missing_field"
  | "invalid_version"
  | "unsupported_version"
  | "invalid_type"
  | "invalid_area"
  | "invalid_stuck_at"
  | "invalid_error_code"
  | "invalid_app_version"
  | "invalid_model"
  | "invalid_text"
  | "text_too_long";

export type ReportParseResult =
  | { readonly ok: true; readonly report: ManutReport }
  | { readonly ok: false; readonly error: ReportValidationError; readonly field?: string };

const APP_VERSION_SHAPE = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/u;
const ERROR_CODE_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/u;
// ASCII control characters (except `\n` and `\t`), DEL, and bidi/zero-width marks are refused on the wire.
const DISALLOWED_WIRE_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u;

const utf8Encoder = new TextEncoder();

/** UTF-8 byte length of a string, used to enforce the 4 KB route cap identically on desktop and server. */
export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

/** Scrubs and sanitizes an app version string for a report, falling back to `"unknown"` when missing or malformed. */
export function scrubAppVersion(version: unknown): string {
  if (typeof version !== "string") return "unknown";
  const trimmed = version.trim();
  if (!trimmed || trimmed.length > REPORT_MAX_APP_VERSION_CHARS || !APP_VERSION_SHAPE.test(trimmed)) {
    return "unknown";
  }
  return trimmed;
}

/**
 * Serializes a validated `ManutReport` into its exact canonical JSON text. The report card renders this string and
 * `POST /v1/reports` sends this exact string without re-encoding so card and wire request match byte for byte.
 */
export function serializeReport(report: ManutReport): string {
  const ordered: ManutReport = {
    version: report.version,
    type: report.type,
    area: report.area,
    stuckAt: report.stuckAt,
    errorCode: report.errorCode,
    appVersion: report.appVersion,
    model: report.model,
    expected: report.expected,
    happened: report.happened,
    workaround: report.workaround,
  };
  return JSON.stringify(ordered, null, 2);
}

/**
 * Builds a scrubbed `ManutReport` and its canonical wire bytes from a draft and the workspace's known sensitive terms.
 * Also reports whether any field was redacted or truncated so the card can inform the person clearly.
 */
export function buildReportPayload(
  draft: ReportDraft,
  sensitive?: ScrubSensitiveInput,
): {
  readonly report: ManutReport;
  readonly wire: string;
  readonly redacted: boolean;
  readonly cut: boolean;
} {
  const expected = scrubReportText(draft.expected ?? "", sensitive, REPORT_MAX_TEXT_CHARS);
  const happened = scrubReportText(draft.happened ?? "", sensitive, REPORT_MAX_TEXT_CHARS);
  const workaround = scrubReportText(draft.workaround ?? "", sensitive, REPORT_MAX_TEXT_CHARS);

  const model = typeof draft.model === "string" && draft.model.trim() ? (scrubModelId(draft.model) ?? null) : null;
  const errorCode = scrubErrorCode(draft.errorCode ?? null);
  const appVersion = scrubAppVersion(draft.appVersion);

  const report: ManutReport = {
    version: REPORT_FORMAT_VERSION,
    type: isReportType(draft.type) ? draft.type : "other",
    area: isReportArea(draft.area) ? draft.area : "other",
    stuckAt: isReportStuckAt(draft.stuckAt) ? draft.stuckAt : "other",
    errorCode,
    appVersion,
    model,
    expected: expected.text,
    happened: happened.text,
    workaround: workaround.text,
  };

  let wire = serializeReport(report);
  let extraCut = false;
  // Every valid report already fits under 4 KB (worst-case 3 * 300 4-byte emoji + overhead is ~4,056 bytes), but
  // fail closed by trimming `workaround`, `happened`, then `expected` if escaping ever pushes the wire past 4 KB.
  if (utf8ByteLength(wire) > REPORT_MAX_BODY_BYTES) {
    const mutable: { expected: string; happened: string; workaround: string } = {
      expected: report.expected,
      happened: report.happened,
      workaround: report.workaround,
    };
    for (const key of ["workaround", "happened", "expected"] as const) {
      while (utf8ByteLength(wire) > REPORT_MAX_BODY_BYTES && mutable[key].length > 0) {
        const chars = Array.from(mutable[key]);
        mutable[key] = chars.slice(0, Math.max(0, chars.length - 16)).join("");
        wire = serializeReport({ ...report, ...mutable });
        extraCut = true;
      }
    }
    return {
      report: { ...report, ...mutable },
      wire,
      redacted: expected.redacted || happened.redacted || workaround.redacted,
      cut: expected.cut || happened.cut || workaround.cut || extraCut,
    };
  }

  return {
    report,
    wire,
    redacted: expected.redacted || happened.redacted || workaround.redacted,
    cut: expected.cut || happened.cut || workaround.cut,
  };
}

function validateTextField(value: unknown): ReportValidationError | null {
  if (typeof value !== "string") return "invalid_text";
  if (DISALLOWED_WIRE_CHARS.test(value)) return "invalid_text";
  // Code points count matches textarea/scrubber limits; also guard UTF-16 length before iterating.
  if (value.length > REPORT_MAX_TEXT_CHARS * 2) return "text_too_long";
  if (Array.from(value).length > REPORT_MAX_TEXT_CHARS) return "text_too_long";
  return null;
}

/**
 * Strictly validates a parsed JSON value against the exact v1 `ManutReport` contract. Refuses newer versions,
 * unknown or missing fields, free words in any closed list, oversized text, and payloads over 4 KB.
 */
export function parseReport(input: unknown): ReportParseResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "not_object" };
  }
  const record = input as Record<string, unknown>;
  // Check version first so a newer format with added/changed fields reports `unsupported_version`.
  const version = record.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: "invalid_version", field: "version" };
  }
  if (version > REPORT_FORMAT_VERSION) {
    return { ok: false, error: "unsupported_version", field: "version" };
  }

  const keys = Object.keys(record);
  for (const key of keys) {
    if (!REPORT_KEY_SET.has(key)) {
      return { ok: false, error: "unknown_field", field: key };
    }
  }

  for (const requiredKey of REPORT_FIELD_KEYS) {
    if (!Object.hasOwn(record, requiredKey)) {
      return { ok: false, error: "missing_field", field: requiredKey };
    }
  }

  if (!isReportType(record.type)) {
    return { ok: false, error: "invalid_type", field: "type" };
  }
  if (!isReportArea(record.area)) {
    return { ok: false, error: "invalid_area", field: "area" };
  }
  if (!isReportStuckAt(record.stuckAt)) {
    return { ok: false, error: "invalid_stuck_at", field: "stuckAt" };
  }

  const rawErrorCode = record.errorCode;
  if (rawErrorCode !== null) {
    if (
      typeof rawErrorCode !== "string" ||
      rawErrorCode.length === 0 ||
      rawErrorCode.length > REPORT_MAX_ERROR_CODE_CHARS ||
      !ERROR_CODE_SHAPE.test(rawErrorCode) ||
      maskSpans(rawErrorCode).length > 0 ||
      matchPatternSpans(rawErrorCode, [TOKEN_PREFIX, JWT, EMAIL]).length > 0
    ) {
      return { ok: false, error: "invalid_error_code", field: "errorCode" };
    }
  }

  const rawAppVersion = record.appVersion;
  if (
    typeof rawAppVersion !== "string" ||
    rawAppVersion.length === 0 ||
    rawAppVersion.length > REPORT_MAX_APP_VERSION_CHARS ||
    !APP_VERSION_SHAPE.test(rawAppVersion)
  ) {
    return { ok: false, error: "invalid_app_version", field: "appVersion" };
  }

  const rawModel = record.model;
  if (rawModel !== null) {
    if (
      typeof rawModel !== "string" ||
      rawModel.length === 0 ||
      rawModel.length > REPORT_MAX_MODEL_CHARS ||
      scrubModelId(rawModel) !== rawModel ||
      maskSpans(rawModel).length > 0
    ) {
      return { ok: false, error: "invalid_model", field: "model" };
    }
  }

  for (const field of ["expected", "happened", "workaround"] as const) {
    const err = validateTextField(record[field]);
    if (err !== null) return { ok: false, error: err, field };
  }

  const report: ManutReport = {
    version: REPORT_FORMAT_VERSION,
    type: record.type,
    area: record.area,
    stuckAt: record.stuckAt,
    errorCode: rawErrorCode,
    appVersion: rawAppVersion,
    model: rawModel,
    expected: record.expected as string,
    happened: record.happened as string,
    workaround: record.workaround as string,
  };

  if (utf8ByteLength(serializeReport(report)) > REPORT_MAX_BODY_BYTES) {
    return { ok: false, error: "body_too_large" };
  }

  return { ok: true, report };
}

/**
 * Parses and validates raw JSON request text for `POST /v1/reports`. Checks the 4 KB UTF-8 byte limit BEFORE
 * calling `JSON.parse` so an oversized body spends only its byte count.
 */
export function parseReportJson(raw: string): ReportParseResult {
  if (utf8ByteLength(raw) > REPORT_MAX_BODY_BYTES) {
    return { ok: false, error: "body_too_large" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  return parseReport(parsed);
}

/**
 * Re-scrubs an already validated `ManutReport` as defense-in-depth on the server so an unauthenticated caller who
 * bypassed the desktop card cannot store raw keys, phones, IDs, bank accounts, or amounts. Idempotent for reports
 * already built by `buildReportPayload`.
 */
export function scrubValidatedReport(report: ManutReport, sensitive?: ScrubSensitiveInput): ManutReport {
  return {
    version: report.version,
    type: report.type,
    area: report.area,
    stuckAt: report.stuckAt,
    errorCode: scrubErrorCode(report.errorCode),
    appVersion: scrubAppVersion(report.appVersion),
    model: report.model === null ? null : (scrubModelId(report.model) ?? null),
    expected: scrubReportText(report.expected, sensitive, REPORT_MAX_TEXT_CHARS).text,
    happened: scrubReportText(report.happened, sensitive, REPORT_MAX_TEXT_CHARS).text,
    workaround: scrubReportText(report.workaround, sensitive, REPORT_MAX_TEXT_CHARS).text,
  };
}

/** Whether a stored report's texts have aged past the 90-day retention window and must be purged to counts only. */
export function isReportTextExpired(receivedAtMs: number, nowMs: number): boolean {
  return nowMs >= receivedAtMs + REPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
}
