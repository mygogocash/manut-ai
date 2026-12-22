// Touch hover hygiene and shared motion/type-scale exports (item 335a):
// 1. Every :hover selector in controls.css, app.css and motion.css is gated inside @media (hover: hover) so touch
//    taps on phones and tablets never leave sticky hover highlights.
// 2. No non-hover selector (such as :focus-visible, :focus-within, [aria-current], [aria-pressed] or [aria-expanded])
//    is trapped inside a @media (hover: hover) block, so keyboard and selected states keep working on touch devices.
// 3. @manut/ui-kit exports motion.css and type-scale.css with all shared motion tokens, .mo-fade, reduced-motion,
//    and the --fs-11 through --fs-17 typography scale.
import { describe, expect, it } from "vitest";
import { parseCss, splitSelectors } from "./cssRules";
import { read } from "./kit";

const isHoverMedia = (at: string[]) => at.some((a) => /^@media\s*\(\s*hover\s*:\s*hover\s*\)$/i.test(a));

/** Returns ungated :hover selectors and any non-:hover selector accidentally placed inside @media (hover: hover). */
function hoverProblems(css: string): { ungated: string[]; trapped: string[] } {
  const ungated: string[] = [];
  const trapped: string[] = [];
  for (const r of parseCss(css)) {
    const inHover = isHoverMedia(r.at);
    for (const sel of splitSelectors(r.selector)) {
      const hasHover = /:hover(?![\w-])/.test(sel);
      if (hasHover && !inHover) ungated.push(sel);
      if (!hasHover && inHover) trapped.push(sel);
    }
  }
  return { ungated, trapped };
}

describe("touch hover hygiene in @manut/ui-kit stylesheets", () => {
  for (const file of ["controls.css", "app.css", "motion.css"] as const) {
    it(`gates every :hover rule in ${file} inside @media (hover: hover) without trapping non-hover states`, () => {
      const css = read(file);
      const hoverCount = parseCss(css)
        .flatMap((r) => splitSelectors(r.selector))
        .filter((s) => /:hover(?![\w-])/.test(s)).length;
      expect(hoverCount, `${file} should contain hover rules`).toBeGreaterThan(0);
      expect(hoverProblems(css)).toEqual({ ungated: [], trapped: [] });
    });
  }

  it("catches both an ungated :hover rule and a non-hover state trapped inside @media (hover: hover)", () => {
    const bad = `
      .a:hover { background: var(--hov); }
      @media (hover: hover) {
        .b:hover, .b:focus-visible { background: var(--hov); }
      }
    `;
    expect(hoverProblems(bad)).toEqual({
      ungated: [".a:hover"],
      trapped: [".b:focus-visible"],
    });
  });
});

describe("shared motion.css and type-scale.css exports", () => {
  const pkg = JSON.parse(read("package.json")) as { exports: Record<string, string> };

  it("exports motion.css and type-scale.css from package.json", () => {
    expect(pkg.exports["./motion.css"]).toBe("./motion.css");
    expect(pkg.exports["./type-scale.css"]).toBe("./type-scale.css");
  });

  it("defines the shared --fs-11 through --fs-17 type scale and small/large/largest --ui-scale steps", () => {
    const scale = read("type-scale.css");
    expect(scale).toMatch(/:root \{\s*--ui-scale: 1;/);
    expect(scale).toMatch(/:root\[data-text="small"\] \{\s*--ui-scale: 0\.9333;/);
    expect(scale).toMatch(/:root\[data-text="large"\] \{\s*--ui-scale: 1\.1333;/);
    expect(scale).toMatch(/:root\[data-text="largest"\] \{\s*--ui-scale: 1\.25;/);
    for (const [name, px] of [
      ["--fs-11", "11px"],
      ["--fs-11-5", "11.5px"],
      ["--fs-12", "12px"],
      ["--fs-12-5", "12.5px"],
      ["--fs-13", "13px"],
      ["--fs-13-5", "13.5px"],
      ["--fs-14", "14px"],
      ["--fs-15", "15px"],
      ["--fs-16", "16px"],
      ["--fs-17", "17px"],
    ] as const) {
      expect(scale, name).toContain(`${name}: calc(${px} * var(--ui-scale));`);
    }
    expect(read("app.css")).toContain('@import "./type-scale.css";');
  });

  it("preserves every --tr-*, --ease-*, .mo-fade, --rise-by and prefers-reduced-motion rule in motion.css", () => {
    const motion = read("motion.css");
    for (const token of [
      "--aui-ease:",
      "--ease-plain:",
      "--tr-hover:",
      "--tr-press:",
      "--tr-switch:",
      "--tr-slide:",
      "--tr-control:",
      "--tr-switch-track:",
      "--tr-switch-thumb:",
      "--rise-by",
    ]) {
      expect(motion, token).toContain(token);
    }
    expect(motion).toMatch(/\.mo-fade \{\s*--rise-by: 0px;\s*animation: var\(--anim-arrive\);/);
    expect(motion).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
});
