import { afterEach, describe, expect, it, vi } from "vitest";
import { inviterLocale, joinLocale, LINK_LANG_TAG, LINK_LOCALES, linkLocale, pickLinkLocale } from "../src/ui/locale";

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

  it("gives every language a page language of its own, Chinese as the Simplified one", () => {
    expect(Object.keys(LINK_LANG_TAG).sort()).toEqual([...LINK_LOCALES].sort());
    expect(LINK_LANG_TAG.zh).toBe("zh-CN");
    expect(LINK_LANG_TAG.th).toBe("th");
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

describe("the inviter's language on a join link", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("reads each of the five languages, as the browser's tags are read", () => {
    expect(inviterLocale("?lang=th")).toBe("th");
    expect(inviterLocale("?lang=en")).toBe("en");
    expect(inviterLocale("?lang=zh-CN")).toBe("zh");
    expect(inviterLocale("?lang=zh-Hans-CN")).toBe("zh");
    expect(inviterLocale("?x=1&lang=KO")).toBe("ko");
    expect(inviterLocale("?lang=ja_JP")).toBe("ja");
  });

  it("ignores anything else, so a hand-edited link opens in the browser's language", () => {
    for (const search of ["", "?lang=", "?lang=fr", "?lang=thai", "?lang=th&lang=ja", "?lang=<script>", "?language=th", "?lang=%00"]) {
      expect(inviterLocale(search), search).toBeNull();
    }
  });

  it("wins over the browser's list on the join page, and the browser's holds without one", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["ko-KR"]);
    window.history.replaceState(null, "", "/join/inv_1?lang=th");
    expect(joinLocale()).toBe("th");
    window.history.replaceState(null, "", "/join/inv_1?lang=klingon");
    expect(joinLocale()).toBe("ko");
    window.history.replaceState(null, "", "/join/inv_1");
    expect(joinLocale()).toBe("ko");
  });
});
