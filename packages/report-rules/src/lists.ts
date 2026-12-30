// Closed lists for reports to the Manut team (item 401). The app, the server, and the tests all read these exact
// identifiers so free text can never enter a category field. User-facing words for every id live in the app's five
// dictionaries (en, th, ja, ko, zh).

/** What went wrong with what the person asked Manut AI to do. */
export const REPORT_TYPES = [
  "cannot_do",
  "did_wrong",
  "unclear",
  "explained_wrongly",
  "other",
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

/** Which business or daily-work area the problem belonged to. */
export const REPORT_AREAS = [
  "returns_disputes",
  "fees_profit",
  "shipping",
  "platform_rules",
  "back_office",
  "stock_chat",
  "sales_drop",
  "tax_invoices",
  "packing_staff",
  "other",
] as const;

export type ReportArea = (typeof REPORT_AREAS)[number];

/** Where in the app's own connectors or file kinds the work got stuck. */
export const REPORT_STUCK_AT = [
  "chat",
  "spreadsheet",
  "google_sheets",
  "line",
  "browser",
  "photo",
  "pdf",
  "email",
  "other",
] as const;

export type ReportStuckAt = (typeof REPORT_STUCK_AT)[number];

/**
 * Closed allowlist of known AI model identifiers that a problem report may carry (item 402).
 * Custom or private model names (such as a workspace-specific proxy or fine-tune name) are omitted (`null`)
 * so they never leak business or account names in an anonymous report.
 */
export const KNOWN_REPORT_MODELS = [
  // OpenAI (packages/model-catalog/src/catalog.json + built-in presets)
  "gpt-6-luna",
  "gpt-6.1-terra",
  "gpt-6.2-sol",
  "gpt-6-sol",
  "gpt-6.1-sol",
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-5-mini",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4o",
  "gpt-4o-mini",
  // Anthropic
  "claude-haiku-5-5",
  "claude-sonnet-5-6",
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-opus-5-6",
  "claude-opus-5-5",
  "claude-sonnet-4-6",
  "claude-sonnet-4-5",
  "claude-haiku-4-5",
  "claude-opus-4-6",
  "claude-sonnet",
  "claude-opus",
  "claude-haiku",
  // Gemini
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  // DeepSeek
  "deepseek-flash",
  "deepseek-chat",
  "deepseek-reasoner",
  // OpenRouter catalog routes
  "google/gemini-3.5-flash-lite",
  "anthropic/claude-sonnet-5.6",
  "anthropic/claude-opus-5.6",
  "openai/gpt-6-luna",
  "openai/gpt-6.1-terra",
  "openai/gpt-6.2-sol",
] as const;

export type KnownReportModel = (typeof KNOWN_REPORT_MODELS)[number];

const REPORT_TYPE_SET: ReadonlySet<string> = new Set(REPORT_TYPES);
const REPORT_AREA_SET: ReadonlySet<string> = new Set(REPORT_AREAS);
const REPORT_STUCK_AT_SET: ReadonlySet<string> = new Set(REPORT_STUCK_AT);
const KNOWN_REPORT_MODEL_BY_LOWER: ReadonlyMap<string, KnownReportModel> = new Map(
  KNOWN_REPORT_MODELS.map((id) => [id.toLowerCase(), id]),
);

/** Whether `value` is one of the closed report types. Uses Set membership so prototype names never match. */
export function isReportType(value: unknown): value is ReportType {
  return typeof value === "string" && REPORT_TYPE_SET.has(value);
}

/** Whether `value` is one of the closed report areas. Uses Set membership so prototype names never match. */
export function isReportArea(value: unknown): value is ReportArea {
  return typeof value === "string" && REPORT_AREA_SET.has(value);
}

/** Whether `value` is one of the closed "where it got stuck" connectors or file kinds. */
export function isReportStuckAt(value: unknown): value is ReportStuckAt {
  return typeof value === "string" && REPORT_STUCK_AT_SET.has(value);
}

/** Whether `value` is an exact known model identifier allowed in problem reports. */
export function isKnownReportModel(value: unknown): value is KnownReportModel {
  if (typeof value !== "string") return false;
  return KNOWN_REPORT_MODEL_BY_LOWER.get(value) === value;
}

/** Normalizes a candidate model identifier to a known allowlisted model id, or returns `null` for custom/unknown names. */
export function scrubReportModel(value: unknown): KnownReportModel | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  return KNOWN_REPORT_MODEL_BY_LOWER.get(trimmed) ?? null;
}
