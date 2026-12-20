// Whether the owner's preview pane beside a lane in the Simple view is open (item 372), kept per lane on this computer.
// Kept separate from `paneState.ts`'s `manut.lane.pane` and `termPreviewPane.ts`'s `manut.lane.termPreview` so the developer
// view's pane preference and terminal preview toggle remain independent.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

const STORAGE_KEY = "manut.lane.ownerPreview";
/** Cap stored per-lane toggle entries so localStorage stays bounded over long usage. */
export const MAX_OWNER_PREVIEW_ENTRIES = 200;

export type OwnerPreviewMap = Readonly<Record<string, boolean>>;

/** Parses stored per-lane owner preview pane choices, dropping anything malformed or past the cap. */
export function parseOwnerPreview(raw: string | null): OwnerPreviewMap {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => typeof val === "boolean");
    return Object.fromEntries(entries.slice(-MAX_OWNER_PREVIEW_ENTRIES)) as OwnerPreviewMap;
  } catch {
    return {};
  }
}

let state: OwnerPreviewMap | null = null;
const listeners = changes();

function read(): OwnerPreviewMap {
  if (state) return state;
  try {
    state = parseOwnerPreview(localStorage.getItem(STORAGE_KEY));
  } catch {
    state = {};
  }
  return state;
}

function write(next: OwnerPreviewMap): void {
  const entries = Object.entries(next);
  state =
    entries.length > MAX_OWNER_PREVIEW_ENTRIES
      ? (Object.fromEntries(entries.slice(-MAX_OWNER_PREVIEW_ENTRIES)) as OwnerPreviewMap)
      : next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Without storage the toggle choice still holds for this run.
  }
  listeners.emit();
}

/** Whether the owner's preview pane for lane `key` is open: an explicit choice wins, otherwise any active or recently
 *  ended preview opens the pane so a preview started in Developer view or adopted across a reload stays visible and
 *  controllable, while a fresh idle lane opens with the chat at full width until the owner clicks Preview. */
export function isOwnerPreviewOpen(key: string, hasRun: boolean): boolean {
  const map = read();
  if (Object.hasOwn(map, key)) return map[key];
  return hasRun;
}

/** Explicitly opens or hides the owner's preview pane for lane `key`. */
export function setOwnerPreviewOpen(key: string, open: boolean): void {
  write({ ...read(), [key]: open });
}

/** Toggles the owner's preview pane for lane `key` from its current visible state. */
export function toggleOwnerPreview(key: string, hasRun: boolean): void {
  setOwnerPreviewOpen(key, !isOwnerPreviewOpen(key, hasRun));
}

/** Drops the stored toggle state for a closed lane so entries do not accumulate. */
export function forgetOwnerPreview(key: string): void {
  const map = read();
  if (!Object.hasOwn(map, key)) return;
  const { [key]: _, ...rest } = map;
  write(rest);
}

/** Subscribes to owner preview pane visibility changes. */
export const useOwnerPreviewState = (): OwnerPreviewMap => useSyncExternalStore((l) => listeners.subscribe(l), read, read);

/** Resets cached state for tests. */
export function resetOwnerPreviewState(): void {
  state = null;
  listeners.emit();
}
