// The saved look (Settings > Appearance), read back at start. Item 85f made the Chat board's look the default: an answer
// on the page ("open") at the board's sizes ("medium"). A look saved before held the old defaults whenever the person
// changed anything else, so those read as today's defaults; a choice saved since is kept. Item 99b added the chat column's
// width (medium, the board's 696px, by default) and the person's own themes, picked by their id.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "../theme/cssRules";
import { CHAT_WIDTHS, DEFAULT_LOOK, FONT_CHOICES, FACES_KEY, LOOK_VERSION, parseFaces, parseLook, savedLook } from "./store";

describe("the saved look", () => {
  it("defaults to the board: open bubbles, medium text, the brand's colours, Manut's font and the board's column", () => {
    expect(DEFAULT_LOOK).toEqual({ palette: "manut", bubbles: "open", text: "medium", width: "medium", faces: "move", font: "manut" });
    expect(parseLook(null)).toEqual(DEFAULT_LOOK);
  });

  it("reads a look saved before 85f: its old defaults become today's, a real choice stays", () => {
    // the person only picked a colour set: soft and small were just what the app drew then
    expect(parseLook(JSON.stringify({ palette: "forest", bubbles: "soft", text: "small" }))).toEqual(DEFAULT_LOOK);
    // solid and large were picked on purpose
    expect(parseLook(JSON.stringify({ palette: "manut", bubbles: "solid", text: "large" }))).toEqual({ ...DEFAULT_LOOK, bubbles: "solid", text: "large" });
    expect(parseLook(JSON.stringify({ palette: "manut", bubbles: "open", text: "medium" }))).toEqual(DEFAULT_LOOK);
  });

  it("keeps soft bubbles, small text, a chat width, still faces and a theme of the person's own chosen since", () => {
    const look = { palette: "mine-ab12cd34", bubbles: "soft", text: "small", width: "wide", faces: "still", font: "serif" } as const;
    const saved = savedLook(look);
    expect(JSON.parse(saved)).toEqual({ ...look, v: LOOK_VERSION });
    expect(parseLook(saved)).toEqual(look);
  });

  it("falls back to the defaults for what it cannot read", () => {
    expect(parseLook('{"palette":"neon","bubbles":"round","text":9,"width":"huge","faces":"wiggle","font":"Comic Sans"}')).toEqual(DEFAULT_LOOK);
    expect(parseLook('{"palette":"mine-../x","width":7}')).toEqual(DEFAULT_LOOK);
    expect(parseLook("{not json")).toEqual(DEFAULT_LOOK);
  });
});

describe("the members' chosen looks (item 322)", () => {
  it("are kept on this computer under their own key, by team and then by member, a choice of the set for each", () => {
    expect(FACES_KEY).toBe("manut.faces");
    // every team has a Nam: Practice's and a connected shop's are each their own
    const saved = {
      practice: { nam: { colour: "mint", accessory: "glasses" }, "omh-tui": { colour: "rose", accessory: "none" } },
      "https://dev.manut.xyz s1": { nam: { colour: "sky", accessory: "cap" } },
    };
    expect(parseFaces(JSON.stringify(saved))).toEqual(saved);
    expect(parseFaces(null)).toEqual({});
  });

  it("drop what is not a colour of the set and a thing of the list, and a team left with none, so nothing else saved there reaches a face", () => {
    const raw = JSON.stringify({
      practice: {
        nam: { colour: "mint", accessory: "glasses", fill: "url(javascript:x)" },
        pim: { colour: "#ff0000", accessory: "beret" },
        ton: { colour: "butter", accessory: "crown" },
        kit: "sky",
        "": { colour: "sky", accessory: "cap" },
        ["x".repeat(129)]: { colour: "sky", accessory: "cap" },
      },
      local: { pim: { colour: "#ff0000", accessory: "beret" } },
      // a look saved by member alone, before looks were kept by team, is no team
      nam: { colour: "sky", accessory: "cap" },
      "": { nam: { colour: "sky", accessory: "cap" } },
      ["x".repeat(513)]: { nam: { colour: "sky", accessory: "cap" } },
      flat: [{ colour: "sky", accessory: "cap" }],
    });
    expect(parseFaces(raw)).toEqual({ practice: { nam: { colour: "mint", accessory: "glasses" } } });
    for (const bad of ["[1,2]", '"nam"', "7", "null", "{not json"]) expect(parseFaces(bad), bad).toEqual({});
  });

  it("keep a team or a member saved as __proto__ as an entry of its own, never as what the record is", () => {
    const read = parseFaces('{"__proto__":{"__proto__":{"colour":"mint","accessory":"none"}}}');
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    expect(Object.keys(read)).toEqual(["__proto__"]);
    const team = Object.getOwnPropertyDescriptor(read, "__proto__")?.value as object;
    expect(Object.getPrototypeOf(team)).toBe(Object.prototype);
    expect(Object.keys(team)).toEqual(["__proto__"]);
  });
});

