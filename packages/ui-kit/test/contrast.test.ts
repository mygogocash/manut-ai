// The design system's contrast rule at its source (design-system/README.md, "Accessibility"; item 303's rule, which the
// desktop's src/theme/textContrast.test.ts keeps for its own token file): every text token reads at 4.5 to 1 on every
// ground it is drawn on, in both themes; an edge you click or type in, the focus ring, and every face wear colour on
// its ground and figure read at 3 to 1 or better. The grounds are item 303's seven bands plus the optional OLED page
// surface and composited mobile glass fill (item 335a). The placeholder's grey is the one text allowed under 4.5 on a
// hovered band, since nothing is to be read or done there; the design asks 4.5 of it on the page and on a card.
import { describe, expect, it } from "vitest";
import { compositeRgba, contrast } from "./colour";
import { kitColours } from "./kit";

const BANDS = ["--main", "--side", "--aui-surface", "--aui-overlay", "--soft", "--aui-subtle", "--hov", "--surface-oled"];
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
  ["--aui-on-yes", "--aui-yes"],
  // a primary button that cannot be pressed (controls.css): readable, though WCAG does not ask it of a disabled control
  ["--aui-muted", "--aui-subtle"],
];
const FACE_MEMBERS = ["mali", "kit", "nok", "ploy", "arm", "t1", "t2"] as const;

const kit = kitColours();
const of = (name: string, theme: "light" | "dark") => {
  const c = kit.get(name);
  if (!c) throw new Error(`no ${name} in tokens.json`);
  return c[theme];
};

for (const theme of ["light", "dark"] as const) {
  describe(`the kit's colours in ${theme}`, () => {
    it("draw every text token at 4.5 to 1 on every band, including OLED", () => {
      for (const tk of TEXT) for (const band of BANDS) expect(contrast(of(tk, theme), of(band, theme)), `${tk} on ${band}`).toBeGreaterThanOrEqual(4.5);
    });

    it("draw every text token at 4.5 to 1 on mobile glass composited over the page and OLED grounds", () => {
      const glass = of("--glass-bg", theme);
      for (const backdrop of ["--main", "--surface-oled"] as const) {
        const effective = compositeRgba(glass, of(backdrop, theme));
        for (const tk of TEXT) expect(contrast(of(tk, theme), effective), `${tk} on glass over ${backdrop}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it("draw each word on its own fill at 4.5 to 1", () => {
      for (const [tk, fill] of ON_FILL) expect(contrast(of(tk, theme), of(fill, theme)), `${tk} on ${fill}`).toBeGreaterThanOrEqual(4.5);
    });

    it("draw the placeholder at 4.5 to 1 on the page, a card and OLED, and at 3 to 1 on every band", () => {
      for (const band of ["--main", "--aui-surface", "--surface-oled"]) expect(contrast(of("--aui-placeholder", theme), of(band, theme)), band).toBeGreaterThanOrEqual(4.5);
      for (const band of BANDS) expect(contrast(of("--aui-placeholder", theme), of(band, theme)), band).toBeGreaterThanOrEqual(3);
    });

    it("draw a field's edge on the page, a card and OLED, and the focus ring on every band, at 3 to 1", () => {
      for (const band of ["--main", "--aui-surface", "--surface-oled"]) expect(contrast(of("--aui-border-strong", theme), of(band, theme)), band).toBeGreaterThanOrEqual(3);
      for (const band of BANDS) expect(contrast(of("--aui-focus", theme), of(band, theme)), band).toBeGreaterThanOrEqual(3);
    });
  });
}

describe("the colour that means yes (item 380c)", () => {
  it("carries its words at the ratios the owner chose it for: 9.3 to 1 in light and 5.4 to 1 in dark", () => {
    expect(contrast(of("--aui-on-yes", "light"), of("--aui-yes", "light"))).toBeCloseTo(9.3, 1);
    expect(contrast(of("--aui-on-yes", "dark"), of("--aui-yes", "dark"))).toBeCloseTo(5.4, 1);
  });

  it("is told from the card it is on, and from the page behind it, at 3 to 1", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const ground of ["--aui-surface", "--main"]) expect(contrast(of("--aui-yes", theme), of(ground, theme)), `${theme} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the face tokens", () => {
  it("draw every member's figure at 4.5 to 1 on its ground and wear hue at 3 to 1 on both ground and figure", () => {
    for (const member of FACE_MEMBERS) {
      const ground = of(`--face-${member}-ground`, "light");
      const figure = of(`--face-${member}-figure`, "light");
      const wear = of(`--face-${member}-wear`, "light");
      expect(contrast(figure, ground), `${member} figure on ground`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(wear, ground), `${member} wear on ground`).toBeGreaterThanOrEqual(3);
      expect(contrast(wear, figure), `${member} wear on figure`).toBeGreaterThanOrEqual(3);
    }
  });
});
