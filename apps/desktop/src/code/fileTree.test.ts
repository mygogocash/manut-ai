import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../../test/property-options";
import { MARK_ORDER, type FileMark, type FileMarked } from "./fileRead";
import { buildTree, changedFolders, clickOnTree, foldersAbove, MARK_LETTER, nextLimit, PAGE_ROWS, pressOnTree, shownRows, treeMove, treeOf, treeRows, type TreeFile, type TreeFolder, type TreeNode } from "./fileTree";

/** The tree as lines: a folder ends in a slash, a mark is its letter, and a folder shows the mark of the strongest file inside it. */
const lines = (folder: TreeFolder, pad = ""): string[] => folder.children.flatMap((c) => c.kind === "folder"
  ? [`${pad}${c.name}/${c.inside ? ` [${MARK_LETTER[c.inside]}]` : ""}`, ...lines(c, `${pad}  `)]
  : [`${pad}${c.name}${c.mark ? ` ${MARK_LETTER[c.mark]}` : ""}`]);
const PATHS = ["README.md", "src/main.ts", "src/App.tsx", "src/ui/Button.tsx", "docs/guide.md", "Zed.txt", "a.txt", ".env.example", "src/ui/icons/a.svg"];
const MARKS: FileMarked[] = [{ path: "src/ui/Button.tsx", mark: "added" }, { path: "src/main.ts", mark: "modified" }, { path: "a.txt", mark: "untracked" }];

describe("the tree of a lane's files", () => {
  it("puts folders before files, each by name without regard to letter case, and marks a folder by the strongest mark inside it", () => {
    expect(lines(buildTree(PATHS, MARKS))).toEqual([
      "docs/", "  guide.md",
      "src/ [M]", "  ui/ [A]", "    icons/", "      a.svg", "    Button.tsx A", "  App.tsx", "  main.ts M",
      ".env.example", "a.txt U", "README.md", "Zed.txt",
    ]);
    expect(buildTree(PATHS).inside).toBeNull();
    expect(lines(buildTree(["a/b", "a/c"], [{ path: "a/b", mark: "untracked" }, { path: "a/c", mark: "conflict" }]))).toEqual(["a/ [C]", "  b U", "  c C"]);
  });
  it("gives each folder its path and name, and the root neither", () => {
    const root = buildTree(["a/b/c.ts"]);
    expect([root.path, root.name]).toEqual(["", ""]);
    const a = root.children[0];
    expect(a).toMatchObject({ kind: "folder", path: "a", name: "a" });
    const b = (a as TreeFolder).children[0];
    expect(b).toMatchObject({ kind: "folder", path: "a/b", name: "b" });
    expect((b as TreeFolder).children[0]).toEqual({ kind: "file", path: "a/b/c.ts", name: "c.ts", mark: null });
  });
  it("orders names that differ only in letter case the same way on every machine", () => {
    expect(lines(buildTree(["b", "B", "a", "A"]))).toEqual(["A", "a", "B", "b"]);
    expect(lines(buildTree(["b", "B", "a", "A"].reverse()))).toEqual(["A", "a", "B", "b"]);
  });
  it("keeps the folder when a list names a file and a folder of one path, and one file when it names a path twice, so no two rows share a path", () => {
    expect(lines(buildTree(["a", "a/b"]))).toEqual(["a/", "  b"]);
    expect(lines(buildTree(["a/b", "a"]))).toEqual(["a/", "  b"]);
    expect(lines(buildTree(["b", "a/c", "b", "a/c"]))).toEqual(["a/", "  c", "b"]);
  });
  it("builds one answer of the shell once", () => {
    const files = { paths: PATHS, cut: false, marks: MARKS };
    expect(treeOf(files)).toBe(treeOf(files));
    expect(lines(treeOf(files))).toEqual(lines(buildTree(PATHS, MARKS)));
    expect(treeOf({ paths: PATHS, cut: false })).not.toBe(treeOf(files));
  });
  it("names the folders above a path, outermost first", () => {
    expect(foldersAbove("a/b/c.ts")).toEqual(["a", "a/b"]);
    expect(foldersAbove("c.ts")).toEqual([]);
  });
});

