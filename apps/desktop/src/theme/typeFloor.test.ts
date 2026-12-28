// Nothing under 13px under the default Manut font (docs/design-audit.md, "Type"; item 281 raised from 12px to 13px in
// New Look N3). typeScale.test.ts holds every size to the scale; this holds the scale's own floor: no literal px size
// under 13 and no `var(--fs-N)` step whose effective size under `--type-fit: 1.0833` falls under 13px in any desktop
// stylesheet. The only exception is a face's initial and its forehead mark (`ui/face.css`): they are drawn to fit a
// tile of 14 to 20px, so they scale with the face.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "./cssRules";

const SRC = join(__dirname, "..");
const KIT_TYPE_SCALE = readFileSync(join(SRC, "..", "..", "..", "packages", "ui-kit", "type-scale.css"), "utf8");
const FLOOR = 13;
/** The font-dependent fit factor for the default Manut font (`data-font="manut"`): lifts --fs-12 to 13px (12 * 1.0833). */
const MANUT_TYPE_FIT = 1.0833;
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => f.endsWith(".css"))
  .map((f) => f.split("\\").join("/"))
  .sort();

/** The argued exceptions: a stylesheet whose small sizes are tied to a drawn tile, and why. */
const EXEMPT: Record<string, string> = {
  "ui/face.css": "the initial and the mark are sized to fit the face's tile, which is 14 to 20px at its smallest",
};

/** Effective size in px a font-size or font declaration produces at medium text under the default Manut font (`--type-fit: 1.0833`);
 *  literal px values are not scaled by `--type-fit`, while numeric `--fs-N` scale steps are. Returns null if neither. */
function size(prop: string, value: string): number | null {
  const step = /var\(--fs-(\d+)(?:-(\d))?\)/.exec(value);
  if ((prop === "font-size" || prop === "font") && step) {
    const base = Number.parseFloat(step[2] ? `${step[1]}.${step[2]}` : step[1]);
    return Math.round(base * MANUT_TYPE_FIT * 10) / 10;
  }
  if (prop === "font-size") return /^([\d.]+)px(?:\s*!important)?$/i.test(value.trim()) ? Number.parseFloat(value) : null;
  if (prop === "font") {
    const m = /(?:^|\s)([\d.]+)px(?:\/|\s|$)/.exec(value);
    return m ? Number.parseFloat(m[1]) : null;
  }
  return null;
}

function offenders(): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (EXEMPT[f]) continue;
    for (const r of parseCss(readFileSync(join(SRC, f), "utf8")).rules) {
      for (const d of r.decls) {
        const px = size(d.prop, d.value);
        if (px !== null && px < FLOOR) out.push(`${f}: ${r.selector} { ${d.prop}: ${d.value} }`);
      }
    }
  }
  return out;
}

describe("nothing under 13px", () => {
  it("finds no literal font size under 13px or scale step under 13px (at --type-fit: 1.0833) outside the argued exceptions", () => {
    expect(offenders()).toEqual([]);
  });

  it("keeps no scale step under 12 in tokens.css and enforces the 13px floor on every named design scale token in type-scale.css", () => {
    expect(readFileSync(join(SRC, "theme/tokens.css"), "utf8")).not.toMatch(/--fs-(?:9|10|11)(?:-\d)?:/);
    expect(KIT_TYPE_SCALE).toMatch(/:root\[data-font="manut"\] \{[^}]*--type-fit: 1\.0833;/);
    // Every named design role in type-scale.css (including tag, initial, and code) must be at least 13px.
    const named = [...KIT_TYPE_SCALE.matchAll(/(--fs-[a-z-]+):\s*(?:calc\()?([\d.]+)px/g)].filter(([_, k]) => !/^--fs-\d/.test(k));
    expect(named.length).toBeGreaterThanOrEqual(15);
    for (const [, name, px] of named) {
      expect(Number.parseFloat(px), name).toBeGreaterThanOrEqual(FLOOR);
    }
  });

  it("reads the sizes it is meant to catch", () => {
    expect(size("font-size", "12px")).toBe(12);
    expect(size("font-size", "12.5px")).toBe(12.5);
    expect(size("font-size", "13px")).toBe(13);
    expect(size("font", "600 11px var(--mono)")).toBe(11);
    expect(size("font", "400 12px/1.5 var(--font)")).toBe(12);
    expect(size("font-size", "var(--fs-10)")).toBe(10.8);
    expect(size("font-size", "var(--fs-11-5)")).toBe(12.5);
    expect(size("font-size", "var(--fs-12)")).toBe(13);
    // An `!important` suffix must not hide a small size from the floor.
    expect(size("font-size", "12px !important")).toBe(12);
    expect(size("font-size", "var(--fs-msg)")).toBeNull();
  });

  it("keeps every exception on a stylesheet that exists", () => {
    for (const f of Object.keys(EXEMPT)) expect(files).toContain(f);
  });
});
