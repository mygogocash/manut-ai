// The lazy dictionaries (item rfb1): English is in place at start, the chosen language is loaded before the first render,
// and a change loads then switches. Every other test file reads all four languages through the eager stand-in
// `dictionaries.eager.ts`; this one replaces `./dictionaries` with loaders it controls, so the real order of events shows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "./en";

type Words = Record<string, string>;
const word = (l: string): Words => ({ ...en, "lang.title": `${l}:${en["lang.title"]}` });

/** A loader the test settles by hand, so "pending" is a state it can look at. */
function deferred() {
  let resolve!: (w: Words) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<Words>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function boot(saved: string | null, loaders: Record<string, () => Promise<Words>>) {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "manut.lang" ? saved : "1"), setItem: () => {} });
  vi.doMock("./dictionaries", () => ({ startDictionaries: () => ({ en }), loaders: { en: async () => en, th: async () => word("th"), ja: async () => word("ja"), ko: async () => word("ko"), zh: async () => word("zh"), ...loaders } }));
  return import("./index");
}

beforeEach(() => vi.useRealTimers());
afterEach(() => {
  vi.doUnmock("./dictionaries");
  vi.unstubAllGlobals();
});

describe("the dictionary of the language a window starts in", () => {
  it("is in place when `ready` settles, English until then, and no other language is fetched", async () => {
    const ja = deferred();
    const ko = vi.fn(async () => word("ko"));
    const i18n = await boot("ja", { ja: () => ja.promise, ko });
    expect(i18n.lang()).toBe("en");
    expect(i18n.t("lang.title")).toBe(en["lang.title"]);
    expect(i18n.DICT.ja).toBeUndefined();
    ja.resolve(word("ja"));
    await i18n.ready;
    expect(i18n.lang()).toBe("ja");
    expect(i18n.t("lang.title")).toBe(`ja:${en["lang.title"]}`);
    expect(ko).not.toHaveBeenCalled();
    expect(i18n.DICT.ko).toBeUndefined();
  });

  it("is English, with nothing to wait for, when English is the choice", async () => {
    const ja = vi.fn(async () => word("ja"));
    const i18n = await boot("en", { ja });
    await i18n.ready;
    expect(i18n.lang()).toBe("en");
    expect(ja).not.toHaveBeenCalled();
  });

  it("falls back to English when the chosen dictionary cannot be read, and the window still starts", async () => {
    const ja = deferred();
    const i18n = await boot("ja", { ja: () => ja.promise });
    ja.reject(new Error("chunk gone"));
    await expect(i18n.ready).resolves.toBeUndefined();
    expect(i18n.lang()).toBe("en");
    expect(i18n.t("lang.title")).toBe(en["lang.title"]);
  });
});

describe("the language the store shows", () => {
  it("is the one in effect, English, when the saved language could not be read, and the saved choice stays", async () => {
    const i18n = await boot("ja", { ja: () => Promise.reject(new Error("chunk gone")) });
    await i18n.ready;
    const { initialState } = await import("../state/prefs");
    expect(initialState().ui.lang).toBe("en");
  });

  it("is the saved language once its dictionary is in place", async () => {
    const i18n = await boot("ja", {});
    await i18n.ready;
    const { initialState } = await import("../state/prefs");
    expect(initialState().ui.lang).toBe("ja");
  });
});

describe("a change of language", () => {
  it("loads the dictionary first, then switches", async () => {
    const ko = deferred();
    const i18n = await boot("en", { ko: () => ko.promise });
    const done = i18n.switchLang("ko");
    expect(i18n.lang()).toBe("en");
    ko.resolve(word("ko"));
    await expect(done).resolves.toBe(true);
    expect(i18n.lang()).toBe("ko");
    expect(i18n.t("lang.title")).toBe(`ko:${en["lang.title"]}`);
  });

  it("keeps the current language, and every key readable, when the load fails, and works on a retry", async () => {
    let tries = 0;
    const i18n = await boot("en", {
      ko: async () => {
        if (++tries === 1) throw new Error("offline");
        return word("ko");
      },
    });
    await expect(i18n.switchLang("ko")).resolves.toBe(false);
    expect(i18n.lang()).toBe("en");
    expect(i18n.t("lang.title")).toBe(en["lang.title"]);
    i18n.setLang("ko");
    expect(i18n.lang(), "setLang does not switch to a dictionary that is not in place").toBe("en");
    await expect(i18n.switchLang("ko")).resolves.toBe(true);
    expect(i18n.lang()).toBe("ko");
  });

  it("drops a late answer: the older pick resolving last does not win", async () => {
    const ko = deferred();
    const ja = deferred();
    const i18n = await boot("en", { ko: () => ko.promise, ja: () => ja.promise });
    const first = i18n.switchLang("ko");
    const second = i18n.switchLang("ja");
    ja.resolve(word("ja"));
    await expect(second).resolves.toBe(true);
    ko.resolve(word("ko"));
    await expect(first).resolves.toBe(false);
    expect(i18n.lang()).toBe("ja");
  });

  it("switches before it returns when the picker preloaded the language, with no raw key names after", async () => {
    const ko = vi.fn(async () => word("ko"));
    const i18n = await boot("en", { ko });
    i18n.preloadLangs();
    await i18n.loadLang("ko");
    expect(i18n.lang(), "a preload switches to nothing").toBe("en");
    const done = i18n.switchLang("ko");
    // The settings spec reads the language straight after the click, before any await of the page's has run.
    expect(i18n.lang()).toBe("ko");
    await expect(done).resolves.toBe(true);
    expect(ko).toHaveBeenCalledTimes(1);
    const raw = (Object.keys(en) as (keyof typeof en)[]).filter((k) => i18n.t(k) === k);
    expect(raw).toEqual([]);
  });

  it("lets a newer pick of a language in place win over an older pick still loading", async () => {
    const ko = deferred();
    const i18n = await boot("en", { ko: () => ko.promise });
    const first = i18n.switchLang("ko");
    await expect(i18n.switchLang("en")).resolves.toBe(true);
    ko.resolve(word("ko"));
    await expect(first).resolves.toBe(false);
    expect(i18n.lang()).toBe("en");
  });

  it("preloads every language once, and a failed preload is read again when that language is picked", async () => {
    let tries = 0;
    const ja = vi.fn(async () => word("ja"));
    const zh = vi.fn(async () => word("zh"));
    const i18n = await boot("en", {
      ja,
      zh,
      ko: async () => {
        if (++tries === 1) throw new Error("offline");
        return word("ko");
      },
    });
    i18n.preloadLangs();
    i18n.preloadLangs();
    expect(tries, "the second preload shares the first one's reads").toBe(1);
    // One macrotask lets every loader's settled promise, and the forgetting of the failed one, run out.
    await new Promise((r) => setTimeout(r, 0));
    expect(ja).toHaveBeenCalledTimes(1);
    expect(zh).toHaveBeenCalledTimes(1);
    expect(i18n.DICT.ko).toBeUndefined();
    await expect(i18n.switchLang("ko")).resolves.toBe(true);
    expect(tries).toBe(2);
    expect(i18n.lang()).toBe("ko");
  });

  it("fetches a language once for two callers at the same time", async () => {
    const ko = vi.fn(async () => word("ko"));
    const i18n = await boot("en", { ko });
    await Promise.all([i18n.loadLang("ko"), i18n.loadLang("ko")]);
    expect(ko).toHaveBeenCalledTimes(1);
  });
});
