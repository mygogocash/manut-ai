import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FolderTree, type FolderTreeProps } from "./FolderTree";
import type { LaneFiles } from "./fileRead";

const files: LaneFiles = {
  paths: ["README.md", "src/main.ts", "src/App.tsx", "src/ui/Button.tsx", "docs/guide.md", "a.txt", "src/ui/icons/a.svg"],
  cut: false,
  marks: [{ path: "src/ui/Button.tsx", mark: "added" }, { path: "src/main.ts", mark: "modified" }, { path: "a.txt", mark: "untracked" }, { path: "docs/guide.md", mark: "conflict" }],
};
const none = () => undefined;
const draw = (over: Partial<FolderTreeProps> = {}) => renderToStaticMarkup(createElement(FolderTree, { files, open: new Set(["src", "src/ui"]), selected: null, limit: 200, onToggle: none, onPick: none, onMore: none, ...over }));
/** The rows of the markup: each row's own attributes and its inside. A row holds no other div, so the first closing one ends it. */
const rowsOf = (html: string) => [...html.matchAll(/<div role="treeitem"([^>]*)>(.*?)<\/div>/g)].map((m) => ({
  attrs: m[1], html: m[2],
  attr: (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(m[1])?.[1] ?? null,
}));
const byPath = (html: string, path: string) => rowsOf(html).find((r) => r.attr("data-path") === path)!;
const text = (html: string) => html.replace(/<[^>]*>/g, "");

describe("the lane's files drawn as a tree", () => {
  it("is a tree of rows, each saying its level, its place among its siblings and whether it is open", () => {
    const html = draw();
    expect(html).toContain('role="tree"');
    expect(html).toContain('aria-label="Files"');
    expect(html).toContain('data-testid="lane-files-list"');
    const rows = rowsOf(html);
    expect(rows.map((r) => r.attr("data-path"))).toEqual(["docs", "src", "src/ui", "src/ui/icons", "src/ui/Button.tsx", "src/App.tsx", "src/main.ts", "a.txt", "README.md"]);
    expect(rows.map((r) => r.attr("aria-level"))).toEqual(["1", "1", "2", "3", "3", "2", "2", "1", "1"]);
    const src = byPath(html, "src");
    expect([src.attr("aria-posinset"), src.attr("aria-setsize"), src.attr("data-kind")]).toEqual(["2", "4", "folder"]);
    // only a folder says whether it is open, and only a file says whether it is the one shown
    expect(rows.map((r) => r.attr("aria-expanded"))).toEqual(["false", "true", "true", "false", null, null, null, null, null]);
    expect(rows.map((r) => r.attr("aria-selected"))).toEqual([null, null, null, null, "false", "false", "false", "false", "false"]);
    expect(byPath(draw({ selected: "src/App.tsx" }), "src/App.tsx").attr("aria-selected")).toBe("true");
  });
  it("puts exactly one row in the tab order: the open file's when there is one, else the first", () => {
    for (const [selected, stop] of [[null, "docs"], ["src/App.tsx", "src/App.tsx"], ["gone.ts", "docs"]] as const) {
      const html = draw({ selected });
      const stops = rowsOf(html).filter((r) => r.attr("tabindex") === "0").map((r) => r.attr("data-path"));
      expect(stops, String(selected)).toEqual([stop]);
      expect(rowsOf(html).filter((r) => r.attr("tabindex") === "-1")).toHaveLength(rowsOf(html).length - 1);
    }
  });
  it("shows a mark beside each marked file, as a letter for the eye and a word for a screen reader", () => {
    const html = draw();
    for (const [path, letter, word, mark] of [["src/ui/Button.tsx", "A", "Added", "added"], ["src/main.ts", "M", "Modified", "modified"], ["a.txt", "U", "Untracked", "untracked"]] as const) {
      const row = byPath(html, path);
      expect(row.attr("data-mark"), path).toBe(mark);
      expect(row.html).toContain(`<span class="ft-mark" data-mark="${mark}" aria-hidden="true" title="${word}">${letter}</span>`);
      expect(row.html).toContain(`<span class="vh">${word}</span>`);
    }
    // a file with no mark says nothing, and the letters are never the only word: the hidden word is what the row's name reads
    expect(byPath(html, "src/App.tsx").html).not.toContain("ft-mark");
    expect(text(byPath(html, "src/main.ts").html)).toBe("main.tsM Modified");
  });
  it("marks a shut folder by the strongest mark inside it, and an open folder not at all", () => {
    const shut = draw({ open: new Set() });
    expect(byPath(shut, "src").html).toContain('class="ft-dot" data-mark="modified"');
    expect(byPath(shut, "src").html).toContain("Has changes inside");
    // the conflict in docs outranks everything, and a folder with no change inside says nothing
    expect(byPath(shut, "docs").html).toContain('data-mark="conflict"');
    const open = draw();
    expect(byPath(open, "src").html).not.toContain("ft-dot");
    expect(byPath(open, "src").attr("data-mark")).toBeNull();
    expect(byPath(open, "src/ui/icons").html).not.toContain("ft-dot");
    expect(draw({ open: new Set(), files: { paths: files.paths, cut: false } })).not.toContain("ft-dot");
  });
  it("draws a list git gave no marks for, and a list that has none, the same way: with none", () => {
    for (const marks of [null, undefined]) {
      const html = draw({ files: { paths: files.paths, cut: false, marks } });
      expect(html).not.toContain("ft-mark");
      expect(rowsOf(html)).toHaveLength(9);
    }
  });
  it("draws at most the limit's rows, offers the rest, and always draws the row of the file that is open", () => {
    const html = draw({ limit: 3 });
    expect(rowsOf(html)).toHaveLength(3);
    expect(html).toContain('data-testid="lane-files-more"');
    expect(text(html)).toContain("Show more (6 left)");
    const last = draw({ limit: 3, selected: "README.md" });
    expect(rowsOf(last)).toHaveLength(9);
    expect(last).not.toContain("lane-files-more");
    expect(draw()).not.toContain("lane-files-more");
  });
  it("never draws a path as markup", () => {
    const html = draw({ files: { paths: ['x"><img src=x onerror=1>.ts'], cut: false } });
    expect(html).not.toContain("<img");
    expect(rowsOf(html)).toHaveLength(1);
    expect(text(html)).toContain("x&quot;&gt;&lt;img src=x onerror=1&gt;.ts");
  });
});
