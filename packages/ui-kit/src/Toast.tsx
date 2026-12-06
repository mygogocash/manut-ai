// The toast (the design system's Toast; the board's Success pattern): a short note at the bottom centre that something
// happened, one line in the past tense ("Chat deleted"), with Undo when it can be undone. It stays 4 seconds, 8 with
// Undo, and the time stops while the pointer is on it or the focus is in it, so nobody loses the Undo they were
// reaching for. It rises in once and fades out (the Rise and the Leave moves); with reduced motion it appears and goes.
// It is never for an error that needs action (that is a Banner) and never for an approval.
//
// A screen reader hears each note once, politely, with its action ("Removed. Undo available."), from one live region
// that only speaks what is added to it, so a note leaving says nothing and an older one is not read again.
import { useCallback, useEffect, useRef, useState } from "react";
import { useLeaving } from "./leave";
import { useKitWords } from "./words";

export interface ToastNote {
  id: number;
  /** One line, past tense: "Chat deleted". */
  text: string;
  /** It can be undone: the toast shows Undo and stays 8 seconds. */
  undo?: (() => void) | undefined;
  /** One thing to do next ("Give a first job"), beside the note, in the person's language: a quiet button that does it and
   *  closes the toast. It stays 8 seconds, like Undo, since the person has to reach for it. */
  action?: { label: string; run: () => void } | undefined;
  /** What a screen reader hears instead of the note's own words, for a note whose sentence the host has to make ("Nok joined
   *  your team"): the kit has no words for what an action means. */
  say?: string | undefined;
}

/** How long a note stays: 4 seconds, and 8 when it can be undone (the board's Timing). */
export const TOAST_MS = 4000;
export const TOAST_UNDO_MS = 8000;

/** The note without the full stop it may end with. The dictionary's sentence joins the note to "Undo available" with a stop of
 *  its own (how the two join is the language's), so a note that ends with one would be read with a double stop. */
export function withoutStop(text: string): string {
  // Whitespace goes only when a stop stands before it: a note with none is returned as it came. A loop and not a pattern
  // (`/[.。]+\s*$/u`), which backtracks over a long run of stops that a letter ends (CodeQL alert 65, js/polynomial-redos).
  const end = text.trimEnd().length;
  if (end === 0 || (text[end - 1] !== "." && text[end - 1] !== "。")) return text;
  let cut = end;
  while (cut > 0 && (text[cut - 1] === "." || text[cut - 1] === "。")) cut--;
  return text.slice(0, cut);
}

/** The notes on show and how to add and remove one; a host keeps one list near its root and one shelf to draw it. */
export function useToasts() {
  const [notes, setNotes] = useState<ToastNote[]>([]);
  const next = useRef(1);
  const say = useCallback((text: string, undo?: (() => void) | Pick<ToastNote, "action" | "say">) => {
    const id = next.current++;
    // a function is Undo, as it always was; an object carries the next thing to do and the words a screen reader hears
    const extra: Partial<ToastNote> = typeof undo === "function" ? { undo } : (undo ?? {});
    setNotes((ns) => [...ns, { id, text, ...extra }]);
    return id;
  }, []);
  const gone = useCallback((id: number) => setNotes((ns) => ns.filter((n) => n.id !== id)), []);
  return { notes, say, gone };
}

export interface ToastShelfProps {
  notes: ToastNote[];
  /** A note has left: take it off the list. */
  onGone: (id: number) => void;
  /** Drawn where it stands rather than fixed at the bottom centre (a gallery). */
  inline?: boolean | undefined;
  testId?: string | undefined;
}

export function ToastShelf({ notes, onGone, inline, testId }: ToastShelfProps) {
  const words = useKitWords();
  return (
    <div className="k-toasts" data-inline={inline ? "" : undefined} data-testid={testId}>
      <div role="status" aria-atomic="false" className="k-vh">
        {notes.map((n) => (
          <span key={n.id}>{n.say ?? (n.undo ? words.undoAvailable(withoutStop(n.text)) : n.text)}</span>
        ))}
      </div>
      {notes.map((n) => (
        <Toast key={n.id} note={n} onGone={onGone} />
      ))}
    </div>
  );
}

function Toast({ note, onGone }: { note: ToastNote; onGone: (id: number) => void }) {
  const words = useKitWords();
  const [open, setOpen] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const { drawn, leaving } = useLeaving(open);
  // what is left of its time: it runs while nobody holds it, and stops where it was while someone does
  const left = useRef(note.undo || note.action ? TOAST_UNDO_MS : TOAST_MS);
  const held = hovered || focused;

  useEffect(() => {
    if (!open || held) return;
    const start = Date.now();
    const h = setTimeout(() => setOpen(false), left.current);
    return () => {
      clearTimeout(h);
      left.current -= Date.now() - start;
    };
  }, [open, held]);

  useEffect(() => {
    if (!drawn) onGone(note.id);
  }, [drawn, onGone, note.id]);

  if (!drawn) return null;
  return (
    <div
      className="k-toast"
      data-leaving={leaving ? "" : undefined}
      inert={leaving || undefined}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <span className="k-toast-msg">{note.text}</span>
      {note.undo ? (
        <button
          type="button"
          className="k-toast-act"
          onClick={() => {
            note.undo?.();
            setOpen(false);
          }}
        >
          {words.undo}
        </button>
      ) : null}
      {note.action ? (
        <button
          type="button"
          className="k-toast-act"
          onClick={() => {
            note.action?.run();
            setOpen(false);
          }}
        >
          {note.action.label}
        </button>
      ) : null}
    </div>
  );
}
