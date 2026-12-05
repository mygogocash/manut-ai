// The kit's files as the tests read them: tokens.json, the token blocks of app.css, and the approved design's own
// tokens (docs/design/redesign/design-system/tokens.json, the copy of the design the owner approved on 4 Dec 2026).
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const KIT_DIR = join(import.meta.dirname, "..");
export const ROOT = join(KIT_DIR, "..", "..");

export const read = (path: string): string => readFileSync(join(KIT_DIR, path), "utf8");

export interface ThemedColour {
  name: string;
  var: string;
  light: string;
  dark: string;
  use: string;
}
export interface FixedColour {
  name: string;
  var?: string;
  value: string;
  use: string;
}
export const TOKENS = JSON.parse(read("tokens.json")) as { version: string; color: ThemedColour[]; fixedColor: FixedColour[] };

export interface DesignColour {
  name: string;
  value: string | { light: string; dark: string };
}
export const DESIGN = JSON.parse(readFileSync(join(ROOT, "docs", "design", "redesign", "design-system", "tokens.json"), "utf8")) as {
  color: { tokens: DesignColour[] };
};

/** Every colour of the kit by its CSS name, as light and dark (a fixed colour is the same in both). */
export function kitColours(): Map<string, { light: string; dark: string }> {
  const out = new Map<string, { light: string; dark: string }>();
  for (const c of TOKENS.color) out.set(c.var, { light: c.light.toLowerCase(), dark: c.dark.toLowerCase() });
  for (const c of TOKENS.fixedColor) if (c.var) out.set(c.var, { light: c.value.toLowerCase(), dark: c.value.toLowerCase() });
  return out;
}

/** The custom properties of the first rule in app.css whose selector is exactly `selector`. */
export function appCssBlock(selector: string): Record<string, string> {
  const css = read("app.css").replace(/\/\*[\s\S]*?\*\//g, "");
  // a rule starts a line, so `.r{` never matches the end of another selector such as `.mk .r{`
  const at = css.indexOf(`\n${selector}{`);
  if (at < 0) throw new Error(`no ${selector} rule in app.css`);
  const body = css.slice(at + selector.length + 2, css.indexOf("}", at));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)) out[m[1]!] = m[2]!.trim().toLowerCase();
  return out;
}
