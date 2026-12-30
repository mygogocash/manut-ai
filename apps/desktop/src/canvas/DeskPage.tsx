// The top of a member's desk (item 384a; docs/design/team-first, "The desk" rules 2, 3, 4, 5):
// 1. Page in hand: what the member has in front of them right now (or a finished step when looking back), with their face on the active line.
// 2. What they just found: colleague-style headline from real runtime data only (or "Stopped. Nothing was sent" after Stop).
// 3. Back to now: returns to the live view whenever the person opened an earlier step's page.
//
// Also exports `DeskWorkingNotice`, the quiet truthful bar for words typed while a member works (item 384d).
import { Button } from "@manut/ui-kit";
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
  /** Returns from a lookback step to the live/current view ("Back to now"). */
  onBackToNow: () => void;
}

export function DeskPage({ job, who, steps, lookbackIndex, onBackToNow }: DeskPageProps) {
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
    >
      <div className="dk-page" data-testid="desk-page" data-mode={page.mode}>
        <div className="dk-page-head">
          <span className="dk-page-who">
            <Avatar bot={job.bot} size={22} state={faceState} />
            <span className="dk-page-heading" data-testid="desk-page-heading">
              {page.heading}
            </span>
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
          <p className="dk-page-line">{page.content}</p>
        </div>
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
