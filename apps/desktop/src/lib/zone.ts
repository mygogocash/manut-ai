// Whose clock a routine's time is on. A routine is stored with a time zone of its own (a shop in Bangkok keeps Bangkok time),
// so "Every day at 09:00" is 09:00 there, not on the computer in front of the reader. The rule is one line: say the zone when,
// and only when, it is not this computer's, so a shop owner in Thailand on a Mac set to Bangkok time sees nothing new.
//
// "Not this computer's" is judged by the clock, not by the name. A zone has other names for the same clock (Asia/Calcutta and
// Asia/Kolkata, Asia/Saigon and Asia/Ho_Chi_Minh), and the platform does not always fold them into one, so two zones are the same
// when they show the same offset from UTC across a whole year. The year is sampled, not just now, so a zone that merely shares
// today's offset (a daylight-saving one in winter) is not taken for one that always has it.
import { DEFAULT_TIME_ZONE } from "@manut/format";
import { t } from "../i18n";

/** What a test sets to stand in for this computer's zone: a zone name, or null to read the platform's again. */
let pinned: string | null = null;

/** Pins the computer's zone for a test, so no test depends on the zone of the machine it runs on. null reads the platform's. */
export function pinComputerZone(zone: string | null): void {
  pinned = zone;
}

/** The IANA name of this computer's zone, or null when the platform does not say. */
export function computerZone(): string | null {
  if (pinned !== null) return pinned;
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

const MONTH = 30 * 86_400_000;
/** Cap cached timezone formatters so arbitrary or invalid zone strings cannot grow memory without bound. */
export const MAX_ZONE_FORMATTERS = 64;
const zoneFormatters = new Map<string, Intl.DateTimeFormat | null>();

function getZoneFormatter(zone: string, format: "longOffset" | "shortOffset" | "dateTime"): Intl.DateTimeFormat | null {
  const key = `${format}\0${zone}`;
  if (zoneFormatters.has(key)) return zoneFormatters.get(key) ?? null;
  let fmt: Intl.DateTimeFormat | null;
  try {
    fmt = format === "dateTime"
      ? new Intl.DateTimeFormat("en-GB", {
          timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
        })
      : new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: format });
  } catch {
    fmt = null;
  }
  if (zoneFormatters.size >= MAX_ZONE_FORMATTERS) {
    const oldest = zoneFormatters.keys().next().value;
    if (oldest !== undefined) zoneFormatters.delete(oldest);
  }
  zoneFormatters.set(key, fmt);
  return fmt;
}

/** Use the same bounded cache to validate a saved zone and to format the calendar and clock in that zone. */
export function validTimeZone(zone: string | null | undefined): string | null {
  const name = zone?.trim();
  return name && getZoneFormatter(name, "dateTime") ? name : null;
}

export function dateTimeFormatter(zone: string): Intl.DateTimeFormat | null {
  return getZoneFormatter(zone.trim(), "dateTime") ?? getZoneFormatter(computerZone() ?? "UTC", "dateTime");
}

/** The zone's offset from UTC at an instant as the platform spells it ("GMT+07:00"), or null for a name it does not know. */
function offsetAt(zone: string, ms: number): string | null {
  const fmt = getZoneFormatter(zone, "longOffset");
  if (!fmt) return null;
  try {
    const parts = fmt.formatToParts(new Date(ms));
    return parts.find((p) => p.type === "timeZoneName")?.value ?? null;
  } catch {
    return null;
  }
}

/** Whether two zones always show the same clock, over the twelve months from `nowMs`. */
function sameClock(a: string, b: string, nowMs: number): boolean {
  if (a === b) return true;
  for (let i = 0; i <= 12; i++) {
    const at = nowMs + i * MONTH;
    const x = offsetAt(a, at);
    if (x === null || x !== offsetAt(b, at)) return false;
  }
  return true;
}

/** How a zone is named: its city and "time" ("Bangkok time", "New York time"), or its offset ("GMT+5:30") for a zone that names
 *  no city (an offset such as +05:30, UTC, or Etc/GMT-7). The city is the zone id's last part, which is the place's own name, so
 *  it is not translated; the word "time" is. */
export function zoneName(zone: string, nowMs = Date.now()): string {
  const [area, ...rest] = zone.split("/");
  const city = rest.length > 0 && area !== "Etc" ? rest[rest.length - 1]!.replace(/_/g, " ") : "";
  if (city) return t("zone.city", { place: city });
  if (zone.toUpperCase() === "UTC") return "UTC";
  const fmt = getZoneFormatter(zone, "shortOffset");
  if (!fmt) return zone;
  try {
    return fmt.formatToParts(new Date(nowMs)).find((p) => p.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

/** The zone to name beside a routine's time, or null when nothing needs saying: no zone given, one this platform does not know
 *  (nothing true can be said of it), or one on the same clock as this computer. When the computer's zone cannot be read the zone is
 *  named, because a time left unexplained is the mistake this prevents. */
export function zoneNote(zone: string | null | undefined, nowMs = Date.now()): string | null {
  if (!zone || offsetAt(zone, nowMs) === null) return null;
  const mine = computerZone();
  if (mine !== null && offsetAt(mine, nowMs) !== null && sameClock(zone, mine, nowMs)) return null;
  return zoneName(zone, nowMs);
}

/** A time in words with its zone after it ("Every day at 09:00 (Bangkok time)"), or the words unchanged when the zone is this
 *  computer's. */
export function withZone(words: string, zone: string | null | undefined, nowMs = Date.now()): string {
  const note = zoneNote(zone, nowMs);
  return note === null ? words : t("zone.with", { words, zone: note });
}

/** Whose clock a workspace's day is told on (item 362: Needs you's "You answered 5 today" counts from this clock's midnight). A shop
 *  has the shop's zone, and no shop record keeps one, so it is the packages' default for a shop, Bangkok (docs/decisions/333b-daily-summary.md:
 *  "No shop record keeps a zone; the pilot's shops are in Thailand"). A workspace with no shop (Practice, a local team) is this
 *  computer's own, and Bangkok only when the platform does not say. When a workspace comes to record its own zone, this is the one
 *  place that reads it. */
export function workspaceZone(shop: string | null | undefined): string {
  return shop ? DEFAULT_TIME_ZONE : (computerZone() ?? DEFAULT_TIME_ZONE);
}
