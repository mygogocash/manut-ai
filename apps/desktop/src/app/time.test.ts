// Locale date formatters in app/time.ts: cached Intl.DateTimeFormat instances must match
// toLocaleDateString across every supported language and switch immediately when setLang changes.
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, lang, locale, setLang } from "../i18n";
import { MAX_TIME_FORMATTERS, clockOrDay, dayLabel, dayText, dayTime, longDay, monthDay, shortTime, weekdayName } from "./time";

const NOW = new Date(2026, 10, 22, 14, 30, 0).getTime();

afterEach(() => setLang("en"));

describe("cached locale date formatters", () => {
  it("keeps 29 February of year 0 as Feb 29 and not 1 Mar", () => {
    const d = new Date(2000, 1, 29, 9, 0, 0);
    d.setFullYear(0);
    expect(d.getMonth()).toBe(1);
    expect(d.getDate()).toBe(29);
    setLang("en");
    expect(monthDay(d)).toBe(d.toLocaleDateString(locale(), { month: "short", day: "numeric" }));
    expect(monthDay(d)).toContain("29");
  });

  it("shows Invalid Date for a malformed timestamp and does not throw", () => {
    setLang("en");
    const bad = new Date(Number.NaN);
    expect(monthDay(bad)).toBe("Invalid Date");
    expect(weekdayName(bad, true)).toBe("Invalid Date");
    expect(() => shortTime(Number.NaN)).not.toThrow();
    expect(() => dayLabel(Number.NaN)).not.toThrow();
  });

  it("matches Date.prototype.toLocaleDateString across every supported language", () => {
    const sample = new Date(2026, 10, 19, 9, 15, 0);
    const prevYear = new Date(2025, 2, 5, 9, 15, 0);
    for (const l of LANGS) {
      setLang(l);
      const loc = locale();
      const dayLoc = lang() === "en" ? "en-GB" : loc;
      expect(weekdayName(sample, false)).toBe(sample.toLocaleDateString(loc, { weekday: "short" }));
      expect(weekdayName(sample, true)).toBe(sample.toLocaleDateString(loc, { weekday: "long" }));
      expect(monthDay(sample)).toBe(sample.toLocaleDateString(loc, { month: "short", day: "numeric" }));
      expect(longDay(sample.getTime())).toBe(sample.toLocaleDateString(loc, { weekday: "long", month: "long", day: "numeric" }));
      expect(dayText(Math.floor(sample.getTime() / 1000), NOW)).toBe(sample.toLocaleDateString(dayLoc, { day: "numeric", month: "long" }));
      expect(dayText(Math.floor(prevYear.getTime() / 1000), NOW)).toBe(prevYear.toLocaleDateString(dayLoc, { day: "numeric", month: "long", year: "numeric" }));
    }
  });

  it("switches output immediately when the app language changes repeatedly", () => {
    const sample = new Date(2026, 10, 19, 9, 15, 0);
    setLang("en");
    const enDay = weekdayName(sample, true);
    setLang("ja");
    const jaDay = weekdayName(sample, true);
    setLang("ko");
    const koDay = weekdayName(sample, true);
    setLang("zh");
    const zhDay = weekdayName(sample, true);
    setLang("en");
    expect(weekdayName(sample, true)).toBe(enDay);
    expect(new Set([enDay, jaDay, koDay, zhDay]).size).toBe(4);
    expect(MAX_TIME_FORMATTERS).toBeGreaterThanOrEqual(LANGS.length * 6);
  });

  it("formats shortTime, dayLabel, and dayTime across today, this week, and older dates", () => {
    setLang("en");
    const nowSec = Math.floor(NOW / 1000);
    const threeDaysAgo = new Date(2026, 10, 19, 8, 5, 0);
    const oldDate = new Date(2026, 7, 3, 8, 5, 0);
    expect(shortTime(nowSec - 10, NOW)).toBe("now");
    expect(shortTime(Math.floor(threeDaysAgo.getTime() / 1000), NOW)).toBe(weekdayName(threeDaysAgo));
    expect(shortTime(Math.floor(oldDate.getTime() / 1000), NOW)).toBe(monthDay(oldDate));
    expect(dayLabel(Math.floor(threeDaysAgo.getTime() / 1000), NOW)).toBe(weekdayName(threeDaysAgo, true));
    expect(dayLabel(Math.floor(oldDate.getTime() / 1000), NOW)).toBe(monthDay(oldDate));
    expect(dayTime(oldDate.getTime(), NOW)).toContain("08:05");
  });

  it("says a time of today by the clock from its first minute, which shortTime alone calls now, and an older one by its day", () => {
    setLang("en");
    const sec = (d: Date) => Math.floor(d.getTime() / 1000);
    expect(clockOrDay(NOW / 1000 - 10, NOW)).toBe("14:29");
    expect(clockOrDay(sec(new Date(2026, 10, 22, 0, 0, 0)), NOW)).toBe("00:00");
    expect(clockOrDay(sec(new Date(2026, 10, 21, 23, 59, 0)), NOW)).toBe("Sat");
    expect(clockOrDay(sec(new Date(2026, 10, 16, 0, 0, 0)), NOW)).toBe("Mon");
    // the seventh day back would be this day's own name again
    expect(clockOrDay(sec(new Date(2026, 10, 15, 23, 59, 0)), NOW)).toBe("Nov 15");
    // a time ahead of the clock (another computer's) is one of today
    expect(clockOrDay(NOW / 1000 + 3600, NOW)).toBe("15:30");
  });

  it("follows live local calendar fields rather than freezing a cached system timezone", () => {
    setLang("en");
    // Prime the cached formatters first on a known local date (Sunday, November 22, 2026).
    const first = new Date(2026, 10, 22, 12, 0, 0);
    expect(weekdayName(first, true)).toBe("Sunday");
    expect(monthDay(first)).toBe("Nov 22");

    // Simulate a timezone jump where the same Date's live local Y/M/D getters roll forward to Monday, November 23, 2026.
    const shifted = new Date(first.getTime());
    shifted.getFullYear = () => 2026;
    shifted.getMonth = () => 10;
    shifted.getDate = () => 23;
    expect(weekdayName(shifted, true)).toBe("Monday");
    expect(monthDay(shifted)).toBe("Nov 23");
  });
});
