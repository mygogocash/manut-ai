// The edit buffers of the lane's files: the unsaved words, the base they were made from and a save conflict, kept in memory by the lane's
// folder and the file (never in localStorage). They belong to main. The file editor in the main window shows one, and so does the lane's
// second window (item 163h, windows/paneOwner.ts), which sends its keystrokes here and never holds a buffer of its own: a buffer outlives
// whichever display is showing it, so a lane that goes back to main finds the edit it was in the middle of.
import { useSyncExternalStore } from "react";
import { FileEditorFlow } from "./fileEdit";
import type { FilesHost, FileView } from "./fileRead";
import { changes } from "../lib/changes";
import { publishFile, setUnsavedProbe } from "./fileStore";

const held = new Map<string, FileEditorFlow>();
/** Subscriptions to held buffers so unsaved count updates synchronously the moment a buffer turns dirty or clean. */
const unsubs = new Map<string, () => void>();
/** Wall-clock timestamp (ms) of the latest resolved editor save in each folder, so local test runs before a save cannot stay Verified. */
const lastSaved = new Map<string, number>();
/** Told when a buffer is made or let go, so a tab (item 352) that asked for one before it existed finds it. */
const listeners = changes();
/** Told synchronously whenever any held buffer's dirty state or saved timestamp changes, or held buffers are cleared. */
const dirtyListeners = changes();
export const onBuffersChange = (wake: () => void): (() => void) => listeners.subscribe(wake);
const keyOf = (dir: string, path: string): string => `${dir}\0${path}`;

/** The buffer of `file` in the lane's folder `dir`: the one already held, with whatever is unsaved in it, or a new one that is held from now. */
export function openBuffer(dir: string, file: FileView, host: FilesHost): FileEditorFlow {
  const key = keyOf(dir, file.path);
  const had = held.get(key);
  const flow =
    had ??
    new FileEditorFlow(
      dir,
      file,
      host,
      (updated) => publishFile(dir, updated),
      () => {
        lastSaved.set(dir, Date.now());
        dirtyListeners.emit();
      },
    );
  held.set(key, flow);
  // Not inside this call: it can be made while a component renders, and a store must not tell other components then.
  if (!had) {
    let wasDirty = isDirty(flow);
    unsubs.set(
      key,
      flow.subscribe(() => {
        const nowDirty = isDirty(flow);
        if (nowDirty !== wasDirty) {
          wasDirty = nowDirty;
          dirtyListeners.emit();
        }
      }),
    );
    queueMicrotask(() => listeners.emit());
  }
  return flow;
}

/** The buffer held for `path` of the lane's folder `dir`, when there is one. */
export const heldBuffer = (dir: string, path: string): FileEditorFlow | undefined => held.get(keyOf(dir, path));

/** A display is done with `flow`. A buffer that is being edited or saved is kept, so an edit is never lost to a pane that closed. */
export function releaseBuffer(dir: string, path: string, flow: FileEditorFlow): void {
  const key = keyOf(dir, path);
  if (!flow.get().editing && !flow.get().busy && held.get(key) === flow) {
    const wasDirty = isDirty(flow);
    held.delete(key);
    unsubs.get(key)?.();
    unsubs.delete(key);
    if (wasDirty) dirtyListeners.emit();
    queueMicrotask(() => listeners.emit());
  }
}

/** What a tab counts as unsaved: words typed that are not the saved ones, or a save still going. */
export const isDirty = (flow: FileEditorFlow | undefined): boolean => !!flow && (flow.get().text !== flow.get().baseline || flow.get().busy);
setUnsavedProbe((dir, path) => isDirty(held.get(keyOf(dir, path))));

/** How many held buffers in `dir` have unsaved edits or a save in flight. Returns 0 when `dir` is empty. */
export function unsavedIn(dir: string | null | undefined): number {
  if (!dir) return 0;
  let count = 0;
  for (const flow of held.values()) {
    if (flow.dir === dir && isDirty(flow)) count++;
  }
  return count;
}

/** Subscribes to the number of unsaved buffers in `dir` so a view clears Verified in the same render a buffer turns dirty. */
export function useUnsavedIn(dir: string | null | undefined): number {
  const snap = () => unsavedIn(dir);
  return useSyncExternalStore(dirtyListeners.subscribe, snap, snap);
}

/** Wall-clock time (ms) when a buffer in `dir` last finished saving in this session, or null if none has saved. */
export function savedAt(dir: string | null | undefined): number | null {
  if (!dir) return null;
  return lastSaved.get(dir) ?? null;
}

/** Subscribes to the latest resolved editor save time in `dir`. */
export function useSavedAt(dir: string | null | undefined): number | null {
  const snap = () => savedAt(dir);
  return useSyncExternalStore(dirtyListeners.subscribe, snap, snap);
}

/** Why switching away from Developer view for `dir` must wait on an edit buffer: a save/load is in flight, or an unresolved
 *  save conflict / discard prompt is open. Normal unsaved drafts are kept in memory across round-trip switches and do not block. */
export type DirBufferHold = "saving" | "conflict" | null;

/** Inspects every held edit buffer belonging to `dir` to see if any save is in flight or conflict/discard prompt is open. */
export function dirBufferHold(dir: string | null): DirBufferHold {
  if (!dir) return null;
  const prefix = `${dir}\0`;
  let conflict = false;
  for (const [key, flow] of held) {
    if (!key.startsWith(prefix)) continue;
    const s = flow.get();
    if (s.busy) return "saving";
    if (s.conflict !== null || s.discarding) conflict = true;
  }
  return conflict ? "conflict" : null;
}

/** Subscribes to buffer additions, removals, and state changes for all held buffers in `dir`. */
export function subscribeDirBuffers(dir: string | null, wake: () => void): () => void {
  if (!dir) return () => {};
  const prefix = `${dir}\0`;
  let flowUnsubs: (() => void)[] = [];
  const rebind = () => {
    for (const off of flowUnsubs) off();
    flowUnsubs = [];
    for (const [key, flow] of held) {
      if (key.startsWith(prefix)) flowUnsubs.push(flow.subscribe(wake));
    }
  };
  rebind();
  const offList = onBuffersChange(() => {
    rebind();
    wake();
  });
  return () => {
    offList();
    for (const off of flowUnsubs) off();
    flowUnsubs = [];
  };
}

/** Tests: nothing is held. */
export function forgetBuffers(): void {
  for (const off of unsubs.values()) off();
  unsubs.clear();
  held.clear();
  lastSaved.clear();
  dirtyListeners.emit();
  listeners.emit();
}
