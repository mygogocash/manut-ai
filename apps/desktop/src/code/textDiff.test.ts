import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { rowsOf } from "../chat/activity/diffLayout";
import { diffText, MAX_EDITS, MAX_ROWS } from "./textDiff";

const linesOf = (text: string): string[] => text === "" ? [] : (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
const numbered = (n: number, make: (i: number) => string = (i) => String(i)): string => Array.from({ length: n }, (_, i) => `${make(i + 1)}\n`).join("");
const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@$/;

/** Applies the unified layout to `before` the way `patch` would, checking each line it keeps or removes is the line that is there. */
function apply(before: string, layout: readonly string[]): string[] {
  const a = linesOf(before);
  const out: string[] = [];
  let at = 0;
  for (const l of layout) {
    const h = HEADER.exec(l);
    if (h) {
      const count = h[2] === undefined ? 1 : Number(h[2]);
      const start = count === 0 ? Number(h[1]) : Number(h[1]) - 1;
      expect(start, l).toBeGreaterThanOrEqual(at);
      while (at < start) out.push(a[at++]);
      continue;
    }
    const body = l.slice(1);
    if (l[0] === " ") { expect(a[at], l).toBe(body); out.push(body); at++; }
    else if (l[0] === "-") { expect(a[at], l).toBe(body); at++; }
    else if (l[0] === "+") out.push(body);
    else throw new Error(`not a line of the layout: ${l}`);
  }
  while (at < a.length) out.push(a[at++]);
  return out;
}
/** The length of the longest common run of lines, by the plain table: the answer the shortest edit is checked against. */
function lcs(a: readonly string[], b: readonly string[]): number {
  let prev = Array.from({ length: b.length + 1 }, () => 0);
  for (let i = 1; i <= a.length; i++) {
    const row = Array.from({ length: b.length + 1 }, () => 0);
    for (let j = 1; j <= b.length; j++) row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    prev = row;
  }
  return prev[b.length];
}

describe("the lines a draft changes", () => {
  it("shows one change with three lines of context either side, headed as git heads it", () => {
    const before = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n";
    const after = "a\nb\nc\nd\nE\nf\ng\nh\ni\nj\n";
    expect(diffText(before, after)).toEqual({ lines: ["@@ -2,7 +2,7 @@", " b", " c", " d", "-e", "+E", " f", " g", " h"], added: 1, removed: 1, more: 0, ends: "same" });
  });
  it("makes one hunk of changes whose context meets and a hunk for each change that is further away", () => {
    const base = numbered(20);
    const edit = (...at: number[]) => numbered(20, (i) => at.includes(i) ? `edited ${i}` : String(i));
    const headers = (after: string) => diffText(base, after).lines.filter((l) => l.startsWith("@@"));
    expect(headers(edit(5, 10))).toHaveLength(1);
    // six lines between two changes are all context for one or the other, so the hunks touch and are one; seven leave a line out
    expect(headers(edit(5, 12))).toHaveLength(1);
    expect(headers(edit(5, 13))).toHaveLength(2);
    expect(headers(edit(2, 19))).toHaveLength(2);
  });
  it("numbers a hunk by the lines it holds, and says nothing of a count of one, as git does", () => {
    expect(diffText("", "a\nb\n").lines).toEqual(["@@ -0,0 +1,2 @@", "+a", "+b"]);
    expect(diffText("a\nb\n", "").lines).toEqual(["@@ -1,2 +0,0 @@", "-a", "-b"]);
    expect(diffText("a\n", "b\n").lines).toEqual(["@@ -1 +1 @@", "-a", "+b"]);
    expect(diffText("a\nb\n", "a\nb\nc\n").lines).toEqual(["@@ -1,2 +1,3 @@", " a", " b", "+c"]);
  });
  it("is empty for texts that are alike, whatever the line breaks that end them", () => {
    for (const text of ["", "a", "a\n", "a\n\nb\n", "\n"]) expect(diffText(text, text)).toEqual({ lines: [], added: 0, removed: 0, more: 0, ends: "same" });
  });
  it("tells a line break added to or taken from the end of the file apart from a changed line, which DiffView could not draw", () => {
    expect(diffText("a", "a\n")).toEqual({ lines: [], added: 0, removed: 0, more: 0, ends: "added" });
    expect(diffText("a\n", "a")).toEqual({ lines: [], added: 0, removed: 0, more: 0, ends: "removed" });
    expect(diffText("a\nb", "a\nc\n")).toMatchObject({ lines: ["@@ -1,2 +1,2 @@", " a", "-b", "+c"], ends: "added" });
    // an empty file has no last line to end, so nothing is added to it but its lines
    expect(diffText("", "a").ends).toBe("same");
    expect(diffText("a", "").ends).toBe("same");
    // git's own "\ No newline" line is never made: DiffView reads it as a line of context
    for (const [x, y] of [["a", "a\n"], ["a\nb", "a\nc\n"], ["a\n", "a"]]) expect(diffText(x, y).lines.some((l) => l.startsWith("\\"))).toBe(false);
  });
  it("keeps a line break inside a Windows file as part of the line, so a file that changes its breaks shows every line changed", () => {
    expect(diffText("a\r\nb\r\n", "a\r\nb\r\n").lines).toEqual([]);
    expect(diffText("a\r\nb\r\n", "a\nb\n")).toMatchObject({ added: 2, removed: 2 });
  });
  it("reads as the numbered layout the Diff beside a lane draws: the numbers of git's own headers", () => {
    const rows = rowsOf(diffText("a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n", "a\nb\nc\nd\nE\nf\ng\nh\ni\nj\n").lines).filter((r) => r.kind !== "hunk");
    expect(rows.map((r) => `${r.kind} ${r.old ?? "-"} ${r.new ?? "-"} ${r.text}`)).toEqual([
      "ctx 2 2 b", "ctx 3 3 c", "ctx 4 4 d", "del 5 - e", "add - 5 E", "ctx 6 6 f", "ctx 7 7 g", "ctx 8 8 h"]);
  });
  it("finds the shortest change in a long file with scattered edits, and applies back to the new text", () => {
    const a = Array.from({ length: 1200 }, (_, i) => `line ${i % 97} of ${i}`);
    const b = a.filter((_, i) => i % 13 !== 5).map((l, i) => i % 29 === 0 ? `${l} changed` : l);
    const before = `${a.join("\n")}\n`;
    const after = `${b.join("\n")}\n`;
    const diff = diffText(before, after);
    expect(diff.added + diff.removed).toBe(a.length + b.length - 2 * lcs(a, b));
    expect(apply(before, diff.lines)).toEqual(b);
  });
  it("shows a part that differs past the search's limit as removed whole and added whole, which is still true to both texts", () => {
    const before = `head\n${numbered(600, (i) => `old ${i}`)}tail\n`;
    const after = `head\n${numbered(600, (i) => `new ${i}`)}tail\n`;
    expect(600 + 600).toBeGreaterThan(MAX_EDITS);
    const diff = diffText(before, after);
    expect(diff).toMatchObject({ added: 600, removed: 600, more: 0 });
    expect(apply(before, diff.lines)).toEqual(linesOf(after));
  });
  it("hands the page at most MAX_ROWS lines and counts the rest, so a file rewritten whole is not thousands of rows", () => {
    const diff = diffText(numbered(5000, (i) => `old ${i}`), numbered(5000, (i) => `new ${i}`));
    expect(diff.lines).toHaveLength(MAX_ROWS);
    expect([diff.added, diff.removed]).toEqual([5000, 5000]);
    // one header and a line for each of the 10,000 changes, less what is shown
    expect(diff.more).toBe(1 + 10_000 - MAX_ROWS);
  });
});

describe("properties of any two texts", () => {
  const line = fc.constantFrom("a", "b", "c", "d", "", "x y", "}");
  const text = fc.tuple(fc.array(line, { maxLength: 30 }), fc.boolean()).map(([ls, end]) => ls.join("\n") + (end && ls.length ? "\n" : ""));

  it("applies back to the new text, line for line", () => {
    fc.assert(fc.property(text, text, (before, after) => {
      expect(apply(before, diffText(before, after).lines)).toEqual(linesOf(after));
    }), propertyOptions);
  });
  it("is the shortest change there is: its changed lines are the lines the two texts do not share", () => {
    fc.assert(fc.property(text, text, (before, after) => {
      const [a, b] = [linesOf(before), linesOf(after)];
      const diff = diffText(before, after);
      expect(diff.added + diff.removed).toBe(a.length + b.length - 2 * lcs(a, b));
      expect(diff.lines.filter((l) => l[0] === "+")).toHaveLength(diff.added);
      expect(diff.lines.filter((l) => l[0] === "-")).toHaveLength(diff.removed);
    }), propertyOptions);
  });
  it("heads each hunk with the counts of the lines it holds", () => {
    fc.assert(fc.property(text, text, (before, after) => {
      const hunks: { old: number; now: number; header: RegExpExecArray }[] = [];
      for (const l of diffText(before, after).lines) {
        const h = HEADER.exec(l);
        if (h) hunks.push({ old: 0, now: 0, header: h });
        else if (l[0] !== "+") hunks[hunks.length - 1].old++;
        if (!h && l[0] !== "-") hunks[hunks.length - 1].now++;
      }
      for (const h of hunks) {
        expect(h.header[2] === undefined ? 1 : Number(h.header[2])).toBe(h.old);
        expect(h.header[4] === undefined ? 1 : Number(h.header[4])).toBe(h.now);
      }
    }), propertyOptions);
  });
  it("has nothing to show for a text against itself, and is only the line break at the end when the lines are the same", () => {
    fc.assert(fc.property(text, text, (before, after) => {
      expect(diffText(before, before)).toEqual({ lines: [], added: 0, removed: 0, more: 0, ends: "same" });
      const diff = diffText(before, after);
      const alike = JSON.stringify(linesOf(before)) === JSON.stringify(linesOf(after));
      if (alike) expect(diff.lines).toEqual([]);
      if (diff.ends !== "same") expect(before !== "" && after !== "" && before.endsWith("\n") !== after.endsWith("\n")).toBe(true);
    }), propertyOptions);
  });
});
