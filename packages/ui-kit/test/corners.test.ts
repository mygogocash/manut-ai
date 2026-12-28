// Corner-token guard: every border-radius declaration across the kit, desktop, mobile-ui, phone and web stylesheets
// uses a semantic --rad-* token rather than a hard-coded literal corner, except for intentional circles/pills
// (50%, 999px), marks of 3px or less, zero, the brand mark (22.5%), portraits (30%), and explicitly documented
// cross-lane seams. Descends recursively into nested style and at-rule blocks so native CSS nesting cannot bypass it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { CssDecl } from "./cssRules";
import { ROOT } from "./kit";

const RADIUS_PROP = /^border(?:-(?:top|bottom)-(?:left|right)|-(?:start|end)-(?:start|end))?-radius$/;
const ALLOWED_KEYWORDS = new Set(["inherit", "initial", "unset", "revert", "revert-layer", "none", "/"]);
const ALLOWED_LITERALS = new Set(["0", "0px", "0%", "0em", "0rem", "50%", "999px", "9999px", "22.5%", "30%"]);

/** Documented cross-lane exceptions owned by sibling lanes or locked by tests outside N1's file boundary. */
interface CornerException {
  file: string;
  selector: string;
  value: string;
  reason: string;
}

const EXCEPTIONS: CornerException[] = [
  {
    file: "packages/ui-kit/controls.css",
    selector: ".ui-pop",
    value: "8px",
    reason: "shared popover stylesheet outside N1 file ownership; follow-up seam to adopt var(--rad-lg)",
  },
  {
    file: "packages/mobile-ui/src/chat/chat.css",
    selector: ".pc-head-face",
    value: "10px",
    reason: "portrait container asserted as 10px by packages/mobile-ui/test/chatSheet.test.ts; moves to 30% with N4",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cp-item",
    value: "10px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cp-edit",
    value: "8px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cs-mob-sheet",
    value: "20px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cs-mob-warn",
    value: "10px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cs-mob-in",
    value: "12px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cs-mob-ta",
    value: "12px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cs-mob-btn",
    value: "12px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cs-mob-preview",
    value: "14px",
    reason: "owned by lane N4 (faces)",
  },
  {
    file: "packages/mobile-ui/src/characters/characters.css",
    selector: ".cs-mob-sel",
    value: "12px",
    reason: "owned by lane N4 (faces)",
  },
];

interface NestedRule {
  selector: string;
  decls: CssDecl[];
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Finds the matching closing brace index for an opening brace at `openIdx`, respecting quoted strings. */
function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (quote !== null) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  throw new Error(`unclosed brace near ${squash(src.slice(Math.max(0, openIdx - 40), openIdx))}`);
}

