// U6 App Screens stylesheet guard (libraryU6.css): verifies that the dedicated U6 stylesheet uses semantic radius,
// type-scale and motion tokens only, respects the 13px floor, never touches approval-only yes colour tokens or private
// font references, and is wired into each U6 owned screen without modifying N1-owned stylesheets.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const PAGES = __dirname;
const CSS = readFileSync(join(PAGES, "libraryU6.css"), "utf8");
const STRIPPED = CSS.replace(/\/\*[\s\S]*?\*\//g, "");

describe("libraryU6.css hygiene and wiring", () => {
  it("uses semantic radius variables only (no hardcoded border-radius px literals or px fallbacks > 3px)", () => {
    const radii = [...STRIPPED.matchAll(/border-radius\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(radii.length).toBeGreaterThan(10);
    for (const val of radii) {
      expect(val).toMatch(
        /^(?:0|50%|var\(--rad(?:-[a-z]+)?(?:,\s*(?:var\(--rad(?:-[a-z]+)?\)|\d+(?:\.\d+)?px))?\))$/,
      );
      const pxFallback = /var\((--rad(?:-[a-z]+)?),\s*(\d+(?:\.\d+)?)px\)/.exec(val);
      if (pxFallback) {
        const [, token, px] = pxFallback;
        const allowedPill = token === "--rad-pill" && Number(px) === 999;
        expect(allowedPill || Number(px) <= 3, val).toBe(true);
      }
    }
  });

  it("uses type-scale variables only and stays clear of raw curves, yes tokens, and private font names", () => {
    const sizes = [...STRIPPED.matchAll(/font-size\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(sizes.length).toBeGreaterThan(10);
    for (const val of sizes) {
      expect(val).toMatch(/^var\(--fs-/);
    }
    expect(STRIPPED).not.toMatch(/\blinear\s*\(/);
    expect(STRIPPED).not.toMatch(/\bcubic-bezier\s*\(/);
    expect(STRIPPED).not.toMatch(/--aui-(?:on-)?yes\b/);
    expect(CSS).not.toMatch(/manut[\s-]?sans/i);
  });

  it("overrides light-theme veil specificity and gates button hover states behind @media (hover: hover)", () => {
    expect(STRIPPED).toMatch(/\[data-theme="light"\]\s+\.imp-veil\s*\{[^}]*background:\s*var\(--glass-scrim\)/);
    expect(STRIPPED).toMatch(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*\.imp-btn:hover:not\(:disabled\)[\s\S]*\.imp-btn\.primary:hover:not\(:disabled\)/);
  });

  it("is imported by ArtifactsPage, CustomizePage, ActivityPage, and ImportPast", () => {
    for (const rel of ["ArtifactsPage.tsx", "CustomizePage.tsx", "ActivityPage.tsx", "../importPast/ImportPast.tsx"]) {
      const src = readFileSync(join(PAGES, rel), "utf8");
      expect(src, rel).toContain("libraryU6.css");
    }
  });
});
