// The colours a face may be drawn in: the redesign's face tokens, each holding the contrast rule in the light theme and the
// dark one, and a choice read back from storage only when it is one of the set.
import { describe, expect, it } from "vitest";
import REDESIGN from "../../../docs/design/redesign/design-system/tokens.json?raw";
import KIT from "../../ui-kit/tokens.json?raw";
import { ACCESSORIES, FAMILY, MANUT_LOOK, OWNER_LOOK, SWATCHES, contrast, lookOf, parsePick, personLook, swatch } from "../src/index";

/** The redesign's fixed colour tokens by name: the faces' and the mark's are the same in both themes, so one value each (a
 *  themed token holds a light and a dark one instead, and is not read here). */
const TOKEN: Record<string, string> = Object.fromEntries(
  (JSON.parse(REDESIGN) as { color: { tokens: { name: string; value: unknown }[] } }).color.tokens.flatMap((t) => (typeof t.value === "string" ? [[t.name, t.value.toUpperCase()]] : [])),
);
/** The app's page grounds a face sits on, in each theme (packages/ui-kit/tokens.json): the page, the side menu, a card, a menu. */
const GROUNDS = (JSON.parse(KIT) as { color: { var: string; light: string; dark: string }[] }).color.filter((c) => ["--main", "--side", "--aui-surface", "--aui-overlay"].includes(c.var));

/** The redesign's member each colour is, by the token's name. */
const MEMBER: Record<string, string> = { peach: "mali", sky: "kit", mint: "nok", lilac: "ploy", butter: "arm", rose: "t1", aqua: "t2" };
/** The four wear colours this package moved from the tokens' to pass 3 to 1 on both the ground and the figure, with the
 *  token's own value, so a change in either is seen (docs/decisions/322-redesign-faces.md). */
const MOVED: Record<string, string> = { peach: "#D0573A", mint: "#2F9E62", butter: "#B8871A", lilac: "#8A4FC0" };

describe("the fixed set of colours", () => {
  it("is the redesign's face tokens: each member's ground, figure and wear", () => {
    expect(SWATCHES.map((s) => s.id)).toEqual(["peach", "sky", "mint", "lilac", "butter", "rose", "aqua"]);
    for (const s of SWATCHES) {
      const m = MEMBER[s.id]!;
      expect(s.ground, s.id).toBe(TOKEN[`face-${m}-ground`]);
      expect(s.figure, s.id).toBe(TOKEN[`face-${m}-figure`]);
      expect(s.wear, s.id).toBe(s.id in MOVED ? s.wear : TOKEN[`face-${m}-wear`]);
      if (s.id in MOVED) expect(TOKEN[`face-${m}-wear`], s.id).toBe(MOVED[s.id]);
    }
    expect(GROUNDS).toHaveLength(4);
  });

  it("passes contrast in both themes: the figure reads like text on its ground, and the thing worn on the ground and on the figure", () => {
    for (const s of SWATCHES) {
      expect(contrast(s.figure, s.ground), `${s.id} figure`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.wear, s.ground), `${s.id} wear on ground`).toBeGreaterThanOrEqual(3);
      expect(contrast(s.wear, s.figure), `${s.id} wear on figure`).toBeGreaterThanOrEqual(3);
    }
  });

  it("stands out from every page in each theme: the ground from a dark one, the figure from a light one", () => {
    for (const s of [...SWATCHES, { id: "manut", ...MANUT_LOOK }, { id: "owner", ...OWNER_LOOK }]) {
      for (const g of GROUNDS) {
        expect(contrast(s.ground, g.dark), `${s.id} on dark ${g.var}`).toBeGreaterThanOrEqual(3);
        expect(contrast(s.figure, g.light), `${s.id} on light ${g.var}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe("Manut and people", () => {
  it("draws Manut as the logo: the mark's ground and figure, wearing nothing, its laptop readable on both", () => {
    expect(MANUT_LOOK.ground).toBe(TOKEN["mark-ground"]);
    expect(MANUT_LOOK.figure).toBe(TOKEN["mark-figure"]);
    expect(MANUT_LOOK.accessory).toBe("none");
    expect(contrast(MANUT_LOOK.wear!, MANUT_LOOK.ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(MANUT_LOOK.wear!, MANUT_LOOK.figure)).toBeGreaterThanOrEqual(3);
    expect(FAMILY.manut).toBe(MANUT_LOOK);
  });

  it("draws a person round, on the person ground, wearing nothing", () => {
    expect(OWNER_LOOK.round).toBe(true);
    expect(OWNER_LOOK.ground).toBe(TOKEN["face-person-ground"]);
    expect(contrast(OWNER_LOOK.figure, OWNER_LOOK.ground)).toBeGreaterThanOrEqual(4.5);
    const helper = personLook("aqua");
    expect(helper).toEqual({ ground: swatch("aqua").ground, figure: swatch("aqua").figure, round: true });
  });
});

describe("a choice", () => {
  it("draws in its colour's ground, figure and wear, wearing what it chose", () => {
    const mint = swatch("mint");
    expect(lookOf({ colour: "mint", accessory: "glasses" })).toEqual({ ground: mint.ground, figure: mint.figure, wear: mint.wear, accessory: "glasses" });
  });

  it("reads an unknown colour as the first of the set and an unknown thing worn as none", () => {
    expect(lookOf({ colour: "neon" as never, accessory: "crown" as never })).toEqual({ ground: "#F6D5CB", figure: "#3A1D15", wear: "#CE5639", accessory: "none" });
  });

  it("is read back from storage only when it is a colour of the set and a thing of the list", () => {
    expect(parsePick({ colour: "sky", accessory: "cap" })).toEqual({ colour: "sky", accessory: "cap" });
    expect(parsePick({ colour: "sky", accessory: "cap", extra: 1 })).toEqual({ colour: "sky", accessory: "cap" });
    for (const bad of [null, "sky", 3, {}, { colour: "sky" }, { colour: "#fff", accessory: "cap" }, { colour: "sky", accessory: "crown" }, { colour: ["sky"], accessory: "cap" }]) expect(parsePick(bad)).toBeNull();
    expect(ACCESSORIES[0]).toBe("none");
  });
});
