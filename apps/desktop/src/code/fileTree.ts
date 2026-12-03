// A lane's files as a tree of folders (item 255), built from the flat, sorted list the shell sends. Nothing here reads the page or the
// disk: the list in, the folders and the rows out, so the rules (what is open, which mark a folder wears, what a key does) are
// tested without a page. src/code/FolderTree.tsx draws them (its name differs from this file's by more than letter case, which a Mac's disk would not tell
// apart); src/code/fileStore.ts keeps which folders are open.
import { MARK_ORDER, type FileMark, type FileMarked, type LaneFiles } from "./fileRead";

/** The letter beside a marked file: git's own short-status letters, and the one VS Code uses for a conflict, since git's U (unmerged)
 *  would read as untracked beside them. The word for each is `files.mark.<mark>`, which is what a screen reader says. */
export const MARK_LETTER: Readonly<Record<FileMark, string>> = { added: "A", modified: "M", untracked: "U", conflict: "C" };

export interface TreeFile { kind: "file"; path: string; name: string; mark: FileMark | null }
export interface TreeFolder {
  kind: "folder";
  path: string;
  name: string;
  children: TreeNode[];
  /** The strongest mark of any file below, so a shut folder still says something changed inside it. */
  inside: FileMark | null;
}
export type TreeNode = TreeFile | TreeFolder;

const byName = (a: TreeNode, b: TreeNode): number => {
  // Folders first, then each by name without regard to letter case, ties broken by the plain order so the result is the same on
  // every machine (a locale's collation is not).
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};
const stronger = (a: FileMark | null, b: FileMark | null): FileMark | null =>
  a === null ? b : b === null ? a : MARK_ORDER.indexOf(a) <= MARK_ORDER.indexOf(b) ? a : b;

/** The folders of `paths`, the root first (its `path` and `name` are empty), each with its folders before its files. `marks` colours
 *  files, and the strongest mark below a folder is the folder's `inside`. */
export function buildTree(paths: readonly string[], marks?: readonly FileMarked[] | null): TreeFolder {
  const marked = new Map<string, FileMark>((marks ?? []).map((m) => [m.path, m.mark]));
  const root: TreeFolder = { kind: "folder", path: "", name: "", children: [], inside: null };
  const folders = new Map<string, TreeFolder>([["", root]]);
  // The shell's list never names a path twice (fileRead.ts), but a stand-in host's might, and two rows of one path would share a key.
  const seen = new Set<string>();
  for (const path of paths) {
    if (seen.has(path)) continue;
    seen.add(path);
    let at = root;
    let from = 0;
    for (let cut = path.indexOf("/"); cut >= 0; cut = path.indexOf("/", from)) {
      const folder = path.slice(0, cut);
      let next = folders.get(folder);
      if (!next) {
        next = { kind: "folder", path: folder, name: path.slice(from, cut), children: [], inside: null };
        folders.set(folder, next);
        at.children.push(next);
      }
      at = next;
      from = cut + 1;
    }
    at.children.push({ kind: "file", path, name: path.slice(from), mark: marked.get(path) ?? null });
  }
  const finish = (folder: TreeFolder): void => {
    // A listing never has a file and a folder of one path, but a stand-in's might: the folder wins, so no two rows share a path.
    const dirs = new Set(folder.children.filter((c) => c.kind === "folder").map((c) => c.path));
    folder.children = folder.children.filter((c) => c.kind === "folder" || !dirs.has(c.path)).sort(byName);
    for (const child of folder.children) {
      if (child.kind === "folder") finish(child);
      folder.inside = stronger(folder.inside, child.kind === "folder" ? child.inside : child.mark);
    }
  };
  finish(root);
  return root;
}

const trees = new WeakMap<LaneFiles, TreeFolder>();
/** `buildTree` for one answer of the shell, built once: the store (which folders to open first) and the page (what to draw) share it. */
export function treeOf(files: LaneFiles): TreeFolder {
  let tree = trees.get(files);
  if (!tree) {
    tree = buildTree(files.paths, files.marks);
    trees.set(files, tree);
  }
  return tree;
}

/** The folders above `path`, outermost first: `a/b/c.ts` is `a` and `a/b`. */
export function foldersAbove(path: string): string[] {
  const out: string[] = [];
  for (let cut = path.indexOf("/"); cut >= 0; cut = path.indexOf("/", cut + 1)) out.push(path.slice(0, cut));
  return out;
}

/** The folders that hold a marked file, the outer ones first, at most `max` of them: what the tree opens at first so the lane's changes
 *  show without a press, and never so many that it is the flat list of every file again. */
export function changedFolders(root: TreeFolder, max: number): string[] {
  const out: string[] = [];
  let level: TreeFolder[] = [root];
  while (level.length && out.length < max) {
    const next: TreeFolder[] = [];
    for (const folder of level) {
      for (const child of folder.children) {
        if (child.kind === "folder" && child.inside !== null && out.length < max) {
          out.push(child.path);
          next.push(child);
        }
      }
    }
    level = next;
  }
  return out;
}

