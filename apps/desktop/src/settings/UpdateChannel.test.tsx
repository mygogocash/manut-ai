import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "./Settings.slot";
import { DICT, LANGS, setLang, type Key } from "../i18n";
import { forgetIndex, searchSettings } from "./search/find";

beforeEach(() => {
  setLang("en");
  vi.stubGlobal("localStorage", { getItem: () => null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetIndex();
  setLang("en");
});

// the channel is Settings › Updates' row since item 326 (it was a row of General › System); a page drawn on the server has no updater to
// ask, so what these read is the channel row alone
const updates = () => renderToString(<Settings page="updates" onClose={() => {}} />);
const radios = (html: string) => html.match(/<button[^>]*role="radio"[^>]*>[^<]*<\/button>/g) ?? [];
const channelRadios = (html: string) => radios(html).filter((r) => />(Stable|Alpha \(early builds\))<\//.test(r));
const plain = (html: string) => html.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x27;/g, "'");
const keptAlpha = () => vi.stubGlobal("localStorage", { getItem: (key: string) => (key === "manut.update.channel" ? "nightly" : null) });

describe("the Updates page's channel row", () => {
  it("offers only Stable in a build without the alpha key and says where an Alpha build is downloaded", () => {
    const html = updates();
    expect(channelRadios(html)).toEqual([expect.stringMatching(/aria-checked="true"[^>]*>Stable<\/button>/)]);
    expect(plain(html)).toContain(DICT.en["set.updatesStableNote"]);
    expect(html).toContain("github.com/mygogocash/manut-ai/releases");
  });

  it("offers Stable and Alpha in a stable build holding the alpha key, Stable chosen and no confirm open", () => {
    vi.stubGlobal("__manutAlphaKey", true);
    const html = updates();
    expect(channelRadios(html)).toEqual([
      expect.stringMatching(/aria-checked="true"[^>]*>Stable<\/button>/),
      expect.stringMatching(/aria-checked="false"[^>]*>Alpha \(early builds\)<\/button>/),
    ]);
    expect(plain(html)).toContain(DICT.en["set.updatesAlphaNote"]);
    expect(html).not.toContain("newest nightly-&lt;date&gt; release");
    // a stable build says nothing about going back, and nothing asks until the person picks Alpha
    expect(plain(html)).not.toContain(DICT.en["set.updatesBackNote"]);
    expect(html).not.toContain("alpha-ask");
  });

  it("shows a kept Alpha as chosen in a build holding the key", () => {
    vi.stubGlobal("__manutAlphaKey", true);
    keptAlpha();
    expect(channelRadios(updates())).toEqual([
      expect.stringMatching(/aria-checked="false"[^>]*>Stable<\/button>/),
      expect.stringMatching(/aria-checked="true"[^>]*>Alpha \(early builds\)<\/button>/),
    ]);
  });

  it("shows Stable for a kept Alpha in a build without the key", () => {
    keptAlpha();
    expect(radios(updates())).toContainEqual(expect.stringMatching(/aria-checked="true"[^>]*>Stable<\/button>/));
  });

  it("on an Alpha build with Stable chosen, says the next Stable release newer than this build will install", () => {
    vi.stubGlobal("__manutAlphaKey", true);
    vi.stubGlobal("__manutNightly", true);
    expect(plain(updates())).toContain("You will get the next Stable release that is newer than this one");
    keptAlpha();
    expect(plain(updates())).not.toContain(DICT.en["set.updatesBackNote"]);
  });

  it("has every Alpha string in all four dictionaries, and translates the download line", () => {
    const keys: Key[] = ["set.updatesAlphaNote", "set.updatesBackNote", "set.updatesStableNote", "set.channelAlpha", "set.alphaAskTitle", "set.alphaAskBody", "set.alphaAskYes", "set.alphaAskNo"];
    for (const lang of LANGS) for (const key of keys) expect(DICT[lang][key], `${lang} ${key}`).toBeTruthy();
    for (const lang of LANGS.filter((l) => l !== "en")) {
      setLang(lang);
      const html = updates();
      expect(html).not.toContain("Get an Alpha");
      expect(DICT[lang]["set.updatesStableNote"]).not.toBe(DICT.en["set.updatesStableNote"]);
      expect(plain(html)).toContain(DICT[lang]["set.updatesStableNote"]);
      expect(html).toContain("github.com/mygogocash/manut-ai/releases");
    }
  });

  it("finds Updates by the line that is shown, on the Updates page and not on General", () => {
    forgetIndex();
    expect(searchSettings("newest nightly").counts.updates).toBe(1);
    expect(searchSettings("newest nightly").counts.general ?? 0).toBe(0);
    vi.stubGlobal("__manutAlphaKey", true);
    forgetIndex();
    expect(searchSettings("newest nightly").counts.updates ?? 0).toBe(0);
    expect(searchSettings("rough edges").counts.updates).toBe(1);
  });
});
