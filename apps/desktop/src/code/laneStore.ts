// What each coding session's lane has learned from its events (lane.ts), kept by the session's chat key while the app
// runs. The sessions store hands every event of a coding session's chat to `noteLaneEvent`; the Code page reads the
// records back. Nothing is saved: a lane's state is of this run, and a restart starts each lane's record again.
import { useSyncExternalStore } from "react";
import { emptyLane, noteLane, type LaneRecord, type LaneWhere } from "./lane";
import { changes } from "../lib/changes";

const lanes = new Map<string, LaneRecord>();
const listeners = changes();
let version = 0;

const NONE = Object.freeze(emptyLane()) as LaneRecord;

/** Whether the chat with key `key` is a lane's: a coding session that runs as a chat in the app (`agent:<id>`). A session in its own
 *  terminal has no chat to read a lane from, and a Hermes folder chat is not a coding agent's. */
export const isLaneChat = (key: string | null | undefined): key is string => !!key && key.startsWith("agent:");

const changed = () => {
  version++;
  listeners.emit();
};

/** An event of the coding session whose chat has key `chat`, which works in `where` (its lane's own folder). */
export function noteLaneEvent(chat: string, ev: { event: string; [k: string]: unknown }, now: number = Date.now(), where?: LaneWhere): void {
  if (!chat) return;
  const before = lanes.get(chat) ?? NONE;
  const after = noteLane(before, ev, now, where);
  if (after === before) return;
  lanes.set(chat, after);
  changed();
}

/** The lane of the session whose chat has key `chat`: nothing yet when no event has told it anything. */
export const laneOf = (chat: string): LaneRecord => lanes.get(chat) ?? NONE;

/** The session was closed: its lane goes with it. */
export function forgetLane(chat: string): void {
  if (lanes.delete(chat)) changed();
}

const subscribe = (l: () => void) => {
  return listeners.subscribe(l);
};

/** `wake` is called when any lane learns something (the lane's window reads the lane again, item 163h); returns how to stop. */
export const onLanesChange = (wake: () => void): (() => void) => listeners.subscribe(wake);

/** Re-renders when any lane learns something. */
export function useLanesVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

// ---- the lanes' folders kept on this computer ----------------------------------------------------------------------
//
// A lane's folder is kept when its session closes with changes in it (sessions.ts `letLaneGo`), and the Code page lists the
// kept ones (KeptLanes.tsx). Whatever adds or removes one says so here, so the list is read again at once.

const keptListeners = changes();
let keptVersion = 0;

/** A lane's folder was kept or removed: the Code page reads its list again. */
export function keptLanesChanged(): void {
  keptVersion++;
  keptListeners.emit();
}

const subscribeKept = (l: () => void) => {
  return keptListeners.subscribe(l);
};

/** Changes when a lane's folder was kept or removed. */
export function useKeptLanesVersion(): number {
  return useSyncExternalStore(subscribeKept, () => keptVersion, () => keptVersion);
}

/** Forgets every lane (tests). */
export function resetLanes(): void {
  lanes.clear();
  changed();
}

// ---- the note that a closed lane's folder was kept ------------------------------------------------------------------
//
// Closing a lane's session removes its folder only when nothing in it would be lost (sessions.ts `letLaneGo`). When the folder
// stays, the person hears it at that moment (item 256), in the toast corner (sessions/CloseToasts.tsx), not only by finding it on
// the Code page later. One note at a time: the newest replaces the last, and it goes after `KEPT_NOTE_MS` or on Dismiss.

/** Why the shell kept a closed lane's folder, as `lane_release` says it (`LaneReleased`). */
export interface KeptNote {
  /** Counts up with each note, so a note about the same branch twice is seen as new. */
  id: number;
  branch: string;
  kept: string | null;
  changed: number | null;
  unpushed: number | null;
}

/** How long the note stays when it is not dismissed: long enough to read a sentence and the way to the folder. */
export const KEPT_NOTE_MS = 15_000;

const noteListeners = changes();
let keptNote: KeptNote | null = null;
let noteId = 0;
let noteTimer: ReturnType<typeof setTimeout> | undefined;

/** Says that the folder of the closed lane `branch` was kept, and why. */
export function noteKeptAtClose(n: Omit<KeptNote, "id">): void {
  keptNote = { ...n, id: ++noteId };
  clearTimeout(noteTimer);
  noteTimer = setTimeout(dismissKeptNote, KEPT_NOTE_MS);
  noteListeners.emit();
}

/** Takes the note away. */
export function dismissKeptNote(): void {
  clearTimeout(noteTimer);
  if (!keptNote) return;
  keptNote = null;
  noteListeners.emit();
}

/** The note showing now, or null. */
export const currentKeptNote = (): KeptNote | null => keptNote;

/** Calls `wake` when the note changes; returns how to stop. */
export const onKeptNote = (wake: () => void): (() => void) => noteListeners.subscribe(wake);

export function useKeptNote(): KeptNote | null {
  return useSyncExternalStore(noteListeners.subscribe, currentKeptNote, currentKeptNote);
}
