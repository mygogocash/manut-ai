// The colour of a mark in Settings (item 167i), measured from settings.css and the tokens themselves, as item 150 measures its
// chat find (`chat/find/find.test.ts`). A mark is the row's own background under its text, and the marked words take the ink, so
// the muted grey of a note keeps its contrast on the tint: in both themes, on every band a page of Settings is drawn on.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../../sessions/term/find-colors";
import { parseCss } from "../../theme/cssRules";

const CSS = readFileSync(join(__dirname, "../settings.css"), "utf8");
const TOKENS = readFileSync(join(__dirname, "../../theme/tokens.css"), "utf8");
const rules = parseCss(CSS).rules;
const decl = (selector: string, prop: string) => rules.find((r) => r.selector === selector)?.decls.find((d) => d.prop === prop)?.value ?? "";

function token(selector: string, name: string): string {
  const at = TOKENS.indexOf(`${selector} {`);
  const m = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(TOKENS.slice(at, TOKENS.indexOf("\n}", at)));
  if (!m) throw new Error(`${selector} ${name}`);
  return m[1]!;
}
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const over = (top: string, under: string, a: number) => hex(rgb(under).map((u, i) => u * (1 - a) + rgb(top)[i]! * a));

const tint = () => {
  const m = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(decl(".st-mark", "background"));
  if (!m) throw new Error("the mark's background");
  return { hex: hex([Number(m[1]), Number(m[2]), Number(m[3])]), alpha: Number(m[4]) };
};

/** The bands a page of Settings is drawn on: the page, the chat preview's surface, and a row's hover. */
const BANDS = ["--main", "--aui-surface", "--soft"];

describe("a mark in Settings", () => {
  it("is the design kit's amber, as the chat find's matches are, and its words take the ink", () => {
    expect(tint().hex).toBe(token(":root", "--aui-amber"));
    expect(decl(".st-mark", "color")).toBe("var(--ink)");
  });

  for (const [name, sel] of [["dark", ":root"], ["light", '[data-theme="light"]']] as const) {
    it(`keeps the ink on the tint at 7 to 1 or better on every band (${name})`, () => {
      const t = tint();
      for (const band of BANDS) expect(contrastRatio(token(sel, "--aui-ink"), over(t.hex, token(sel, band), t.alpha)), `${band}`).toBeGreaterThanOrEqual(7);
    });

    it(`is a tint the page can tell from its band, 1.15 to 1 or more (${name})`, () => {
      const t = tint();
      for (const band of BANDS) expect(contrastRatio(over(t.hex, token(sel, band), t.alpha), token(sel, band)), `${band}`).toBeGreaterThanOrEqual(1.15);
    });
  }

  it("is a background and a colour and nothing that moves the text: no padding, no border, no weight", () => {
    const props = rules.filter((r) => r.selector === ".st-mark").flatMap((r) => r.decls.map((d) => d.prop)).sort();
    expect(props).toEqual(["background", "border-radius", "color", "padding"]);
    expect(decl(".st-mark", "padding")).toBe("0");
  });
});

describe("what a search hides", () => {
  it("is hidden by one rule that no other rule of display can beat", () => {
    expect(decl(".st-body [data-st-hide]", "display")).toBe("none !important");
  });
});
