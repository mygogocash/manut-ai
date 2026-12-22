// An approval as a bottom sheet (item 330; machines.md, "Approve on the phone", and the design system's BottomSheet): the
// ask whole, as the Mac's card shows it, then full-width buttons, the action first. Its answers are the card's own and go
// the card's one way, `MacRemote.allowOnce` and `no`, which the Mac settles through approval-core as it settles its own
// card's: the sheet adds a place to press them, never a second way to answer.
//
// Closing it is never an answer (the flow's "Swiped down" state): a swipe down on its top, a tap outside it, Escape and
// Answer later each only close it, the card keeps waiting in the chat with its own buttons, and the sheet does not come
// back for that ask by itself. While an answer is on its way nothing closes it ("the sheet can't be swiped away for that
// second"); it closes itself once the answer has settled (PhoneFrame, model.ts `sheetDone`).
//
// It does not travel as it arrives: it fades in where it stands (`mo-fade`, the Arrive move with no distance, in the
// desktop's motion.css). The motion rules keep approvals still, and a button that is still moving under a thumb is how a
// wrong one gets pressed; the design system's BottomSheet page says "rises", and the safer reading wins
// (docs/decisions/330-redesign-phone.md).
import type { ApprovalAsk, AskState, MacRemote } from "@manut/machine-client";
import { Button } from "@manut/ui-kit";
import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { approvalWords, CommandBox, NoteBanner, PlainFiles } from "../asks/AskCards";
import type { MacStrings } from "../strings/mac";
import type { FrameWords } from "../strings/frame";
import { useSwipe } from "./hooks";
import { approvalOffer } from "./model";

/** Keeps Tab inside `box`: from its last control to its first, and back. What is behind it is inert besides. */
export function keepTab(e: KeyboardEvent<HTMLElement>, box: HTMLElement | null): void {
  if (e.key !== "Tab" || !box) return;
  // A control with a negative tab stop (a roving radio that is not the checked one) is not reached by Tab, so it is never the first
  // or the last: counting it would send Tab from the true last control out of the dialog.
  const all = [...box.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])")].filter((el) => el.tabIndex >= 0);
  if (all.length === 0) return;
  const first = all[0]!, last = all[all.length - 1]!;
  if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

export function AskSheet({ m, words, ask, state, remote, live, close }: {
  m: MacStrings;
  words: FrameWords;
  ask: ApprovalAsk;
  state: AskState | null;
  remote: MacRemote;
  /** The Mac has answered for this chat on the link that is up (model.ts `chatLive`). */
  live: boolean;
  /** Closes the sheet and nothing else. */
  close: () => void;
}) {
  const offer = approvalOffer(ask, state, remote, live);
  const busy = offer.busy !== null;
  const box = useRef<HTMLElement>(null);
  // Synchronous single-submit guard per action, ask id, and revision so rapid double-taps on the same button cannot
  // dispatch twice before `state.busy` commits (`busy` also blocks cross-button presses once MacRemote updates state).
  const submitting = useRef<Set<string>>(new Set());
  const attemptKey = `${ask.id}@${ask.revision}`;
  useEffect(() => {
    submitting.current.clear();
  }, [attemptKey, ask.open, live]);
  const submit = (action: "allow" | "no") => {
    const actionKey = `${attemptKey}:${action}`;
    if (submitting.current.has(actionKey) || busy || !offer.answerable || offer.settled || !ask.open || !live) return;
    submitting.current.add(actionKey);
    void Promise.resolve(action === "allow" ? remote.allowOnce(ask.id) : remote.no(ask.id)).finally(() => {
      submitting.current.delete(actionKey);
    });
  };
  const base = useId();
  const titleId = `${base}-title`, detailId = `${base}-detail`;
  const shut = () => {
    if (!busy) close();
  };
  const swipe = useSwipe((way) => {
    if (way === "down") shut();
  });
  // The sheet takes the focus as it opens, so a screen reader reads the whole ask, its title then the rest, before the
  // buttons (the flow's last block), and gives it back to what had it when it goes, so a person is not left at the top of
  // the page.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
  return (
    <>
      <div className="pf-scrim pf-sheet-scrim mo-fade" data-open aria-hidden="true" onClick={shut} data-testid="phone-sheet-scrim" />
      <section
        ref={box}
        className="pf-sheet mo-fade"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={detailId}
        aria-busy={busy || undefined}
        tabIndex={-1}
        data-testid="phone-sheet"
        data-ask={ask.id}
        data-revision={ask.revision}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            shut();
          } else keepTab(e, box.current);
        }}
      >
        <div className="pf-sheet-grab" aria-hidden="true" data-testid="phone-sheet-grab" {...swipe} />
        <div className="pf-sheet-body">
          <div className="pf-sheet-ask">
            <h2 id={titleId} className="pf-sheet-title">
              {approvalWords(m, ask)}
            </h2>
            <div id={detailId} className="pf-sheet-detail">
              {ask.from && <p className="pf-sheet-from">{m.askedBy(ask.from)}</p>}
              <PlainFiles ask={ask} />
              {ask.command && <CommandBox text={ask.command} testId="phone-sheet-command" />}
              {ask.long && <p className="hint pf-flat">{m.tooLongHere}</p>}
              {ask.keyed && <p className="hint pf-flat">{m.keyedHere}</p>}
              {ask.hidden && <p className="hint pf-flat">{m.hiddenHere}</p>}
              {ask.plan && <p className="pf-sheet-plan">{ask.plan}</p>}
              {ask.cwd && <p className="hint pf-flat pf-wrap">{m.inCwd(ask.cwd)}</p>}
            </div>
          </div>
          {state?.note ? <NoteBanner m={m} note={state.note} /> : !ask.open ? <NoteBanner m={m} note="closed" /> : null}
          {!live && !offer.settled && <p className="hint pf-flat">{m.answerWhenBack}</p>}
          {live && !offer.answerable && !offer.settled && !state?.confirm && <p className="hint pf-flat">{m.onlyOnMac}</p>}
        </div>
        <div className="pf-sheet-buttons">
          {state?.confirm && live && ask.open ? (
            // The passkey prompt was closed or did not open: it opens again only inside a tap, as iOS requires.
            <Button kind="primary" onClick={() => state.confirm?.()} testId="phone-sheet-confirm">
              {m.confirm}
            </Button>
          ) : offer.answerable && !offer.settled ? (
            <>
              {offer.once && (
                <Button
                  kind="primary"
                  busy={offer.busy === "allow"}
                  busyLabel={m.allowing}
                  disabled={busy && offer.busy !== "allow"}
                  onClick={() => submit("allow")}
                  testId="phone-sheet-allow"
                >
                  {m.allowOnce}
                </Button>
              )}
              {offer.no && (
                <Button
                  kind="secondary"
                  busy={offer.busy === "no"}
                  busyLabel={m.sayingNo}
                  disabled={busy && offer.busy !== "no"}
                  onClick={() => submit("no")}
                  testId="phone-sheet-no"
                >
                  {m.no}
                </Button>
              )}
            </>
          ) : null}
          <Button kind="quiet" disabled={busy} onClick={shut} testId="phone-sheet-later">
            {words["phone.answerLater"]}
          </Button>
        </div>
      </section>
    </>
  );
}
