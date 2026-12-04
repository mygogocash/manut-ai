// Nothing under 12px (docs/design-audit.md, "Type"; item 281): 196 declarations of 10 to 11.5px and eleven under 10px
// were left in the stylesheets after Settings was raised in item 85h. This walks every stylesheet under src and fails on
// a font size in px below 12, in `font-size` or in the `font` shorthand. The only exception is a face's initial and its
// forehead mark (`ui/face.css`): they are drawn to fit a tile of 14 to 20px, so they scale with the face, not the scale.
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

/** The px size a declaration sets, if it sets one in px. */
function pxSize(prop: string, value: string): number | null {
  if (prop === "font-size") return /^([\d.]+)px(?:\s*!important)?$/i.exec(value.trim())?.[1] ? Number.parseFloat(value) : null;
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
        const px = pxSize(d.prop, d.value);
        if (px !== null && px < FLOOR) out.push(`${f}: ${r.selector} { ${d.prop}: ${d.value} }`);
      }
    }
  }
  return out;
}

describe("nothing under 12px", () => {
  it("finds no font size under 12px outside the argued exceptions", () => {
    expect(offenders()).toEqual([]);
  });

  it("reads the sizes it is meant to catch", () => {
    expect(pxSize("font-size", "11.5px")).toBe(11.5);
    expect(pxSize("font", "600 11px var(--mono)")).toBe(11);
    expect(pxSize("font", "400 11.5px/1 var(--font)")).toBe(11.5);
    expect(pxSize("font-size", "12px")).toBe(12);
    // An `!important` suffix must not hide a small size from the floor.
    expect(pxSize("font-size", "11px !important")).toBe(11);
    expect(pxSize("font-size", "var(--fs-msg)")).toBeNull();
  });

  it("keeps every exception on a stylesheet that exists", () => {
    for (const f of Object.keys(EXEMPT)) expect(files).toContain(f);
  });
});
