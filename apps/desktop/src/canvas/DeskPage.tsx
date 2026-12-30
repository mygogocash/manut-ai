// The top of a member's desk (items 384a, 384c, and 384d; docs/design/team-first, "The desk" rules 2, 3, 4, 5):
// 1. Page in hand: what the member has in front of them right now (or a finished step when looking back), with their face
//    on the active line, worker-reported page kind (message / facts / draft), and marked lines strictly from worker-reported
//    `live.sources` (never guessed by the screen).
// 2. What they just found: colleague-style headline from real runtime data only (or "Stopped. Nothing was sent" after Stop).
// 3. Back to now: returns to the live view whenever the person opened an earlier step's page or flipped to a source page.
//
// Also exports `DeskWorkingNotice`, the quiet truthful bar for words typed while a member works (item 384d).
import { Button, Tag } from "@manut/ui-kit";
import type { Job } from "../runtime/mission";
import { Avatar } from "../ui";
import { deskText } from "./deskCopy";
import { deskHeadline, deskPageInHand, type DeduplicatedStep } from "./deskState";

export interface DeskPageProps {
  job: Job;
  who: string;
  steps: readonly DeduplicatedStep[];
  /** 0-based trace step index when looking back at a finished step's page; null when viewing now. */
  lookbackIndex: number | null;
  /** Jumps to a specific worker-reported page step (item 384c). */
  onSelectStep?: (stepIndex: number) => void;
  /** Returns from a lookback step to the live/current view ("Back to now"). */
  onBackToNow: () => void;
}

export function DeskPage({ job, who, steps, lookbackIndex, onSelectStep, onBackToNow }: DeskPageProps) {
  const name = who || job.bot;
  const page = deskPageInHand(job, name, lookbackIndex);
  const headline = deskHeadline(job, steps, name);
  const faceState = page.busy ? "work" : page.mode === "waiting" ? "ask" : undefined;

  return (
    <section
      className="dk-top"
      aria-label={deskText("desk.page.label")}
      data-testid="desk-top"
      data-mode={page.mode}
      data-busy={page.busy ? "true" : "false"}
      data-page-kind={page.pageKind ?? undefined}
    >
      {/* Worker-reported page switcher (message, confirmed facts, draft) shown only when the worker reported 2+ pages. */}
      {page.pages.length >= 2 && onSelectStep && (
        <div className="dk-page-tabs" role="group" aria-label={deskText("desk.pages.label")} data-testid="desk-page-tabs">
          {page.pages.map((p) => {
            const active = page.pageKind === p.pageKind;
            return (
              <button
                key={p.pageKind}
                type="button"
                className={`dk-page-tab${active ? " on" : ""}`}
                aria-pressed={active}
                onClick={() => onSelectStep(p.stepIndex)}
                data-testid={`desk-page-tab-${p.pageKind}`}
                data-has-marks={p.hasMarkedLines ? "true" : undefined}
              >
                <span>{p.label}</span>
                {p.hasMarkedLines && <span className="dk-mark-dot" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      <div className="dk-page" data-testid="desk-page" data-mode={page.mode} data-page-kind={page.pageKind ?? undefined}>
        <div className="dk-page-head">
          <span className="dk-page-who">
            <Avatar bot={job.bot} size={22} state={faceState} />
            <span className="dk-page-heading" data-testid="desk-page-heading">
              {page.heading}
            </span>
            {page.pageKindLabel && (
              <Tag testId="desk-page-kind">{page.pageKindLabel}</Tag>
            )}
          </span>
          {page.source && (
            <span className="dk-page-source" data-testid="desk-page-source">
              {page.source}
            </span>
          )}
          {page.mode === "lookback" && (
            <Button kind="quiet" onClick={onBackToNow} testId="desk-back-to-now">
              {deskText("desk.page.backToNow")}
            </Button>
          )}
        </div>
        <div className="dk-page-body" data-testid="desk-page-body">
          {page.lines.map((line) =>
            line.marked ? (
              <p key={line.index} className="dk-page-line">
                <mark
                  className="dk-used-line"
                  data-testid="desk-used-line"
                  data-line-id={line.lineId ?? undefined}
                >
                  {line.text}
                </mark>
                <span className="dk-used-badge" data-testid="desk-used-badge">
                  {deskText("desk.sources.usedLine")}
                </span>
              </p>
            ) : (
              <p key={line.index} className="dk-page-line">
                {line.text}
              </p>
            ),
          )}
        </div>

        {/* Worker-reported source attribution strip (item 384c): only drawn when the worker explicitly reported sources. */}
        {(page.sources.length > 0 || page.customerMasked) && (
          <div className="dk-page-foot">
            {page.sources.length > 0 && (
              <div className="dk-sources" data-testid="desk-sources">
                <span className="dk-sources-label">{deskText("desk.sources.label")}</span>
                {page.sources.map((src, idx) => {
                  const detail = src.lineIds.length > 0 ? deskText("desk.sources.lines", { n: src.lineIds.length }) : null;
                  const body = (
                    <>
                      <span>{src.label}</span>
                      {detail && <span className="dk-source-meta">{detail}</span>}
                    </>
                  );
                  return src.targetStepIndex !== null && onSelectStep ? (
                    <button
                      key={`${src.kind}-${src.refId ?? idx}`}
                      type="button"
                      className="dk-source-chip interactive"
                      onClick={() => onSelectStep(src.targetStepIndex!)}
                      data-testid="desk-source-chip"
                      data-source-kind={src.kind}
                      data-ref-id={src.refId ?? undefined}
                    >
                      {body}
                    </button>
                  ) : (
                    <span
                      key={`${src.kind}-${src.refId ?? idx}`}
                      className="dk-source-chip"
                      data-testid="desk-source-chip"
                      data-source-kind={src.kind}
                      data-ref-id={src.refId ?? undefined}
                    >
                      {body}
                    </span>
                  );
                })}
              </div>
            )}
            {page.customerMasked && (
              <span className="dk-masked" data-testid="desk-masked">
                {deskText("desk.sources.masked")}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Colleague-style finding headline under the page in hand; omitted only when the lone step below already carries
          the exact same words, so one known step is never repeated twice on screen. */}
      {!headline.matchesSingleStep && (
        <div
          className="dk-headline"
          data-stopped={headline.stopped ? "true" : undefined}
          data-testid="desk-headline"
        >
          {page.busy && <span className="dk-live-dot" aria-hidden="true" />}
          <p className="dk-headline-text">{headline.text}</p>
        </div>
      )}
    </section>
  );
}

/** Truthful status note for messages typed while a member works (rule 6 and item 384d). */
export function DeskWorkingNotice({
  text,
  testId = "desk-typed-notice",
  role = "status",
}: {
  text: string | null;
  testId?: string;
  role?: "status" | "note";
}) {
  if (!text) return null;
  return (
    <p className="dk-typed" role={role} data-testid={testId}>
      {text}
    </p>
  );
}