describe("the chat width", () => {
  const css = parseCss(readFileSync(join(__dirname, "..", "theme", "tokens.css"), "utf8"));
  const width = (sel: string) => css.rules.find((r) => r.selector === sel)?.decls.find((d) => d.prop === "--thread-w")?.value;

  it("is narrow, medium or wide; medium is the Chat board's 696px column", () => {
    expect(CHAT_WIDTHS).toEqual(["narrow", "medium", "wide"]);
    expect(width(":root")).toBe("696px");
  });

  it("moves the one column every chat reads: 600px narrow, 880px wide", () => {
    expect(width('[data-chat-width="narrow"]')).toBe("600px");
    expect(width('[data-chat-width="wide"]')).toBe("880px");
    // medium needs no rule of its own: it is the default
    expect(width('[data-chat-width="medium"]')).toBeUndefined();
  });
});

describe("the interface font (item 99e, New Look N2)", () => {
  const css = parseCss(readFileSync(join(__dirname, "..", "theme", "tokens.css"), "utf8"));
  const decl = (sel: string, prop: string) => css.rules.find((r) => r.selector === sel)?.decls.find((d) => d.prop === prop)?.value;
  const font = (sel: string) => decl(sel, "--font");

  it("offers Manut first as default, then system, Geist and Source Serif 4", () => {
    expect(FONT_CHOICES).toEqual(["manut", "system", "geist", "serif"]);
    expect(DEFAULT_LOOK.font).toBe("manut");
  });

  it("defaults looks with no font to Manut while preserving a saved system, Geist or Source Serif choice", () => {
    expect(parseLook(JSON.stringify({ palette: "manut", bubbles: "open", text: "medium", v: 2 })).font).toBe("manut");
    expect(parseLook(JSON.stringify({ font: "manut" })).font).toBe("manut");
    expect(parseLook(JSON.stringify({ font: "system" })).font).toBe("system");
    expect(parseLook(JSON.stringify({ font: "geist" })).font).toBe("geist");
    expect(parseLook(JSON.stringify({ font: "serif" })).font).toBe("serif");
    expect(parseLook(JSON.stringify({ font: "Papyrus" })).font).toBe("manut");
  });

  it("uses public OFL Mitr by default, restores system-ui with --type-fit: 1 when system is chosen, and keeps CJK families in every rule", () => {
    expect(font(":root")).toMatch(/^"Mitr"/);
    expect(font(":root")).toContain("IBM Plex Sans Thai");
    expect(font('[data-font="manut"]')).toMatch(/^"Mitr"/);
    expect(decl('[data-font="manut"]', "--type-fit")).toBe("1.0833");
    expect(font('[data-font="system"]')).toContain("system-ui");
    expect(font('[data-font="system"]')).not.toMatch(/Mitr|Geist|Source Serif/);
    expect(decl('[data-font="system"]', "--type-fit")).toBe("1");
    expect(font('[data-font="geist"]')).toMatch(/^"Geist"/);
    expect(decl('[data-font="geist"]', "--type-fit")).toBe("1");
    expect(font('[data-font="serif"]')).toMatch(/^"Source Serif 4"/);
    expect(decl('[data-font="serif"]', "--type-fit")).toBe("1");
    // Every choice keeps the CJK families so Chinese, Japanese and Korean still render cleanly.
    for (const sel of [":root", '[data-font="manut"]', '[data-font="system"]', '[data-font="geist"]', '[data-font="serif"]']) {
      expect(font(sel), sel).toContain("var(--font-cjk)");
    }
  });
});
