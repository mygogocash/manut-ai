// Inline result link card for reopening a draft, artifact, or build from its originating conversation (UX X01, #1125).
//
// Shows owner, timestamp, status, next action, and read-only links to the matching saved version and version comparison.
// Missing results, later edits, missing history, and revoked access are stated explicitly; navigating never publishes,
// recreates, or sends, and never implies an external delivery was undone.
import { useState } from "react";
import { Button, Tag } from "@manut/ui-kit";
import { t, type Key } from "../i18n";
import { stageTag, whenText } from "../pages/job";
import { openResultGuard, type ResolvedResultLink, type ResultLinkKind } from "./resultLink";
import "./resultLink.css";

const KIND_KEY: Record<ResultLinkKind, Key> = {
  draft: "history.res.kind.draft",
  artifact: "history.res.kind.artifact",
  build: "history.res.kind.build",
  outcome: "history.res.kind.outcome",
};

const NEXT_KEY: Record<ResolvedResultLink["nextAction"], Key> = {
  reopen: "history.res.next.reopen",
  compare: "history.res.next.compare",
  request_revision: "history.res.next.revise",
  view_activity: "history.res.next.activity",
};

export interface ResultLinkCardProps {
  resolved: ResolvedResultLink;
  nowMs: number;
  /** Opens the existing saved version read-only (never publishes, recreates, or sends). */
  onOpen: (targetId: string, versionId: string | null) => void;
  /** Places a revision request draft into the originating conversation composer (never auto-sends). */
  onRequestRevision?: (resolved: ResolvedResultLink) => void;
  /** Opens the workspace Activity log for audit/verification. */
  onOpenActivity?: () => void;
}

export function ResultLinkCard({ resolved, nowMs, onOpen, onRequestRevision, onOpenActivity }: ResultLinkCardProps) {
  const [comparing, setComparing] = useState(false);
  const { record, availability } = resolved;
  const stage = stageTag(record.stage);
  const guard = openResultGuard(resolved);

  const openVersion = (versionId: string | null) => {
    const verdict = openResultGuard(resolved, versionId);
    if (!verdict.allowed || !verdict.targetId) return;
    onOpen(verdict.targetId, verdict.versionId);
  };

  return (
    <article
      className="rl-card"
      aria-label={t("history.res.cardLabel", { title: record.title })}
      data-testid={`result-link-${record.id}`}
      data-availability={availability}
      data-kind={record.kind}
    >
      <div className="rl-top">
        <div className="rl-head">
          <div className="rl-title-row">
            <span className="rl-title" data-testid="result-link-title">
              {record.title}
            </span>
            <Tag>{t(KIND_KEY[record.kind])}</Tag>
            <span className={stage.cls} data-testid="result-link-status">
              {t(stage.word)}
            </span>
          </div>
          <div className="rl-meta" data-testid="result-link-meta">
            <span>{t("history.res.owner", { owner: record.owner })}</span>
            <span aria-hidden="true">·</span>
            <span>{whenText(record.at, nowMs)}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="result-link-next">{t(NEXT_KEY[resolved.nextAction])}</span>
          </div>
        </div>

        <div className="rl-acts">
          {guard.allowed && (
            <Button
              kind="secondary"
              onClick={() => openVersion(guard.versionId)}
              testId="result-link-open"
            >
              {record.savedVersionId
                ? t("history.res.reopenVersion", { version: record.savedVersionId })
                : t("history.res.reopen")}
            </Button>
          )}
          {resolved.canCompare && (
            <Button
              kind="secondary"
              aria-expanded={comparing}
              onClick={() => setComparing((v) => !v)}
              testId="result-link-compare"
            >
              {comparing ? t("history.res.hideCompare") : t("history.res.compare", { n: record.versions.length })}
            </Button>
          )}
          {resolved.canRequestRevision && onRequestRevision && (
            <Button
              kind="secondary"
              onClick={() => onRequestRevision(resolved)}
              testId="result-link-revise"
            >
              {t("history.res.revise")}
            </Button>
          )}
          {onOpenActivity && (
            <Button kind="quiet" onClick={onOpenActivity} testId="result-link-activity">
              {t("history.res.activity")}
            </Button>
          )}
        </div>
      </div>

      {availability === "revoked" && (
        <p className="rl-notice err" role="status" data-testid="result-link-revoked">
          {t("history.res.state.revoked")}
        </p>
      )}
      {availability === "missing" && (
        <p className="rl-notice warn" role="status" data-testid="result-link-missing">
          {t("history.res.state.missing")}
        </p>
      )}
      {availability === "edited_later" && (
        <p className="rl-notice warn" role="status" data-testid="result-link-edited">
          {t("history.res.state.editedLater")}
        </p>
      )}
      {availability === "history_missing" && (
        <p className="rl-notice" role="status" data-testid="result-link-history-missing">
          {t("history.res.state.historyMissing")}
        </p>
      )}
      {record.externalActionNote && (
        <p className="rl-notice rl-note-quiet" data-testid="result-link-external-note">
          {t("history.res.externalNote")}
        </p>
      )}

      {comparing && resolved.canCompare && (
        <div className="rl-compare" role="region" aria-label={t("history.res.compareLabel")} data-testid="result-link-versions">
          <ul className="rl-ver-list">
            {record.versions.map((ver) => (
              <li key={ver.versionId} className="rl-ver-row" data-testid={`result-ver-${ver.versionId}`}>
                <div className="rl-ver-info">
                  <span className="rl-ver-label">{ver.label}</span>
                  {ver.saved && <Tag tone="ok">{t("history.res.verSaved")}</Tag>}
                  {ver.current && <Tag>{t("history.res.verLatest")}</Tag>}
                  <span className="rl-ver-time">{whenText(ver.at, nowMs)}</span>
                  <span className="rl-ver-summary">{ver.summary}</span>
                </div>
                <Button
                  kind="quiet"
                  onClick={() => openVersion(ver.versionId)}
                  testId={`result-ver-open-${ver.versionId}`}
                >
                  {t("history.res.openVer")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
