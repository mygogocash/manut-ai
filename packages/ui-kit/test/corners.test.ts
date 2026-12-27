// Corner-token guard: every border-radius declaration across the kit, desktop, mobile-ui and web stylesheets uses a
// semantic --rad-* token rather than a hard-coded literal corner, except for intentional circles/pills (50%, 999px),
// marks of 3px or less, zero, the brand mark (22.5%), portraits (30%), and explicitly documented cross-lane seams.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "./cssRules";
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

/** Walks a stylesheet and returns every border-radius declaration that fails the corner-token rule. */
export function literalCornerOffenders(css: string, file = "fixture.css", allow: CornerException[] = []): string[] {
  const out: string[] = [];
  for (const rule of parseCss(css)) {
    for (const decl of rule.decls) {
      if (!RADIUS_PROP.test(decl.prop)) continue;
      if (isAllowedRadiusValue(decl.value)) continue;
      const exempt = allow.some(
        (ex) => ex.file === file && ex.selector === rule.selector && ex.value.toLowerCase() === decl.value.trim().toLowerCase(),
      );
      if (!exempt) out.push(`${file}: ${rule.selector} { ${decl.prop}: ${decl.value} }`);
    }
  }
  return out;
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
  join(ROOT, "apps", "web", "src"),
];

const ALL_STYLESHEETS = SCANNED_ROOTS.flatMap((dir) => collectCssFiles(dir)).map((abs) => ({
  abs,
  rel: relative(ROOT, abs).split("\\").join("/"),
}));

describe("semantic corner-token guard", () => {
  it("scans the kit, desktop, mobile-ui and web stylesheets", () => {
    const rels = new Set(ALL_STYLESHEETS.map((s) => s.rel));
    expect(ALL_STYLESHEETS.length).toBeGreaterThan(100);
    expect(rels.has("packages/ui-kit/app.css")).toBe(true);
    expect(rels.has("apps/desktop/src/chat/chat.css")).toBe(true);
    expect(rels.has("packages/mobile-ui/src/frame/frame.css")).toBe(true);
    expect(rels.has("apps/web/src/ui/link.css")).toBe(true);
  });

  it("refuses any hard-coded literal corner outside documented exceptions", () => {
    const offenders = ALL_STYLESHEETS.flatMap((s) =>
      literalCornerOffenders(readFileSync(s.abs, "utf8"), s.rel, EXCEPTIONS),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps every documented exception pointed at a real stylesheet", () => {
    const rels = new Set(ALL_STYLESHEETS.map((s) => s.rel));
    for (const ex of EXCEPTIONS) expect(rels.has(ex.file), ex.file).toBe(true);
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
