// Nothing under 12px (docs/design-audit.md, "Type"; item 281). typeScale.test.ts holds every size to the scale; this holds the
// scale's own floor: no literal px size under 12 and no `var(--fs-N)` step under 12 in any stylesheet. The only exception is a
// face's initial and its forehead mark (`ui/face.css`): they are drawn to fit a tile of 14 to 20px, so they scale with the face.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCss } from "./cssRules";

const SRC = join(__dirname, "..");
const FLOOR = 12;
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => f.endsWith(".css"))
  .map((f) => f.split("\\").join("/"))
  .sort();

/** The argued exceptions: a stylesheet whose small sizes are tied to a drawn tile, and why. */
const EXEMPT: Record<string, string> = {
  "ui/face.css": "the initial and the mark are sized to fit the face's tile, which is 14 to 20px at its smallest",
};

/** The size in px a font-size or font declaration sets, as a literal or as a `--fs-N` step of the scale; null if neither. */
function size(prop: string, value: string): number | null {
  const step = /var\(--fs-(\d+)(?:-(\d))?\)/.exec(value);
  if ((prop === "font-size" || prop === "font") && step) return Number.parseFloat(step[2] ? `${step[1]}.${step[2]}` : step[1]!);
  if (prop === "font-size") return /^([\d.]+)px(?:\s*!important)?$/i.test(value.trim()) ? Number.parseFloat(value) : null;
  if (prop === "font") {
    const m = /(?:^|\s)([\d.]+)px(?:\/|\s|$)/.exec(value);
    return m ? Number.parseFloat(m[1]!) : null;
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

describe("nothing under 12px", () => {
  it("finds no font size or scale step under 12 outside the argued exceptions", () => {
    expect(offenders()).toEqual([]);
  });

  it("keeps no scale step under 12 in tokens.css", () => {
    expect(readFileSync(join(SRC, "theme/tokens.css"), "utf8")).not.toMatch(/--fs-(?:9|10|11)(?:-\d)?:/);
  });

  it("reads the sizes it is meant to catch", () => {
    expect(size("font-size", "11.5px")).toBe(11.5);
    expect(size("font", "600 11px var(--mono)")).toBe(11);
    expect(size("font", "400 11.5px/1 var(--font)")).toBe(11.5);
    expect(size("font-size", "var(--fs-10)")).toBe(10);
    expect(size("font-size", "var(--fs-11-5)")).toBe(11.5);
    expect(size("font-size", "var(--fs-12)")).toBe(12);
    // An `!important` suffix must not hide a small size from the floor.
    expect(size("font-size", "11px !important")).toBe(11);
    expect(size("font-size", "var(--fs-msg)")).toBeNull();
  });

  it("keeps every exception on a stylesheet that exists", () => {
    for (const f of Object.keys(EXEMPT)) expect(files).toContain(f);
  });
});
