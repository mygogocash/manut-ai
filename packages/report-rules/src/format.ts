// Versioned wire format, strict parser, and canonical byte-for-byte serializer for reports to the Manut team
// (item 401). Both the desktop card and the server route share this contract so:
// - every new record carries a version and a reader refuses any newer version;
// - free words in a closed list, unknown fields, and payloads over 4 KB are refused;
// - the exact JSON bytes drawn on the card are the exact bytes sent on the wire.
import {
  isKnownReportModel,
  isReportArea,
  isReportStuckAt,
  isReportType,
  scrubReportModel,
  type ReportArea,
  type ReportStuckAt,
  type ReportType,
} from "./lists";
import {
  isAstralInvisiblePair,
  isSafeErrorCode,
  MAX_ERROR_CODE_CHARS,
  scrubErrorCode,
  scrubReportText,
  truncateClean,
  type ScrubSensitiveInput,
} from "./scrub";
import { FEEDBACK_TEXT_MAX_CHARS } from "./telemetryScrub";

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
/** Days report texts are retained before pruning to aggregate counts only (owner-approved retention rule). */
export const REPORT_RETENTION_DAYS = 90;

/** Random per-submission id shape (`rep_` + 32 lowercase hex digits) used to deduplicate retried sends without identifying any user or device. */
export const REPORT_ID_SHAPE = /^rep_[0-9a-f]{32}$/;

/** The exact required keys on a v1 report object, in canonical serialization order. */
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

/** Optional v1 wire keys allowed alongside `REPORT_FIELD_KEYS`. */
export const REPORT_OPTIONAL_FIELD_KEYS = ["reportId"] as const;

const REPORT_KEY_SET: ReadonlySet<string> = new Set([...REPORT_FIELD_KEYS, ...REPORT_OPTIONAL_FIELD_KEYS]);

/** Whether `value` is a valid random per-submission report id (`rep_` + 32 lowercase hex digits). */
export function isValidReportId(value: unknown): value is string {
  return typeof value === "string" && REPORT_ID_SHAPE.test(value);
}

