// UI strings by key, in English, Thai, Korean, Japanese and Chinese. English is the source: every key lives in `en`, and
// the other four carry the same keys with the same `{slots}` (i18n.test.ts). On a first run (no `manut.lang` and
// not onboarded yet) the language comes from the system's preferred languages and is saved; after that it comes
// from `manut.lang`, which Settings › General › Language (and the first-run setup's Welcome) writes through the store's
// setLanguage, so the app re-renders without a restart. literals.test.ts fails on new hard-coded English.
import { Fragment, createElement, useEffect, type ReactNode } from "react";
import { en } from "./en";
import { loaders, startDictionaries } from "./dictionaries";

export type Lang = "en" | "th" | "ko" | "ja" | "zh";
export type Key = keyof typeof en;
export const LANGS: readonly Lang[] = ["en", "th", "ko", "ja", "zh"];
/** The dictionaries in place. English always is; another language is added by `loadLang` and is absent until then (the
 *  unit tests alias `dictionaries.ts` to a build with all five in place, so they read any language at once). */
export const DICT = startDictionaries() as Record<Lang, Record<Key, string>>;
export const LANG_KEY = "manut.lang";
/** Each language in its own words, for the picker. */
export const LANG_NAMES: Record<Lang, string> = { en: "English", th: "ไทย", ko: "한국어", ja: "日本語", zh: "中文" };
/** The BCP 47 tag for `<html lang>` and dates: zh is Simplified Chinese. */
export const LANG_TAG: Record<Lang, string> = { en: "en", th: "th", ko: "ko", ja: "ja", zh: "zh-CN" };

/** The first of the system's languages manut speaks (any `zh-*` is zh), else English. */
export function detectLang(prefs: readonly string[] | undefined): Lang {
  for (const p of prefs ?? []) {
    const base = p.toLowerCase().split(/[-_]/)[0];
    if (LANGS.includes(base as Lang)) return base as Lang;
  }
  return "en";
}

type Store = Pick<Storage, "getItem">;
const browserStore = (): Storage | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);
const browserPrefs = (): readonly string[] | undefined =>
  typeof navigator === "undefined" ? undefined : navigator.languages?.length ? navigator.languages : [navigator.language];

/** The language to show: `manut.lang` when it names one; else on a first run only (not yet onboarded) the system's
 *  language; an install that already ran without choosing one stays English. */
export function readLang(store: Store | undefined = browserStore(), prefs: readonly string[] | undefined = browserPrefs()): Lang {
  try {
    const v = store?.getItem(LANG_KEY);
    if (LANGS.includes(v as Lang)) return v as Lang;
    if (store && store.getItem("manut.onboarded") !== "1") return detectLang(prefs);
    return "en";
  } catch {
    return "en";
  }
}

/** readLang, and a language picked from the system on first run is saved, so it outlives the first-run card. */
function bootLang(): Lang {
  const store = browserStore();
  const l = readLang(store);
  try {
    if (store && !store.getItem(LANG_KEY) && store.getItem("manut.onboarded") !== "1") store.setItem(LANG_KEY, l);
  } catch {
    /* no storage: the language holds for this run */
  }
  return l;
}

const loading = new Map<Lang, Promise<boolean>>();
/** Fetch `l`'s dictionary unless it is in place. True when it is in place afterwards, false when it could not be read
 *  (a failed fetch is forgotten, so the next call tries again). Concurrent calls for one language share one fetch. */
export function loadLang(l: Lang): Promise<boolean> {
  if (DICT[l]) return Promise.resolve(true);
  let p = loading.get(l);
  if (!p) {
    p = loaders[l]().then(
      (words) => {
        DICT[l] = words;
        return true;
      },
      () => false,
    ).finally(() => loading.delete(l));
    loading.set(l, p);
  }
  return p;
}

let current: Lang = "en";
const langListeners = new Set<(l: Lang) => void>();
export const lang = (): Lang => current;
/** The current language as a locale tag, for `toLocaleDateString` and friends. */
export const locale = (): string => LANG_TAG[current];
/** Runs `fn` whenever the active language changes (`setLang`), so waiting asks can be worded again in the new language
 *  (item 380e). Returns an unsubscribe function. */
export function onLangChange(fn: (l: Lang) => void): () => void {
  langListeners.add(fn);
  return () => langListeners.delete(fn);
}
/** Switch the language for strings read from now on and tell the page (`<html lang>` picks the CJK glyphs). The
 *  store's `setLanguage` calls it and then re-renders. */
