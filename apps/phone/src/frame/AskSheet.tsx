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
// It does not move as it arrives: the redesign's motion rules keep approvals still, so an ask is never caught mid-slide.
import type { ApprovalAsk, AskState, MacRemote } from "@manut/machine-client";
import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { CommandBox, NoteBanner } from "../../../web/src/app/mac/MacTab";
import type { MacStrings } from "../../../web/src/app/strings";
import { Pulse } from "../../../web/src/ui/owner";
import type { FrameWords } from "../strings";
import { useSwipe } from "./hooks";
import { approvalOffer } from "./model";

/** Keeps Tab inside `box`: from its last control to its first, and back. What is behind it is inert besides. */
export function keepTab(e: KeyboardEvent<HTMLElement>, box: HTMLElement | null): void {
  if (e.key !== "Tab" || !box) return;
  const all = [...box.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])")];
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
  const base = useId();
  const titleId = `${base}-title`, detailId = `${base}-detail`;
  const shut = () => {
    if (!busy) close();
  };
  const swipe = useSwipe((way) => {
    if (way === "down") shut();
  });
  // The sheet takes the focus as it opens, so a screen reader reads the whole ask, its title then the rest, before the
  // buttons (the flow's last block).
  useEffect(() => box.current?.focus(), []);
  return (
    <>
      <div className="pf-scrim pf-sheet-scrim" aria-hidden="true" onClick={shut} data-testid="phone-sheet-scrim" />
      <section
        ref={box}
        className="pf-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={detailId}
        aria-busy={busy || undefined}
        tabIndex={-1}
        data-testid="phone-sheet"
        data-ask={ask.id}
        onKeyDown={(e) => keepTab(e, box.current)}
      >
        <div className="pf-sheet-grab" aria-hidden="true" data-testid="phone-sheet-grab" {...swipe} />
        <div className="pf-sheet-body">
          <div className="pf-sheet-ask">
            <h2 id={titleId} className="big" style={{ margin: 0, overflowWrap: "anywhere" }}>
              {ask.plan ? m.startPlan : ask.title || m.approvalNeeded}
            </h2>
            <div id={detailId} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {ask.from && <p className="pf-sheet-from">{m.askedBy(ask.from)}</p>}
              {ask.command && <CommandBox text={ask.command} testId="phone-sheet-command" />}
              {ask.long && <p className="hint" style={{ margin: 0 }}>{m.tooLongHere}</p>}
              {ask.keyed && <p className="hint" style={{ margin: 0 }}>{m.keyedHere}</p>}
              {ask.hidden && <p className="hint" style={{ margin: 0 }}>{m.hiddenHere}</p>}
              {ask.plan && <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{ask.plan}</p>}
              {ask.cwd && <p className="hint" style={{ margin: 0, overflowWrap: "anywhere" }}>{m.inCwd(ask.cwd)}</p>}
            </div>
          </div>
          {state?.note && <NoteBanner m={m} note={state.note} />}
          {!live && !offer.settled && <p className="hint" style={{ margin: 0 }}>{m.answerWhenBack}</p>}
          {live && !offer.answerable && !offer.settled && !state?.confirm && <p className="hint" style={{ margin: 0 }}>{m.onlyOnMac}</p>}
        </div>
        <div className="pf-sheet-buttons">
          {state?.confirm && live ? (
            // The passkey prompt was closed or did not open: it opens again only inside a tap, as iOS requires.
            <button type="button" className="btn dark pf-wide" onClick={() => state.confirm?.()}>
              {m.confirm}
            </button>
          ) : offer.answerable && !offer.settled ? (
            <>
              {offer.once && (
                <button type="button" className="btn dark pf-wide" disabled={busy} aria-busy={offer.busy === "allow" || undefined} onClick={() => void remote.allowOnce(ask.id)}>
                  {offer.busy === "allow" ? (
                    <>
                      <Pulse />
                      {m.allowing}
                    </>
                  ) : (
                    m.allowOnce
                  )}
                </button>
              )}
              {offer.no && (
                <button type="button" className="btn pf-wide" disabled={busy} aria-busy={offer.busy === "no" || undefined} onClick={() => void remote.no(ask.id)}>
                  {offer.busy === "no" ? (
                    <>
                      <Pulse />
                      {m.sayingNo}
                    </>
                  ) : (
                    m.no
                  )}
                </button>
              )}
            </>
          ) : null}
          <button type="button" className="btn ghost pf-wide" disabled={busy} onClick={shut} data-testid="phone-sheet-later">
            {words["phone.answerLater"]}
          </button>
        </div>
      </section>
    </>
  );
}
