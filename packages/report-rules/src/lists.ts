// Closed lists for reports to the Manut team (item 401). The desktop app, the API, the operator console, and the
// tests all read these exact identifiers so free text can never enter a category field. User-facing words for every
// id live in the app's five dictionaries (en, th, ja, ko, zh).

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

const REPORT_TYPE_SET: ReadonlySet<string> = new Set(REPORT_TYPES);
const REPORT_AREA_SET: ReadonlySet<string> = new Set(REPORT_AREAS);
const REPORT_STUCK_AT_SET: ReadonlySet<string> = new Set(REPORT_STUCK_AT);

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
