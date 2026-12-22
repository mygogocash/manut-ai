// Result revision comparison, review history, and monotonic acceptance panel (UX D01, #1158).
//
// Embedded inside an opened Artifacts item (MadeList Canvas). Preserves source chat, job, member, versions,
// review history, and authorized evidence. Never shares, publishes, or activates routines on acceptance.
import { Button, Tag } from "@manut/ui-kit";
import { useId, useMemo, useState } from "react";
import { dayText } from "../app/time";
import { t, type Key } from "../i18n";
import {
  diffRevisionLines,
  resolveSourceEvidence,
  versionLabelOf,
  type ResultRevisionEntry,
  type ResultRevisionThread,
  type RevisionStatus,
} from "./resultRevisions";
import { createSyntheticMenuReviewState, type MenuPriceReviewState } from "./menuPriceCheck";
import { MenuPriceReview } from "./MenuPriceReview";
import "./resultRevisions.css";

export interface ResultRevisionNotice {
  readonly itemId: string;
  readonly kind: "ok" | "warn" | "err";
  readonly text: string;
}

export interface ResultRevisionCompareProps {
  thread: ResultRevisionThread;
  nowMs: number;
  authorized: boolean;
  notice?: ResultRevisionNotice | null;
  comparePair?: { readonly leftRev: number; readonly rightRev: number } | null;
  menuPriceState?: MenuPriceReviewState | null;
  onRequestChange: (note: string) => void;
  onAccept: (targetRev: number, seenLatestRev: number) => void;
  onOpenCompare: (leftRev: number, rightRev: number) => void;
  onCloseCompare: () => void;
  onReturnSource: () => void;
}

function statusTone(status: RevisionStatus): "ok" | "wait" | "bad" | "idle" {
  if (status === "accepted") return "ok";
  if (status === "draft") return "wait";
  if (status === "failed") return "bad";
  return "idle";
}

function entryByRev(revisions: readonly ResultRevisionEntry[], rev: number): ResultRevisionEntry | null {
  return revisions.find((r) => r.rev === rev) ?? null;
}

