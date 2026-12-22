// A note on lines of a request's own diff, sent to the request's lane (item 254). The lines are selected in Tasks › Pull requests
// and added as a note exactly as lines of a lane's Diff are (chat/box/SelectionNote.tsx, item 146): a chip above the lane's box,
// carrying the file and the line range, never sent until the person sends it.
//
// A request with no lane has no box to put the chip in. Then the note is held here, Start lane's menu opens (the same path as the
// button beside it, item 147), and the chip is moved into the box of the lane the person makes as soon as that lane exists. Held
// notes live only until this run ends: nothing about them is kept on disk, since the lane they wait for may never be made, and
// the person sees how many wait and can drop them.
import { carry, addCarried, type NoteChip } from "../chat/box/carry";
import { recordReviewNote } from "../code/reviewNotes";
import { changes } from "../lib/changes";
import { getSessions } from "../sessions/sessions";
import { getStore } from "../state/store";
import type { BoardRow } from "./board";
import { reviewBoxKey, reviewLane } from "./pullReview";

interface Held {
  row: BoardRow;
  chips: NoteChip[];
}

const held = new Map<string, Held>();
const listeners = changes();
let unwatch: (() => void) | null = null;

/** One request, as the Pull requests list keys it. */
export const pullKey = (row: Pick<BoardRow, "source" | "repo"> & { pull: { number: number } }): string => `${row.source}:${row.repo}:${row.pull.number}`;

const NONE: readonly NoteChip[] = Object.freeze([]);
// the same array for each read of one request until it changes, since a view reads it through useSyncExternalStore
let snapshot = new Map<string, readonly NoteChip[]>();
const publish = () => {
  snapshot = new Map([...held].map(([k, h]) => [k, [...h.chips] as readonly NoteChip[]]));
  listeners.emitSnapshot();
};

export const heldNotes = (key: string): readonly NoteChip[] => snapshot.get(key) ?? NONE;
export const watchHeld = listeners.subscribe;

/** Move every held note whose request now has a lane into that lane's box, and show that lane. */
export function settleHeld(): void {
  const s = getSessions();
  const chatKey = (id: string) => s.chatKey(id);
  for (const [key, h] of [...held]) {
    const rec = reviewLane(s.getState().list, h.row, chatKey);
    const box = rec && reviewBoxKey(rec, chatKey);
    if (!rec || !box) continue;
    held.delete(key);
    // the box takes up to NOTES_MAX notes; a held list is held to the same cap, so none is lost here
    for (const chip of h.chips) {
      if (carry(box, chip) === null) recordReviewNote(box, chip, { kind: "code", rev: chip.anchorRev });
    }
    getStore().actions.openSession(rec.id);
  }
  stop();
  publish();
}

const stop = () => {
  if (held.size === 0 && unwatch) {
    unwatch();
    unwatch = null;
  }
};

/** Hold `chip` for `row`'s lane to come. The reason it was refused (the eighth-and-over note), or null. */
export function holdNote(row: BoardRow, chip: NoteChip): "notes" | null {
  const key = pullKey(row);
  const was = held.get(key);
  const r = addCarried(was?.chips ?? [], chip);
  if (r.refused === "notes") return "notes";
  held.set(key, { row, chips: r.list as NoteChip[] });
  // the lane is made in another page (the + menu is the Code page's), so what waits for it listens to the sessions, not to this view
  unwatch ??= getSessions().subscribe(settleHeld);
  publish();
  return null;
}

/** Remove a single held note from `key`'s waiting list before a lane is made (UX E04, #1118). */
export function removeHeldNote(key: string, chipId: string): void {
  const was = held.get(key);
  if (!was) return;
  const next = was.chips.filter((c) => c.id !== chipId);
  if (next.length) held.set(key, { row: was.row, chips: next });
  else held.delete(key);
  stop();
  publish();
}

/** Drop what waits for `key`'s lane. */
export function dropHeld(key: string): void {
  held.delete(key);
  stop();
  publish();
}

/** Forget everything held: the notes are words not yet in any box, so a deliberate sign-out takes them with what was half done (item 377,
 *  app/signOutClear.ts), and tests start again with none. */
export function resetHeld(): void {
  held.clear();
  stop();
  publish();
}
