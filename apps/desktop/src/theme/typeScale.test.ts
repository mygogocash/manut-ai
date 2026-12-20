// Text size moves the whole interface (item 303): every `font-size` in a stylesheet is a step of the type scale in
// tokens.css, which multiplies its medium size by --ui-scale, so Settings > Look > Text size reaches every rule at once.
// Reads every stylesheet under src; a literal `12px` in one fails here, where the fix is to write `var(--fs-12)`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "./cssRules";

const SRC = join(__dirname, "..");
/** The kit's controls (packages/ui-kit/controls.css, item 321) are drawn in the desktop at its text size, so they keep
 *  the rule as one of its own stylesheets do, read under this name. */
const KIT_CONTROLS = "@manut/ui-kit/controls.css";
const PATHS = new Map<string, string>([
  ...(readdirSync(SRC, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".css"))
    .map((f) => f.split("\\").join("/"))
    .map((f): [string, string] => [f, join(SRC, f)]),
  [KIT_CONTROLS, join(SRC, "..", "..", "..", "packages", "ui-kit", "controls.css")],
]);
const files = [...PATHS.keys()].sort();
const sheet = (f: string) => readFileSync(PATHS.get(f)!, "utf8");
const TOKENS = readFileSync(join(SRC, "theme/tokens.css"), "utf8");
const KIT_TYPE_SCALE = readFileSync(join(SRC, "..", "..", "..", "packages", "ui-kit", "type-scale.css"), "utf8");
const SCALE_CSS = `${KIT_TYPE_SCALE}\n${TOKENS}`;

/** Stylesheets whose text is not read at the person's text size, and why. */
const FIXED: Record<string, string> = {
  "ui/face.css": "a member's initials are fitted into a drawn circle of a fixed size; larger text would spill out of it",
};
/** Sizes the scale carries: the ones between a tiny badge and the largest body text. Headings above and marks below stay. */
const IN_SCALE = (px: number) => px >= 9 && px <= 17;

/** Every `font-size` and `font` shorthand in a stylesheet that is still a literal px size inside the scale. */
function literals(): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (f === "theme/tokens.css" || FIXED[f]) continue;
    for (const r of parseCss(sheet(f)).rules) {
      for (const d of r.decls) {
        const m = d.prop === "font-size" ? /^([\d.]+)px$/.exec(d.value.trim()) : d.prop === "font" ? /(?:^|\s)([\d.]+)px(?:\/|\s|$)/.exec(d.value) : null;
        if (m && IN_SCALE(Number(m[1]))) out.push(`${f}: ${r.selector} { ${d.prop}: ${d.value} }`);
      }
    }
  }
  return out;
}

describe("the type scale", () => {
  it("reads the stylesheets it holds to the rule", () => {
    expect(files.length).toBeGreaterThan(40);
    expect(files).toContain("chat/chat.css");
    expect(files).toContain(KIT_CONTROLS);
  });

  it("is used by every stylesheet: no literal size between 9px and 17px", () => {
    expect(literals()).toEqual([]);
  });

  it("defines every step the stylesheets use, at its medium size times --ui-scale", () => {
    expect(TOKENS).toContain('@import "@manut/ui-kit/type-scale.css";');
    const used = new Set<string>();
    for (const f of files) for (const m of sheet(f).matchAll(/var\((--fs-\d+(?:-\d)?)\)/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(6); // steps 12 to 17 since the floor (item 281)
    for (const name of used) {
      const px = name.slice(5).replace("-", ".");
      expect(SCALE_CSS, name).toContain(`${name}: calc(${px}px * var(--ui-scale));`);
    }
  });

  it("moves with the setting: 1 at medium, 14/15 at small, 17/15 at large and 1.25 at largest", () => {
    expect(KIT_TYPE_SCALE).toMatch(/--ui-scale: 1;/);
    expect(KIT_TYPE_SCALE).toMatch(/\[data-text="small"\] \{[^}]*--ui-scale: 0\.9333;/);
    expect(KIT_TYPE_SCALE).toMatch(/\[data-text="large"\] \{[^}]*--ui-scale: 1\.1333;/);
    expect(KIT_TYPE_SCALE).toMatch(/\[data-text="largest"\] \{[^}]*--ui-scale: 1\.25;/);
    expect(TOKENS).toMatch(/\[data-text="largest"\] \{[^}]*--fs-msg: 19px;[^}]*--lh-box: 26px;[^}]*--fs-read: 21px;[^}]*--fs-read-h: 25px;[^}]*--fs-read-code: 18px;/);
  });

  it("wraps sidebar rows to two lines at largest so labels do not clip at 125% (item 326c)", () => {
    const menu = sheet("sidebar/menu.css");
    expect(menu).toMatch(/\[data-text="largest"\] \.sb \.nav-t,[\s\S]*?\[data-text="largest"\] \.sb \.rec \.rec-t,[\s\S]*?\[data-text="largest"\] \.sb \.acct-n,[\s\S]*?\[data-text="largest"\] \.sb \.sb-mi-n \{[^}]*white-space: normal;[^}]*-webkit-line-clamp: 2;[^}]*line-clamp: 2;/);
  });

  it("would catch one: a literal size and a scaled one, read as the walk reads them", () => {
    const rules = parseCss(".a { font-size: 12px; } .b { font-size: var(--fs-12); } .c { font: 600 11px var(--mono); }").rules;
    const hits = rules.filter((r) => r.decls.some((d) => (d.prop === "font-size" && /^\d+px$/.test(d.value.trim())) || (d.prop === "font" && /\d+px/.test(d.value))));
    expect(hits.map((r) => r.selector)).toEqual([".a", ".c"]);
  });
});
