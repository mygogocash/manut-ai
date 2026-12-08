import { describe, expect, it, vi } from "vitest";
import { closeFileTab, dropFileTab, filesState, isUnsaved, loadFiles, renameFileTab, showFile, toggleFolder } from "./fileStore";
import type { FileView, LaneFiles } from "./fileRead";
const file = (path: string): FileView => ({ path, kind: "text", content: path, cut: false });
it("remembers successful opens in each lane and ignores an old read that finishes last", async () => {
  const dir = "/test/files-order";
  let finish!: (f: FileView) => void;
  const host = { laneFile: vi.fn((_: string, path: string) => path === "slow" ? new Promise<FileView>((resolve) => { finish = resolve; }) : Promise.resolve(file(path))) };
  const old = showFile(dir, "slow", host);
  await showFile(dir, "new", host);
  finish(file("slow")); await old;
  expect(filesState(dir).file?.path).toBe("new");
  expect(filesState(dir).recent).toEqual(["new"]);
  await showFile(dir, "other", host);
  expect(filesState(dir).recent).toEqual(["other", "new"]);
  expect(filesState("/another/lane").recent).toEqual([]);
  await showFile(dir, "../outside", host);
  expect(host.laneFile).toHaveBeenCalledTimes(3);
});
it("keeps the previous list on failure, reports failure, and does not overlap list reads", async () => {
  const dir = "/test/files-read";
  await loadFiles(dir, { laneFiles: async () => ({ paths: ["a"], cut: false }) });
  await loadFiles(dir, { laneFiles: async () => { throw new Error("unread"); } });
  expect(filesState(dir)).toMatchObject({ files: { paths: ["a"] }, failed: true, reading: false });
});
it("a failed or mismatched file is not recent and is said to have failed", async () => {
  const dir = "/test/files-fail";
  await showFile(dir, "a", { laneFile: async () => file("wrong") });
  expect(filesState(dir)).toMatchObject({ file: null, fileFailed: true, recent: [] });
});
it("coalesces the last change during a slow read without overlapping reads", async () => {
  let finish!: () => void;
  const host = { laneFiles: vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ paths: ["old"], cut: false }); })).mockResolvedValue({ paths: ["new"], cut: false }) };
  const dir = "/test/files-pending";
  const first = loadFiles(dir, host);
  const second = loadFiles(dir, host);
  const third = loadFiles(dir, host);
  expect(host.laneFiles).toHaveBeenCalledTimes(1);
  finish();
  await Promise.all([first, second, third]);
  expect(host.laneFiles).toHaveBeenCalledTimes(2);
  expect(filesState(dir)).toMatchObject({ files: { paths: ["new"] }, reading: false });
});
describe("the folders of the tree", () => {
  const list = (marked: string[], more: string[] = []): LaneFiles => ({ paths: [...marked, ...more, "README.md"], cut: false, marks: marked.map((path) => ({ path, mark: "modified" as const })) });
  const reading = (files: LaneFiles | null) => ({ laneFiles: async () => files });
  it("opens the folders that hold a change when the first list arrives, and never again, so a later read leaves the person's own folders alone", async () => {
    const dir = "/test/tree-seed";
    await loadFiles(dir, reading(list(["src/ui/Button.tsx"], ["docs/guide.md"])));
    expect([...filesState(dir).open].sort()).toEqual(["src", "src/ui"]);
    expect(filesState(dir).seeded).toBe(true);
    toggleFolder(dir, "src", false);
    toggleFolder(dir, "docs", true);
    // a change that appears in another folder later is not opened for the person; the folder they shut stays shut
    await loadFiles(dir, reading(list(["src/ui/Button.tsx", "lib/a.ts"], ["docs/guide.md"])));
    expect([...filesState(dir).open].sort()).toEqual(["docs", "src/ui"]);
  });
  it("opens nothing for a list with no marks or with marks git could not give, and seeds on the first list that arrives", async () => {
    const dir = "/test/tree-unmarked";
    await loadFiles(dir, reading(null));
    expect(filesState(dir)).toMatchObject({ seeded: false, failed: true });
    await loadFiles(dir, reading({ paths: ["src/a.ts"], cut: false, marks: null }));
    expect(filesState(dir)).toMatchObject({ seeded: true });
    expect(filesState(dir).open.size).toBe(0);
    await loadFiles(dir, reading({ paths: ["src/a.ts"], cut: false }));
    expect(filesState(dir).open.size).toBe(0);
  });
  it("opens at most fifty folders at first, the outer ones first, so a lane that changed files everywhere is not the flat list again", async () => {
    const dir = "/test/tree-cap";
    const folders = Array.from({ length: 60 }, (_, i) => `f${String(i).padStart(2, "0")}`);
    await loadFiles(dir, reading(list(folders.map((f) => `${f}/inner/a.ts`))));
    expect(filesState(dir).open.size).toBe(50);
    expect([...filesState(dir).open].every((f) => /^f\d\d$/.test(f))).toBe(true);
  });
  it("opens the folders above a file that is shown, keeping the ones already open, and says nothing for a path it refuses", async () => {
    const dir = "/test/tree-reveal";
    await loadFiles(dir, reading(list([], ["a/b/c.ts", "x/y.ts"])));
    toggleFolder(dir, "x", true);
    await showFile(dir, "a/b/c.ts", { laneFile: async () => file("a/b/c.ts") });
    expect([...filesState(dir).open].sort()).toEqual(["a", "a/b", "x"]);
    const before = filesState(dir).open;
    await showFile(dir, "../outside", { laneFile: async () => file("../outside") });
    expect(filesState(dir).open).toBe(before);
    // a file already revealed changes nothing, not even the set
    await showFile(dir, "a/b/c.ts", { laneFile: async () => file("a/b/c.ts") });
    expect(filesState(dir).open).toBe(before);
  });
  it("opens and shuts a folder by the person's hand, and a call that changes nothing does not replace the set", async () => {
    const dir = "/test/tree-toggle";
    await loadFiles(dir, reading(list([], ["a/b.ts"])));
    const empty = filesState(dir).open;
    toggleFolder(dir, "a", false);
    expect(filesState(dir).open).toBe(empty);
    toggleFolder(dir, "a", true);
    expect([...filesState(dir).open]).toEqual(["a"]);
    const one = filesState(dir).open;
    toggleFolder(dir, "a", true);
    expect(filesState(dir).open).toBe(one);
    toggleFolder(dir, "a", false);
    expect(filesState(dir).open.size).toBe(0);
    // each lane's folders are its own
    expect(filesState("/test/tree-other").open.size).toBe(0);
  });
});
describe("the tabs of a lane's Files (item 352)", () => {
  const read = { laneFile: async (_: string, path: string) => file(path) };
  it("a single click opens a preview tab that the next replaces, and a double click keeps it", async () => {
    const dir = "/test/tabs-preview";
    await showFile(dir, "a", read, "preview");
    await showFile(dir, "b", read, "preview");
    expect(filesState(dir).tabs).toEqual([{ path: "b", preview: true }]);
    await showFile(dir, "b", read, "keep");
    await showFile(dir, "c", read, "preview");
    expect(filesState(dir).tabs).toEqual([{ path: "b", preview: false }, { path: "c", preview: true }]);
  });
  it("tabs belong to their folder: two lanes keep their own", async () => {
    await showFile("/test/tabs-one", "a", read, "keep");
    await showFile("/test/tabs-two", "z", read, "keep");
    expect(filesState("/test/tabs-one").tabs.map((t) => t.path)).toEqual(["a"]);
    expect(filesState("/test/tabs-two").tabs.map((t) => t.path)).toEqual(["z"]);
    closeFileTab("/test/tabs-one", "a", false, read);
    expect(filesState("/test/tabs-one").tabs).toEqual([]);
    expect(filesState("/test/tabs-two").tabs).toHaveLength(1);
  });
  it("a late answer makes no tab: opening A then B quickly leaves B's tab with B's file", async () => {
    const dir = "/test/tabs-late";
    let finish!: (f: FileView) => void;
    const host = { laneFile: (_: string, path: string) => path === "a" ? new Promise<FileView>((r) => { finish = r; }) : Promise.resolve(file(path)) };
    const slow = showFile(dir, "a", host, "keep");
    await showFile(dir, "b", host, "keep");
    finish(file("a")); await slow;
    expect(filesState(dir).tabs.map((t) => t.path)).toEqual(["b"]);
    expect(filesState(dir).file?.path).toBe("b");
  });
  it("at the limit the oldest clean tab closes, and a tab with unsaved edits is refused its close", async () => {
    const dir = "/test/tabs-limit";
    const { openBuffer, forgetBuffers } = await import("./editBuffers");
    forgetBuffers();
    for (const p of "abcdefgh") await showFile(dir, p, read, "keep");
    const flow = openBuffer(dir, { ...file("a"), hash: "a".repeat(64) }, { laneFileSave: async () => ({ status: "saved", hash: "h" }) } as never);
    flow.begin(); flow.change("typed");
    expect(isUnsaved(dir, "a")).toBe(true);
    expect(closeFileTab(dir, "a", false, read)).toBe(false);
    expect(filesState(dir).tabs.map((t) => t.path)).toContain("a");
    await showFile(dir, "i", read, "keep");
    expect(filesState(dir).tabs.map((t) => t.path)).toEqual(["a", "c", "d", "e", "f", "g", "h", "i"]);
    // given up on, it closes
    expect(closeFileTab(dir, "a", true, read)).toBe(true);
    forgetBuffers();
  });
  it("closing the open tab opens its neighbour, and the last one leaves the view empty", async () => {
    const dir = "/test/tabs-close";
    await showFile(dir, "a", read, "keep");
    await showFile(dir, "b", read, "keep");
    closeFileTab(dir, "b", false, read);
    await vi.waitFor(() => expect(filesState(dir).file?.path).toBe("a"));
    closeFileTab(dir, "a", false, read);
    expect(filesState(dir)).toMatchObject({ file: null, selected: null, tabs: [] });
  });
  it("a renamed file keeps its tab's place and a deleted file's tab goes", async () => {
    const dir = "/test/tabs-rename";
    for (const p of ["a", "b", "c"]) await showFile(dir, p, read, "keep");
    renameFileTab(dir, "b", "x");
    expect(filesState(dir).tabs.map((t) => t.path)).toEqual(["a", "x", "c"]);
    dropFileTab(dir, "x");
    expect(filesState(dir).tabs.map((t) => t.path)).toEqual(["a", "c"]);
  });
});