describe("what the tree opens at first", () => {
  it("is the folders that hold a mark, the outer ones first, and no more than the cap", () => {
    const tree = buildTree(PATHS, MARKS);
    expect(changedFolders(tree, 50)).toEqual(["src", "src/ui"]);
    expect(changedFolders(tree, 1)).toEqual(["src"]);
    expect(changedFolders(tree, 0)).toEqual([]);
    expect(changedFolders(buildTree(PATHS), 50)).toEqual([]);
    // a deep change does not take the place of a shallow one when the cap is small
    const deep = buildTree(["a/b/c.ts", "z/d.ts", "m/n/o/p.ts"], [{ path: "a/b/c.ts", mark: "modified" }, { path: "z/d.ts", mark: "modified" }, { path: "m/n/o/p.ts", mark: "added" }]);
    expect(changedFolders(deep, 3)).toEqual(["a", "m", "z"]);
    expect(changedFolders(deep, 4)).toEqual(["a", "m", "z", "a/b"]);
  });
});

describe("the open tree's rows", () => {
  const tree = buildTree(PATHS, MARKS);
  const names = (open: string[]) => treeRows(tree, new Set(open)).map((r) => `${"  ".repeat(r.depth)}${r.node.name}${r.node.kind === "folder" ? (r.expanded ? " -" : " +") : ""}`);
  it("lists a folder's children only while it and every folder above it are open", () => {
    expect(names([])).toEqual(["docs +", "src +", ".env.example", "a.txt", "README.md", "Zed.txt"]);
    expect(names(["src"])).toEqual(["docs +", "src -", "  ui +", "  App.tsx", "  main.ts", ".env.example", "a.txt", "README.md", "Zed.txt"]);
    // a folder opened under one that is shut stays out of sight until the one above it opens
    expect(names(["src/ui"])).toEqual(names([]));
    expect(names(["src", "src/ui", "docs"])).toEqual([
      "docs -", "  guide.md", "src -", "  ui -", "    icons +", "    Button.tsx", "  App.tsx", "  main.ts", ".env.example", "a.txt", "README.md", "Zed.txt"]);
  });
  it("numbers each row among its siblings, as the tree role asks", () => {
    const rows = treeRows(tree, new Set(["src"]));
    const at = (name: string) => rows.find((r) => r.node.name === name)!;
    expect([at("docs").place, at("docs").of]).toEqual([1, 6]);
    expect([at("Zed.txt").place, at("Zed.txt").of]).toEqual([6, 6]);
    expect([at("ui").place, at("ui").of, at("ui").depth]).toEqual([1, 3, 1]);
    expect([at("main.ts").place, at("main.ts").of]).toEqual([3, 3]);
  });
});

describe("how many rows Show more asks for", () => {
  it("is a page more than the rows on the screen", () => {
    expect(PAGE_ROWS).toBe(200);
    expect(nextLimit(200)).toBe(400);
    expect(nextLimit(0)).toBe(PAGE_ROWS);
  });
  it("adds rows even when the open file's row lay past the limit, where a page more than the limit would add none", () => {
    // the open file's row is the 451st, so 451 rows are drawn under a limit of 200 (the row is never left out)
    const shown = 451;
    expect(nextLimit(shown)).toBe(651);
    expect(nextLimit(shown)).toBeGreaterThan(shown);
    expect(200 + PAGE_ROWS).toBeLessThan(shown);
  });
  it("always asks for more than is shown, whatever is shown", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 100_000 }), (shown) => nextLimit(shown) === shown + PAGE_ROWS && nextLimit(shown) > shown), propertyOptions);
  });
});

