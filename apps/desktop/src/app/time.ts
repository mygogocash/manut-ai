// Small time formatters shared by the sidebar and the timeline. `ts` is seconds since epoch. Words and units
// follow the current language; weekday and month names come from Intl in that language.
import { lang, locale, t } from "../i18n";
import { pad } from "../lib/pad";

/** Cap cached locale date formatters so dynamic locales cannot grow memory without bound. */
export const MAX_TIME_FORMATTERS = 32;
type DateFormatKind = "wd-short" | "wd-long" | "md" | "long-day" | "day-cur" | "day-year";
const DATE_FORMAT_OPTIONS: Record<DateFormatKind, Intl.DateTimeFormatOptions> = {
  "wd-short": { weekday: "short" },
  "wd-long": { weekday: "long" },
  md: { month: "short", day: "numeric" },
  "long-day": { weekday: "long", month: "long", day: "numeric" },
  "day-cur": { day: "numeric", month: "long" },
  "day-year": { day: "numeric", month: "long", year: "numeric" },
};
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(loc: string, kind: DateFormatKind): Intl.DateTimeFormat {
  const key = `${loc}\0${kind}`;
  const cached = dateFormatters.get(key);
  if (cached) return cached;
  // Pin the cached formatter to UTC and pass the date's live local Y/M/D at UTC noon so a timezone change on the
  // machine takes effect immediately without rebuilding Intl.DateTimeFormat on every call.
  const fmt = new Intl.DateTimeFormat(loc, { ...DATE_FORMAT_OPTIONS[kind], timeZone: "UTC" });
  if (dateFormatters.size >= MAX_TIME_FORMATTERS) {
    const oldest = dateFormatters.keys().next().value;
    if (oldest !== undefined) dateFormatters.delete(oldest);
  }
  dateFormatters.set(key, fmt);
  return fmt;
}

function formatLocalDate(d: Date, loc: string, kind: DateFormatKind): string {
  const tMs = d.getTime();
  // Intl.DateTimeFormat.format throws a RangeError on an invalid Date, while toLocaleDateString returns "Invalid Date",
  // so a malformed timestamp keeps the non-throwing native path and never reaches the cached formatter.
  if (Number.isNaN(tMs)) return d.toLocaleDateString(loc, DATE_FORMAT_OPTIONS[kind]);
  // Date.UTC maps years 0-99 to 1900-1999 before it resolves the day, so 29 Feb of year 0 would become 1 Mar. Setting
  // year, month and day in one setUTCFullYear call avoids that remap.
  const utc = new Date(0);
  utc.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate());
  utc.setUTCHours(12, 0, 0, 0);
  return dateFormatter(loc, kind).format(utc);
}

export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** "Mon" / "周一"; "Monday" / "星期一" with `long`. */
export const weekdayName = (d: Date, long = false) => formatLocalDate(d, locale(), long ? "wd-long" : "wd-short");
/** "Nov 2" / "11月2日". */
export const monthDay = (d: Date) => formatLocalDate(d, locale(), "md");

/** When something was, for a narrow column: "14:02" (today), "Mon" (this week), "Nov 2" (older). It has no word for the first minute,
 *  for a place where "Now" already says that someone is at work (the side menu's team, item 381a). */
export function clockOrDay(ts: number, nowMs = Date.now()): string {
  const d = new Date(ts * 1000);
  const days = Math.round((startOfDay(new Date(nowMs)) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return hhmm(d);
  if (days < 7) return weekdayName(d);
  return monthDay(d);
}

/** Sidebar time: "now" (<1 min), then as `clockOrDay` says it. */
export function shortTime(ts: number, nowMs = Date.now()): string {
  return nowMs - ts * 1000 < 60_000 ? t("time.nowShort") : clockOrDay(ts, nowMs);
}

/** Day divider label: "Today", "Yesterday", "Monday", "Nov 2". */
export function dayLabel(ts: number, nowMs = Date.now()): string {
  const d = new Date(ts * 1000);
  const days = Math.round((startOfDay(new Date(nowMs)) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return t("time.todayDay");
  if (days === 1) return t("time.yesterday");
  if (days < 7) return weekdayName(d, true);
  return monthDay(d);
}

export const sameDay = (a: number, b: number) => startOfDay(new Date(a * 1000)) === startOfDay(new Date(b * 1000));

/** A moment as a one-line note says it: "14:05" on the day it is, and the day first on any other day ("Nov 22 14:05"),
 *  so a time from yesterday is never taken for one from this morning. Both in ms. */
export function dayTime(atMs: number, nowMs = Date.now()): string {
  const d = new Date(atMs);
  return sameDay(atMs / 1000, nowMs / 1000) ? hhmm(d) : `${monthDay(d)} ${hhmm(d)}`;
}

/** A day in full: "Sunday, November 22" / "11月22日星期日". `atMs` in ms. */
export const longDay = (atMs: number) => formatLocalDate(new Date(atMs), locale(), "long-day");

/** "38s", "2m 41s", "1h 4m". */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return t("unit.s", { n: s });
  const m = Math.floor(s / 60);
  if (m < 60) return t("unit.ms", { m, s: s % 60 });
  return t("unit.hm", { h: Math.floor(m / 60), m: m % 60 });
}


/** "3 November", or "3 November 2025" when it is not this year. English writes the day first, as the canvas does and as the
 *  shop's own country does. Connections and Google Sheets say their days the same way (connections.ts, google.ts), and so does a books request in Needs you (runtime/http/books.ts). */
export function dayText(sec: number, nowMs: number): string {
  const at = new Date(sec * 1000);
  const thisYear = at.getFullYear() === new Date(nowMs).getFullYear();
  return formatLocalDate(at, lang() === "en" ? "en-GB" : locale(), thisYear ? "day-cur" : "day-year");
}
