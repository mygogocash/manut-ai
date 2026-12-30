// The composer's + and the sheet it opens (item 343): what works now, a text file or pasted text sent with the next message
// to the workspace's chat with Manut (attachRules.ts has the rules). The sheet says plainly that pictures and other files are not
// sent yet, rather than offering a button that would be refused. It sends nothing itself: `onAttach` hands the file to the
// page, which shows it above the box (`AttachedChip`) and sends it with the words.
//
// The sheet opens in the foot, above the box, and does not slide or cover the page: it is not an approval sheet, and the
// foot already docks over the keyboard. Escape or Cancel closes it, and the focus goes back to the +.
import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { attachFile, attachText, FILE_MAX_CHARS, TEXT_ACCEPT, type AttachRefusal, type Attachment } from "./attachRules";
import { CloseIcon, PlusIcon } from "../frame/icons";
import "./chat.css";

export interface AttachWords {
  /** The + button's name. */
  readonly attach: string;
  readonly title: string;
  readonly chooseFile: string;
  readonly pasteLabel: string;
  readonly nameLabel: string;
  readonly addPasted: string;
  readonly cancel: string;
  /** That pictures and other files are not sent yet. */
  readonly textOnly: string;
  readonly remove: (name: string) => string;
  readonly chars: (count: number) => string;
  readonly why: Readonly<Record<AttachRefusal, string>>;
}

/** The + and its sheet's state, for a page that takes a file: `plus` goes in the composer before the box, `sheet` in the foot
 *  above it. `held` is a file already attached: the + then waits, since a message carries one. */
export function useAttach({ words, disabled, held, onAttach, onAfterAttach, onCloseFocus }: {
  words: AttachWords;
  disabled: boolean;
  held: boolean;
  onAttach: (file: Attachment) => void;
  /** Moves focus to an enabled control (such as the composer input) right before attaching disables the `+` opener. */
  onAfterAttach?: () => void;
  /** Moves focus to an enabled fallback control (such as the composer input) if `+` is disabled when closing. */
  onCloseFocus?: () => void;
}): { plus: ReactNode; sheet: ReactNode } {
  const [open, setOpen] = useState(false);
  const plusRef = useRef<HTMLButtonElement>(null);
  const sheetId = useId();
  // Reset open whenever a file or collapsed paste chip becomes held so removing it later never spontaneously
  // reopens the sheet or steals focus from the composer.
  useEffect(() => {
    if (held) setOpen(false);
  }, [held]);
  const shown = open && !held;
  const close = () => {
    setOpen(false);
    if ((disabled || held || plusRef.current?.disabled) && onCloseFocus) onCloseFocus();
    else plusRef.current?.focus();
  };
  const plus = (
    <button
      ref={plusRef}
      type="button"
      className="pc-plus"
      aria-label={words.attach}
      aria-expanded={shown}
      aria-controls={shown ? sheetId : undefined}
      disabled={disabled || held}
      onClick={() => setOpen((was) => !was)}
      data-testid="chat-attach"
    >
      <PlusIcon />
    </button>
  );
  const sheet = shown ? (
    <AttachSheet
      id={sheetId}
      words={words}
      close={close}
      attach={(file) => {
        // Move focus to the enabled destination before state disables `+` so keyboard focus never drops to body.
        if (onAfterAttach) onAfterAttach();
        else plusRef.current?.focus();
        onAttach(file);
        setOpen(false);
      }}
    />
  ) : null;
  return { plus, sheet };
}

function AttachSheet({ id, words, close, attach }: { id: string; words: AttachWords; close: () => void; attach: (file: Attachment) => void }) {
  const [said, setSaid] = useState<AttachRefusal | null>(null);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [reading, setReading] = useState(false);
  const titleId = useId();
  const nameId = useId();
  const textId = useId();
  const chooser = useRef<HTMLInputElement>(null);
  const firstBtn = useRef<HTMLButtonElement>(null);
  // Whether the sheet is still open: a read that finishes after Cancel or Escape must not attach what the person gave up
  // (CodeRabbit on #759, rule 1).
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    // Move keyboard focus into the sheet on open, to its first control.
    firstBtn.current?.focus();
    return () => {
      shown.current = false;
    };
  }, []);
  const chosen = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // The same file chosen again must fire again.
    e.target.value = "";
    if (!file) return;
    setReading(true);
    const read = await attachFile(file);
    if (!shown.current) return;
    setReading(false);
    if (read.ok) attach(read.file);
    else setSaid(read.why);
  };
  const pasted = () => {
    const read = attachText(name, text);
    if (read.ok) attach(read.file);
    else setSaid(read.why);
  };
  return (
    <section
      id={id}
      className="pc-attach"
      role="group"
      aria-labelledby={titleId}
      data-testid="chat-attach-sheet"
      // An inline group, not a dialog: the page behind stays reachable and Tab leaves the sheet in order. Escape closes it and
      // focus returns to the + that opened it.
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
          return;
        }
      }}
    >
      <h2 id={titleId} className="pc-attach-title">
        {words.title}
      </h2>
      <input ref={chooser} type="file" accept={TEXT_ACCEPT} className="k-vh" tabIndex={-1} aria-hidden="true" onChange={(e) => void chosen(e)} data-testid="chat-attach-input" />
      <button ref={firstBtn} type="button" className="pc-attach-btn" onClick={() => chooser.current?.click()} disabled={reading} aria-busy={reading || undefined} data-testid="chat-attach-file">
        {words.chooseFile}
      </button>
      <label htmlFor={textId} className="pc-attach-label">
        {words.pasteLabel}
      </label>
      <textarea id={textId} className="pc-field" rows={3} value={text} maxLength={FILE_MAX_CHARS * 2} onChange={(e) => setText(e.target.value)} data-testid="chat-attach-text" />
      <label htmlFor={nameId} className="pc-attach-label">
        {words.nameLabel}
      </label>
      <input id={nameId} className="pc-field" value={name} onChange={(e) => setName(e.target.value)} data-testid="chat-attach-name" />
      {said && (
        <p className="pc-attach-said" role="alert" data-testid="chat-attach-refused">
          {words.why[said]}
        </p>
      )}
      <p className="pc-attach-note">{words.textOnly}</p>
      <div className="pc-attach-acts">
        <button type="button" className="pc-attach-btn" onClick={close} data-testid="chat-attach-cancel">
          {words.cancel}
        </button>
        <button type="button" className="pc-attach-btn" onClick={pasted} disabled={text.trim() === ""} data-testid="chat-attach-add">
          {words.addPasted}
        </button>
      </div>
    </section>
  );
}

/** The file going with the next message, above the box, with its length and a button that takes it off. */
export function AttachedChip({ words, file, onRemove }: { words: AttachWords; file: Attachment; onRemove: () => void }) {
  return (
    <div className="pc-chip" data-testid="chat-attached">
      <span className="pc-chip-name">{file.name}</span>
      <span className="pc-chip-size">{words.chars([...file.text].length)}</span>
      <button type="button" className="pc-chip-x" aria-label={words.remove(file.name)} onClick={onRemove} data-testid="chat-attached-remove">
        <CloseIcon />
      </button>
    </div>
  );
}