describe("how many rows are drawn", () => {
  const flat = treeRows(buildTree(Array.from({ length: 300 }, (_, i) => `f${String(i).padStart(3, "0")}.txt`)), new Set());
  it("is the limit, and more only so that the open file's row and the row that has focus are drawn", () => {
    expect(shownRows(flat, 200, null, null)).toBe(200);
    expect(shownRows(flat, 200, "f010.txt", "f020.txt")).toBe(200);
    expect(shownRows(flat, 200, "f250.txt", null)).toBe(251);
    expect(shownRows(flat, 200, null, "f280.txt")).toBe(281);
    expect(shownRows(flat, 200, "f250.txt", "f280.txt")).toBe(281);
    expect(shownRows(flat, 200, "f280.txt", "f250.txt")).toBe(281);
  });
  it("counts a path that is not a row for nothing", () => {
    expect(shownRows(flat, 200, "gone.txt", "gone.txt")).toBe(200);
    expect(shownRows(flat, 3, "f001.txt", null)).toBe(3);
  });
  it("keeps the focused folder when a key shuts the folder the open file is in, so the person's place in the tree does not vanish", () => {
    // 250 shut folders and then `zz`, which holds the open file: `zz` is the 251st row, past the limit of 200
    const paths = [...Array.from({ length: 250 }, (_, i) => `d${String(i).padStart(3, "0")}/a.txt`), "zz/deep.txt"];
    const tree = buildTree(paths);
    const opened = treeRows(tree, new Set(["zz"]));
    expect(opened.findIndex((r) => r.node.path === "zz")).toBe(250);
    // the open file's row is the 252nd, so 252 are drawn, and the left arrow goes to `zz` and then shuts it
    expect(shownRows(opened, 200, "zz/deep.txt", null)).toBe(252);
    const shut = treeRows(tree, new Set());
    expect(shut.some((r) => r.node.path === "zz/deep.txt")).toBe(false);
    // the open file's row is gone, and `limit` alone would leave `zz` past the 200 drawn: focus is what keeps it
    expect(shownRows(shut, 200, "zz/deep.txt", null)).toBe(200);
    expect(shownRows(shut, 200, "zz/deep.txt", "zz")).toBe(251);
  });
});

describe("a key on a row of the tree", () => {
  const rows = treeRows(buildTree(PATHS, MARKS), new Set(["src", "src/ui"]));
  // 0 docs+  1 src-  2 ui-  3 icons+  4 Button.tsx  5 App.tsx  6 main.ts  7 .env.example  8 a.txt  9 README.md  10 Zed.txt
  const to = (at: number, key: string) => treeMove(rows, at, key);
  it("moves with the arrows, Home and End, and stops at the ends", () => {
    expect(to(0, "ArrowDown")).toEqual({ focus: 1 });
    expect(to(10, "ArrowDown")).toBeNull();
    expect(to(5, "ArrowUp")).toEqual({ focus: 4 });
    expect(to(0, "ArrowUp")).toBeNull();
    expect(to(6, "Home")).toEqual({ focus: 0 });
    expect(to(2, "End")).toEqual({ focus: 10 });
  });
  it("opens a shut folder with Right and then goes into it; Right on a file or a folder with nothing drawn below it does nothing", () => {
    expect(to(0, "ArrowRight")).toEqual({ expand: "docs" });
    expect(to(1, "ArrowRight")).toEqual({ focus: 2 });
    expect(to(4, "ArrowRight")).toBeNull();
    const cut = rows.slice(0, 2);
    expect(treeMove(cut, 1, "ArrowRight")).toBeNull();
  });
  it("shuts an open folder with Left and then goes up to the folder above; Left at the top does nothing", () => {
    expect(to(1, "ArrowLeft")).toEqual({ collapse: "src" });
    expect(to(3, "ArrowLeft")).toEqual({ focus: 2 });
    expect(to(4, "ArrowLeft")).toEqual({ focus: 2 });
    expect(to(5, "ArrowLeft")).toEqual({ focus: 1 });
    expect(to(2, "ArrowLeft")).toEqual({ collapse: "src/ui" });
    expect(to(0, "ArrowLeft")).toBeNull();
    expect(to(7, "ArrowLeft")).toBeNull();
  });
  it("opens a file, or opens and shuts a folder, with Enter or Space", () => {
    for (const key of ["Enter", " "]) {
      expect(to(4, key)).toEqual({ pick: "src/ui/Button.tsx" });
      expect(to(0, key)).toEqual({ toggle: "docs" });
      expect(to(1, key)).toEqual({ toggle: "src" });
    }
  });
  it("leaves every other key, and a row that is not there, alone", () => {
    for (const key of ["a", "Tab", "Escape", "PageDown", "F2", "Delete"]) expect(to(4, key), key).toBeNull();
    expect(to(99, "ArrowDown")).toBeNull();
    expect(to(-1, "Enter")).toBeNull();
    expect(treeMove([], 0, "Home")).toBeNull();
  });
});

