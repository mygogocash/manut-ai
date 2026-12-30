// Pure calendar date parsing and extraction for Thai Buddhist Era (BE) and Common Era (CE) dates.
// Thailand uses BE = CE + 543 (for example, BE 2570 is CE 2027).

import { normalizeDigits } from "./amounts.mjs";

export const BE_OFFSET = 543;
export const MAX_DATE_TEXT_CHARS = 50_000;

const THAI_MONTHS = new Map([
  ["มกราคม", 1], ["ม.ค.", 1], ["มค", 1],
  ["กุมภาพันธ์", 2], ["ก.พ.", 2], ["กพ", 2],
  ["มีนาคม", 3], ["มี.ค.", 3], ["มีค", 3],
  ["เมษายน", 4], ["เม.ย.", 4], ["เมย", 4],
  ["พฤษภาคม", 5], ["พ.ค.", 5], ["พค", 5],
  ["มิถุนายน", 6], ["มิ.ย.", 6], ["มิย", 6],
  ["กรกฎาคม", 7], ["ก.ค.", 7], ["กค", 7],
  ["สิงหาคม", 8], ["ส.ค.", 8], ["สค", 8],
  ["กันยายน", 9], ["ก.ย.", 9], ["กย", 9],
  ["ตุลาคม", 10], ["ต.ค.", 10], ["ตค", 10],
  ["พฤศจิกายน", 11], ["พ.ย.", 11], ["พย", 11],
  ["ธันวาคม", 12], ["ธ.ค.", 12], ["ธค", 12],
]);

const EN_MONTHS = new Map([
  ["january", 1], ["jan", 1],
  ["february", 2], ["feb", 2],
  ["march", 3], ["mar", 3],
  ["april", 4], ["apr", 4],
  ["may", 5],
  ["june", 6], ["jun", 6],
  ["july", 7], ["jul", 7],
  ["august", 8], ["aug", 8],
  ["september", 9], ["sep", 9], ["sept", 9],
  ["october", 10], ["oct", 10],
  ["november", 11], ["nov", 11],
  ["december", 12], ["dec", 12],
]);

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toIsoDate(year, month, day) {
  if (!Number.isInteger(year) || year < 1900 || year > 2299) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Converts a 4-digit year (CE 1900..2299 or BE 2400..2799) or 2-digit BE year (60..99 -> 25xx) into `{ ceYear, era }`. */
function resolveYear(rawYear, allowShortBe) {
  const num = Number(rawYear);
  if (!Number.isInteger(num)) return null;
  if (rawYear.length === 4) {
    if (num >= 2400 && num <= 2799) return { ceYear: num - BE_OFFSET, era: "be" };
    if (num >= 1900 && num <= 2299) return { ceYear: num, era: "ce" };
    return null;
  }
  if (rawYear.length === 2 && allowShortBe && num >= 60 && num <= 99) {
    return { ceYear: 2500 + num - BE_OFFSET, era: "be" };
  }
  return null;
}

const THAI_MONTH_ALT = [...THAI_MONTHS.keys()]
  .sort((a, b) => b.length - a.length)
  .map((m) => m.replaceAll(".", "\\."))
  .join("|");

const EN_MONTH_ALT = [...EN_MONTHS.keys()]
  .sort((a, b) => b.length - a.length)
  .join("|");

const ISO_PATTERN = /(?<![A-Za-z0-9])(\d{4})-(\d{2})-(\d{2})(?!\d)/gu;
const DMY_PATTERN = /(?<![A-Za-z0-9])(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?!\d)/gu;
const THAI_DATE_PATTERN = new RegExp(`(?<![A-Za-z0-9])(\\d{1,2})\\s*(${THAI_MONTH_ALT})\\s*(?:พ\\.ศ\\.\\s*)?(\\d{2,4})(?!\\d)`, "gu");
const EN_DATE_PATTERN = new RegExp(`(?<![A-Za-z0-9])(\\d{1,2})\\s+(${EN_MONTH_ALT})\\s+(\\d{4})(?!\\d)`, "giu");

/**
 * Extracts all valid dates from `text`, normalizing BE years (`2570 -> 2027`) into ISO CE `YYYY-MM-DD`
 * while recording each date's original `era` (`"ce" | "be"`) and `format` (`"iso" | "numeric" | "thai" | "english"`).
 */
export function extractDates(text) {
  if (typeof text !== "string" || text.length === 0) return [];
  const bounded = text.length > MAX_DATE_TEXT_CHARS ? text.slice(0, MAX_DATE_TEXT_CHARS) : text;
  const normalized = normalizeDigits(bounded.normalize("NFC"));
  const found = [];

  for (const m of normalized.matchAll(ISO_PATTERN)) {
    const resolved = resolveYear(m[1], false);
    if (!resolved) continue;
    const iso = toIsoDate(resolved.ceYear, Number(m[2]), Number(m[3]));
    if (iso) found.push({ iso, era: resolved.era, format: "iso", raw: m[0] });
  }

  for (const m of normalized.matchAll(DMY_PATTERN)) {
    const resolved = resolveYear(m[3], true);
    if (!resolved) continue;
    const iso = toIsoDate(resolved.ceYear, Number(m[2]), Number(m[1]));
    if (iso) found.push({ iso, era: resolved.era, format: "numeric", raw: m[0] });
  }

  for (const m of normalized.matchAll(THAI_DATE_PATTERN)) {
    const month = THAI_MONTHS.get(m[2]);
    const resolved = resolveYear(m[3], true);
    if (!month || !resolved) continue;
    const iso = toIsoDate(resolved.ceYear, month, Number(m[1]));
    if (iso) found.push({ iso, era: resolved.era, format: "thai", raw: m[0] });
  }

  for (const m of normalized.matchAll(EN_DATE_PATTERN)) {
    const month = EN_MONTHS.get(m[2].toLowerCase());
    const resolved = resolveYear(m[3], false);
    if (!month || !resolved) continue;
    const iso = toIsoDate(resolved.ceYear, month, Number(m[1]));
    if (iso) found.push({ iso, era: resolved.era, format: "english", raw: m[0] });
  }

  return found;
}

/** Validates that `iso` is a real CE calendar date in `YYYY-MM-DD` format. */
export function isValidIsoDate(iso) {
  if (typeof iso !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  return toIsoDate(Number(m[1]), Number(m[2]), Number(m[3])) === iso;
}
