// Member desk bottom sheet on the phone (item 387a Part 2; docs/design/team-first, "The desk" rules 2–6 & 10):
// - Uses `.pf-drag-sheet` (sliding, finger-following non-approval sheet; NEVER `.pf-sheet`, which stays reserved for
//   stationary approval sheets under shellCss Rule 4).
// - Page in hand FIRST (with member face, heading, optional source, and "Back to now" when looking back at a step).
// - Colleague-style finding headline under the page (omitted if identical to the lone step below so nothing repeats).
// - Stop button while working; once stopped, shows truthful "Stopped" / "Stopped. Nothing was sent" with `data-busy="false"`.
// - Deduplicated step list where tapping a finished step opens its page in hand for lookback.
// - Truthful typed-during-work notice (live service "after this job" vs Practice "next").
// - Strictly inspection + Stop only: NEVER approves, declines, sends, posts, or pays.
import { useEffect, useId, useRef, useState } from "react";
import { keepTab } from "../frame/AskSheet";
import { MemberFace } from "../frame/Face";
import { useSheetDrag } from "../frame/hooks";
import { CloseIcon, StopIcon } from "../frame/icons";
import { safeLine } from "../screens/home/teamHomeModel";
import { fill } from "../strings/frame";
import type { DeskSheetWords } from "../strings/deskSheet";
import {
  dedupePhoneDeskSteps,
  phoneDeskHeadline,
  phoneDeskPageInHand,
  type PhoneDeskSnapshot,
} from "./deskModel";
import "./desk.css";

export interface DeskSheetProps {
  desk: PhoneDeskSnapshot;
  words: DeskSheetWords;
  open: boolean;
  /** Whether Stop is available for this live working run. */
  canStop?: boolean;
  stopping?: boolean;
  onStop?: () => void;
  /** Optional truthful notice for messages typed while the member works (rule 6 / item 384d). */
  typedNotice?: string | null;
  onClose: () => void;
}

