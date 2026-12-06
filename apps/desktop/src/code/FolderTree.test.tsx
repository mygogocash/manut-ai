import { Button, type ButtonProps } from "@manut/ui-kit";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FolderTree, MoreRows, type FolderTreeProps } from "./FolderTree";
import type { LaneFiles } from "./fileRead";
import { nextLimit, PAGE_ROWS } from "./fileTree";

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
/** The words of the markup, its tags dropped. It scans and does not replace: dropping a tag with a replace can join the text on either side of
 *  it into a new tag, which code scanning flags, and a scan has no such case. React escapes a "<" in a path, so no word here holds a raw one. */
const text = (html: string) => {
  let out = "";
  let inTag = false;
  for (const ch of html) {
    if (ch === "<") inTag = true;
    else if (ch === ">" && inTag) inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
};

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
  it("counts the rows left from the rows drawn, not from the limit, when the open file's row lies past the limit", () => {
    // README.md is the last of 9 rows and src/App.tsx the sixth: a limit of 3 draws 6, so 3 are left
    expect(text(draw({ limit: 3, selected: "src/App.tsx" }))).toContain("Show more (3 left)");
  });
  it("never draws a path as markup", () => {
    const html = draw({ files: { paths: ['x"><img src=x onerror=1>.ts'], cut: false } });
    expect(html).not.toContain("<img");
    expect(rowsOf(html)).toHaveLength(1);
    expect(text(html)).toContain("x&quot;&gt;&lt;img src=x onerror=1&gt;.ts");
  });
});

describe("Show more", () => {
  /** The button as the page would draw it, and what pressing it asks for. MoreRows has no hooks, so it is called as a plain function, and the
   *  kit's button it returns (item 328) is a plain function too, drawn into its own <button> here as a render draws it. */
  const press = (shown: number, total: number) => {
    const asked: number[] = [];
    const kit = MoreRows({ shown, total, onMore: (limit) => asked.push(limit) }) as ReactElement<ButtonProps> | null;
    const button = kit ? ((Button(kit.props) as ReactElement<{ children: ReactElement[] }>).props.children[0] as ReactElement<{ onClick(): void; "data-testid": string }>) : null;
    button?.props.onClick();
    return { button, asked };
  };
  it("asks for a page more than the rows on the screen", () => {
    const { button, asked } = press(200, 900);
    expect(button?.props["data-testid"]).toBe("lane-files-more");
    expect(asked).toEqual([nextLimit(200)]);
    expect(asked).toEqual([400]);
  });
  it("is drawn only while rows are left", () => {
    expect(press(9, 9)).toEqual({ button: null, asked: [] });
    expect(press(10, 9).button).toBeNull();
    expect(press(8, 9).button).not.toBeNull();
    expect(text(renderToStaticMarkup(createElement(MoreRows, { shown: 8, total: 9, onMore: none })))).toBe("Show more (1 left)");
    expect(renderToStaticMarkup(createElement(MoreRows, { shown: 9, total: 9, onMore: none }))).toBe("");
  });
  it("adds rows on every press even when the open file's row lies past the limit, up to the last row", () => {
    // 900 files in one folder; the open one is the 451st row, past the first page of 200
    const many: LaneFiles = { paths: Array.from({ length: 900 }, (_, i) => `f${String(i).padStart(4, "0")}.ts`), cut: false };
    const selected = "f0450.ts";
    let limit = PAGE_ROWS;
    let drawn = rowsOf(draw({ files: many, open: new Set(), selected, limit })).length;
    expect(drawn).toBe(451);
    const sizes = [drawn];
    while (drawn < 900) {
      const { asked } = press(drawn, 900);
      expect(asked).toHaveLength(1);
      limit = asked[0];
      drawn = rowsOf(draw({ files: many, open: new Set(), selected, limit })).length;
      sizes.push(drawn);
    }
    // each press showed more than the one before it, and the last page stops at the last row
    expect(sizes).toEqual([451, 651, 851, 900]);
    expect(sizes.every((n, i) => i === 0 || n > sizes[i - 1])).toBe(true);
  });
});