export function ResultRevisionCompare({
  thread,
  nowMs,
  authorized,
  notice = null,
  comparePair = null,
  menuPriceState = null,
  onRequestChange,
  onAccept,
  onOpenCompare,
  onCloseCompare,
  onReturnSource,
}: ResultRevisionCompareProps) {
  const [picked, setPicked] = useState<{ itemId: string; accepted: number | null; latest: number; rev: number } | null>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const [draftNote, setDraftNote] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [priceCheckOpen, setPriceCheckOpen] = useState(false);
  const inputId = useId();
  const defaultMenuState = useMemo(
    () => (thread.kind === "sheet" ? createSyntheticMenuReviewState(thread.shopId) : null),
    [thread.kind, thread.shopId],
  );
  const effectiveMenuState = menuPriceState ?? defaultMenuState;

  // Synchronously follow newly created or newly accepted revisions without a one-render flash.
  const defaultRev =
    thread.acceptedRev !== null && thread.acceptedRev === thread.latestRev
      ? thread.acceptedRev
      : thread.latestUsableRev;
  const selectedRev =
    picked &&
    picked.itemId === thread.itemId &&
    picked.accepted === thread.acceptedRev &&
    picked.latest === thread.latestRev
      ? picked.rev
      : defaultRev;

  const activeEntry = entryByRev(thread.revisions, selectedRev) ?? thread.revisions[thread.revisions.length - 1] ?? null;
  const sourceEvidence = resolveSourceEvidence(thread, { shopId: thread.shopId, authorized });
  const canCompare = thread.revisions.length >= 2;
  const compareActive = comparePair !== null && canCompare;

  const leftEntry = compareActive
    ? (entryByRev(thread.revisions, comparePair.leftRev) ?? thread.revisions[0] ?? null)
    : null;
  const rightEntry = compareActive
    ? (entryByRev(thread.revisions, comparePair.rightRev) ?? thread.revisions[thread.revisions.length - 1] ?? null)
    : null;
  const diffLines =
    leftEntry && rightEntry
      ? diffRevisionLines(leftEntry.previewText ?? leftEntry.summary, rightEntry.previewText ?? rightEntry.summary)
      : [];

  const isSelectedAccepted = activeEntry !== null && thread.acceptedRev === activeEntry.rev;
  const canAcceptSelected = authorized && activeEntry !== null && activeEntry.status !== "failed" && !isSelectedAccepted;

  const toggleCompare = () => {
    if (!canCompare) return;
    if (compareActive) {
      onCloseCompare();
      return;
    }
    const sorted = [...thread.revisions].sort((a, b) => a.rev - b.rev);
    const right = sorted[sorted.length - 1]!;
    const left =
      (thread.acceptedRev && thread.acceptedRev !== right.rev
        ? sorted.find((r) => r.rev === thread.acceptedRev)
        : sorted[sorted.length - 2]) ?? sorted[0]!;
    onOpenCompare(left.rev, right.rev);
  };

  const submitChange = () => {
    if (!authorized) return;
    const trimmed = draftNote.trim();
    if (!trimmed) return;
    onRequestChange(trimmed);
    setDraftNote("");
    setRequestOpen(false);
  };

  return (
    <section className="rev-panel" aria-label={t("made.rev.panel")} data-testid="made-revisions" data-accepted-rev={thread.acceptedRev ?? ""}>
      <div className="rev-head">
        <h3 className="rev-title">{t("made.rev.heading")}</h3>
        <div className="rev-pills" role="group" aria-label={t("made.rev.heading")}>
          {thread.revisions.map((rev) => {
            const on = activeEntry?.rev === rev.rev;
            return (
              <button
                key={rev.versionId}
                type="button"
                className={`rev-pill${on ? " on" : ""}`}
                aria-pressed={on}
                onClick={() =>
                  setPicked({
                    itemId: thread.itemId,
                    accepted: thread.acceptedRev,
                    latest: thread.latestRev,
                    rev: rev.rev,
                  })
                }
                data-testid={`made-rev-pill-${rev.rev}`}
              >
                <span>{rev.label}</span>
                <span>{t(`made.rev.status.${rev.status}` as Key)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeEntry && (
        <div className="rev-meta" data-testid="made-rev-meta">
          <Tag tone={statusTone(activeEntry.status)} testId="made-rev-status-tag">
            {activeEntry.status === "accepted"
              ? t("made.rev.acceptedShort", { v: activeEntry.label })
              : t(`made.rev.status.${activeEntry.status}` as Key)}
          </Tag>
          <span>
            {t("made.rev.selected", {
              v: activeEntry.label,
              author: activeEntry.author,
              when: dayText(activeEntry.at, nowMs),
            })}
          </span>
        </div>
      )}

      {notice && notice.itemId === thread.itemId && (
        <p className={`rev-notice ${notice.kind}`} role="status" data-testid="made-rev-notice" data-kind={notice.kind}>
          {notice.text}
        </p>
      )}

      <div className="rev-actions">
        <Button
          kind="secondary"
          disabled={!authorized}
          onClick={() => {
            if (authorized) setRequestOpen((open) => !open);
          }}
          testId="made-rev-request-btn"
        >
          {t("made.rev.requestBtn")}
        </Button>

        {canCompare && (
          <Button kind="secondary" onClick={toggleCompare} testId="made-rev-compare-btn">
            {compareActive ? t("made.rev.hideCompare") : t("made.rev.compareBtn")}
          </Button>
        )}

        {activeEntry && (
          <Button
            kind="primary"
            disabled={!canAcceptSelected}
            onClick={() => onAccept(activeEntry.rev, thread.latestRev)}
            testId="made-rev-accept-btn"
          >
            {isSelectedAccepted
              ? t("made.rev.acceptedBtn", { v: activeEntry.label })
              : t("made.rev.acceptBtn", { v: activeEntry.label })}
          </Button>
        )}

        {effectiveMenuState && (
          <Button
            kind="secondary"
            onClick={() => setPriceCheckOpen((open) => !open)}
            testId="made-mpr-toggle"
          >
            {priceCheckOpen
              ? t("made.mpr.hideToggle")
              : t("made.mpr.toggle", { n: effectiveMenuState.proposedRows.length })}
          </Button>
        )}

        {sourceEvidence.canReturn && (
          <Button kind="quiet" onClick={onReturnSource} testId="made-rev-return-btn">
            {t("made.rev.returnSource")}
          </Button>
        )}
      </div>

      {!sourceEvidence.canReturn && (
        <p className="rev-source-gap" data-testid="made-rev-source-gap" data-status={sourceEvidence.status}>
          {sourceEvidence.status === "restricted" ? t("made.rev.sourceRestricted") : t("made.rev.sourceUnavailable")}
        </p>
      )}

      <p className="rev-boundary" data-testid="made-rev-boundary">
        {t("made.rev.boundary")}
      </p>

      {authorized && requestOpen && (
        <form
          className="rev-form"
          data-testid="made-rev-form"
          onSubmit={(e) => {
            e.preventDefault();
            submitChange();
          }}
        >
          <label htmlFor={inputId}>{t("made.rev.requestLabel")}</label>
          <textarea
            id={inputId}
            value={draftNote}
            placeholder={t("made.rev.requestPh")}
            onChange={(e) => setDraftNote(e.target.value)}
            data-testid="made-rev-input"
          />
          <div className="rev-actions">
            <Button kind="primary" type="submit" disabled={draftNote.trim().length === 0} testId="made-rev-submit">
              {t("made.rev.requestSubmit")}
            </Button>
            <Button
              kind="quiet"
              onClick={() => {
                setRequestOpen(false);
                setDraftNote("");
              }}
              testId="made-rev-cancel"
            >
              {t("made.rev.requestCancel")}
            </Button>
          </div>
        </form>
      )}

      {compareActive && leftEntry && rightEntry && (
        <div className="rev-compare" data-testid="made-rev-compare" data-left={leftEntry.rev} data-right={rightEntry.rev}>
          <div className="rev-compare-head">
            <strong className="rev-title">
              {t("made.rev.compareTitle", { left: leftEntry.label, right: rightEntry.label })}
            </strong>
            {authorized && thread.acceptedRev !== rightEntry.rev && rightEntry.status !== "failed" && (
              <Button
                kind="primary"
                onClick={() => onAccept(rightEntry.rev, thread.latestRev)}
                testId="made-rev-compare-accept"
              >
                {t("made.rev.acceptBtn", { v: rightEntry.label })}
              </Button>
            )}
          </div>
          <div className="rev-compare-cols">
            <article className="rev-col" data-testid="made-rev-col-left">
              <div className="rev-col-head">
                <span>{leftEntry.label}</span>
                <Tag tone={statusTone(leftEntry.status)}>{t(`made.rev.status.${leftEntry.status}` as Key)}</Tag>
              </div>
              <pre className="rev-col-pre">{leftEntry.previewText ?? leftEntry.summary}</pre>
            </article>
            <article className="rev-col" data-testid="made-rev-col-right">
              <div className="rev-col-head">
                <span>{rightEntry.label}</span>
                <Tag tone={statusTone(rightEntry.status)}>{t(`made.rev.status.${rightEntry.status}` as Key)}</Tag>
              </div>
              <pre className="rev-col-pre">{rightEntry.previewText ?? rightEntry.summary}</pre>
            </article>
          </div>
          {diffLines.length > 0 && (
            <ul className="rev-diff" data-testid="made-rev-diff">
              {diffLines.map((line, idx) => (
                <li key={`${idx}-${line.kind}`} className={`rev-diff-line ${line.kind}`}>
                  {line.kind === "removed" ? `- ${line.text}` : line.kind === "added" ? `+ ${line.text}` : `  ${line.text}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {effectiveMenuState && priceCheckOpen && (
        <MenuPriceReview state={effectiveMenuState} authorized={authorized} />
      )}

      {thread.reviewHistory.length > 0 && (
        <div>
          <Button
            kind="quiet"
            onClick={() => setHistoryOpen((open) => !open)}
            testId="made-rev-history-toggle"
          >
            {t("made.rev.historyToggle", { n: thread.reviewHistory.length })}
          </Button>
          {historyOpen && (
            <ul className="rev-history-list" data-testid="made-rev-history">
              {thread.reviewHistory.map((ev) => (
                <li key={ev.id} className="rev-history-row">
                  <span>{t(`made.rev.ev.${ev.kind}` as Key, { v: versionLabelOf(ev.rev) })}</span>
                  <span>· {ev.actor}</span>
                  <span>· {dayText(ev.at, nowMs)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
