// What the shell's stylesheet (src/shell/shell.css, item 336) promises, read as text, since jsdom draws nothing. Item 335d's
// shellCss.test.ts will hold every stylesheet under src/ to the same rules; until it lands this holds the shell's own: the
// kit's variables only, no move of its own, 44-point targets, the four safe areas, the shared type scale, a line height
// Thai fits in, and the fallbacks for less transparency and less motion.
import { describe, expect, it } from "vitest";
import shellCss from "../src/shell/shell.css?raw";

const css = shellCss.replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector is exactly `selector`, outside any at-rule. */
function rule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!found) throw new Error(`no rule for ${selector}`);
  return Object.fromEntries(
    found[1]!
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
  );
}

describe("the shell's stylesheet", () => {
  it("draws with the kit's variables only: no hex and no colour function of its own", () => {
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    expect(css).not.toMatch(/\b(rgba?|hsla?)\(/);
  });

  it("makes no move of its own: no keyframes, no animation, and its one fade is the kit's", () => {
    expect(css).not.toMatch(/@keyframes/);
    expect(css).not.toMatch(/\banimation(-name)?:/);
    expect(rule(".ps-tab").transition).toBe("background-color var(--tr-hover)");
  });

  it("makes every control a finger presses at least 44 points", () => {
    expect(rule(".ps-tab")["min-height"]).toBe("44px");
    expect(rule(".ps-practice-exit")["min-height"]).toBe("44px");
    expect(rule(".pf-shell")["--ps-round"]).toBe("44px");
    expect(rule(".pf .ui-ib.k-icon.ps-round")).toMatchObject({ width: "44px", height: "44px" });
  });

  it("lets the tab bar shrink inside the screen, so two long pinned labels never push a tab off the edge", () => {
    expect(rule(".ps-tab-list")["min-width"]).toBe("0");
    expect(rule(".ps-tab-list")["max-width"]).toBe("100%");
    expect(rule(".ps-tab-item")["min-width"]).toBe("44px");
    expect(rule(".ps-tab")["min-width"]).toBe("44px");
    expect(rule(".ps-tab-word")["min-width"]).toBe("0");
  });

  it("keeps each edge clear of its safe area", () => {
    for (const edge of ["top", "bottom", "left", "right"]) expect(css, edge).toContain(`env(safe-area-inset-${edge}`);
    expect(rule(".ps-top").padding).toContain("env(safe-area-inset-top");
    expect(rule(".ps-tabs").padding).toContain("env(safe-area-inset-bottom");
  });

  it("tucks the tab bar away with the keyboard and docks the pill 8 to 12 points above it", () => {
    expect(rule(".ps-tabs[hidden]").display).toBe("none");
    expect(rule(".pf-shell")["--ps-dock"]).toBe("10px");
    // With the keyboard only part way up the Home indicator's strip is still uncovered (the body's --pf-safe-b is 0), so the pill
    // keeps what the keyboard has not yet taken of it.
    const pad = rule(".pf-shell[data-kb] .ps-pill")["padding-bottom"]!;
    expect(pad).toContain("var(--ps-dock)");
    expect(pad).toContain("env(safe-area-inset-bottom");
    expect(pad).toContain("var(--pf-kb");
  });

  it("keeps the tab row inside the bar: it may shrink, its labels give way, and each tab stays a 44-point target", () => {
    expect(rule(".ps-tab-list")).toMatchObject({ "min-width": "0", "max-width": "100%" });
    // The item keeps the 44-point floor itself (CodeRabbit round 2), so a long label gives way inside it and never squeezes
    // the tab under a finger's width; the label's own min-width of 0 is what lets it shrink.
    expect(rule(".ps-tab-item")["min-width"]).toBe("44px");
    expect(rule(".ps-tab-word")["min-width"]).toBe("0");
    expect(rule(".ps-tab")).toMatchObject({ "min-width": "44px", "min-height": "44px" });
  });

  it("sizes text on the shared scale, with a line height Thai's marks fit in", () => {
    const sizes = [...css.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) expect(size).toMatch(/^var\(--fs-[\d-]+\)$/);
    for (const height of [...css.matchAll(/line-height:\s*([\d.]+);/g)].map((m) => Number(m[1]))) expect(height).toBeGreaterThanOrEqual(1.45);
  });

  it("marks the tab the person is on with a soft fill, never blue", () => {
    expect(rule('.ps-tab[aria-current="page"]').background).toBe("var(--hov)");
    expect(css).not.toMatch(/--(aui-)?blue|--bluei|--aui-info/);
  });

  it("holds the drawer's sidebar beside the page and sheds the glass for less transparency and the fade for less motion", () => {
    expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\) \{[^@]*backdrop-filter: none;/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.ps-tab \{\s*transition: none;/);
  });
});
