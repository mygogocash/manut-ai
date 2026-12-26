// The controls' stylesheet against what the components draw and what the board says: every class a component uses is
// drawn here, every focusable control has its keyboard ring and its 45% when unavailable, and the danger button's
// white words read at 4.5 to 1 on its fill and its hover fill, the one colour the kit changed from the board.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast, mixInSrgb } from "./colour";
import { parseCss } from "./cssRules";
import { KIT_DIR, kitColours, read } from "./kit";

const CSS = read("controls.css").replace(/\/\*[\s\S]*?\*\//g, "");
const RULES = parseCss(CSS);
const SRC = join(KIT_DIR, "src");
const sources = readdirSync(SRC)
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => read(`src/${f}`));

/** The selectors of every rule (including inside @media blocks) that sets `prop` to `value`. */
const selectorsSetting = (prop: string, value: string) =>
  RULES.filter((r) => r.decls.some((d) => d.prop === prop && d.value === value)).map((r) => r.selector);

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
    for (const c of [".k-btn", ".ui-ib", ".ui-ib.k-icon", ".ui-ib.k-send", ".k-chip", ".k-switch", ".k-check", ".k-seg .ui-mode", ".k-tab", ".k-link", ".k-in", ".k-mi"]) {
      expect(rings, c).toContain(`${c}:focus-visible`);
    }
    expect(rings).not.toMatch(/:focus(?!-visible)/);
  });

  it("expands shared icon, chip, toast and tab hit areas to 44px without clipping stacked scripts", () => {
    const iconHit = selectorsSetting("inset", "-5px").join(",");
    expect(iconHit).toContain(".ui-ib.k-icon::after");
    expect(iconHit).toContain(".ui-ib.k-send::after");
    expect(selectorsSetting("inset", "-9px").join(",")).toContain(".ui-ib::after");
    expect(selectorsSetting("inset", "-5px 0").join(",")).toContain(".k-toast-act::after");
    expect(selectorsSetting("inset", "-5px -6px").join(",")).toContain(".k-tab::after");
    expect(selectorsSetting("inset", "-4px 0").join(",")).toContain(".k-chip::after");
    expect(selectorsSetting("min-height", "36px").join(",")).toContain(".k-chip");
    const lh14 = selectorsSetting("line-height", "1.4").join(",");
    expect(lh14).toContain(".k-btn");
    expect(lh14).toContain(".k-chip");
    expect(lh14).toContain(".k-tab");
    const forced = RULES.filter((r) => r.at.some((a) => /forced-colors\s*:\s*active/i.test(a)));
    expect(forced.length).toBeGreaterThan(0);
    expect(forced.map((r) => r.selector).join(",")).toContain(".k-chip[aria-pressed=\"true\"]");
  });

  // The general rule gives a held button (disabled, busy, or given a reason) the surface back under the pointer. Each
  // coloured kind must give back its own resting fill over it, or its words sit on the page's colour: a held danger
  // button showed white on white in light (CodeRabbit on #470).
  it("keeps a held button's resting fill under the pointer, whatever its kind", () => {
    for (const [kind, fill] of [
      ["k-primary", "var(--aui-primary)"],
      ["k-quiet", "transparent"],
      ["k-danger", "var(--k-danger)"],
    ] as const) {
      const held = selectorsSetting("background", fill).join(",");
      expect(held, kind).toContain(`.k-btn.${kind}:disabled:hover`);
      expect(held, kind).toContain(`.k-btn.${kind}[aria-disabled="true"]:hover`);
    }
    // and the danger fill it gives back is the resting 88%, not the 80% of the hover
    const resting = selectorsSetting("--k-danger", "color-mix(in srgb, var(--aui-red) 88%, #000)").join(",");
    expect(resting).toContain(".k-btn.k-danger:disabled:hover");
  });

  // QA of 7 Dec: Add on My team, a primary held for a reason, was white on ink at 45%, about 2 to 1. It takes the band and the
  // second-line words at full strength (contrast.test.ts holds the ratio), and keeps them under the pointer.
  it("draws an unavailable primary in the band's fill and the second-line words, not faded", () => {
    const own = ['.k-btn.k-primary:disabled', '.k-btn.k-primary[aria-disabled="true"]:not([aria-busy="true"])'];
    for (const [prop, value] of [["opacity", "1"], ["background", "var(--aui-subtle)"], ["color", "var(--aui-muted)"]] as const) {
      const sel = selectorsSetting(prop, value).join(",");
      for (const c of own) expect(sel, `${prop} of ${c}`).toContain(c);
    }
    // and under the pointer: the band's fill, so its words never sit on ink they were not drawn for; a busy one is left alone
    expect(selectorsSetting("background", "var(--aui-subtle)").join(",")).toContain('.k-btn.k-primary[aria-disabled="true"]:not([aria-busy="true"]):hover');
  });

  it("draws an unavailable control at 45%, a busy one at its full colour", () => {
    const faded = selectorsSetting("opacity", "0.45").join(",");
    for (const c of [".k-btn:disabled", '.k-btn[aria-disabled="true"]:not([aria-busy="true"])', ".k-chip:disabled", ".k-switch:disabled", ".k-tab:disabled", '.k-mi[aria-disabled="true"]', ".k-seg .ui-mode:disabled", '.k-seg .ui-mode[aria-disabled="true"]']) {
      expect(faded, c).toContain(c);
    }
  });

  // Item 382b: an item with a line says there why it cannot be picked now, so the line keeps its strength while the rest is greyed.
  it("greys an item that cannot be picked, but not the line that says why", () => {
    expect(selectorsSetting("opacity", "1").join(",")).toContain('.k-mi[aria-disabled="true"]:has(> .k-mi-two)');
    const grey = selectorsSetting("opacity", "0.45").join(",");
    expect(grey).toContain('.k-mi[aria-disabled="true"]:has(> .k-mi-two) > :not(.k-mi-two)');
    expect(grey).toContain('.k-mi[aria-disabled="true"] > .k-mi-two > :first-child');
  });

  // A switch held for a reason (the Code room's view switch while New project's GitHub step is under way, item 328) keeps its options
  // focusable and marks them aria-disabled, as the kit's other controls that say why do. The segmented control must then draw them
  // held as it draws a disabled one: faded, the arrow cursor, the base rule's darker words under the pointer left out, and none
  // of the board's hover fill, which would say the option can be pressed.
  it("draws a segmented option that says why it cannot be chosen as it draws a disabled one", () => {
    const hover = selectorsSetting("background", "var(--hov)").join(",");
    expect(hover).toContain('.k-seg .ui-mode:hover:not(:disabled, [aria-disabled="true"],');
    expect(selectorsSetting("color", "var(--aui-ink)").join(",")).toContain('.ui-mode:hover:not(:disabled, [aria-disabled="true"])');
    expect(selectorsSetting("cursor", "default").join(",")).toContain('.k-seg .ui-mode[aria-disabled="true"]');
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