/** Generates a random 128-bit per-submission report id with zero sequential count or device/workspace tie. */
export function createReportId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `rep_${crypto.randomUUID().replaceAll("-", "")}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return `rep_${hex}`;
}

/** One report sent from the app to `POST /v1/reports`. Never holds chat text, files, customer ids, amounts, or keys. */
export interface ManutReport {
  readonly version: typeof REPORT_FORMAT_VERSION;
  /** Optional random per-draft submission id so retrying an unconfirmed send never stores a duplicate. */
  readonly reportId?: string;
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
  readonly reportId?: string | null;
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
  | "invalid_report_id"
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
/** Checks for disallowed wire code units (control chars other than `\n`/`\t`, CR, DEL, bidi/invisible/variation
 *  selectors, or unpaired UTF-16 surrogates) in one linear pass without RegExp lookbehind. */
function hasDisallowedWireChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        if (isAstralInvisiblePair(code, next)) return true;
        i += 1;
        continue;
      }
      return true;
    }
    if (code >= 0xdc00 && code <= 0xdfff) return true;
    if (
      (code >= 0x0000 && code <= 0x0008) ||
      (code >= 0x000b && code <= 0x001f) ||
      code === 0x007f ||
      code === 0x00ad ||
      code === 0x034f ||
      code === 0x061c ||
      code === 0x180e ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      code === 0x2060 ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0x3164 ||
      (code >= 0xfe00 && code <= 0xfe0f) ||
      code === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}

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
    ...(report.reportId !== undefined ? { reportId: report.reportId } : {}),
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
 * Refuses free words in any closed list by throwing `RangeError` (callers map untrusted defaults via
 * `coerceTriggerDefaults`), sends only allowlisted known model names, and reports whether any text was redacted,
 * truncated, or had its known-name list capped.
 */
export function buildReportPayload(
  draft: ReportDraft,
  sensitive?: ScrubSensitiveInput,
): {
  readonly report: ManutReport;
  readonly wire: string;
  readonly redacted: boolean;
  readonly cut: boolean;
  readonly namesTruncated: boolean;
} {
  if (!isReportType(draft.type)) throw new RangeError("Invalid report type");
  if (!isReportArea(draft.area)) throw new RangeError("Invalid report area");
  if (!isReportStuckAt(draft.stuckAt)) throw new RangeError("Invalid report stuckAt");

  const expected = scrubReportText(draft.expected ?? "", sensitive, REPORT_MAX_TEXT_CHARS);
  const happened = scrubReportText(draft.happened ?? "", sensitive, REPORT_MAX_TEXT_CHARS);
  const workaround = scrubReportText(draft.workaround ?? "", sensitive, REPORT_MAX_TEXT_CHARS);

  const reportId = isValidReportId(draft.reportId) ? draft.reportId : undefined;
  const model = scrubReportModel(draft.model);
  const errorCode = scrubErrorCode(draft.errorCode ?? null, sensitive);
  const appVersion = scrubAppVersion(draft.appVersion);

  const report: ManutReport = {
    version: REPORT_FORMAT_VERSION,
    ...(reportId !== undefined ? { reportId } : {}),
    type: draft.type,
    area: draft.area,
    stuckAt: draft.stuckAt,
    errorCode,
    appVersion,
    model,
    expected: expected.text,
    happened: happened.text,
    workaround: workaround.text,
  };

  let wire = serializeReport(report);
  let extraCut = false;
  const namesTruncated = expected.namesTruncated || happened.namesTruncated || workaround.namesTruncated;

  // Fail closed if JSON escaping or 4-byte code points ever push the serialized body past 4 KB, trimming cleanly
  // without leaving a torn `[redacted]` tag and re-scrubbing the cut field.
  if (utf8ByteLength(wire) > REPORT_MAX_BODY_BYTES) {
    const mutable: { expected: string; happened: string; workaround: string } = {
      expected: report.expected,
      happened: report.happened,
      workaround: report.workaround,
    };
    for (const key of ["workaround", "happened", "expected"] as const) {
      while (utf8ByteLength(wire) > REPORT_MAX_BODY_BYTES && mutable[key].length > 0) {
        const nextLimit = Math.max(0, Array.from(mutable[key]).length - 16);
        const cutField = truncateClean(mutable[key], nextLimit).text;
        mutable[key] = scrubReportText(cutField, sensitive, nextLimit).text;
        wire = serializeReport({ ...report, ...mutable });
        extraCut = true;
      }
    }
    return {
      report: { ...report, ...mutable },
      wire,
      redacted: expected.redacted || happened.redacted || workaround.redacted,
      cut: expected.cut || happened.cut || workaround.cut || extraCut,
      namesTruncated,
    };
  }

  return {
    report,
    wire,
    redacted: expected.redacted || happened.redacted || workaround.redacted,
    cut: expected.cut || happened.cut || workaround.cut,
    namesTruncated,
  };
}

function validateTextField(value: unknown): ReportValidationError | null {
  if (typeof value !== "string") return "invalid_text";
  if (hasDisallowedWireChars(value)) return "invalid_text";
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

  let reportId: string | undefined;
  if (Object.hasOwn(record, "reportId") && record.reportId !== undefined) {
    if (!isValidReportId(record.reportId)) {
      return { ok: false, error: "invalid_report_id", field: "reportId" };
    }
    reportId = record.reportId;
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
    if (typeof rawErrorCode !== "string" || !isSafeErrorCode(rawErrorCode)) {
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
    if (!isKnownReportModel(rawModel)) {
      return { ok: false, error: "invalid_model", field: "model" };
    }
  }

  for (const field of ["expected", "happened", "workaround"] as const) {
    const err = validateTextField(record[field]);
    if (err !== null) return { ok: false, error: err, field };
  }

  const report: ManutReport = {
    version: REPORT_FORMAT_VERSION,
    ...(reportId !== undefined ? { reportId } : {}),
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
 * Parses and validates raw JSON request text for `POST /v1/reports`. Checks the 4 KB cap before UTF-8 encoding
 * and before calling `JSON.parse` so an oversized body spends O(1) work.
 */
export function parseReportJson(raw: string): ReportParseResult {
  // Every UTF-16 code unit encodes to at least 1 UTF-8 byte, so `raw.length > 4096` always exceeds 4096 UTF-8 bytes.
  if (raw.length > REPORT_MAX_BODY_BYTES || utf8ByteLength(raw) > REPORT_MAX_BODY_BYTES) {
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
 * Re-scrubs a validated `ManutReport` as defense-in-depth on the server so private details cannot be stored even if
 * a caller bypassed client scrubbing. Idempotent for reports built by `buildReportPayload`.
 */
export function scrubValidatedReport(report: ManutReport, sensitive?: ScrubSensitiveInput): ManutReport {
  return {
    version: report.version,
    ...(isValidReportId(report.reportId) ? { reportId: report.reportId } : {}),
    type: report.type,
    area: report.area,
    stuckAt: report.stuckAt,
    errorCode: scrubErrorCode(report.errorCode, sensitive),
    appVersion: scrubAppVersion(report.appVersion),
    model: scrubReportModel(report.model),
    expected: scrubReportText(report.expected, sensitive, REPORT_MAX_TEXT_CHARS).text,
    happened: scrubReportText(report.happened, sensitive, REPORT_MAX_TEXT_CHARS).text,
    workaround: scrubReportText(report.workaround, sensitive, REPORT_MAX_TEXT_CHARS).text,
  };
}

/** Whether a stored report's texts have aged past the 90-day retention window and must be pruned to counts only. */
export function isReportTextExpired(receivedAtMs: number, nowMs: number): boolean {
  return nowMs >= receivedAtMs + REPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
}
