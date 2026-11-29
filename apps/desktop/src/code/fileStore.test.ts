import { expect, it, vi } from "vitest";
import { filesState, loadFiles, showFile } from "./fileStore";
import type { FileView } from "./fileRead";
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
