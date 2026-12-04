// The controls' stylesheet against what the components draw and what the board says: every class a component uses is
// drawn here, every focusable control has its keyboard ring and its 45% when unavailable, and the danger button's
// white words read at 4.5 to 1 on its fill and its hover fill, the one colour the kit changed from the board.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast, mixInSrgb } from "./colour";
import { KIT_DIR, kitColours, read } from "./kit";

const CSS = read("controls.css").replace(/\/\*[\s\S]*?\*\//g, "");
const SRC = join(KIT_DIR, "src");
const sources = readdirSync(SRC)
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => read(`src/${f}`));

/** The selectors of every rule that sets `prop` to `value`. */
const selectorsSetting = (prop: string, value: string) =>
  [...CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => new RegExp(`(^|;)\\s*${prop}\\s*:\\s*${value.replace(/[.()]/g, "\\$&")}\\s*(;|$)`).test(m[2]!)).map((m) => m[1]!.trim());

describe("controls.css", () => {
  it("draws every class the components use", () => {
    const used = new Set<string>();
    // a name ending in "-" is the start of one made in a template (`ui-pop-${side}`), drawn under its full names
    for (const s of sources) for (const m of s.matchAll(/["` ](k-[a-z-]+|ui-[a-z-]+)(?=["` $])/g)) if (!m[1]!.endsWith("-")) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(30);
    const missing = [...used].filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(CSS));
    expect(missing).toEqual([]);
  });

  it("rings every focusable control on keyboard focus only, 2px in the focus blue", () => {
    const rings = selectorsSetting("outline", "2px solid var(--aui-focus)").join(",");
    for (const c of [".k-btn", ".ui-ib.k-icon", ".ui-ib.k-send", ".k-chip", ".k-switch", ".k-check", ".k-seg .ui-mode", ".k-tab", ".k-link", ".k-in", ".k-mi"]) {
      expect(rings, c).toContain(`${c}:focus-visible`);
    }
    expect(rings).not.toMatch(/:focus(?!-visible)/);
  });

  it("draws an unavailable control at 45%, a busy one at its full colour", () => {
    const faded = selectorsSetting("opacity", "0.45").join(",");
    for (const c of [".k-btn:disabled", '.k-btn[aria-disabled="true"]:not([aria-busy="true"])', ".k-chip:disabled", ".k-switch:disabled", ".k-tab:disabled", '.k-mi[aria-disabled="true"]', ".k-seg .ui-mode:disabled"]) {
      expect(faded, c).toContain(c);
    }
  });

  it("darkens the danger fill just enough for white words, at rest and under the pointer, where the board's red falls short", () => {
    const red = kitColours().get("--aui-red");
    expect(red?.light).toBe(red?.dark);
    const shares = [...CSS.matchAll(/--k-danger:\s*color-mix\(in srgb, var\(--aui-red\) (\d+)%, #000\)/g)].map((m) => Number(m[1]));
    expect(new Set(shares)).toEqual(new Set([88, 80]));
    expect(contrast("#ffffff", red!.light)).toBeLessThan(4.5);
    for (const share of shares) expect(contrast("#ffffff", mixInSrgb(red!.light, share / 100, "#000000")), `${share}%`).toBeGreaterThanOrEqual(4.5);
  });
});
