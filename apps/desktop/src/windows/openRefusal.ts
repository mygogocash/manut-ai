// Why a terminal could not be opened in its own window, said once (item 163n): a terminal's menu closes as it is chosen, and the
// terminal may be a TERMINALS session's or a bottom-panel pane's, so the words are said in one place of the main window
// (WindowNote.tsx), with Dismiss, and go by themselves after `NOTE_MS`. A lane says why in its own note above its chat
// (MovedLane.tsx `LaneDisplayNote`), as it did since item 163g. A leaf, so the entry that says it pulls nothing in with it.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

/** How long the words are said, as a lane's note is (display.ts `NOTE_MS`). */
export const WINDOW_NOTE_MS = 8_000;

const listeners = changes();
let words: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Says `said` until it is dismissed, replaced, or `WINDOW_NOTE_MS` has passed. */
export function sayWindowNote(said: string): void {
  clearTimeout(timer);
  words = said;
  timer = setTimeout(dismissWindowNote, WINDOW_NOTE_MS);
  listeners.emitSnapshot();
}

export function dismissWindowNote(): void {
  clearTimeout(timer);
  timer = undefined;
  if (words === null) return;
  words = null;
  listeners.emitSnapshot();
}

export const windowNote = (): string | null => words;

export function useWindowNote(): string | null {
  return useSyncExternalStore(listeners.subscribe, windowNote, windowNote);
}
