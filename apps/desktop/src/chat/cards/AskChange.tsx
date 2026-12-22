// Change and Ask again on an approval card (item 237n; the canvas's StatesApproval, docs/design/redesign/flows/approvals.md,
// "Say yes, change it, or not now" step 4 and "When an ask ends without you" step 1).
//
// Change turns the card into an editor for the one thing that may change, the words the member would send, with Save and send and
// Cancel. Save and send goes through respond.ts's changeAndSettle: the runtime revises the ask by approval-core's own rule, and only
// then is it answered, so nothing is sent in the first words. The revision is the one the card showed when Change opened; if the ask
// moved on meanwhile the press is refused with a line saying so, and the words stay in the box. ⌘Enter saves, Esc cancels.
//
// Ask again sits on the quiet line of an ask that timed out, when its runtime can prepare it again. It never reopens the old ask:
// the member makes a new one, with a new id, and the line says "Asked again" only once that new card is in the chat.
import { useEffect, useRef, useState } from "react";
import { Spinner } from "@manut/ui-kit";
import { t } from "../../i18n";
import { ASK_WORDS_MAX } from "../../lib/askWords";
import { composing } from "../../lib/ime";
import { focusIfLost } from "../../lib/focusLost";
import { getStore, useStore, type ApprovalItem } from "../../state/store";
import { askAgainOutcome, changeAndSettle } from "./respond";
import { useStillSending } from "./stillSending";

/** The editor Change opens. `onClose` is called on Cancel, Esc and a refusal the person dismisses; the card gives focus back to its
 *  Change button. On a taken answer the card settles and this unmounts. */
export function ChangeEditor({ bot, item, draft, setDraft, ended = false, onClose }: { bot: string; item: ApprovalItem; draft: string; setDraft: (words: string) => void; ended?: boolean; onClose: () => void }) {
  // What the card showed when Change opened: the revision the edit is made from, checked again right before the revise.
  const [opened] = useState(() => ({ revision: item.revision ?? 1 }));
  // The words live in the card, not here: when the ask ends the card swaps this editor into a different place in its tree, which
  // remounts it, and the person's edits must survive that (CodeRabbit on #846).
  const text = draft;
  const setText = setDraft;
  const [busy, setBusy] = useState(false);
  const stillSending = useStillSending(busy);
  const [err, setErr] = useState<string | null>(null);
  // A late answer changes nothing (CodeRabbit rule 1): a press made before this editor closed or unmounted is dropped on return.
  const gen = useRef(0);
  useEffect(() => {
    const g = gen;
    return () => {
      g.current += 1;
    };
  }, []);
  const box = useRef<HTMLTextAreaElement>(null);
  // An editor that mounts because its ask ended is the replacement of one that was already open: it takes the focus only if the old one
  // held it and it was lost with it, so a person who moved on to the composer keeps typing there, not into an ask that is over (#915).
  useEffect(() => {
    if (ended) focusIfLost(box.current);
    // once, when this editor mounts
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async () => {
    // an ask that has ended cannot be answered: the words stay for the person to copy, and nothing is sent
    if (busy || ended) return;
    const mine = ++gen.current;
    // The buttons are disabled while the save is on its way, so the focus moves to the box first, which stays read-only and keeps it:
    // after a refusal the person is back in their words with the reason beside them.
    box.current?.focus();
    setBusy(true);
    setErr(null);
    try {
      const settled = await changeAndSettle(getStore(), bot, { id: item.id, request_id: item.request_id, ask_gen: item.ask_gen, revision: opened.revision }, text, { from: "card" });
      if (gen.current !== mine) return;
      // a taken answer settles the card, which then shows its line; anything else keeps the person's words in the box with why
      if (settled.kind !== "accepted") setErr(settled.words);
    } finally {
      if (gen.current === mine) setBusy(false);
    }
  };
  // A save on its way cannot be called back, so Cancel waits for it: closing then would hide what became of it.
  const cancel = () => {
    if (busy) return;
    gen.current += 1;
    onClose();
  };
  return (
    <form
      className="card-pass card-change"
      data-testid="card-change-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <textarea
        className="card-in card-pass-in"
        value={text}
        rows={3}
        maxLength={ASK_WORDS_MAX}
        ref={box}
        autoFocus={!ended}
        readOnly={busy}
        aria-busy={busy}
        aria-label={t("card.change.label")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // the card's number keys are for its buttons, never for words being written
          e.stopPropagation();
          if (composing(e)) return;
          if (e.key === "Escape") {
            e.preventDefault();
            cancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void save();
          }
        }}
        data-testid="card-change-words"
      />
      <div className="card-acts">
        <button type="submit" className="card-btn soft once" disabled={busy || ended || !text.trim()} aria-busy={busy || undefined} data-testid="card-change-save">
          {busy ? (
            <>
              <Spinner size={12} tone="current" />
              <span>{t("card.sending")}</span>
            </>
          ) : (
            t("card.change.save")
          )}
        </button>
        <button type="button" className="card-btn soft" disabled={busy} onClick={cancel} data-testid="card-change-cancel">
          {t("card.change.cancel")}
        </button>
        {stillSending && (
          <span className="card-note" role="status" data-testid="card-still-sending">
            {t("card.stillSending")}
          </span>
        )}
        {err && (
          <span className="card-err" role="status" data-testid="card-change-err">
            {t("card.notSent", { error: err })}
          </span>
        )}
      </div>
    </form>
  );
}

/** Whether the card offers Change: an open ask whose runtime sent its words and revision, and which offers a yes once. */
export const canChange = (item: ApprovalItem): boolean => item.revision !== undefined && item.words !== undefined && item.choices.includes("once") && !item.outdated;

/** Ask again on the line of an ask that timed out, when its runtime can prepare it again (`askAgain`). */
export function AskAgain({ bot, item }: { bot: string; item: ApprovalItem }) {
  // the new ask's id once the runtime named it; "Asked again" is said only once its card is in this chat (CodeRabbit rule 7)
  const [asked, setAsked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const arrived = useStore().chats[bot]?.items.some((i) => i.kind === "approval" && asked !== null && i.request_id === asked) ?? false;
  const gen = useRef(0);
  useEffect(() => {
    const g = gen;
    return () => {
      g.current += 1;
    };
  }, []);
  // The new card replaces this button with the "Asked again" line while the button may hold the focus: the line takes it, unless the
  // person has moved on (CodeRabbit on #846).
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (arrived) focusIfLost(note.current);
  }, [arrived]);
  const press = async () => {
    if (busy || asked) return;
    const mine = ++gen.current;
    setBusy(true);
    setErr(null);
    try {
      const out = await askAgainOutcome(getStore(), bot, item);
      if (gen.current !== mine) return;
      if (out.kind === "asked") setAsked(out.requestId);
      else setErr(out.words);
    } finally {
      if (gen.current === mine) setBusy(false);
    }
  };
  if (arrived) {
    return (
      <div ref={note} tabIndex={-1} className="card-note" role="status" data-testid="card-asked-again">
        {t("card.again.done")}
      </div>
    );
  }
  return (
    <div className="card-acts">
      {/* aria-disabled, not disabled, while it asks: a disabled button would drop the focus, and `press` ignores a press meanwhile */}
      <button type="button" className="card-btn soft" aria-disabled={busy || asked !== null} onClick={() => void press()} data-testid="card-ask-again">
        {busy || asked ? t("card.again.asking") : t("card.again")}
      </button>
      {err && (
        <span className="card-err" role="status" data-testid="card-ask-again-err">
          {err}
        </span>
      )}
    </div>
  );
}
