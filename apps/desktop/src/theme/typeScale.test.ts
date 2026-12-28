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
    for (const f of files) for (const m of sheet(f).matchAll(/var\((--fs-\d+(?:-\d)?)\)/g)) used.add(m[1]);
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

  it("defines the full New Look type scale with 13px floor, cut-off 1.5 and Thai wrapping >= 1.4, and font-dependent --type-fit", () => {
    const scaleRules = parseCss(KIT_TYPE_SCALE).rules;
    const declMap = (sel: string) => {
      const out: Record<string, string> = {};
      for (const r of scaleRules) {
        if (r.selector.split(",").map((s) => s.trim()).includes(sel)) {
          for (const d of r.decls) out[d.prop] = d.value;
        }
      }
      return out;
    };
    const root = declMap(":root");
    const manut = declMap(':root[data-font="manut"]');
    const system = declMap(':root[data-font="system"]');

    // Font-dependent --type-fit: 1.0833 for Manut (lifting 12px steps to 13px) while preserving system-font sizing at 1.
    expect(root["--type-fit"]).toBe("1");
    expect(manut["--type-fit"]).toBe("1.0833");
    expect(system["--type-fit"]).toBe("1");
    for (const step of ["--fs-12", "--fs-12-5", "--fs-13", "--fs-13-5", "--fs-14", "--fs-15", "--fs-16", "--fs-17"]) {
      const px = step.slice(5).replace("-", ".");
      expect(manut[step], step).toBe(`calc(${px}px * var(--type-fit) * var(--ui-scale))`);
    }

    // All 15 named design type groups (enforcing the 13px floor, including initial).
    const expectedGroups: readonly [string, string, string, string][] = [
      ["--fs-brand-display", "72px", "--lh-brand-display", "1.2"],
      ["--fs-sheet-title", "44px", "--lh-sheet-title", "1.4"],
      ["--fs-greeting", "36px", "--lh-greeting", "1.4"],
      ["--fs-figure", "28px", "--lh-figure", "1.2"],
      ["--fs-said", "28px", "--lh-said", "1.4"],
      ["--fs-section", "calc(21.5px * var(--ui-scale))", "--lh-section", "1.5"],
      ["--fs-consequence", "calc(18.5px * var(--ui-scale))", "--lh-consequence", "1.4"],
      ["--fs-reading", "calc(17px * var(--ui-scale))", "--lh-reading", "1.65"],
      ["--fs-ask", "calc(15px * var(--ui-scale))", "--lh-ask", "1.5"],
      ["--fs-body", "calc(15px * var(--ui-scale))", "--lh-body", "1.5"],
      ["--fs-label", "calc(14px * var(--ui-scale))", "--lh-label", "1.5"],
      ["--fs-note", "calc(13.5px * var(--ui-scale))", "--lh-note", "1.5"],
      ["--fs-tag", "calc(13px * var(--ui-scale))", "--lh-tag", "1.5"],
      ["--fs-initial", "calc(13px * var(--ui-scale))", "--lh-initial", "1.5"],
      ["--fs-code", "calc(13px * var(--ui-scale))", "--lh-code", "1.6"],
    ];
    for (const [fsVar, fsVal, lhVar, lhVal] of expectedGroups) {
      expect(root[fsVar], fsVar).toBe(fsVal);
      expect(root[lhVar], lhVar).toBe(lhVal);
    }

    // Cut-off lines stay at 1.5 and Thai wrapping stays >= 1.4.
    expect(root["--lh-cut"]).toBe("1.5");
    expect(root["--lh-thai-wrap"]).toBe("1.4");
    for (const lhVar of ["--lh-sheet-title", "--lh-greeting", "--lh-said", "--lh-section", "--lh-consequence", "--lh-reading", "--lh-ask", "--lh-body", "--lh-label", "--lh-note", "--lh-tag", "--lh-initial", "--lh-code"]) {
      expect(Number.parseFloat(root[lhVar]), lhVar).toBeGreaterThanOrEqual(1.4);
    }

    // Chat and document reading stay unscaled by --type-fit.
    expect(TOKENS).toContain("--fs-msg: 15px;");
    expect(TOKENS).toContain("--lh-msg: 1.5;");
    expect(TOKENS).toContain("--fs-read: 17px;");
    expect(TOKENS).toContain("--lh-read: 1.65;");
    expect(KIT_TYPE_SCALE).not.toMatch(/manut[\s-]?sans/i);
  });

  it("would catch one: a literal size and a scaled one, read as the walk reads them", () => {
    const rules = parseCss(".a { font-size: 12px; } .b { font-size: var(--fs-12); } .c { font: 600 11px var(--mono); }").rules;
    const hits = rules.filter((r) => r.decls.some((d) => (d.prop === "font-size" && /^\d+px$/.test(d.value.trim())) || (d.prop === "font" && /\d+px/.test(d.value))));
    expect(hits.map((r) => r.selector)).toEqual([".a", ".c"]);
  });
});
