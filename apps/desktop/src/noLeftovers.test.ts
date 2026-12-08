// No editor or merge leftovers in the app's source. `src/pages/HomeBox.tsx.bak`, an older copy of the Home box, was committed by
// mistake with item 324 and shipped in the tree until 8 Dec 2026: nothing read it, but a search for the box found two of them, and
// the older one no longer said what the box does. A leftover of this kind is never meant to be kept, so the test fails on any.
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname);
/** Names an editor, a merge tool or `patch` leaves behind: a backup, a merge's sides and rejects, and an editor's swap file. */
const LEFTOVER = /(\.(bak|orig|rej|swp)|~)$/;

/** Every file under `dir`, as paths relative to `src`. */
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [relative(SRC, join(dir, e.name))]));
}

describe("the app's source", () => {
  it("names each kind of leftover the test looks for", () => {
    for (const name of ["HomeBox.tsx.bak", "a.ts.orig", "a.ts.rej", ".a.ts.swp", "a.ts~"]) expect(name).toMatch(LEFTOVER);
    for (const name of ["HomeBox.tsx", "backup.ts", "origin.ts", "a.swp.ts"]) expect(name).not.toMatch(LEFTOVER);
  });

  it("holds no editor or merge leftovers", () => {
    const all = files(SRC);
    // the walk reached the source: a wrong folder would pass with nothing in it
    expect(all).toContain("main.tsx");
    expect(all.filter((f) => LEFTOVER.test(f))).toEqual([]);
  });
});
