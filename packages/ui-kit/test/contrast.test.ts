// The design system's contrast rule at its source (design-system/README.md, "Accessibility"; item 303's rule, which the
// desktop's src/theme/textContrast.test.ts keeps for its own token file): every text token reads at 4.5 to 1 on every
// ground it is drawn on, in both themes; an edge you click or type in, and the focus ring, at 3 to 1. The grounds are
// item 303's seven bands. The placeholder's grey is the one text allowed under 4.5 on a hovered band, since nothing is
// to be read or done there; the design asks 4.5 of it on the page and on a card.
import { describe, expect, it } from "vitest";
import { contrast } from "./colour";
import { kitColours } from "./kit";

const BANDS = ["--main", "--side", "--aui-surface", "--aui-overlay", "--soft", "--aui-subtle", "--hov"];
const TEXT = ["--aui-ink", "--aui-muted", "--aui-info", "--aui-success", "--aui-danger", "--aui-warning"];
/** A word drawn on its own fill: a tag's word on the tag, a banner's sentence on the banner, the primary button's label. */
const ON_FILL: [string, string][] = [
  ["--aui-info", "--bluebg"],
  ["--aui-success", "--okbg"],
  ["--aui-danger", "--errbg"],
  ["--aui-warning", "--warnbg"],
  ["--aui-ink", "--bluebg"],
  ["--aui-ink", "--okbg"],
  ["--aui-ink", "--errbg"],
  ["--aui-ink", "--warnbg"],
  ["--aui-on-primary", "--aui-primary"],
];

const kit = kitColours();
const of = (name: string, theme: "light" | "dark") => {
  const c = kit.get(name);
  if (!c) throw new Error(`no ${name} in tokens.json`);
  return c[theme];
};

for (const theme of ["light", "dark"] as const) {
  describe(`the kit's colours in ${theme}`, () => {
    it("draw every text token at 4.5 to 1 on every band", () => {
      for (const tk of TEXT) for (const band of BANDS) expect(contrast(of(tk, theme), of(band, theme)), `${tk} on ${band}`).toBeGreaterThanOrEqual(4.5);
    });

    it("draw each word on its own fill at 4.5 to 1", () => {
      for (const [tk, fill] of ON_FILL) expect(contrast(of(tk, theme), of(fill, theme)), `${tk} on ${fill}`).toBeGreaterThanOrEqual(4.5);
    });

    it("draw the placeholder at 4.5 to 1 on the page and a card, and at 3 to 1 on every band", () => {
      for (const band of ["--main", "--aui-surface"]) expect(contrast(of("--aui-placeholder", theme), of(band, theme)), band).toBeGreaterThanOrEqual(4.5);
      for (const band of BANDS) expect(contrast(of("--aui-placeholder", theme), of(band, theme)), band).toBeGreaterThanOrEqual(3);
    });

    it("draw a field's edge on the page and a card, and the focus ring on every band, at 3 to 1", () => {
      for (const band of ["--main", "--aui-surface"]) expect(contrast(of("--aui-border-strong", theme), of(band, theme)), band).toBeGreaterThanOrEqual(3);
      for (const band of BANDS) expect(contrast(of("--aui-focus", theme), of(band, theme)), band).toBeGreaterThanOrEqual(3);
    });
  });
}
