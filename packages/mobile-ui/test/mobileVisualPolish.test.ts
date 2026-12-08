// Regression checks for the mobile visual QA pass (docs/decisions/qa-mobile-visual-polish.md):
// - More left-column menus anchor inward so 180px popovers never clip off 360px or 375px screens;
// - The floating chat top blur fades from the page ground (--main) rather than drawing a grey slab over dark/OLED screens;
// - Active bottom tabs carry a frosted rim for dark/OLED visibility and 56pt width when only the three root tabs show;
// - A single-card Home deck fills the column cleanly beside Needs you, and the Home greeting scales with --ui-scale;
// - Shared kit inputs, buttons and consequence lines inside the mobile shell keep 44pt targets and Thai-safe 1.45 line height.
import { describe, expect, it } from "vitest";
import { parseCss, type CssRule } from "../../ui-kit/test/cssRules";
import controlsCss from "../src/controls/controls.css?raw";
import moreCss from "../src/more/more.css?raw";
import homeCss from "../src/screens/home/home.css?raw";
import shellCss from "../src/shell/shell.css?raw";

const shell = parseCss(shellCss);
const home = parseCss(homeCss);
const more = parseCss(moreCss);
const controls = parseCss(controlsCss);

function decls(rules: CssRule[], selector: string, atMatch?: RegExp): Record<string, string> {
  const found = rules.filter((r) =>
    r.selector === selector && (atMatch ? r.at.some((a) => atMatch.test(a)) : r.at.length === 0),
  );
  if (found.length === 0) throw new Error(`no rule for ${selector}`);
  return Object.fromEntries(found.flatMap((r) => r.decls.map((d) => [d.prop, d.value])));
}

describe("mobile visual polish regression checks", () => {
  it("anchors left-column More tile menus inward and caps width to the viewport", () => {
    expect(decls(more, ".mh-menu")["max-width"]).toBe("calc(100vw - 32px)");
    expect(decls(more, ".mh-cell:nth-child(odd) .mh-menu")).toMatchObject({ left: "0", right: "auto" });
    expect(decls(more, ".mh-cell:nth-child(3n + 1) .mh-menu", /min-width:\s*600px/)).toMatchObject({ left: "0", right: "auto" });
    expect(decls(more, ".mh-cell:nth-child(4n + 1) .mh-menu", /min-width:\s*900px/)).toMatchObject({ left: "0", right: "auto" });
  });

  it("fades the floating chat blur progressively from the page ground (--main) instead of a flat glass slab", () => {
    const blur = decls(shell, ".ps-blur");
    expect(blur.background).toBe("linear-gradient(to bottom, var(--main), transparent)");
    expect(blur["mask-image"]).toBe("linear-gradient(to bottom, currentColor 55%, transparent)");
    expect(blur["-webkit-mask-image"]).toBe("linear-gradient(to bottom, currentColor 55%, transparent)");
  });

  it("keeps the active bottom tab visible in dark/OLED themes and widens root-only tabs to 56pt", () => {
    const active = decls(shell, '.ps-tab[aria-current="page"]');
    expect(active.background).toBe("var(--hov)");
    expect(active["box-shadow"]).toBe("inset 0 0 0 1px var(--glass-border)");
    const reduced = decls(shell, '.ps-tab[aria-current="page"]', /prefers-reduced-transparency:\s*reduce/);
    expect(reduced.background).toBe("var(--hov)");
    expect(reduced["box-shadow"]).toBe("inset 0 0 0 1px var(--line)");
    expect(decls(shell, ".ps-tab-list:not(:has(.ps-tab-word)) .ps-tab")).toMatchObject({
      "min-width": "56px",
      "min-height": "44px",
    });
  });

  it("stretches a lone Home deck card to full width and scales the Home greeting with --ui-scale", () => {
    expect(decls(home, ".hs-slide:only-child").flex).toBe("1 1 100%");
    expect(decls(home, ".hs-greet")["font-size"]).toBe("calc(24px * var(--ui-scale))");
  });

  it("holds kit inputs to 44pt height and buttons/headings to Thai-safe 1.45 line height on mobile pages", () => {
    expect(decls(shell, ".pf-shell .k-in")["min-height"]).toBe("44px");
    expect(decls(shell, ".pf-shell .k-btn")).toMatchObject({ "min-height": "44px", "line-height": "1.45" });
    expect(decls(shell, ".pf-shell .big")["line-height"]).toBe("1.45");
    expect(decls(controls, ".pc-page .k-in")["min-height"]).toBe("44px");
    expect(decls(controls, ".pc-page .k-btn")).toMatchObject({ "min-height": "44px", "line-height": "1.45" });
  });
});
