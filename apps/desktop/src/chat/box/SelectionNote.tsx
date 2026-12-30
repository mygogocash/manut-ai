// "Add a note" by a selection (item 97). Text selected in one of this chat's answers, or in its lane's pane (the diff, the
// tests, a preview's text), brings a quiet button beside the end of the selection; the button, or ⌘⇧N (Ctrl+Shift+N
// elsewhere) from the keyboard, opens the kit's small popover with one field for the note. Add puts the selection and the note
// above the box as a chip (carry.ts); nothing is sent. The person's own messages, the box and any field are never a source.
// Lines selected in the Diff beside a lane (item 146) are quoted as the patch lines they are and carry the file and the line range
// (activity/diffNote.ts): the popover says where, and the chip keeps it.
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { isMac } from "../../app/shortcuts";
import { composing } from "../../lib/ime";
import { Popover } from "../../ui";
import { pickedFromRange, type NoteAt } from "../activity/diffNote";
import { recordReviewNote } from "../../code/reviewNotes";
import { atText, carry, noteChip, QUOTE_MAX, type NoteChip, type Scope } from "./carry";
import "../cards/cards.css";
import "./carry.css";

/** Where text may be noted: an answer's text, or what a lane's pane marks as a source. */
const NOTE_SOURCES = ".msg.a .b, [data-note-source]";