describe("properties of any list of files", () => {
  const segment = fc.constantFrom("a", "A", "b", "B", "c.ts", "d", "src");
  const path = fc.array(segment, { minLength: 1, maxLength: 4 }).map((s) => s.join("/"));
  // some paths, and marks that name some of them (a mark that names none is the shell's to withhold, and fileRead.ts does)
  const withMarks = fc.array(path, { minLength: 1, maxLength: 25 }).chain((paths) => fc.tuple(fc.constant(paths),
    fc.array(fc.record({ path: fc.constantFrom(...paths), mark: fc.constantFrom<FileMark>(...MARK_ORDER) }), { maxLength: 12 })));
  const folderPaths = (paths: string[]) => new Set(paths.flatMap(foldersAbove));
  const every = (folder: TreeFolder): TreeNode[] => folder.children.flatMap((c) => c.kind === "folder" ? [c, ...every(c)] : [c]);

  it("holds each name once as a file, or as the folder a longer name needs, and every folder above it", () => {
    fc.assert(fc.property(fc.array(path, { maxLength: 25 }), (paths) => {
      const root = buildTree(paths);
      const nodes = every(root);
      const folders = folderPaths(paths);
      expect(nodes.filter((n) => n.kind === "folder").map((n) => n.path).sort()).toEqual([...folders].sort());
      expect(nodes.filter((n) => n.kind === "file").map((n) => n.path).sort()).toEqual([...new Set(paths)].filter((p) => !folders.has(p)).sort());
      expect(new Set(nodes.map((n) => n.path)).size).toBe(nodes.length);
    }), propertyOptions);
  });
  it("draws every node once when every folder is open, each at the depth its path has, and none when a folder above it is shut", () => {
    fc.assert(fc.property(fc.array(path, { maxLength: 25 }), (paths) => {
      const root = buildTree(paths);
      const all = treeRows(root, folderPaths(paths));
      expect(all.map((r) => r.node.path).sort()).toEqual(every(root).map((n) => n.path).sort());
      for (const r of all) {
        expect(r.depth).toBe(r.node.path.split("/").length - 1);
        expect(r.place).toBeGreaterThanOrEqual(1);
        expect(r.place).toBeLessThanOrEqual(r.of);
      }
      const shut = treeRows(root, new Set());
      expect(shut.every((r) => r.depth === 0)).toBe(true);
      expect(shut.length).toBe(root.children.length);
    }), propertyOptions);
  });
  it("sorts each folder's children: folders first, then by lower-case name", () => {
    fc.assert(fc.property(fc.array(path, { maxLength: 25 }), (paths) => {
      const root = buildTree(paths);
      for (const folder of [root, ...every(root).filter((n): n is TreeFolder => n.kind === "folder")]) {
        const keys = folder.children.map((c) => `${c.kind === "folder" ? 0 : 1}${c.name.toLowerCase()}`);
        expect(keys).toEqual([...keys].sort());
      }
    }), propertyOptions);
  });
  it("marks each file as it was given, and a folder by the strongest mark of the files below it", () => {
    fc.assert(fc.property(withMarks, ([paths, marks]) => {
      const root = buildTree(paths, marks);
      // a path given twice keeps the last mark, as the Map the tree reads them into does; the shell never gives one twice
      const given = new Map(marks.map((m) => [m.path, m.mark] as const));
      const nodes = every(root);
      const files = nodes.filter((n): n is TreeFile => n.kind === "file");
      for (const f of files) expect(f.mark).toBe(given.get(f.path) ?? null);
      for (const folder of [root, ...nodes.filter((n): n is TreeFolder => n.kind === "folder")]) {
        const below = files.filter((f) => folder.path === "" || f.path.startsWith(`${folder.path}/`)).flatMap((f) => f.mark ? [f.mark] : []);
        expect(folder.inside).toBe(MARK_ORDER.find((m) => below.includes(m)) ?? null);
      }
    }), propertyOptions);
  });
});

