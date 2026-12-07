// The second window's manual checks are one Markdown table per section. A bare pipe inside a code span still splits a
// cell (CodeRabbit on #428), which silently drops the rest of a check, so every row must have the header's cell count.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const doc = readFileSync(new URL("../../../../docs/second-window-checks.md", import.meta.url), "utf8");

const cells = (row: string): number => row.replace(/\\\|/g, "").split("|").length - 2;

describe("docs/second-window-checks.md tables", () => {
  it("has the same number of cells in every row as its header", () => {
    let want = 0;
    const bad: string[] = [];
    for (const line of doc.split("\n")) {
      if (!line.startsWith("|")) {
        want = 0;
        continue;
      }
      if (want === 0) want = cells(line);
      else if (cells(line) !== want) bad.push(line.slice(0, 40));
    }
    expect(bad).toEqual([]);
  });
});