/** Parses CSS recursively so declarations inside nested style rules and nested at-rules are all visited. */
function parseCssRecursive(css: string): NestedRule[] {
  const out: NestedRule[] = [];

  const walkBlock = (src: string, parentSelector: string | null) => {
    const decls: CssDecl[] = [];
    let start = 0;
    let paren = 0;
    let quote: string | null = null;

    const pushDecl = (raw: string) => {
      const colon = raw.indexOf(":");
      if (colon <= 0) return;
      const prop = squash(raw.slice(0, colon)).toLowerCase();
      const value = squash(raw.slice(colon + 1));
      if (prop && value) decls.push({ prop, value });
    };

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quote !== null) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "(") {
        paren++;
        continue;
      }
      if (ch === ")") {
        paren--;
        continue;
      }
      if (paren > 0) continue;

      if (ch === ";") {
        if (parentSelector !== null) pushDecl(src.slice(start, i));
        start = i + 1;
      } else if (ch === "{") {
        const head = squash(src.slice(start, i));
        const end = findMatchingBrace(src, i);
        const body = src.slice(i + 1, end);
        if (/^@(?:-webkit-)?keyframes\b/i.test(head)) {
          // Keyframes hold percentage stops rather than element corner rules.
        } else if (head.startsWith("@")) {
          walkBlock(body, parentSelector);
        } else {
          const nextSelector = parentSelector === null ? head : `${parentSelector} { ${head} }`;
          walkBlock(body, nextSelector);
        }
        i = end;
        start = end + 1;
      }
    }

    if (parentSelector !== null) {
      pushDecl(src.slice(start));
      if (decls.length > 0) out.push({ selector: parentSelector, decls });
    }
  };

  walkBlock(css.replace(/\/\*[\s\S]*?\*\//g, ""), null);
  return out;
}

/** Splits a CSS value on whitespace outside parentheses so var(...) and calc(...) stay intact. */
function splitTokens(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= value.length; i++) {
    const ch = value[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (i === value.length || (depth === 0 && /\s/.test(ch ?? ""))) {
      if (i > start) out.push(value.slice(start, i));
      start = i + 1;
    }
  }
  return out;
}

/** Validates one border-radius token, recursively checking any fallback inside var(--name, fallback). */
function isAllowedRadiusToken(rawToken: string): boolean {
  const token = rawToken.trim().toLowerCase();
  if (!token || ALLOWED_KEYWORDS.has(token) || ALLOWED_LITERALS.has(token)) return true;

  const px = /^(\d*\.?\d+)px$/.exec(token);
  if (px) return Number.parseFloat(px[1]!) <= 3;

  if (token.startsWith("var(") && token.endsWith(")")) {
    const inner = token.slice(4, -1).trim();
    let depth = 0;
    let comma = -1;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) {
        comma = i;
        break;
      }
    }
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    if (!/^--[\w-]+$/.test(name)) return false;
    if (comma < 0) return true;
    const fallback = inner.slice(comma + 1).trim();
    return isAllowedRadiusValue(fallback);
  }

  return false;
}

/** Returns true when every component in a border-radius declaration value is a semantic token or allowed exception. */
export function isAllowedRadiusValue(rawValue: string): boolean {
  const clean = rawValue.replace(/\s*!important\s*$/i, "").trim();
  if (!clean) return false;
  const tokens = splitTokens(clean);
  if (tokens.length === 0) return false;
  return tokens.every(isAllowedRadiusToken);
}

interface CornerViolation {
  file: string;
  selector: string;
  prop: string;
  value: string;
}

function rawCornerViolations(css: string, file: string): CornerViolation[] {
  const out: CornerViolation[] = [];
  for (const rule of parseCssRecursive(css)) {
    for (const decl of rule.decls) {
      if (!RADIUS_PROP.test(decl.prop)) continue;
      if (isAllowedRadiusValue(decl.value)) continue;
      out.push({ file, selector: rule.selector, prop: decl.prop, value: decl.value });
    }
  }
  return out;
}

const matchesException = (ex: CornerException, v: CornerViolation) =>
  ex.file === v.file && ex.selector === v.selector && ex.value.toLowerCase() === v.value.trim().toLowerCase();

/** Walks a stylesheet and returns every border-radius declaration that fails the corner-token rule. */
export function literalCornerOffenders(css: string, file = "fixture.css", allow: CornerException[] = []): string[] {
  return rawCornerViolations(css, file)
    .filter((v) => !allow.some((ex) => matchesException(ex, v)))
    .map((v) => `${v.file}: ${v.selector} { ${v.prop}: ${v.value} }`);
}

function collectCssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      out.push(...collectCssFiles(full));
    } else if (entry.name.endsWith(".css")) {
      out.push(full);
    }
  }
  return out.sort();
}

const SCANNED_ROOTS = [
  join(ROOT, "packages", "ui-kit"),
  join(ROOT, "packages", "mobile-ui", "src"),
  join(ROOT, "apps", "desktop", "src"),
  join(ROOT, "apps", "phone", "src"),
  join(ROOT, "apps", "web", "src"),
];

