// Guards the U9 dedicated settings stylesheet so it stays aligned with shared semantic tokens,
// type-scale / floor rules, corner token rules, motion rules, and public-repo hygiene.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "../theme/cssRules";

const css = readFileSync(join(__dirname, "settingsU9.css"), "utf8");
const rules = parseCss(css).rules;

describe("settingsU9.css guards", () => {
  it("uses semantic font-size and radius tokens with zero px fallbacks > 3px and zero custom font-face rules", () => {
    expect(css).not.toMatch(/@font-face/i);
    expect(css).not.toMatch(/\blinear\(/);
    expect(css).not.toContain("--aui-yes");
    expect(css).not.toContain("--aui-on-yes");
    // Reject any border-radius var(--rad-*, Npx) fallback > 3px (except 999px on --rad-pill).
    for (const m of css.matchAll(/border-radius\s*:\s*([^;]+);/g)) {
      const value = m[1].trim();
      const fallback = /var\((--rad[^,)]*),\s*(\d+)px\)/.exec(value);
      if (fallback) {
        const [, token, px] = fallback;
        const allowed = Number(px) <= 3 || (token === "--rad-pill" && Number(px) === 999);
        expect(allowed, `unexpected pixel fallback in border-radius: ${value}`).toBe(true);
      }
    }
    for (const r of rules) {
      for (const d of r.decls) {
        if (d.prop === "font-family") {
          expect(d.value, r.selector).toMatch(/^var\(--font/);
        }
        if (d.prop === "font-size") {
          expect(d.value, r.selector).toMatch(/^var\(--fs-/);
          expect(d.value, r.selector).not.toMatch(/--fs-11/);
        }
        if (d.prop === "border-radius") {
          expect(d.value, r.selector).toMatch(/^(var\(--rad(?:-(?:xs|sm|lg|xl|pill))?\)|50%|0)$/);
        }
        if (d.prop === "color") {
          expect(d.value, r.selector).not.toMatch(/--quiet|--aui-placeholder/);
        }
      }
    }
  });

  it("uses --glass-scrim for the dialog scrim and keeps --lh-cut at largest text", () => {
    const scrim = rules.find((r) => r.selector === ".st-u9-scrim");
    expect(scrim?.decls.find((d) => d.prop === "background")?.value).toBe("var(--glass-scrim)");
    expect(css).not.toContain('[data-theme="light"] .st-u9-scrim');
    const largest = rules.find((r) => r.selector.includes('[data-text="largest"]'));
    expect(largest?.decls.find((d) => d.prop === "line-height")?.value).toBe("var(--lh-cut, 1.5)");
  });

  it("preserves measured desktop dimensions by not overriding nav width, row height, button height, or input height", () => {
    const sets = (sel: string, prop: string) =>
      rules.some((r) => r.selector === sel && r.decls.some((d) => d.prop === prop));
    expect(sets(".st", "grid-template-columns")).toBe(false);
    expect(sets(".st-btn", "height")).toBe(false);
    expect(sets(".st-btn", "min-height")).toBe(false);
    expect(sets(".st-gh", "height")).toBe(false);
    expect(sets(".st-gh", "font-size")).toBe(false);
  });
});
