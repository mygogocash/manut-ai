// File contents live only in memory. Recent names stay on this computer, separately for each lane folder.
import { useEffect, useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { getHost } from "../sessions/host";
import { setPaneView } from "./paneState";
import { relativeFile, type FilesHost, type LaneFiles, type FileView } from "./fileRead";

export interface FilesState {
  files: LaneFiles | null; reading: boolean; failed: boolean;
  selected: string | null; file: FileView | null; opening: boolean; fileFailed: boolean;
  recent: string[]; token: number;
}
const EMPTY: FilesState = { files: null, reading: false, failed: false, selected: null, file: null, opening: false, fileFailed: false, recent: [], token: 0 };
const states = new Map<string, FilesState>();
const reads = new Map<string, { again: boolean; promise: Promise<void> }>();
const listeners = changes();
const RECENT = "manut.lane.files.recent";
function recentOf(dir: string): string[] {
  try { const o: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "{}"); const v = o && typeof o === "object" ? (o as Record<string, unknown>)[dir] : null; return Array.isArray(v) ? v.filter((p): p is string => typeof p === "string" && relativeFile(p)).slice(0, 100) : []; }
  catch { return []; }
}
export function filesState(dir: string | null): FilesState {
  if (!dir) return EMPTY;
  if (!states.has(dir)) states.set(dir, { ...EMPTY, recent: recentOf(dir) });
  return states.get(dir)!;
}
function put(dir: string, patch: Partial<FilesState>) { states.set(dir, { ...filesState(dir), ...patch }); listeners.emit(); }
export async function loadFiles(dir: string, host: FilesHost = getHost()): Promise<void> {
  const running = reads.get(dir);
  if (running) { running.again = true; return running.promise; }
  const read = { again: false, promise: Promise.resolve() };
  reads.set(dir, read);
  read.promise = (async () => {
    do {
      read.again = false;
      put(dir, { reading: true, failed: false });
      try {
        const files = await host.laneFiles?.(dir);
        put(dir, { files: files ?? null, failed: !files });
      } catch { put(dir, { failed: true }); }
      // The last change hint during a read must still be read once after it, as the Diff's folderReader does.
    } while (read.again);
  })().finally(() => { reads.delete(dir); put(dir, { reading: false }); });
  return read.promise;
}
export async function showFile(dir: string, path: string, host: FilesHost = getHost()): Promise<void> {
  if (!relativeFile(path)) return;
  const token = filesState(dir).token + 1;
  put(dir, { token, selected: path, file: null, opening: true, fileFailed: false });
  try {
    if (!host.laneFile) throw new Error("unread");
    const file = await host.laneFile(dir, path);
    if (filesState(dir).token !== token) return;
    if (file.path !== path) throw new Error("unread");
    const recent = [path, ...filesState(dir).recent.filter((p) => p !== path)].slice(0, 100);
    put(dir, { file, opening: false, recent });
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "{}");
      const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
      localStorage.setItem(RECENT, JSON.stringify({ ...o, [dir]: recent }));
    } catch { /* The in-memory list still remembers successful opens when storage is unavailable. */ }
  } catch { if (filesState(dir).token === token) put(dir, { opening: false, fileFailed: true }); }
}
export function pickLaneFile(chatKey: string, dir: string, path: string): void {
  setPaneView(chatKey, "files");
  void showFile(dir, path);
}
export function forgetFile(dir: string): void {
  put(dir, { token: filesState(dir).token + 1, selected: null, file: null, opening: false, fileFailed: false });
}
export function publishFile(dir: string, file: FileView): void {
  if (filesState(dir).selected === file.path) put(dir, { file });
}
/** `wake` is called when any lane's file list or open file changes (the lane's window reads them again, item 163h); returns how to stop. */
export const onFilesChange = (wake: () => void): (() => void) => listeners.subscribe(wake);
export function useFiles(dir: string | null, mark: string, on: boolean): FilesState {
  const state = useSyncExternalStore((f) => listeners.subscribe(f), () => filesState(dir), () => filesState(dir));
  useEffect(() => { if (dir && on) void loadFiles(dir); }, [dir, mark, on]);
  return state;
}
