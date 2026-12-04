// The app's one shelf of toasts (item 327; the redesign's states: "Success" is a toast, and a removal's is one with Undo for 8
// seconds). A page says what happened with `sayToast` and the shelf, mounted once at the app's root, draws it, so a toast
// outlives the page that made it: Undo is still there after the person has left My team. The note, its timing, its Undo and its
// screen-reader sentence are the kit's (packages/ui-kit/src/Toast.tsx).
import { useSyncExternalStore } from "react";
import { ToastShelf, type ToastNote } from "@manut/ui-kit";

let notes: ToastNote[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Puts a note on the shelf, in the past tense and in the person's language, and returns its id. A function is Undo; an object
 *  is one next thing to do ("Give a first job") and the words a screen reader hears. */
export function sayToast(text: string, extra?: (() => void) | Pick<ToastNote, "action" | "say">): number {
  const id = next++;
  const more: Partial<ToastNote> = typeof extra === "function" ? { undo: extra } : (extra ?? {});
  notes = [...notes, { id, text, ...more }];
  emit();
  return id;
}

/** A note has left the shelf (its time ran out, or it was answered). */
export function toastGone(id: number): void {
  notes = notes.filter((n) => n.id !== id);
  emit();
}

/** The notes on the shelf now. */
export const toastNotes = (): ToastNote[] => notes;

/** Empties the shelf: a test starts from nothing. */
export function clearToasts(): void {
  notes = [];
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
