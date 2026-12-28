// The app's token file must say what the design system says. tokens.css carries the values of
// packages/ui-kit/tokens.json under the kit's own names (its "layer 1"); this reads both and fails on any drift, so a
// token is changed in the kit first and here second, never here alone.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(__dirname, "tokens.css"), "utf8");
const FONTS = readFileSync(join(__dirname, "fonts.css"), "utf8");
const KIT = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "..", "packages", "ui-kit", "tokens.json"), "utf8")) as {
  version: string;
  color: { name: string; var: string; light: string; dark: string }[];
  fixedColor: { name: string; var?: string; value: string }[];
  shadow: { var: string; light: string; dark: string };
  radius: { name: string; var: string; value: number }[];
  font: { name: string; var: string; value: string }[];
};

/** The declarations of the first rule whose selector is exactly `selector`. */
function block(selector: string): Record<string, string> {
  const at = CSS.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  const body = CSS.slice(CSS.indexOf("{", at) + 1, CSS.indexOf("\n}", at));
  const out: Record<string, string> = {};
  for (const m of body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].replace(/\s+/g, " ").trim();
  return out;
}

/** Spelling that does not change a value: case, quote marks, a leading zero, spaces after commas. */
const same = (v: string) => v.toLowerCase().replace(/["']/g, "").replace(/\b0\./g, ".").replace(/\s*,\s*/g, ",").replace(/\s+/g, " ").trim();

const dark = block(":root");
const light = block('[data-theme="light"]');

describe("tokens.css against packages/ui-kit/tokens.json", () => {
  it("is written for the kit's current version", () => {
    expect(KIT.version).toBe("0.5");
    expect(CSS).toContain("tokens.json (version 0.5)");
  });

  it("carries every colour for dark (the default) and for light", () => {
    for (const c of KIT.color) {
      expect(same(dark[c.var] ?? ""), `${c.name} dark`).toBe(same(c.dark));
      expect(same(light[c.var] ?? ""), `${c.name} light`).toBe(same(c.light));
    }
  });

  it("carries the colours that are the same in both themes once, in the default block", () => {
    for (const c of KIT.fixedColor) {
      if (!c.var) continue; // team colours and the brand mark have no variable: they are used where they are drawn
      expect(same(dark[c.var] ?? ""), c.name).toBe(same(c.value));
      expect(light[c.var], c.name).toBeUndefined();
    }
  });

  it("carries the one shadow, the radii and the code font stack from tokens.json", () => {
    expect(same(dark[KIT.shadow.var])).toBe(same(KIT.shadow.dark));
    expect(same(light[KIT.shadow.var])).toBe(same(KIT.shadow.light));
    for (const r of KIT.radius) expect(dark[r.var], r.name).toBe(`${r.value}px`);
    // N1 owns packages/ui-kit/tokens.json and updates the interface/reading font entries in its sibling lane; code stays synced immediately.
    const codeFont = KIT.font.find((f) => f.var === "--aui-font-mono")!;
    expect(same(dark[codeFont.var]), codeFont.name).toBe(same(codeFont.value));
  });

  it("points the names the screens use at design tokens, never at a colour of their own", () => {
    const mapped = ["--bg", "--raise", "--raise2", "--line", "--line-strong", "--hover", "--pop", "--ink", "--body", "--muted", "--quiet", "--ok", "--danger", "--link", "--focus", "--bub-me", "--on-accent", "--r", "--r-sm", "--r-bubble", "--mono", "--pop-shadow"];
    for (const name of mapped) expect(dark[name], name).toMatch(/^var\(--/);
    // nothing in the light block restates a screen name with a literal colour: light comes from the tokens alone
    for (const [name, value] of Object.entries(light)) {
      if (KIT.color.some((c) => c.var === name) || name === KIT.shadow.var || name === "--src-slack") continue;
      expect(value, name).toMatch(/^var\(--/);
    }
  });

  it("uses public OFL Mitr for Manut sans/read, Geist for numeric figures, preserves system and CJK fallbacks, and has zero private font references", () => {
    const names = (v: string) => v.split(",").map((s) => s.trim().replace(/"/g, ""));
    const defaultStack = names(dark["--font"]);
    expect(defaultStack.slice(0, 2)).toEqual(["Mitr", "IBM Plex Sans Thai"]);
    expect(defaultStack[defaultStack.length - 1]).toBe("sans-serif");
    expect(dark["--font"]).toContain("var(--font-cjk)");
    expect(names(dark["--font-sans"]).slice(0, 2)).toEqual(["Mitr", "IBM Plex Sans Thai"]);
    expect(names(dark["--font-read"]).slice(0, 2)).toEqual(["Mitr", "IBM Plex Sans Thai"]);
    expect(names(dark["--aui-font"]).slice(0, 2)).toEqual(["Mitr", "IBM Plex Sans Thai"]);
    expect(names(dark["--font-num"]).slice(0, 2)).toEqual(["Geist", "IBM Plex Sans Thai"]);
    expect(names(dark["--font-num"])).not.toContain("Mitr");
    expect(names(dark["--font-serif"]).slice(0, 2)).toEqual(["Source Serif 4", "Noto Serif Thai"]);
    expect(names(dark["--aui-font-mono"])[0]).toBe("Geist Mono");

    for (const cjk of ["PingFang SC", "Hiragino Sans", "Apple SD Gothic Neo"]) expect(names(dark["--font-cjk"]), cjk).toContain(cjk);

    const manut = block('[data-font="manut"]');
    expect(names(manut["--font"]).slice(0, 2)).toEqual(["Mitr", "IBM Plex Sans Thai"]);
    expect(manut["--type-fit"]).toBe("1.0833");

    const sys = block('[data-font="system"]');
    expect(names(sys["--font"]).slice(0, 3)).toEqual(["-apple-system", "BlinkMacSystemFont", "system-ui"]);
    expect(sys["--font"]).toContain("var(--font-cjk)");
    expect(sys["--type-fit"]).toBe("1");

    const geist = block('[data-font="geist"]');
    expect(names(geist["--font"]).slice(0, 2)).toEqual(["Geist", "IBM Plex Sans Thai"]);
    expect(geist["--font"]).toContain("var(--font-cjk)");
    expect(geist["--type-fit"]).toBe("1");

    const serif = block('[data-font="serif"]');
    expect(names(serif["--font"]).slice(0, 2)).toEqual(["Source Serif 4", "Noto Serif Thai"]);
    expect(serif["--font"]).toContain("var(--font-cjk)");
    expect(serif["--type-fit"]).toBe("1");

    // Each family the tokens name is declared in fonts.css, with zero remote URLs, zero private font references, and every url() resolving to a bundled file.
    for (const family of ["Mitr", "Geist", "Geist Mono", "IBM Plex Sans Thai", "Source Serif 4"]) expect(FONTS, family).toContain(`font-family: "${family}";`);
    expect(FONTS).not.toMatch(/https?:/);
    expect(FONTS).not.toMatch(/manut[\s-]?sans/i);
    expect(CSS).not.toMatch(/manut[\s-]?sans/i);
    const fontsDir = dirname(join(__dirname, "fonts.css"));
    for (const m of FONTS.matchAll(/url\(["']([^"')]+)["']\)/g)) {
      expect(existsSync(resolve(fontsDir, m[1])), m[1]).toBe(true);
    }
  });
});
