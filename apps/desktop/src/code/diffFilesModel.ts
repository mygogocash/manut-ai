// The Diff's file column (item 367, `flows/code.md` "Read the diff"): the files the Diff's scope lists, one row each, with the letter git
// writes beside a changed file (M, A or D) and the keys of a tree that move between them. Nothing here draws or reads the page: the
// entries in, the groups and rows out, so what each key does is tested without one. src/code/DiffFiles.tsx draws them.
//
// The rows are the entries the scope already lists (`entriesOf`, paneReview.ts), so they have the limits the lists have: the shell reads
// at most 100 files and counts the rest in `moreFiles` (src-tauri/src/lane_diff.rs `MAX_FILES`, pull_review.rs `FILES_MAX`), and the
// chat's own events list each file once (changes.ts). The lines of every one of those files are drawn beside the column, so its rows
// are the lightest part of the page.
import type { Key } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import { pressOnTree, type TreeKey, type TreeRow } from "./fileTree";
import type { Entry, Section } from "./paneReview";

/** The letter beside a file and the key of the word a screen reader says for it. The letters are git's own short-status ones, kept as
 *  they are in every language, as the Files tree keeps its own (fileTree.ts `MARK_LETTER`): a file that was made is A, one that was
 *  taken away is D, and any other change, a rename too, is M. The words are `diff.mark.<kind>`; the letter is for the eye alone, and
 *  its colour is only a second way to tell. */
export const FILE_MARK: Readonly<Record<DiffFile["kind"], { letter: string; word: Key }>> = {
  update: { letter: "M", word: "diff.mark.update" },
  add: { letter: "A", word: "diff.mark.add" },
  delete: { letter: "D", word: "diff.mark.delete" },
};

/** A file's name and the folder it is in (with its closing slash, empty at the top), so the column can draw the name first and give the
 *  folder less room. */
export function splitPath(path: string): { name: string; dir: string } {
  const cut = path.lastIndexOf("/") + 1;
  return { name: path.slice(cut), dir: path.slice(0, cut) };
}

/** One file's row: its entry, where it is among all the rows (`at`, from 0) and among the rows of its own group (`place` from 1, and how
 *  many the group has, for the tree role's position and set size). */
export interface FileRow {
  entry: Entry;
  at: number;
  place: number;
  of: number;
}

/** The rows of one section. A section with no heading of its own is the whole list or the work not committed yet, which the scope
 *  switch already names; a commit's section is headed by the commit. */
export interface FileGroup {
  section: Section;
  rows: FileRow[];
}

/** The groups of `entries`, which `entriesOf` gives section by section: the files that follow one another in one section are one group,
 *  in the order the list draws them. A section with no file has no group. */
export function groupsOf(entries: readonly Entry[]): FileGroup[] {
  const groups: FileGroup[] = [];
  entries.forEach((entry, at) => {
    let group = groups[groups.length - 1];
    if (!group || group.section.id !== entry.section.id) {
      group = { section: entry.section, rows: [] };
      groups.push(group);
    }
    group.rows.push({ entry, at, place: 0, of: 0 });
  });
  for (const group of groups) {
    group.rows.forEach((row, i) => {
      row.place = i + 1;
      row.of = group.rows.length;
    });
  }
  return groups;
}

/** What a key does on the column: the page's own parts that a move of focus and a choice call, by the entry's key. */
export interface FileActions {
  focus(key: string): void;
  pick(key: string): void;
}

/** The column's keys are the Files tree's (fileTree.ts `pressOnTree`), over a list that has no folders: Up and Down move to the file
 *  above or below (the next group's first file after the last of one), Home and End to the first and the last, and Enter or Space
 *  chooses the file, which shows its changes. A key with a modifier is the app's or the system's, and any other key is left to the page.
 *  Returns whether the column took the key. */
export function pressOnFiles(e: TreeKey, entries: readonly Entry[], at: number, actions: FileActions): boolean {
  const rows: TreeRow[] = entries.map((entry, i) => ({
    node: { kind: "file", path: entry.key, name: splitPath(entry.file.path).name, mark: null },
    depth: 0,
    place: i + 1,
    of: entries.length,
    expanded: false,
  }));
  return pressOnTree(e, rows, at, { focus: actions.focus, pick: actions.pick, toggle: () => undefined });
}

/** Where a column scrolled to `viewTop` and `viewHeight` tall must scroll for the row at `rowTop`, `rowHeight` tall to be in it: where
 *  it is already when the row is in view, else the least that brings it in (the row's top when it is taller than the column). */
export function scrollToShow(viewTop: number, viewHeight: number, rowTop: number, rowHeight: number): number {
  if (viewHeight <= 0) return viewTop;
  if (rowTop < viewTop) return rowTop;
  if (rowTop + rowHeight > viewTop + viewHeight) return Math.min(rowTop, rowTop + rowHeight - viewHeight);
  return viewTop;
}