export const setLang = (l: Lang) => {
  // A language whose dictionary is not in place yet is not switched to: `t` would answer in English for every key.
  if (!DICT[l]) return;
  const changed = current !== l;
  current = l;
  if (typeof document !== "undefined") document.documentElement.lang = LANG_TAG[l];
  if (changed) {
    for (const fn of [...langListeners]) {
      try {
        fn(l);
      } catch {
        /* one listener's failure never blocks switching the app's language */
      }
    }
  }
};

let switchGen = 0;
/** Load `l`, then switch to it. False, with the current language kept, when the dictionary could not be read or a later
 *  call to this function (a newer pick) has taken over while this one waited. A dictionary already in place switches
 *  before this returns, so a pick from a picker that preloaded (`usePreloadLangs`) shows at once. */
export function switchLang(l: Lang): Promise<boolean> {
  const gen = ++switchGen;
  if (DICT[l]) {
    setLang(l);
    return Promise.resolve(true);
  }
  return loadLang(l).then((ok) => {
    if (!ok || gen !== switchGen) return false;
    setLang(l);
    return true;
  });
}

/** Fetch every dictionary not yet in place, without switching to any. A failure here is ignored: `switchLang` tries the
 *  read again when that language is picked, and keeps the current one if it fails again. */
export function preloadLangs(): void {
  for (const l of LANGS) void loadLang(l);
}

/** Preload the dictionaries while a language picker shows (Settings › General, the account menu's languages), so the
 *  language a person picks there switches at once, as it did before item rfb1, while a window that never shows a picker
 *  never fetches them. The first run's Welcome does not use this: it calls `preloadLangs` only when the picker is focused
 *  or a pointer is over it (item rfc1), so the first load fetches nothing but the active language. */
export function usePreloadLangs(): void {
  useEffect(preloadLangs, []);
}

/** Settles when the language the person chose is in place. A window waits for it before its first render, so `t()`,
 *  which stays synchronous, never answers in English first and then switches. When the dictionary cannot be read the
 *  window starts in English, the language every key has, and the saved choice is left as it is for the next start. */
export const ready: Promise<void> = (() => {
  const l = bootLang();
  if (DICT[l]) {
    setLang(l);
    return Promise.resolve();
  }
  return loadLang(l).then((ok) => {
    if (ok && switchGen === 0) setLang(l);
  });
})();

/** `t("plans.of", { bot: "Kami" })`: the string for `key` in the current language, its `{slots}` filled. */
export function t(key: Key, vars?: Record<string, string | number>, l: Lang = current): string {
  const s = DICT[l]?.[key] ?? en[key];
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** `t` for a sentence that holds markup: each `{slot}` takes text or an element (`<code>`, a link), so the
 *  translation keeps its own word order. */
export function tx(key: Key, vars: Record<string, ReactNode>, l: Lang = current): ReactNode {
  const parts = (DICT[l]?.[key] ?? en[key]).split(/\{(\w+)\}/g);
  return createElement(
    Fragment,
    null,
    ...parts.map((p, i) => (i % 2 === 1 ? createElement(Fragment, { key: i }, p in vars ? vars[p] : `{${p}}`) : p)),
  );
}

/** "Slack, Discord and Telegram" in the current language (English without the serial comma, as manut writes it). */
export function listText(items: string[], l: Lang = current): string {
  return new Intl.ListFormat(l === "en" ? "en-GB" : LANG_TAG[l], { type: "conjunction" }).format(items);
}

/** `listText` for items that are elements, such as names that open something: the language's own commas and its "and", with each item in its
 *  place. Thai's "and" gets a space on both sides here: Thai runs its words together, but sets a picture or a name in Latin letters apart. */
export function listNodes(items: readonly ReactNode[], l: Lang = current): ReactNode {
  const parts = new Intl.ListFormat(l === "en" ? "en-GB" : LANG_TAG[l], { type: "conjunction" }).formatToParts(items.map((_, i) => String(i)));
  const between = (words: string) => (l === "th" && words.trim() ? ` ${words.trim()} ` : words);
  return createElement(Fragment, null, ...parts.map((p, i) => (p.type === "element" ? createElement(Fragment, { key: i }, items[Number(p.value)]) : between(p.value))));
}

/** What a language puts between two sentences: a space, and nothing in Japanese and Chinese, which run on after their own full stop. */
export const sentenceGap = (l: Lang = current): string => (l === "ja" || l === "zh" ? "" : " ");
