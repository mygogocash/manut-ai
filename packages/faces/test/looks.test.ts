// The colours and cast heads a face may be drawn in: the redesign's face tokens holding contrast in light and dark, the
// six selectable cast heads with Manut reserved, legacy saved-look carry-over, and strict allow-list parsing.
import { describe, expect, it } from "vitest";
import REDESIGN from "../../../docs/design/redesign/design-system/tokens.json?raw";
import KIT from "../../ui-kit/tokens.json?raw";
import {
  ACCESSORIES,
  ALL_HEADS,
  CAST_HEADS,
  FAMILY,
  HEAD_DEFAULT_ACCESSORY,
  LEGACY_ACCESSORY_HEAD,
  MANUT_LOOK,
  OWNER_LOOK,
  SWATCHES,
  contrast,
  headForLegacyLook,
  isCastHead,
  isFaceHead,
  isHexColor,
  lookOf,
  makePick,
  normalizeHexColor,
  parsePick,
  personLook,
  swatch,
} from "../src/index";

/** The redesign's fixed colour tokens by name: the faces' and the mark's are the same in both themes, so one value each. */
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

describe("strict allow-lists for cast heads and 6-hex colours", () => {
  it("exposes exactly six selectable cast heads and keeps Manut reserved", () => {
    expect(CAST_HEADS).toEqual(["mali", "ploy", "arm", "nok", "kit", "guest"]);
    expect(ALL_HEADS).toEqual(["manut", "mali", "ploy", "arm", "nok", "kit", "guest"]);
    for (const head of CAST_HEADS) {
      expect(isCastHead(head)).toBe(true);
      expect(isFaceHead(head)).toBe(true);
    }
    expect(isCastHead("manut")).toBe(false);
    expect(isFaceHead("manut")).toBe(true);
    for (const bad of ["", "dragon", "plain", "__proto__", "constructor", "<svg>", null, 42]) {
      expect(isCastHead(bad), String(bad)).toBe(false);
      expect(isFaceHead(bad), String(bad)).toBe(false);
    }
  });

  it("accepts only exact 6-digit hex colours (#RRGGBB) and refuses every malformed colour", () => {
    expect(isHexColor("#F6D5CB")).toBe(true);
    expect(isHexColor("#0a1b2c")).toBe(true);
    expect(normalizeHexColor("#0a1b2c")).toBe("#0A1B2C");
    for (const bad of ["#fff", "#12345", "#1234567", "#12345678", "F6D5CB", "#GGGGGG", "red", "rgb(1,2,3)", "url(x)", "#F6D5CB;fill:red", null, undefined, 123]) {
      expect(isHexColor(bad), String(bad)).toBe(false);
      expect(normalizeHexColor(bad), String(bad)).toBeNull();
    }
  });
});

