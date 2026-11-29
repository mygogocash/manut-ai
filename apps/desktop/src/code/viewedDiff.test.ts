import { describe, expect, it } from "vitest";
import type { DiffFile } from "../lib/protocol";
import { readLaneFolder } from "./laneFolder";
import { setDiffViewed, viewedDiffs } from "./diffPrefs";
import { diffKey, generatedFile, viewedCount, setViewed } from "./viewedDiff";

const file = (path = "src/a.ts", line = "+one"): DiffFile => ({ path, kind: "update", lines: ["@@ -1 +1 @@", "-old", line], added: 1, removed: 1 });

describe("Viewed names the path and the current diff", () => {
  it("clears when the diff text changes and stays when it does not", () => {
    const a = file();
    const marks = setViewed(new Set(), a, true);
    expect(marks.has(diffKey(file()))).toBe(true);
    expect(marks.has(diffKey(file(a.path, "+two")))).toBe(false);
    expect(marks.has(diffKey(file("src/b.ts")))).toBe(false);
    expect(setViewed(marks, a, false).has(diffKey(a))).toBe(false);
  });

  it("keeps marks in memory for their lane and never marks a different lane", () => {
    const a = file();
    setDiffViewed("viewed-test-lane", a, true);
    expect(viewedDiffs("viewed-test-lane").has(diffKey(file()))).toBe(true);
    expect(viewedDiffs("viewed-other-lane").has(diffKey(a))).toBe(false);
    setDiffViewed("viewed-test-lane", a, false);
    expect(viewedDiffs("viewed-test-lane").size).toBe(0);
  });

  it("counts only the listed versions, including folded files", () => {
    const a = file();
    const b = file("Cargo.lock");
    const marks = setViewed(setViewed(new Set(), a, true), b, true);
    expect(viewedCount([a, b], marks)).toBe(2);
    expect(viewedCount([file(a.path, "+two"), b], marks)).toBe(1);
    expect(viewedCount([], marks)).toBe(0);
  });

  it("clears for an edit past the page's 400 line limit", () => {
    const raw = (last: string) => ({ files: [{ path: "a", diff: ["@@ -0,0 +1,450 @@", ...Array(449).fill("+same"), last].join("\n") }] });
    const a = readLaneFolder(raw("+one"))!.files[0];
    const b = readLaneFolder(raw("+two"))!.files[0];
    expect(a.lines).toEqual(b.lines);
    expect(diffKey(a)).not.toBe(diffKey(b));
  });
});

describe("lock and generated files", () => {
  it("folds every named pattern, including nested files, but leaves ordinary and binary files", () => {
    for (const path of ["pnpm-lock.yaml", "x/package-lock.json", "yarn.lock", "Cargo.lock", "dist/a.min.js", "dist/a.js.map"]) expect(generatedFile(file(path)), path).toBe(true);
    for (const path of ["src/a.js", "map.ts", "my-Cargo.lock", "pnpm-lock.yaml.ts"]) expect(generatedFile(file(path)), path).toBe(false);
    expect(generatedFile({ ...file("photo.png"), note: "binary" })).toBe(false);
  });

  it("uses generated metadata only when it is already carried by the diff", () => {
    const files = readLaneFolder({ files: [{ path: "schema.ts", diff: "+a", "linguist-generated": true }, { path: "normal.ts", diff: "+b", generated: false }] })!.files;
    expect(generatedFile(files[0])).toBe(true);
    expect(generatedFile(files[1])).toBe(false);
  });
});
