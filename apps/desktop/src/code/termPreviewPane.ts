// Whether the preview pane beside a lane running in its own terminal is open, kept per lane on this computer.
// Kept separate from `paneState.ts`'s `manut.lane.pane` so the chat lane's persisted shape stays unchanged.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

const STORAGE_KEY = "manut.lane.termPreview";
/** Cap stored per-lane toggle entries so localStorage stays bounded over long usage. */
const MAX_ENTRIES = 200;

export type TermPreviewMap = Readonly<Record<string, boolean>>;

/** Parses stored per-lane terminal preview pane choices, dropping anything malformed or past the cap. */
export function parseTermPreview(raw: string | null): TermPreviewMap {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => typeof val === "boolean");
    return Object.fromEntries(entries.slice(-MAX_ENTRIES)) as TermPreviewMap;
  } catch {
    return {};
  }
}

let state: TermPreviewMap | null = null;
const listeners = changes();

function read(): TermPreviewMap {
  if (state) return state;
  try {
    state = parseTermPreview(localStorage.getItem(STORAGE_KEY));
  } catch {
    state = {};
  }
  return state;
}

function write(next: TermPreviewMap): void {
  const entries = Object.entries(next);
  state = entries.length > MAX_ENTRIES ? (Object.fromEntries(entries.slice(-MAX_ENTRIES)) as TermPreviewMap) : next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Without storage the toggle choice still holds for this run.
  }
  listeners.emit();
}

/** Whether the preview pane beside terminal lane `key` is open: an explicit choice wins, otherwise any active or ended
 *  preview run opens the pane so a preview started in chat, adopted across a reload, or just stopped stays visible and
 *  controllable instead of vanishing when it stops or crashes. */
export function isTermPreviewOpen(key: string, hasRun: boolean): boolean {
  const map = read();
  if (Object.hasOwn(map, key)) return map[key];
  return hasRun;
}

/** Explicitly opens or hides the preview pane beside terminal lane `key`. */
export function setTermPreviewOpen(key: string, open: boolean): void {
  write({ ...read(), [key]: open });
}

/** Toggles the preview pane beside terminal lane `key` from its current visible state. */
export function toggleTermPreview(key: string, hasRun: boolean): void {
  setTermPreviewOpen(key, !isTermPreviewOpen(key, hasRun));
}

/** Drops the stored toggle state for a closed lane so entries do not accumulate. */
export function forgetTermPreview(key: string): void {
  const map = read();
  if (!Object.hasOwn(map, key)) return;
  const { [key]: _, ...rest } = map;
  write(rest);
}

/** Subscribes to terminal preview pane visibility changes. */
export const useTermPreviewState = (): TermPreviewMap => useSyncExternalStore((l) => listeners.subscribe(l), read, read);

/** Resets cached state for tests. */
export function resetTermPreviewState(): void {
  state = null;
  listeners.emit();
}
