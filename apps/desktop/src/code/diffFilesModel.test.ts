// Pure rules for the Diff's file column (src/code/diffFilesModel.ts, item 367): M/A/D marks, splitting a path into file and folder,
// grouping entries by section, keyboard navigation over the flat list, and scrolling the selected row into view.
import { describe, expect, it, vi } from "vitest";
import type { DiffFile } from "../lib/protocol";
import { entriesOf, type Section } from "./paneReview";
import { FILE_MARK, groupsOf, pressOnFiles, scrollToShow, splitPath, type FileActions } from "./diffFilesModel";

const file = (path: string, kind: DiffFile["kind"] = "update"): DiffFile => ({ path, kind, lines: ["@@ -1 +1 @@", "+x"], added: 1, removed: 0 });
const sec = (id: string, files: DiffFile[], commit?: Section["commit"]): Section => ({ id, files, moreFiles: 0, ...(commit ? { commit } : {}) });
const key = (k: string, over: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => {
  const preventDefault = vi.fn();
  return { key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over, preventDefault };
};

describe("FILE_MARK", () => {
  it("maps update, add and delete to git's M, A and D letters and their spoken dictionary keys", () => {
    expect(FILE_MARK).toEqual({
      update: { letter: "M", word: "diff.mark.update" },
      add: { letter: "A", word: "diff.mark.add" },
      delete: { letter: "D", word: "diff.mark.delete" },
    });
  });
});

describe("splitPath", () => {
  it("separates the file name from its folder, keeping the trailing slash on the folder", () => {
    expect(splitPath("src/code/PaneDiff.tsx")).toEqual({ name: "PaneDiff.tsx", dir: "src/code/" });
    expect(splitPath("a/b.ts")).toEqual({ name: "b.ts", dir: "a/" });
  });

  it("leaves the folder empty for a file at the root and handles empty or trailing-slash paths without throwing", () => {
    expect(splitPath("README.md")).toEqual({ name: "README.md", dir: "" });
    expect(splitPath("")).toEqual({ name: "", dir: "" });
    expect(splitPath("src/")).toEqual({ name: "", dir: "src/" });
  });
});

describe("groupsOf", () => {
  it("groups adjacent entries by section, numbering each row's global index and its 1-based place in its group", () => {
    const c1 = sec("3f2a1b", [file("src/a.ts", "update"), file("src/b.ts", "add")], { id: "3f2a1b", subject: "First", unread: false });
    const empty = sec("empty1", [], { id: "empty1", subject: "Empty", unread: false });
    const c2 = sec("9c8d7e", [file("src/a.ts", "delete")], { id: "9c8d7e", subject: "Second", unread: false });
    const groups = groupsOf(entriesOf([c1, empty, c2]));
    // empty sections produce no group
    expect(groups.map((g) => g.section.id)).toEqual(["3f2a1b", "9c8d7e"]);
    expect(groups[0].rows.map((r) => [r.entry.file.path, r.at, r.place, r.of])).toEqual([
      ["src/a.ts", 0, 1, 2],
      ["src/b.ts", 1, 2, 2],
    ]);
    expect(groups[1].rows.map((r) => [r.entry.file.path, r.at, r.place, r.of])).toEqual([["src/a.ts", 2, 1, 1]]);
  });

  it("returns no groups when there are no entries", () => {
    expect(groupsOf([])).toEqual([]);
  });
});

describe("pressOnFiles", () => {
  const entries = entriesOf([
    sec("c1", [file("src/a.ts"), file("src/b.ts")], { id: "c1", subject: "First", unread: false }),
    sec("c2", [file("src/c.ts")], { id: "c2", subject: "Second", unread: false }),
  ]);
  const make = (): { actions: FileActions; focused: string[]; picked: string[] } => {
    const focused: string[] = [];
    const picked: string[] = [];
    return { actions: { focus: (k) => focused.push(k), pick: (k) => picked.push(k) }, focused, picked };
  };

  it("moves focus across groups with ArrowDown, ArrowUp, Home and End, stopping at the ends", () => {
    const { actions, focused } = make();
    const down = key("ArrowDown");
    expect(pressOnFiles(down, entries, 0, actions)).toBe(true);
    expect(down.preventDefault).toHaveBeenCalledTimes(1);
    expect(pressOnFiles(key("ArrowDown"), entries, 1, actions)).toBe(true);
    // at the last row, ArrowDown does nothing and leaves the key to the page
    const pastEnd = key("ArrowDown");
    expect(pressOnFiles(pastEnd, entries, 2, actions)).toBe(false);
    expect(pastEnd.preventDefault).not.toHaveBeenCalled();
    expect(pressOnFiles(key("ArrowUp"), entries, 2, actions)).toBe(true);
    expect(pressOnFiles(key("ArrowUp"), entries, 0, actions)).toBe(false);
    expect(pressOnFiles(key("End"), entries, 0, actions)).toBe(true);
    expect(pressOnFiles(key("Home"), entries, 2, actions)).toBe(true);
    expect(focused).toEqual([entries[1].key, entries[2].key, entries[1].key, entries[2].key, entries[0].key]);
  });

  it("picks the focused file on Enter or Space", () => {
    const { actions, picked } = make();
    for (const k of ["Enter", " "]) {
      const ev = key(k);
      expect(pressOnFiles(ev, entries, 1, actions)).toBe(true);
      expect(ev.preventDefault).toHaveBeenCalledTimes(1);
    }
    expect(picked).toEqual([entries[1].key, entries[1].key]);
  });

  it("ignores keys with modifiers, ArrowLeft/ArrowRight on flat rows, unknown keys and out-of-range indices", () => {
    const { actions, focused, picked } = make();
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      const ev = key("ArrowDown", mod);
      expect(pressOnFiles(ev, entries, 0, actions)).toBe(false);
      expect(ev.preventDefault).not.toHaveBeenCalled();
    }
    for (const k of ["ArrowLeft", "ArrowRight", "Tab", "Escape", "a"]) {
      const ev = key(k);
      expect(pressOnFiles(ev, entries, 1, actions)).toBe(false);
      expect(ev.preventDefault).not.toHaveBeenCalled();
    }
    expect(pressOnFiles(key("Enter"), entries, -1, actions)).toBe(false);
    expect(pressOnFiles(key("Enter"), entries, entries.length, actions)).toBe(false);
    expect(focused).toEqual([]);
    expect(picked).toEqual([]);
  });
});

describe("scrollToShow", () => {
  it("keeps the current scroll position when the row is already fully visible", () => {
    expect(scrollToShow(40, 200, 40, 24)).toBe(40);
    expect(scrollToShow(40, 200, 120, 24)).toBe(40);
    expect(scrollToShow(40, 200, 216, 24)).toBe(40);
  });

  it("scrolls up to the row's top when it lies above the view, and down just enough when it lies below", () => {
    expect(scrollToShow(100, 200, 60, 24)).toBe(60);
    expect(scrollToShow(0, 200, 240, 24)).toBe(64);
  });

  it("aligns to the row's top when a single row is taller than the view, and leaves zero-height containers untouched", () => {
    expect(scrollToShow(0, 50, 80, 120)).toBe(80);
    expect(scrollToShow(30, 0, 80, 24)).toBe(30);
    expect(scrollToShow(30, -10, 80, 24)).toBe(30);
  });
});
