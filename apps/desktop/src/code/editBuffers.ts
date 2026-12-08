// The edit buffers of the lane's files: the unsaved words, the base they were made from and a save conflict, kept in memory by the lane's
// folder and the file (never in localStorage). They belong to main. The file editor in the main window shows one, and so does the lane's
// second window (item 163h, windows/paneOwner.ts), which sends its keystrokes here and never holds a buffer of its own: a buffer outlives
// whichever display is showing it, so a lane that goes back to main finds the edit it was in the middle of.
import { FileEditorFlow } from "./fileEdit";
import type { FilesHost, FileView } from "./fileRead";
import { changes } from "../lib/changes";
import { publishFile, setUnsavedProbe } from "./fileStore";

const held = new Map<string, FileEditorFlow>();
/** Told when a buffer is made or let go, so a tab (item 352) that asked for one before it existed finds it. */
const listeners = changes();
export const onBuffersChange = (wake: () => void): (() => void) => listeners.subscribe(wake);
const keyOf = (dir: string, path: string): string => `${dir}\0${path}`;

/** The buffer of `file` in the lane's folder `dir`: the one already held, with whatever is unsaved in it, or a new one that is held from now. */
export function openBuffer(dir: string, file: FileView, host: FilesHost): FileEditorFlow {
  const key = keyOf(dir, file.path);
  const had = held.get(key);
  const flow = had ?? new FileEditorFlow(dir, file, host, (updated) => publishFile(dir, updated));
  held.set(key, flow);
  // Not inside this call: it can be made while a component renders, and a store must not tell other components then.
  if (!had) queueMicrotask(() => listeners.emit());
  return flow;
}

/** The buffer held for `path` of the lane's folder `dir`, when there is one. */
export const heldBuffer = (dir: string, path: string): FileEditorFlow | undefined => held.get(keyOf(dir, path));

/** A display is done with `flow`. A buffer that is being edited or saved is kept, so an edit is never lost to a pane that closed. */
export function releaseBuffer(dir: string, path: string, flow: FileEditorFlow): void {
  if (!flow.get().editing && !flow.get().busy && held.get(keyOf(dir, path)) === flow) { held.delete(keyOf(dir, path)); queueMicrotask(() => listeners.emit()); }
}

/** What a tab counts as unsaved: words typed that are not the saved ones, or a save still going. */
export const isDirty = (flow: FileEditorFlow | undefined): boolean => !!flow && (flow.get().text !== flow.get().baseline || flow.get().busy);
setUnsavedProbe((dir, path) => isDirty(held.get(keyOf(dir, path))));

/** Tests: nothing is held. */
export function forgetBuffers(): void {
  held.clear();
}
