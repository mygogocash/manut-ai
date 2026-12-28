// Unit tests for the mandatory ask-first safety card (U2 FirstSafe) and onboardingU2.css hygiene.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { withoutTags } from "../withoutTags";
import { FirstSafeCard } from "./FirstSafe";

const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("FirstSafeCard", () => {
  afterEach(() => setLang("en"));

  it("renders all four ask-first guarantees with no bypass controls", () => {
    setLang("en");
    const html = renderToString(<FirstSafeCard />);
    expect(html).toContain('data-testid="frun-safe"');
    for (const id of ["msg", "post", "pay", "del"]) {
      expect(html, id).toContain(`data-testid="frun-safe-${id}"`);
    }
    const text = words(html);
    expect(text).toContain("Your team always asks you first");
    expect(text).toContain("Send messages to others");
    expect(text).toContain("Post publicly");
    expect(text).toContain("Pay or refund money");
    expect(text).toContain("Delete things");
    // Purely declarative safety overview: no button, checkbox, switch, or input can loosen an ask-first rule.
    for (const forbidden of ["<button", "<input", 'role="checkbox"', 'role="switch"', 'role="group"']) {
      expect(html, forbidden).not.toContain(forbidden);
    }
  });

  it("renders translated safety promises in all five languages without em-dashes", () => {
    const emDash = "\u2014";
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(<FirstSafeCard />);
      const text = words(html);
      expect(text, lang).toContain(t("onb.safe.title"));
      expect(text, lang).toContain(t("onb.safe.askTag"));
      expect(text, lang).toContain(t("onb.safe.msgTitle"));
      expect(text, lang).toContain(t("onb.safe.postTitle"));
      expect(text, lang).toContain(t("onb.safe.payTitle"));
      expect(text, lang).toContain(t("onb.safe.delTitle"));
      expect(text, lang).not.toContain(emDash);
      if (lang !== "en") {
        expect(t("onb.safe.title", undefined, lang), lang).not.toBe(t("onb.safe.title", undefined, "en"));
      }
    }
  });

  it("keeps onboardingU2.css free of hardcoded corner radii, raw linear(), yes tokens, and restricted font names", () => {
    const css = readFileSync(new URL("./onboardingU2.css", import.meta.url), "utf8");
    expect(css).not.toMatch(/border-radius:\s*\d+px/i);
    expect(css).not.toMatch(/linear\(/i);
    expect(css).not.toMatch(/--aui-(?:on-)?yes\b/);
    expect(css).not.toMatch(/manut[\s-]?sans/i);
  });
});