/** One row of the open tree, in the order it is drawn. `place` and `of` are its number among its siblings and their count (the
 *  tree role's position and set size); `depth` counts from 0. */
export interface TreeRow { node: TreeNode; depth: number; place: number; of: number; expanded: boolean }

/** The rows of the folders in `open`: every folder below the root is a row, and a file or a folder is a row only while all the
 *  folders above it are open. */
export function treeRows(root: TreeFolder, open: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (folder: TreeFolder, depth: number): void => {
    folder.children.forEach((node, i) => {
      const expanded = node.kind === "folder" && open.has(node.path);
      rows.push({ node, depth, place: i + 1, of: folder.children.length, expanded });
      if (node.kind === "folder" && expanded) walk(node, depth + 1);
    });
  };
  walk(root, 0);
  return rows;
}

/** How many rows are drawn at first, and how many more each Show more adds. */
export const PAGE_ROWS = 200;

/** The limit a Show more asks for when `shown` rows are on the screen: a page more than what is there. That is more than the limit when the open
 *  file's row lies past it (FolderTree always draws that row), where a page more than the limit would add nothing to the screen. */
export const nextLimit = (shown: number): number => shown + PAGE_ROWS;

/** How many rows are drawn: `limit`, or as many as it takes to draw the open file's row and the row that has focus. The open file's row is
 *  never left out (where am I), and nor is the focused one: a key that shuts the folder the open file is in takes the open file's row away
 *  and leaves that folder, which has focus, and were the page then to fall back to `limit` the folder could lie past it, vanish, and take
 *  the person's place in the tree with it. A path that is not a row (a file that is gone, a folder shut above it) counts for nothing. */
export function shownRows(rows: readonly TreeRow[], limit: number, selected: string | null, focused: string | null): number {
  const through = (path: string | null): number => (path === null ? 0 : rows.findIndex((r) => r.node.path === path) + 1);
  return Math.max(limit, through(selected), through(focused));
}

/** What a key does on the row at `at`, as the tree role's keyboard has it: Up and Down move to the row above or below, Home and End to the
 *  first and the last, Right opens a shut folder and then goes into it, Left shuts an open folder and then goes up to its parent, and
 *  Enter or Space opens a file or shuts and opens a folder. Anything else is nothing, so the page's own keys are left alone. */
export type TreeMove = { focus: number } | { expand: string } | { collapse: string } | { toggle: string } | { pick: string } | null;
export function treeMove(rows: readonly TreeRow[], at: number, key: string): TreeMove {
  const row = rows[at];
  if (!row) return null;
  const folder = row.node.kind === "folder";
  switch (key) {
    case "ArrowDown":
      return at + 1 < rows.length ? { focus: at + 1 } : null;
    case "ArrowUp":
      return at > 0 ? { focus: at - 1 } : null;
    case "Home":
      return { focus: 0 };
    case "End":
      return { focus: rows.length - 1 };
    case "ArrowRight":
      if (!folder) return null;
      if (!row.expanded) return { expand: row.node.path };
      return rows[at + 1]?.depth === row.depth + 1 ? { focus: at + 1 } : null;
    case "ArrowLeft": {
      if (folder && row.expanded) return { collapse: row.node.path };
      for (let i = at - 1; i >= 0; i--) if (rows[i].depth < row.depth) return { focus: i };
      return null;
    }
    case "Enter":
    case " ":
      return folder ? { toggle: row.node.path } : { pick: row.node.path };
    default:
      return null;
  }
}

/** The page's parts that a key or a click on the tree calls: moving focus to a row, opening or shutting a folder, opening a file. */
export interface TreeActions { focus(path: string): void; toggle(folder: string, open: boolean): void; pick(path: string): void }
/** The parts of a key event that the tree reads, so the tree's keys are tested without a page. */
export interface TreeKey { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; preventDefault(): void }

/** A key pressed on row `at` of `rows` (the rows that are drawn): done through `actions` and kept from the page, or left to the page.
 *  A key with a modifier is the app's or the system's, never the tree's. Returns whether the tree took the key. */
export function pressOnTree(e: TreeKey, rows: readonly TreeRow[], at: number, actions: TreeActions): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  const move = treeMove(rows, at, e.key);
  if (!move) return false;
  e.preventDefault();
  if ("focus" in move) actions.focus(rows[move.focus].node.path);
  else if ("expand" in move) actions.toggle(move.expand, true);
  else if ("collapse" in move) actions.toggle(move.collapse, false);
  else if ("toggle" in move) actions.toggle(move.toggle, !rows[at].expanded);
  else actions.pick(move.pick);
  return true;
}

/** A click on a row: a folder opens or shuts, a file opens. */
export function clickOnTree(row: TreeRow, actions: TreeActions): void {
  if (row.node.kind === "folder") actions.toggle(row.node.path, !row.expanded);
  else actions.pick(row.node.path);
}
