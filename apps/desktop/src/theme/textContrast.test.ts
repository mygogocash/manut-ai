// Every text token meets the board's 4.5 to 1 on every band, in both themes (item 303; docs/design-audit.md, finding 11).
// The tokens are read from tokens.css's "text" group, so a text token added there is held to the rule without anyone
// remembering to list it. The one exception is `--quiet`, the placeholder's grey: the board lets a placeholder and a
// disabled control fall under 4.5 because nothing is to be read or done there, and quietRule.test.ts keeps it to those.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast } from "./colour";
import { parseCss } from "./cssRules";

const TOKENS = readFileSync(join(__dirname, "tokens.css"), "utf8");
const BANDS = ["--main", "--side", "--aui-surface", "--aui-overlay", "--soft", "--aui-subtle", "--hov"];
// `--focus` is the focus ring, not text: the board holds it to 3 to 1 as a non-text mark.
const EXEMPT = new Set(["--quiet", "--focus"]);

function block(selector: string): Record<string, string> {
  const rule = parseCss(TOKENS).rules.find((r) => r.selector === selector && !r.at.length);
  return Object.fromEntries((rule?.decls ?? []).map((d) => [d.prop, d.value.trim().toLowerCase()]));
}
const dark = block(":root");
const light = { ...dark, ...block('[data-theme="light"]') };

/** Follows `var(--x)` until a #rrggbb is reached. */
function resolve(theme: Record<string, string>, name: string): string {
  let v: string | undefined = theme[name];
  for (let i = 0; i < 6 && v && !v.startsWith("#"); i++) {
    const m = /^var\((--[\w-]+)\)$/.exec(v);
    v = m ? theme[m[1]!] : undefined;
  }
  if (!v?.startsWith("#")) throw new Error(`${name} does not resolve to a colour`);
  return v;
}

/** The names under the "text" comment of layer 2, up to its blank line. */
const textTokens = [...(/\/\* text \*\/\n([\s\S]*?)\n\n/.exec(TOKENS)?.[1] ?? "").matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]!);

describe("text tokens", () => {
  it("reads the text group", () => {
    expect(textTokens).toEqual(expect.arrayContaining(["--ink", "--body", "--muted", "--quiet", "--link"]));
  });

  for (const [name, theme] of [["dark", dark], ["light", light]] as const) {
    it(`meet 4.5 to 1 on every band in ${name}, bar the placeholder's grey`, () => {
      for (const tk of textTokens.filter((t) => !EXEMPT.has(t))) {
        for (const band of BANDS) {
          expect(contrast(resolve(theme, tk), resolve(theme, band)), `${name} ${tk} on ${band}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it(`keeps the placeholder's grey and the focus ring at 3 to 1 in ${name}, so it is still seen`, () => {
      for (const tk of ["--quiet", "--focus"]) for (const band of BANDS) expect(contrast(resolve(theme, tk), resolve(theme, band)), `${tk} on ${band}`).toBeGreaterThanOrEqual(3);
    });
  }
});
