// The top of a member's desk (items 384a, 384c, and 384d; docs/design/team-first, "The desk" rules 2, 3, 4, 5):
// 1. Page in hand: what the member has in front of them right now (or a finished step when looking back), with their face
//    on the active line, worker-reported page kind (message / facts / draft), and marked lines strictly from worker-reported
//    `live.sources` (never guessed by the screen). Raw developer tool identifiers stay strictly inside Under the hood.
// 2. What they just found: colleague-style headline from real runtime data only (or "Stopped. Nothing was sent" after Stop),
//    never duplicating the page card or visible step rows.
// 3. Back to now: returns to the live view whenever the person opened an earlier step's page or flipped to a source page.
//
// Also exports `DeskWorkingNotice`, the quiet truthful bar for words typed while a member works (item 384d).
import { useId, useRef } from "react";
import { Button, Tag } from "@manut/ui-kit";
import type { Job } from "../runtime/mission";
import { Avatar } from "../ui";
import { deskText } from "./deskCopy";
import type { DeskHeadlineView, DeskPageView } from "./deskState";

export interface DeskPageProps {
  job: Job;
  page: DeskPageView;
  headline: DeskHeadlineView;
  /** Jumps to a specific worker-reported page step (item 384c). */
  onSelectStep?: (stepIndex: number) => void;
  /** Returns from a lookback step to the live/current view ("Back to now"). */
  onBackToNow: () => void;
}

function nextTabIdx(current: number, total: number, key: string): number | null {
  if (total <= 1) return null;
  if (key === "ArrowRight") return (current + 1) % total;
  if (key === "ArrowLeft") return (current - 1 + total) % total;
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  return null;
}

export function DeskPage({ job, page, headline, onSelectStep, onBackToNow }: DeskPageProps) {
  const faceState = page.busy ? "work" : page.mode === "waiting" ? "ask" : undefined;
  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hasTabs = page.pages.length >= 2 && Boolean(onSelectStep);

  const selectedTabIndex = hasTabs
    ? page.pages.findIndex((p) =>
        page.activeStepIndex !== null ? p.stepIndex === page.activeStepIndex : p.pageKind === page.pageKind,
      )
    : -1;
  const focusableTabIndex = selectedTabIndex >= 0 ? selectedTabIndex : 0;

  const activatePageTab = (stepIndex: number) => {
    if (!onSelectStep) return;
    if (page.liveStepIndex !== null && stepIndex === page.liveStepIndex) {
      onBackToNow();
      return;
    }
    onSelectStep(stepIndex);
  };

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
      {hasTabs && (
        <div
          className="dk-page-tabs"
          role="tablist"
          aria-label={deskText("desk.pages.label")}
          data-testid="desk-page-tabs"
        >
          {page.pages.map((p, idx) => {
            const active = idx === selectedTabIndex;
            const tabId = `${baseId}-tab-${idx}`;
            return (
              <button
                key={p.key}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={tabId}
                type="button"
                role="tab"
                className={`dk-page-tab${active ? " on" : ""}`}
                aria-selected={active}
                aria-controls={panelId}
                tabIndex={idx === focusableTabIndex ? 0 : -1}
                onClick={() => activatePageTab(p.stepIndex)}
                onKeyDown={(e) => {
                  const next = nextTabIdx(idx, page.pages.length, e.key);
                  if (next === null) return;
                  e.preventDefault();
                  tabRefs.current[next]?.focus();
                  activatePageTab(page.pages[next].stepIndex);
                }}
                data-testid={`desk-page-tab-${p.key}`}
                data-has-marks={p.hasMarkedLines ? "true" : undefined}
              >
                <span>{p.label}</span>
                {p.hasMarkedLines && (
                  <>
                    <span className="dk-mark-dot" aria-hidden="true" />
                    <span className="vh">{deskText("desk.pages.hasMarks")}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div
        id={panelId}
        role={hasTabs ? "tabpanel" : undefined}
        aria-labelledby={hasTabs && selectedTabIndex >= 0 ? `${baseId}-tab-${selectedTabIndex}` : undefined}
        className="dk-page"
        data-testid="desk-page"
        data-mode={page.mode}
        data-page-kind={page.pageKind ?? undefined}
      >
        <div className="dk-page-head">
          <span className="dk-page-who">
            <Avatar bot={job.bot} size={22} state={faceState} />
            <span className="dk-page-heading" data-testid="desk-page-heading">
              {page.heading}
            </span>
            {page.pageKindLabel && <Tag testId="desk-page-kind">{page.pageKindLabel}</Tag>}
          </span>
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
                {page.sources.map((src) => {
                  const detail = src.lineIds.length > 0 ? deskText("desk.sources.lines", { n: src.lineIds.length }) : null;
                  const body = (
                    <>
                      <span>{src.label}</span>
                      {detail && <span className="dk-source-meta">{detail}</span>}
                    </>
                  );
                  return src.targetStepIndex !== null && onSelectStep ? (
                    <button
                      key={src.chipKey}
                      type="button"
                      className="dk-source-chip interactive"
                      onClick={() => activatePageTab(src.targetStepIndex!)}
                      data-testid="desk-source-chip"
                      data-source-kind={src.kind}
                      data-ref-id={src.refId ?? undefined}
                    >
                      {body}
                    </button>
                  ) : (
                    <span
                      key={src.chipKey}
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

      {/* Colleague-style finding headline under the page in hand; omitted whenever all known facts are already shown once
          so neither a single step nor an active step row is duplicated on screen. */}
      {headline.text && (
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