const ALL_STYLESHEETS = SCANNED_ROOTS.flatMap((dir) => collectCssFiles(dir)).map((abs) => ({
  abs,
  rel: relative(ROOT, abs).split("\\").join("/"),
}));

describe("semantic corner-token guard", () => {
  it("scans the kit, desktop, mobile-ui, phone and web stylesheets", () => {
    const rels = new Set(ALL_STYLESHEETS.map((s) => s.rel));
    expect(ALL_STYLESHEETS.length).toBeGreaterThan(100);
    expect(rels.has("packages/ui-kit/app.css")).toBe(true);
    expect(rels.has("apps/desktop/src/chat/chat.css")).toBe(true);
    expect(rels.has("packages/mobile-ui/src/frame/frame.css")).toBe(true);
    expect(rels.has("apps/phone/src/phone.css")).toBe(true);
    expect(rels.has("apps/web/src/ui/link.css")).toBe(true);
  });

  it("refuses any hard-coded literal corner outside documented exceptions", () => {
    const offenders = ALL_STYLESHEETS.flatMap((s) =>
      literalCornerOffenders(readFileSync(s.abs, "utf8"), s.rel, EXCEPTIONS),
    );
    expect(offenders).toEqual([]);
  });

  it("matches every documented exception to at least one real offending declaration", () => {
    const allViolations = ALL_STYLESHEETS.flatMap((s) => rawCornerViolations(readFileSync(s.abs, "utf8"), s.rel));
    const stale = EXCEPTIONS.filter((ex) => !allViolations.some((v) => matchesException(ex, v))).map(
      (ex) => `${ex.file}: ${ex.selector} { border-radius: ${ex.value} }`,
    );
    expect(stale).toEqual([]);
  });

  it("catches new literal corners across shorthands, longhands, !important, calc and var fallbacks", () => {
    const bad = `
      .card { border-radius: 8px; }
      .chip { border-radius: 4px !important; }
      .sheet { border-radius: 16px 16px 0 0; }
      .mixed { border-radius: var(--rad) 10px; }
      .long { border-bottom-left-radius: 5px; }
      .logical { border-start-start-radius: 6px; }
      .ellipse { border-radius: 10px / 20px; }
      .calc { border-radius: calc(var(--ef-h) / 2); }
      .fallback { border-radius: var(--rad-xs, 6px); }
      .rem { border-radius: 0.5rem; }
    `;
    const hits = literalCornerOffenders(bad);
    expect(hits).toHaveLength(10);
  });

  it("catches literal corners inside native CSS nested style blocks and nested at-rules", () => {
    const nested = `
      .card {
        border-radius: var(--rad-xl);
        &:hover {
          border-radius: 8px;
        }
        .inner {
          border-radius: 6px;
        }
        @media (min-width: 600px) {
          border-radius: 12px;
        }
      }
    `;
    const hits = literalCornerOffenders(nested);
    expect(hits).toHaveLength(3);
  });

  it("allows semantic --rad-* tokens and intentional circles, pills, marks and brand corners", () => {
    const good = `
      .a { border-radius: var(--rad-xs); }
      .b { border-radius: var(--rad-sm); }
      .c { border-radius: var(--rad); }
      .d { border-radius: var(--rad-lg); }
      .e { border-radius: var(--rad-xl); }
      .f { border-radius: var(--rad-pill); }
      .g { border-radius: var(--rad-xs, var(--rad-sm)); }
      .h { border-radius: var(--rad-xl) var(--rad-xl) 0 0; }
      .i { border-radius: var(--rad-xs) var(--rad-xs) 2px 2px; }
      .j { border-radius: 50%; }
      .k { border-radius: 999px; }
      .l { border-radius: 22.5%; }
      .m { border-radius: 30%; }
      .n { border-radius: 3px; }
      .o { border-radius: 1.5px; }
      .p { border-radius: 0; }
      .q { border-radius: inherit; }
    `;
    expect(literalCornerOffenders(good)).toEqual([]);
  });
});