describe("Manut, cast family and people", () => {
  it("draws Manut on the mark's ground and figure with Manut's reserved head, wearing nothing", () => {
    expect(MANUT_LOOK.ground).toBe(TOKEN["mark-ground"]);
    expect(MANUT_LOOK.figure).toBe(TOKEN["mark-figure"]);
    expect(MANUT_LOOK.accessory).toBe("none");
    expect(MANUT_LOOK.head).toBe("manut");
    expect(contrast(MANUT_LOOK.wear!, MANUT_LOOK.ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(MANUT_LOOK.wear!, MANUT_LOOK.figure)).toBeGreaterThanOrEqual(3);
    expect(FAMILY.manut).toBe(MANUT_LOOK);
    for (const head of CAST_HEADS) {
      expect(FAMILY[head]?.head, head).toBe(head);
    }
  });

  it("draws a person round, on the person ground, wearing nothing", () => {
    expect(OWNER_LOOK.round).toBe(true);
    expect(OWNER_LOOK.ground).toBe(TOKEN["face-person-ground"]);
    expect(contrast(OWNER_LOOK.figure, OWNER_LOOK.ground)).toBeGreaterThanOrEqual(4.5);
    const helper = personLook("aqua");
    expect(helper).toEqual({ ground: swatch("aqua").ground, figure: swatch("aqua").figure, round: true });
  });
});

describe("legacy saved-look carry-over and forward/backward compatibility", () => {
  it("maps every legacy accessory to its cast head, and none to the colour's head worn plain", () => {
    expect(LEGACY_ACCESSORY_HEAD).toEqual({
      headset: "mali",
      cap: "kit",
      glasses: "nok",
      beret: "ploy",
      coin: "arm",
      bowtie: "arm",
      flower: "guest",
    });
    expect(headForLegacyLook("peach", "headset")).toEqual({ head: "mali", plain: false });
    expect(headForLegacyLook("rose", "bowtie")).toEqual({ head: "arm", plain: false });
    expect(headForLegacyLook("aqua", "flower")).toEqual({ head: "guest", plain: false });
    expect(headForLegacyLook("mint", "none")).toEqual({ head: "nok", plain: true });
    expect(headForLegacyLook("sky", "none")).toEqual({ head: "kit", plain: true });
  });

  it("carries legacy saved looks cleanly through lookOf and falls back safely on unknown heads or colours", () => {
    const mint = swatch("mint");
    expect(lookOf({ colour: "mint", accessory: "glasses" })).toEqual({
      ground: mint.ground,
      figure: mint.figure,
      wear: mint.wear,
      accessory: "glasses",
      head: "nok",
    });
    expect(lookOf({ colour: "mint", accessory: "none" })).toEqual({
      ground: mint.ground,
      figure: mint.figure,
      wear: mint.wear,
      accessory: "none",
      head: "nok",
      plain: true,
    });
    // Unknown colour falls back to the first swatch; unknown accessory becomes none (plain).
    expect(lookOf({ colour: "neon" as never, accessory: "crown" as never })).toEqual({
      ground: "#F6D5CB",
      figure: "#3A1D15",
      wear: "#CE5639",
      accessory: "none",
      head: "mali",
      plain: true,
    });
    // Unknown or reserved head in a pick falls back safely to plain member wearing nothing.
    expect(lookOf({ colour: "sky", accessory: "cap", head: "manut" as never })).toEqual({
      ground: "#D6E2FA",
      figure: "#16264A",
      wear: "#3D6FD8",
      accessory: "none",
      plain: true,
    });
    expect(lookOf({ colour: "sky", accessory: "cap", head: "dragon" as never })).toEqual({
      ground: "#D6E2FA",
      figure: "#16264A",
      wear: "#3D6FD8",
      accessory: "none",
      plain: true,
    });
  });

  it("pairs new head picks with compatible accessories so older apps still render them cleanly", () => {
    for (const head of CAST_HEADS) {
      const worn = makePick("rose", head);
      expect(worn).toEqual({ colour: "rose", accessory: HEAD_DEFAULT_ACCESSORY[head], head });
      const plain = makePick("rose", head, true);
      expect(plain).toEqual({ colour: "rose", accessory: "none", head, plain: true });
    }
  });

  it("parses legacy picks, extended picks, and head-only picks while rejecting invalid values", () => {
    expect(parsePick({ colour: "sky", accessory: "cap" })).toEqual({ colour: "sky", accessory: "cap" });
    expect(parsePick({ colour: "sky", accessory: "cap", extra: 1 })).toEqual({ colour: "sky", accessory: "cap" });
    expect(parsePick({ colour: "rose", head: "nok" })).toEqual({ colour: "rose", accessory: "glasses", head: "nok" });
    expect(parsePick({ colour: "rose", head: "nok", plain: true })).toEqual({ colour: "rose", accessory: "none", head: "nok", plain: true });
    expect(parsePick({ colour: "rose", accessory: "glasses", head: "nok", plain: true })).toEqual({ colour: "rose", accessory: "none", head: "nok", plain: true });
    expect(parsePick({ colour: "butter", accessory: "bowtie", head: "arm" })).toEqual({ colour: "butter", accessory: "bowtie", head: "arm" });
    // Mismatched accessories on head-based looks normalize to the head's default accessory for older builds (bowtie stays only for arm).
    expect(parsePick({ colour: "peach", accessory: "cap", head: "mali" })).toEqual({ colour: "peach", accessory: "headset", head: "mali" });
    expect(parsePick({ colour: "sky", accessory: "bowtie", head: "kit" })).toEqual({ colour: "sky", accessory: "cap", head: "kit" });
    expect(parsePick({ colour: "butter", accessory: "cap", head: "arm" })).toEqual({ colour: "butter", accessory: "coin", head: "arm" });
    expect(parsePick({ colour: "mint", accessory: "none", head: "nok" })).toEqual({ colour: "mint", accessory: "glasses", head: "nok" });
    for (const bad of [
      null,
      "sky",
      3,
      [],
      {},
      { colour: "sky" },
      { colour: "#fff", accessory: "cap" },
      { colour: "#F6D5CB", accessory: "cap" },
      { colour: "sky", accessory: "crown" },
      { colour: ["sky"], accessory: "cap" },
      { colour: "sky", head: "manut" },
      { colour: "sky", head: "dragon" },
      { colour: "sky", accessory: "cap", head: "__proto__" },
      { colour: "sky", head: "kit", plain: "yes" },
      { colour: "sky", accessory: "cap", plain: 1 },
    ]) {
      expect(parsePick(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(ACCESSORIES[0]).toBe("none");
  });
});