describe("the tree's keys and clicks reaching the page", () => {
  const rows = treeRows(buildTree(PATHS, MARKS), new Set(["src", "src/ui"]));
  // the same rows as above: 0 docs+  1 src-  2 ui-  3 icons+  4 Button.tsx
  const spy = () => {
    const calls: string[] = [];
    const actions = { focus: (p: string) => { calls.push(`focus ${p}`); }, toggle: (p: string, open: boolean) => { calls.push(`${open ? "open" : "shut"} ${p}`); }, pick: (p: string) => { calls.push(`pick ${p}`); } };
    return { calls, actions };
  };
  const press = (at: number, key: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => {
    const { calls, actions } = spy();
    let prevented = 0;
    const took = pressOnTree({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods, preventDefault: () => { prevented++; } }, rows, at, actions);
    return { took, prevented, calls };
  };
  it("does what the key means and keeps the key from the page", () => {
    expect(press(0, "ArrowRight")).toEqual({ took: true, prevented: 1, calls: ["open docs"] });
    expect(press(1, "ArrowLeft")).toEqual({ took: true, prevented: 1, calls: ["shut src"] });
    // Enter and Space on a folder turn it the other way from the way it stands
    expect(press(1, "Enter")).toEqual({ took: true, prevented: 1, calls: ["shut src"] });
    expect(press(0, " ")).toEqual({ took: true, prevented: 1, calls: ["open docs"] });
    expect(press(4, "Enter")).toEqual({ took: true, prevented: 1, calls: ["pick src/ui/Button.tsx"] });
    expect(press(4, "ArrowUp")).toEqual({ took: true, prevented: 1, calls: ["focus src/ui/icons"] });
    expect(press(4, "Home")).toEqual({ took: true, prevented: 1, calls: ["focus docs"] });
  });
  it("leaves a key it has no use for, and any key with a modifier, to the page", () => {
    for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) expect(press(4, "Enter", mods), JSON.stringify(mods)).toEqual({ took: false, prevented: 0, calls: [] });
    for (const key of ["Tab", "a", "Escape"]) expect(press(4, key), key).toEqual({ took: false, prevented: 0, calls: [] });
    // a key that does nothing on this row (Left on a top folder that is shut) is not kept from the page either
    expect(press(0, "ArrowLeft")).toEqual({ took: false, prevented: 0, calls: [] });
  });
  it("opens or shuts a folder, or opens a file, on a click", () => {
    const click = (at: number) => { const { calls, actions } = spy(); clickOnTree(rows[at], actions); return calls; };
    expect(click(0)).toEqual(["open docs"]);
    expect(click(1)).toEqual(["shut src"]);
    expect(click(4)).toEqual(["pick src/ui/Button.tsx"]);
  });
});
