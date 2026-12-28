// Static contract tests for the U8 Code area stylesheet (`codeU8.css`) and first-visit entry card
// icons: verifies semantic corners only (zero hardcoded px radii or pixel fallbacks), 13px minimum
// type floor, zero raw motion curves or timing literals, zero native CSS nesting, deterministic
// :root cascade specificity over lazy-loaded base stylesheets, preserved largest-text line-height,
// zero forbidden yes/placeholder colour uses, and clean decorative icons on entry cards.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { parseCss } from "../theme/cssRules";
import { CodeChoiceView } from "./FirstVisit";

const CSS = readFileSync(join(__dirname, "codeU8.css"), "utf8");
const SHEET = parseCss(CSS);

function splitTopLevelSelectors(selectorList: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selectorList.length; i += 1) {
    const ch = selectorList[i];
    if (ch === "(" || ch === "[") depth += 1;
    else if ((ch === ")" || ch === "]") && depth > 0) depth -= 1;
    else if (ch === "," && depth === 0) {
      const part = selectorList.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  const tail = selectorList.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

describe("codeU8.css design-token and guard contracts", () => {
  it("uses only semantic radius tokens (zero hardcoded pixel border-radius literals or fallbacks)", () => {
    const literals: string[] = [];
    for (const rule of SHEET.rules) {
      for (const decl of rule.decls) {
        if (decl.prop !== "border-radius") continue;
        if (/\dpx\b/.test(decl.value)) literals.push(`${rule.selector} { ${decl.prop}: ${decl.value} }`);
      }
    }
    expect(literals).toEqual([]);
  });

  it("keeps every font-size on the shared --fs-* scale at or above the 13px floor", () => {
    const bad: string[] = [];
    for (const rule of SHEET.rules) {
      for (const decl of rule.decls) {
        if (decl.prop !== "font-size") continue;
        if (/px\b/.test(decl.value) || /--fs-(?:9|10|11)(?:-|\b)/.test(decl.value)) {
          bad.push(`${rule.selector} { ${decl.prop}: ${decl.value} }`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("defines no raw motion curves, timing literals, keyframes, native CSS nesting, or unapproved button classes", () => {
    const clean = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(clean).not.toMatch(/linear\(|cubic-bezier\(|steps\(/i);
    expect(clean).not.toMatch(/(^|[\s{;])&/);
    expect(SHEET.keyframes).toEqual([]);
    for (const rule of SHEET.rules) {
      for (const decl of rule.decls) {
        expect(decl.prop, rule.selector).not.toMatch(/^(?:transition|animation)/);
        expect(decl.value, rule.selector).not.toContain("{");
      }
    }
  });

  it("never references the approval-card yes tokens, legacy .btn classes, or placeholder grey for readable text", () => {
    const clean = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(CSS).not.toMatch(/--aui-(?:on-)?yes\b/);
    expect(CSS).not.toMatch(/--quiet\b|--aui-placeholder\b/);
    expect(CSS).not.toMatch(/manut[\s-]?sans/i);
    expect(clean).not.toMatch(/(^|[\s,}])[^{}]*\.btn\b[^{}]*\{/m);
  });

  it("prefixes every rule selector with :root so U8 deterministically outranks lazy-loaded base stylesheets", () => {
    const missing: string[] = [];
    for (const rule of SHEET.rules) {
      for (const sel of splitTopLevelSelectors(rule.selector)) {
        if (!/^:root(?:\s|\[)/.test(sel)) missing.push(sel);
      }
    }
    expect(missing).toEqual([]);

    const selectors = SHEET.rules.map((r) => r.selector).join("\n");
    for (const keySelector of [
      ":root .lpane",
      ":root .lpane .box",
      ":root .lpane .lp-box",
      ":root .lpane .lp-lines",
      ":root :is(.lpane, .prs-pull-diff) .pd-files",
      ":root :is(.lpane, .prs-pull-diff) .pd-fi",
      ":root .lf-cm",
      ":root .ft-row",
      ":root .tk-row",
      ":root .prs-action-editor",
      ":root .termpanel-bar",
      ":root .script-sheet",
      ":root .hp-card",
    ]) {
      expect(selectors, keySelector).toContain(keySelector);
    }
  });

  it("keeps .code-entry-hint at 1.5 line-height under largest text size", () => {
    const largestHintRules = SHEET.rules.filter(
      (r) => r.selector.includes('[data-text="largest"]') && r.selector.includes(".code-entry-hint"),
    );
    expect(largestHintRules.length).toBeGreaterThan(0);
    for (const rule of largestHintRules) {
      const lh = rule.decls.find((d) => d.prop === "line-height");
      expect(lh?.value).toBe("var(--lh-cut, 1.5)");
    }
  });

  it("covers all four U8 Code area screens (first visit, simple cards, dev workspace, review panel)", () => {
    const selectors = SHEET.rules.map((r) => r.selector).join("\n");
    for (const marker of [".code-entry-card", ".room-card-in", ".dev-ws-tab", ".rv-panel", ".lpane", ".termpanel-bar", ".prs-action-editor"]) {
      expect(selectors, marker).toContain(marker);
    }
  });
});

describe("CodeFirst entry card visual polish", () => {
  it("renders decorative globe and folder icons with aria-hidden on Make a page and Open a repository cards", () => {
    const html = renderToString(
      <CodeChoiceView
        step="start"
        project=""
        projects={[]}
        agent={null}
        providers={null}
        failed={false}
        level="asks_every_time"
        view="owner"
        canNew={true}
        canBring={false}
        onProject={vi.fn()}
        onFolder={vi.fn()}
        onNew={vi.fn()}
        onAgent={vi.fn()}
        onBring={vi.fn()}
        onLevel={vi.fn()}
        onView={vi.fn()}
        onRetry={vi.fn()}
        entry="page"
        onEntry={vi.fn()}
        machine="This Mac"
        simple={true}
      />,
    );
    expect(html.match(/class="ic code-entry-ic"/g)).toHaveLength(2);
    expect(html.match(/aria-hidden="true"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('data-testid="code-visit-entry-page"');
    expect(html).toContain('data-testid="code-visit-entry-repo"');
  });
});
