// File contents live only in memory. Recent names stay on this computer, separately for each lane folder.
import { useEffect, useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { getHost } from "../sessions/host";
import { setPaneView } from "./paneState";
import { relativeFile, type FilesHost, type LaneFiles, type FileView } from "./fileRead";
import { changedFolders, foldersAbove, treeOf } from "./fileTree";
import { keepTab, neighbourOf, openTab, renamedTab, withoutTab, type FileTab, type HowOpened } from "./tabRules";

export interface FilesState {
  files: LaneFiles | null; reading: boolean; failed: boolean;
  selected: string | null; file: FileView | null; opening: boolean; fileFailed: boolean;
  recent: string[]; token: number;
  /** The folders of the tree that are open (item 255), in memory like a draft: a pane switch keeps them, a restart does not. */
  open: ReadonlySet<string>;
  /** Whether the first list has been read, which is when the folders holding changes were opened for the person. */
  seeded: boolean;
  /** The tabs of the files opened in this lane (item 352), oldest first, in memory for the app's session like the open folders. */
  tabs: readonly FileTab[];
}
const EMPTY: FilesState = { files: null, reading: false, failed: false, selected: null, file: null, opening: false, fileFailed: false, recent: [], token: 0, open: new Set(), seeded: false, tabs: [] };
/** At most this many folders are opened by the first read, so a lane that changed files everywhere is not the flat list again. */
const SEEDED_FOLDERS = 50;
/** `open` with the folders above `path` opened, or `open` itself when they all are. */
function withAbove(open: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const above = foldersAbove(path).filter((f) => !open.has(f));
  return above.length ? new Set([...open, ...above]) : open;
}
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
        const now = filesState(dir);
        // The first list opens the folders that hold changes, once: after that the tree is the person's, and a later read never
        // opens or shuts a folder under their hand.
        const first = files && !now.seeded ? { seeded: true, open: new Set([...now.open, ...changedFolders(treeOf(files), SEEDED_FOLDERS)]) } : {};
        put(dir, { files: files ?? null, failed: !files, ...first });
      } catch { put(dir, { failed: true }); }
      // The last change hint during a read must still be read once after it, as the Diff's folderReader does.
    } while (read.again);
  })().finally(() => { reads.delete(dir); put(dir, { reading: false }); });
  return read.promise;
}
/** Whether `path` of the lane's folder has edits not saved yet. editBuffers.ts sets it when it loads (it imports this module, so this cannot
 *  import it); until it does there is no buffer, and so nothing unsaved. */
let unsavedProbe: (dir: string, path: string) => boolean = () => false;
export function setUnsavedProbe(probe: (dir: string, path: string) => boolean): void { unsavedProbe = probe; }
export const isUnsaved = (dir: string, path: string): boolean => unsavedProbe(dir, path);
/** `how` is "preview" for a single click (the next one replaces the tab) and "keep" for a double click, Quick open and the palette. */
export async function showFile(dir: string, path: string, host: FilesHost = getHost(), how: HowOpened = "keep"): Promise<void> {
  if (!relativeFile(path)) return;
  const token = filesState(dir).token + 1;
  // A file opened from Quick open, a found line or the palette is revealed in the tree: the folders above it open.
  put(dir, { token, selected: path, file: null, opening: true, fileFailed: false, open: withAbove(filesState(dir).open, path) });
  try {
    if (!host.laneFile) throw new Error("unread");
    const file = await host.laneFile(dir, path);
    if (filesState(dir).token !== token) return;
    if (file.path !== path) throw new Error("unread");
    const recent = [path, ...filesState(dir).recent.filter((p) => p !== path)].slice(0, 100);
    // The tab is made only for the answer that is still the latest, so a file that was opened and then left for another never gets one.
    put(dir, { file, opening: false, recent, tabs: openTab(filesState(dir).tabs, path, how, (p) => isUnsaved(dir, p)) });
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "{}");
      const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
      localStorage.setItem(RECENT, JSON.stringify({ ...o, [dir]: recent }));
    } catch { /* The in-memory list still remembers successful opens when storage is unavailable. */ }
  } catch { if (filesState(dir).token === token) put(dir, { opening: false, fileFailed: true }); }
}
/** Opens (`open` true) or shuts a folder of the tree, by the person's own hand. */
export function toggleFolder(dir: string, folder: string, open: boolean): void {
  const now = filesState(dir).open;
  if (now.has(folder) === open) return;
  const next = new Set(now);
  if (open) next.add(folder); else next.delete(folder);
  put(dir, { open: next });
}
/** Keeps a preview tab (a double click on it or on its row, or an edit in it). */
export function keepFileTab(dir: string, path: string): void {
  const now = filesState(dir).tabs;
  const tabs = keepTab(now, path);
  if (tabs.some((t, i) => t !== now[i])) put(dir, { tabs });
}
/** Closes a tab. A tab with edits not saved is refused (false) unless `discarded` says the person has saved or given them up, so no path
 *  through here drops an edit. The open file moves to the tab beside it, or the view is left empty. */
export function closeFileTab(dir: string, path: string, discarded = false, host: FilesHost = getHost()): boolean {
  const now = filesState(dir);
  if (!now.tabs.some((t) => t.path === path)) return true;
  if (!discarded && isUnsaved(dir, path)) return false;
  const next = now.selected === path ? neighbourOf(now.tabs, path) : null;
  put(dir, { tabs: withoutTab(now.tabs, path) });
  if (now.selected === path) { if (next) void showFile(dir, next, host, "keep"); else forgetFile(dir); }
  return true;
}
/** A file was renamed or moved: its tab keeps its place under the new name. */
export function renameFileTab(dir: string, from: string, to: string): void {
  put(dir, { tabs: renamedTab(filesState(dir).tabs, from, to) });
}
/** A file was deleted: its tab goes, whatever it held, since the file is gone. Nothing is opened in its place. */
export function dropFileTab(dir: string, path: string): void {
  put(dir, { tabs: withoutTab(filesState(dir).tabs, path) });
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
