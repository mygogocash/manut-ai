// The app's one shelf of toasts (item 327; the redesign's states: "Success" is a toast, and a removal's is one with Undo for 8
// seconds). A page says what happened with `sayToast` and the shelf, mounted once at the app's root, draws it, so a toast
// outlives the page that made it: Undo is still there after the person has left My team. The note, its timing, its Undo and its
// screen-reader sentence are the kit's (packages/ui-kit/src/Toast.tsx).
import { useSyncExternalStore } from "react";
import { ToastShelf, type ToastNote } from "@manut/ui-kit";
import { maskSecrets } from "../lib/secrets";

let notes: ToastNote[] = [];
let next = 1;
/** The notes that stand for one thing at a time, by what they stand for: the id each is on the shelf under now. */
const keyed = new Map<string, number>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Puts a note on the shelf, in the past tense and in the person's language, and returns its id. A function is Undo; an object
 *  is one next thing to do ("Give a first job") and the words a screen reader hears. A note with a `key` is the one note for it: the
 *  note that held the key before leaves the shelf as this one comes, so an Undo cannot outlive the removal that newer one follows
 *  (CodeRabbit, 5 Dec 2026). */
export function sayToast(text: string, extra?: (() => void) | Pick<ToastNote, "action" | "say">, key?: string): number {
  const id = next++;
  // Mask visible and screen-reader toast strings at the single shelf entry point so accidental secrets in error or status messages never surface.
  const safeText = maskSecrets(text);
  const more: Partial<ToastNote> =
    typeof extra === "function"
      ? { undo: extra }
      : extra
        ? {
            ...(extra.say !== undefined ? { say: maskSecrets(extra.say) } : {}),
            ...(extra.action ? { action: { ...extra.action, label: maskSecrets(extra.action.label) } } : {}),
          }
        : {};
  const older = key === undefined ? undefined : keyed.get(key);
  notes = [...notes.filter((n) => n.id !== older), { id, text: safeText, ...more }];
  if (key !== undefined) keyed.set(key, id);
  emit();
  return id;
}

/** A note has left the shelf (its time ran out, or it was answered). */
export function toastGone(id: number): void {
  notes = notes.filter((n) => n.id !== id);
  for (const [key, held] of keyed) if (held === id) keyed.delete(key);
  emit();
}

/** Takes the note that holds `key` off the shelf, when what it offered is not true any more. Nothing happens when none holds it. */
export function withdrawToast(key: string): void {
  const id = keyed.get(key);
  if (id !== undefined) toastGone(id);
}

/** The notes on the shelf now. */
export const toastNotes = (): ToastNote[] => notes;

/** Empties the shelf: a test starts from nothing. */
export function clearToasts(): void {
  notes = [];
  keyed.clear();
  emit();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** The shelf, drawn once over the app. */
export function AppToasts() {
  const list = useSyncExternalStore(subscribe, toastNotes, toastNotes);
  return <ToastShelf notes={list} onGone={toastGone} testId="toasts" />;
}