export function DeskSheet({
  desk,
  words,
  open,
  canStop = false,
  stopping = false,
  onStop,
  typedNotice = null,
  onClose,
}: DeskSheetProps) {
  const [lookbackIndex, setLookbackIndex] = useState<number | null>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const stepsHeadingId = useId();

  // Reset lookback if the underlying step list shrinks past the selected index or the sheet closes.
  useEffect(() => {
    if (!open) {
      setLookbackIndex(null);
      return;
    }
    if (lookbackIndex !== null && lookbackIndex >= desk.steps.length) {
      setLookbackIndex(null);
    }
  }, [open, lookbackIndex, desk.steps.length]);

  // Focus dialog on open and return focus to whatever opened it on close.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);

  const drag = useSheetDrag({
    direction: "down",
    surface: sheetRef,
    scrim: scrimRef,
    enabled: open,
    onComplete: onClose,
  });

  if (!open) return null;

  const steps = dedupePhoneDeskSteps(desk.steps);
  const page = phoneDeskPageInHand(desk, lookbackIndex, words);
  const headline = phoneDeskHeadline(desk, steps, words);
  const faceState = page.busy ? "work" : page.mode === "waiting" ? "ask" : "idle";
  const showStop = canStop && Boolean(onStop) && desk.stage === "working";
  const statusWord =
    desk.stage === "working"
      ? words.workingStatus
      : desk.stage === "waiting"
        ? words.waitingStatus
        : desk.stage === "stopped"
          ? words.stoppedStatus
          : words.doneStatus;

  return (
    <>
      <div
        ref={scrimRef}
        className="pf-scrim pf-modal-scrim"
        data-open="true"
        aria-hidden="true"
        onClick={onClose}
        data-testid="phone-desk-scrim"
      />
      <section
        ref={sheetRef}
        className="pf-drag-sheet dk-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        data-testid="phone-desk-sheet"
        data-mode={page.mode}
        data-stage={desk.stage}
        data-busy={page.busy ? "true" : "false"}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          } else {
            keepTab(e, sheetRef.current);
          }
        }}
        {...drag}
      >
        <div className="dk-grab" aria-hidden="true" />
        <header className="dk-header">
          <div className="dk-title-wrap">
            <MemberFace member={desk.member} state={faceState} size={28} />
            <div className="dk-title-text">
              <h2 id={headingId} className="dk-title" data-testid="phone-desk-title">
                {desk.name}
              </h2>
              <span className="dk-status-line">
                {page.busy && <span className="dk-dot work" aria-hidden="true" />}
                {desk.stage === "waiting" && <span className="dk-dot wait" aria-hidden="true" />}
                <span>{statusWord}</span>
              </span>
            </div>
          </div>
          <div className="dk-header-acts">
            {showStop && onStop && (
              <button
                type="button"
                className="dk-stop-btn"
                disabled={stopping}
                aria-busy={stopping || undefined}
                onClick={onStop}
                data-testid="phone-desk-stop"
              >
                <StopIcon />
                <span>{stopping ? words.stopping : words.stop}</span>
              </button>
            )}
            <button
              type="button"
              className="dk-close-btn"
              aria-label={words.closeDesk}
              onClick={onClose}
              data-testid="phone-desk-close"
            >
              <CloseIcon />
            </button>
          </div>
        </header>

        <div className="dk-body">
          {/* Rule 2: Page in hand comes first. */}
          <section
            className="dk-page"
            aria-label={words.pageLabel}
            data-testid="phone-desk-page"
            data-mode={page.mode}
          >
            <div className="dk-page-head">
              <span className="dk-page-heading" data-testid="phone-desk-page-heading">
                {page.heading}
              </span>
              {page.source && (
                <span className="dk-page-source" data-testid="phone-desk-page-source">
                  {page.source}
                </span>
              )}
              {page.mode === "lookback" && (
                <button
                  type="button"
                  className="dk-back-btn"
                  onClick={() => setLookbackIndex(null)}
                  data-testid="phone-desk-back-to-now"
                >
                  {words.backToNow}
                </button>
              )}
            </div>
            <p className="dk-page-content" data-testid="phone-desk-page-content">
              {page.content}
            </p>
          </section>

          {/* Rule 3: Colleague-style finding headline (never repeats a lone identical step). */}
          {!headline.matchesSingleStep && (
            <div
              className="dk-headline"
              data-stopped={headline.stopped ? "true" : undefined}
              data-testid="phone-desk-headline"
            >
              {page.busy && <span className="dk-dot work" aria-hidden="true" />}
              <p className="dk-headline-text">{headline.text}</p>
            </div>
          )}

          {/* Rule 6: Truthful note for words typed while working. */}
          {typedNotice && (
            <p className="dk-typed" role="status" data-testid="phone-desk-typed">
              {typedNotice}
            </p>
          )}

          {/* Rule 5: Deduplicated step list; tapping a step opens its page in hand for lookback. */}
          {steps.length > 0 && (
            <section className="dk-steps-section" aria-labelledby={stepsHeadingId}>
              <h3 id={stepsHeadingId} className="pf-day dk-steps-heading">
                {words.stepsHeading}
              </h3>
              <ol className="dk-steps" data-testid="phone-desk-steps">
                {steps.map(({ step, rawIndex }) => {
                  const selected = lookbackIndex === rawIndex;
                  const label = safeLine(step.words) || fill(words.pageStep, { n: rawIndex + 1 });
                  const stepStatus =
                    step.state === "working"
                      ? words.workingStatus
                      : step.state === "stopped"
                        ? words.stoppedStatus
                        : words.doneStatus;
                  return (
                    <li key={step.id} className="dk-step-item">
                      <button
                        type="button"
                        className="dk-step-btn"
                        aria-pressed={selected}
                        onClick={() => setLookbackIndex(selected ? null : rawIndex)}
                        data-testid={`phone-desk-step-${rawIndex}`}
                        data-step-state={step.state}
                      >
                        <span className="dk-step-num" aria-hidden="true">
                          {rawIndex + 1}
                        </span>
                        <span className="dk-step-main">
                          <span className="dk-step-words">{label}</span>
                          <span className="dk-step-meta">
                            {[stepStatus, step.source ? safeLine(step.source) : null, step.time ? safeLine(step.time) : null]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
        </div>
      </section>
    </>
  );
}