/** ⌘⇧N on a Mac, Ctrl+Shift+N elsewhere: by where the key stands, so a non-Latin layout has it too. */
export const isNoteKey = (e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean =>
  (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && e.shiftKey && !e.altKey && (e.code === "KeyN" || e.key.toLowerCase() === "n");

interface Picked {
  text: string;
  /** True only when the selection is inside an assistant reply bubble (`.msg.a .b`), not a diff/test/preview source. */
  isReply: boolean;
  /** Where the lines are, when the selection is lines of one file in a diff (item 146); then `text` is those lines as a patch. */
  at?: NoteAt;
  /** Where the selection ends on screen: the button and the popover sit just under it, or above where it starts (`top`) when
   *  the window has no room under it. */
  x: number;
  y: number;
  top: number;
}

/** The selection now, when it lies inside one source within `root`; null otherwise. */
function pickedIn(root: HTMLElement | null, sel: Selection | null): Picked | null {
  if (!root || !sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (!el || !root.contains(el) || !el.closest(NOTE_SOURCES)) return null;
  const text = sel.toString();
  if (!text.trim()) return null;
  const rects = range.getClientRects();
  const end = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
  const first = rects.length ? rects[0] : end;
  // lines of one file in a diff are quoted from the page's own lines, with their marks, and say where they are
  const lines = pickedFromRange(range);
  const isReply = Boolean(el.closest(".msg.a .b"));
  return { text: lines?.quote ?? text, isReply, ...(lines ? { at: lines.at } : {}), x: end.right, y: end.bottom, top: first.top };
}

/** Where a note goes when it is not one chat's box (item 254: a request's diff in Tasks, whose lane may not exist yet): `within` is
 *  the element whose lines may be selected, `into` takes the chip and answers as `carry` does (the reason it was refused, or null),
 *  and `hint` is one line the popover adds to say where the note will wait. The box's own use passes none of them. */
export interface NoteTarget {
  within: RefObject<HTMLElement | null>;
  into: (chip: NoteChip) => "notes" | "threads" | "same" | null;
  hint?: string;
  /** Revision identifier attached to notes created in this review target (UX E04, #1118). */
  revision?: string;
}

export function SelectionNote({ chatKey, scope, box, target, onDone }: { chatKey: string; scope: Scope; box: RefObject<HTMLElement | null>; target?: NoteTarget; onDone?: () => void }) {
  const [sel, setSel] = useState<Picked | null>(null);
  const [open, setOpen] = useState<Picked | null>(null);
  const [note, setNote] = useState("");
  const [full, setFull] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // the chat and, for a lane, the pane beside it: the selection must be in there
  const root = () => target?.within.current ?? box.current?.closest<HTMLElement>(".ss-lane-body") ?? box.current?.closest<HTMLElement>(".pane") ?? null;
  const rootRef = useRef(root);
  rootRef.current = root;
  const openRef = useRef(open);
  openRef.current = open;
  const selRef = useRef(sel);
  selRef.current = sel;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const start = (p: Picked) => {
    setOpen(p);
    setNote("");
    setFull(false);
  };

  useEffect(() => {
    const onSel = () => setSel(pickedIn(rootRef.current(), document.getSelection()));
    const onKey = (e: KeyboardEvent) => {
      if (composing(e)) return;
      if (e.key === "Escape" && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.altKey && selRef.current && !openRef.current) {
        if (
          e.target instanceof Element &&
          e.target.closest(
            'input, textarea, select, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [contenteditable]:not([contenteditable="false"]), .cm-editor, .monaco-editor, [data-code-editor]',
          )
        ) {
          return;
        }
        e.preventDefault();
        document.getSelection()?.removeAllRanges();
        setSel(null);
        onDoneRef.current?.();
        return;
      }
      if (!isNoteKey(e, isMac()) || openRef.current) return;
      const p = selRef.current ?? pickedIn(rootRef.current(), document.getSelection());
      if (!p) return;
      e.preventDefault();
      start(p);
    };
    document.addEventListener("selectionchange", onSel);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("selectionchange", onSel);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const close = (focusBox: boolean) => {
    setOpen(null);
    if (focusBox) onDone?.();
  };
  const commit = (picked: Picked, noteText: string) => {
    const revEl = rootRef.current()?.querySelector<HTMLElement>("[data-revision]") ?? rootRef.current()?.closest<HTMLElement>("[data-revision]");
    const anchorRev = target?.revision ?? revEl?.dataset.revision ?? undefined;
    const meta = anchorRev || picked.at ? { anchorRev: anchorRev ?? "local", anchorStatus: "valid" as const } : undefined;
    const chip = noteChip(picked.text, noteText, scope, undefined, picked.at, meta);
    if (!chip) return close(true);
    if ((target ? target.into(chip) : carry(chatKey, chip)) === "notes") {
      setOpen(picked);
      setNote(noteText);
      setFull(true);
      return;
    }
    if (!target && picked.at) recordReviewNote(chatKey, chip, { kind: "code", rev: meta?.anchorRev });
    document.getSelection()?.removeAllRanges();
    setSel(null);
    close(true);
  };
  const add = () => {
    if (!open) return;
    commit(open, note);
  };

  const at = open ?? sel;
  if (!at) return null;
  // kept inside the window: the popover is 280px wide and about 200px high; with no room under the selection (an answer just
  // above the box) the button and the popover go above where it starts
  const left = Math.max(8, Math.min(at.x - 12, window.innerWidth - 296));
  const under = at.y + 210 < window.innerHeight;
  // above: the button sits over the selection's first line; the open popover grows up from just above it
  const top = under ? at.y + 6 : open ? at.top - 6 : Math.max(8, at.top - 34);
  return createPortal(
    <div className="sn-at" style={{ left, top }} data-testid="note-at" data-side={under ? "bottom" : "top"}>
      {!open && (
        <span
          style={{ display: "inline-flex", gap: "4px" }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !composing(e)) {
              e.preventDefault();
              e.stopPropagation();
              document.getSelection()?.removeAllRanges();
              setSel(null);
              onDone?.();
            }
          }}
        >
          {!target && sel?.isReply && (
            <button
              type="button"
              className="sn-add"
              title={t("box.quoteReplyTip")}
              // pressing it must not drop the selection it is for
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => sel && commit(sel, "")}
              data-testid="note-reply"
            >
              {t("box.quoteReply")}
            </button>
          )}
          <button
            ref={trigger}
            type="button"
            className="sn-add"
            title={t("carry.addTip", { key: isMac() ? "⌘⇧N" : "Ctrl+Shift+N" })}
            // pressing it must not drop the selection it is for
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => sel && start(sel)}
            data-testid="note-add"
          >
            {t("carry.add")}
          </button>
        </span>
      )}
      <Popover open={!!open} onClose={(why) => close(why === "escape")} side={under ? "bottom" : "top"} align="left" width={280} label={t("carry.add")} className="sn-pop">
        <form
          className="sn-form"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
          data-testid="note-pop"
        >
          <input
            className="sn-field"
            autoFocus
            value={note}
            maxLength={500}
            placeholder={t("carry.notePlaceholder")}
            aria-label={t("carry.noteAria")}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              // Enter in a field whose words are still being composed (Japanese, Korean) finishes the word, not the note
              if (e.key === "Enter" && composing(e)) e.preventDefault();
              // Esc closes the note and nothing else (never a running answer's Stop, app/shortcuts.ts)
              if (e.key === "Escape" && !composing(e)) {
                e.preventDefault();
                close(true);
              }
            }}
            data-testid="note-field"
          />
          <p className="sn-line">{t("carry.what")}</p>
          {open?.at && (
            <p className="sn-line sn-place" data-testid="note-at-place">
              {t("carry.at.line", { place: atText(open.at) })}
            </p>
          )}
          {target?.hint && (
            <p className="sn-line" data-testid="note-hint">
              {target.hint}
            </p>
          )}
          {open && open.text.length > QUOTE_MAX && (
            <p className="sn-line" data-testid="note-long">
              {t("carry.long", { max: QUOTE_MAX.toLocaleString("en-US") })}
            </p>
          )}
          {full && (
            <p className="sn-line sn-full" role="alert" data-testid="note-full">
              {t("carry.full")}
            </p>
          )}
          <div className="sn-row">
            <button type="submit" className="card-btn" data-testid="note-save">
              {t("carry.save")}
            </button>
          </div>
        </form>
      </Popover>
    </div>,
    document.body,
  );
}
