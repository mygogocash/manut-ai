import { afterEach, describe, expect, it, vi } from "vitest";
import { LINK_DATE_LOCALE, LINK_LANG_TAG, LINK_LOCALES, linkLocale, pickLinkLocale } from "../src/ui/locale";

describe("the language the link pages are written in", () => {
  it("takes the first preferred language Manut AI has words for", () => {
    expect(pickLinkLocale(["th-TH", "en-US"])).toBe("th");
    expect(pickLinkLocale(["fr-FR", "ja-JP", "en"])).toBe("ja");
    expect(pickLinkLocale(["ko"])).toBe("ko");
    expect(pickLinkLocale(["en-GB", "th"])).toBe("en");
  });

  it("reads every Chinese tag as the one Simplified table, and any case or underscore", () => {
    for (const tag of ["zh", "zh-CN", "zh-TW", "zh-Hans-CN", "zh-HK", "ZH-cn", "zh_TW"]) expect(pickLinkLocale([tag]), tag).toBe("zh");
    expect(pickLinkLocale(["TH"])).toBe("th");
  });

  it("falls back to English for anything else, and for nothing", () => {
    expect(pickLinkLocale(["fr-FR", "de", "pt-BR"])).toBe("en");
    expect(pickLinkLocale([])).toBe("en");
    expect(pickLinkLocale(undefined)).toBe("en");
    // A tag that only begins with a language's letters is not that language.
    expect(pickLinkLocale(["tha", "english", "jar"])).toBe("en");
  });

  it("gives every language a page language and a date locale of its own", () => {
    expect(Object.keys(LINK_LANG_TAG).sort()).toEqual([...LINK_LOCALES].sort());
    expect(Object.keys(LINK_DATE_LOCALE).sort()).toEqual([...LINK_LOCALES].sort());
    expect(LINK_LANG_TAG.zh).toBe("zh-CN");
    expect(LINK_DATE_LOCALE.th).toBe("th-TH");
  });
});

describe("the language of this browser", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads the browser's preferred languages in order", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE", "th", "en"]);
    expect(linkLocale()).toBe("th");
  });

  it("reads the one language a browser names when it lists none", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue([]);
    vi.spyOn(navigator, "language", "get").mockReturnValue("ko-KR");
    expect(linkLocale()).toBe("ko");
  });
});
