/// Which language the pages a link opens are written in (item 331). Each of those pages keeps its words in one table per
/// language, and this says which table to read. The pages carry no sign-in and no setting to remember a choice in, so the
/// language is the browser's own: the first of its preferred languages that Manut AI has words for, as the desktop app
/// picks its first-run language (apps/desktop/src/i18n/index.ts, `detectLang`), with Thai added. Anything else is English.
///
/// The inviter's language, which the join flow draws ("the page is in the inviter's language until the visitor picks
/// another"), is not known to the page: the API names no language for an invite, and a visitor has no picker yet.

export const LINK_LOCALES = ["en", "th", "ja", "ko", "zh"] as const;
export type LinkLocale = (typeof LINK_LOCALES)[number];

/// The BCP 47 tag for `<html lang>`, which picks the right glyphs for Chinese and Japanese and lets a screen reader speak
/// each language in its own voice. `zh` is Simplified Chinese, as the desktop's dictionary is.
export const LINK_LANG_TAG: Record<LinkLocale, string> = { en: "en", th: "th", ja: "ja", ko: "ko", zh: "zh-CN" };

/// What `Intl` is given to write a time or a date for each language. Times are always on a 24-hour clock in the shop's own
/// zone (`formatClock`), so only the words around them change.
export const LINK_DATE_LOCALE: Record<LinkLocale, string> = { en: "en-GB", th: "th-TH", ja: "ja-JP", ko: "ko-KR", zh: "zh-CN" };

/// The first of `preferred` that names one of the five languages (any `zh-*` is Chinese), else English.
export function pickLinkLocale(preferred: readonly string[] | undefined): LinkLocale {
  for (const tag of preferred ?? []) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    const hit = LINK_LOCALES.find((locale) => locale === base);
    if (hit) return hit;
  }
  return "en";
}

/// The browser's preferred languages, or none when there is no browser (a test's node environment).
function browserLanguages(): readonly string[] | undefined {
  if (typeof navigator === "undefined") return undefined;
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

/// The language this visit's pages are written in.
export function linkLocale(): LinkLocale {
  return pickLinkLocale(browserLanguages());
}
