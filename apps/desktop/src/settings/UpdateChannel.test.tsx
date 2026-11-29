import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "./Settings.slot";
import { DICT, LANGS, setLang } from "../i18n";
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

const general = () => renderToString(<Settings page="general" onClose={() => {}} />);
const radios = (html: string) => html.match(/<button[^>]*role="radio"[^>]*>[^<]*<\/button>/g) ?? [];

describe("General's Updates row", () => {
  it("offers only Stable in a stable build and says where the nightly build is downloaded", () => {
    const html = general();
    expect(radios(html).filter((r) => />(Stable|Nightly)<\//.test(r))).toEqual([
      expect.stringMatching(/aria-checked="true"[^>]*>Stable<\/button>/),
    ]);
    expect(html).toContain("newest nightly-&lt;date&gt; release");
    expect(html).toContain("github.com/mygogocash/manut-ai/releases");
  });

  it("keeps both choices in a nightly build, with the kept Nightly selected", () => {
    vi.stubGlobal("__manutNightly", true);
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "manut.update.channel" ? "nightly" : null });
    const html = general();
    expect(radios(html).filter((r) => />(Stable|Nightly)<\//.test(r))).toEqual([
      expect.stringMatching(/aria-checked="false"[^>]*>Stable<\/button>/),
      expect.stringMatching(/aria-checked="true"[^>]*>Nightly<\/button>/),
    ]);
    expect(html).not.toContain("newest nightly-&lt;date&gt; release");
  });

  it("shows Stable for a kept Nightly in a stable build", () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "manut.update.channel" ? "nightly" : null });
    expect(radios(general())).toContainEqual(expect.stringMatching(/aria-checked="true"[^>]*>Stable<\/button>/));
  });

  it("translates the download line in Japanese, Korean and Chinese", () => {
    for (const lang of LANGS.filter((l) => l !== "en")) {
      setLang(lang);
      const html = general();
      expect(html).not.toContain("Get the nightly build");
      expect(DICT[lang]["set.updatesStableNote"]).not.toBe(DICT.en["set.updatesStableNote"]);
      expect(html.replace(/&lt;/g, "<").replace(/&gt;/g, ">")).toContain(DICT[lang]["set.updatesStableNote"]);
      expect(html).toContain("github.com/mygogocash/manut-ai/releases");
    }
  });

  it("finds Updates by the download line only when that line is shown", () => {
    forgetIndex();
    expect(searchSettings("newest nightly").counts.general).toBe(1);
    vi.stubGlobal("__manutNightly", true);
    forgetIndex();
    expect(searchSettings("newest nightly").counts.general ?? 0).toBe(0);
  });
});
