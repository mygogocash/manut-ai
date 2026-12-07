/// Which language the pages a link opens are written in (item 331). Each of those pages keeps its words in one table per
/// language, and this says which table to read. The pages carry no sign-in and no setting to remember a choice in, so the
/// language is the browser's own: the first of its preferred languages that Manut AI has words for, as the desktop app
/// picks its first-run language (apps/desktop/src/i18n/index.ts, `detectLang`), with Thai added. Anything else is English.
///
/// The inviter's language (item 331c), which the join flow draws ("the page is in the inviter's language until the visitor
/// picks another"), is not named by the API for an invite. It rides in the link instead, as `?lang=th`, put there by the app
/// the inviter copies the link from (`inviterLocale`). Only the join page reads it, and a value that is not one of the five
/// languages is ignored, so a link edited by hand or by a mail client still opens in the browser's language.

export const LINK_LOCALES = ["en", "th", "ja", "ko", "zh"] as const;
export type LinkLocale = (typeof LINK_LOCALES)[number];

/// The BCP 47 tag for `<html lang>`, which picks the right glyphs for Chinese and Japanese and lets a screen reader speak
/// each language in its own voice. `zh` is Simplified Chinese, as the desktop's dictionary is.
export const LINK_LANG_TAG: Record<LinkLocale, string> = { en: "en", th: "th", ja: "ja", ko: "ko", zh: "zh-CN" };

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

/// The language a join link's `?lang=` names, or null when it names none of the five (an absent, empty, repeated or unknown
/// value). The tag is matched whole: `th-TH`, `zh-CN` and `zh-Hans-CN` are accepted as the browser's tags are, `thai` is not.
export function inviterLocale(search: string): LinkLocale | null {
  const values = new URLSearchParams(search).getAll("lang");
  if (values.length !== 1) return null;
  const tag = (values[0] ?? "").toLowerCase();
  if (!/^[a-z]{2}([-_][a-z0-9]{2,8}){0,3}$/.test(tag)) return null;
  const hit = pickLinkLocale([tag]);
  // pickLinkLocale answers English for what it does not know, so English is only the inviter's when they said so.
  return hit === "en" && tag.split(/[-_]/)[0] !== "en" ? null : hit;
}

/// The join page's language: the inviter's when the link names one, else the browser's.
export function joinLocale(): LinkLocale {
  return typeof location === "undefined" ? linkLocale() : (inviterLocale(location.search) ?? linkLocale());
}
