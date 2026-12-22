// Pure view for the issue-to-draft review gate bar (UX E11, #1162): displays source issue, repository, base, branch,
// head, attributed diff, and strictly separated Local check, CI, and Review facts, alongside explicit blockers,
// external-invalidation and lost-response lookup banners, and a collapsible preview of what the draft will contain.
// Never auto-opens a pull request, merges, or deploys; preparing a draft only opens the existing settle-once review flow.
import "./draftReviewGate.css";
import { Button, Tag, type TagTone } from "@manut/ui-kit";
import { useState } from "react";
import { t, type Key } from "../i18n";
import { shortHead } from "./evidence";
import type {
  DraftGateBlocker,
  DraftGateCiStatus,
  DraftGateEvaluation,
  DraftGateLocalStatus,
  DraftGateReviewStatus,
  LaneGateState,
} from "./draftReviewGate";

export interface IssueToDraftBarProps {
  evaluation: DraftGateEvaluation;
  gate: LaneGateState;
  /** Whether the user can open the draft review editor right now (only when the gate is met). */
  onPrepareDraft?: () => void;
  /** Restore preserved draft text into the editor after a failure or invalidation once ready. */
  onRestoreDraft?: () => void;
  /** Query the Git provider for existing drafts before allowing a retry after a lost response. */
  onLookupProvider?: () => void;
  lookupBusy?: boolean;
  /** Start with the "What this draft review will contain" preview expanded (useful in tests and previews). */
  initialPreviewOpen?: boolean;
}

function localTagTone(status: DraftGateLocalStatus): TagTone {
  if (status === "passed" || status === "retry_passed") return "ok";
  if (status === "failed") return "bad";
  if (status === "stale" || status === "unconfirmed") return "wait";
  if (status === "running") return "work";
  return "idle";
}

function ciTagTone(ci: DraftGateCiStatus): TagTone {
  if (ci.kind === "passed") return "ok";
  if (ci.kind === "failed") return "bad";
  if (ci.kind === "pending") return "work";
  return "idle";
}

function ciTagText(ci: DraftGateCiStatus): string {
  switch (ci.kind) {
    case "passed":
      return t("draftGate.ci.passed", { passed: ci.passed, total: ci.total });
    case "failed":
      return t("draftGate.ci.failed", { failed: ci.failed, total: ci.total });
    case "pending":
      return t("draftGate.ci.pending", { pending: ci.pending, total: ci.total });
    case "empty":
      return t("draftGate.ci.empty");
    default:
      return t("draftGate.ci.unknown");
  }
}

function reviewTagTone(review: DraftGateReviewStatus): TagTone {
  if (review.kind === "merged" || review.kind === "open") return "ok";
  if (review.kind === "invalidated" || review.kind === "lookup_required" || review.kind === "failed") return "wait";
  if (review.kind === "ask_ready" || review.kind === "preparing" || review.kind === "submitting" || review.kind === "draft_open") return "work";
  return "idle";
}

function reviewTagText(review: DraftGateReviewStatus): string {
  switch (review.kind) {
    case "draft_open":
      return t("draftGate.review.draft_open", { n: review.pullNumber });
    case "open":
      return t("draftGate.review.open", { n: review.pullNumber });
    default:
      return t(`draftGate.review.${review.kind}` as Key);
  }
}

function blockerText(b: DraftGateBlocker, ev: DraftGateEvaluation): string {
  if (b === "head_mismatch") {
    return t("draftGate.blocker.head_mismatch", {
      checked: ev.checkedHeadShort || t("draftGate.headUnknown"),
      head: ev.shortHead || t("draftGate.headUnknown"),
    });
  }
  if (b === "attribution_stale") {
    return t("draftGate.blocker.attribution_stale", {
      rev: ev.attributionRevShort || t("draftGate.headUnknown"),
      head: ev.shortHead || t("draftGate.headUnknown"),
    });
  }
  return t(`draftGate.blocker.${b}` as Key);
}

export function IssueToDraftBarView({
  evaluation,
  gate,
  onPrepareDraft,
  onRestoreDraft,
  onLookupProvider,
  lookupBusy = false,
  initialPreviewOpen = false,
}: IssueToDraftBarProps) {
  const [previewOpen, setPreviewOpen] = useState(initialPreviewOpen);
  const { preview, localCheck, ciStatus, reviewState, ready, blockers } = evaluation;
  const hasPull = reviewState.kind === "draft_open" || reviewState.kind === "open" || reviewState.kind === "merged";

  const diffSummary =
    preview.files.length === 0
      ? t("draftGate.diffNone")
      : evaluation.attributionRevShort
        ? preview.files.length === 1
          ? t("draftGate.diffOne", { rev: evaluation.attributionRevShort })
          : t("draftGate.diffFiles", { n: preview.files.length, rev: evaluation.attributionRevShort })
        : t("draftGate.diffNoRev", { n: preview.files.length });

  return (
    <section className="dg-bar" role="region" aria-label={t("draftGate.region")} data-testid="issue-to-draft-bar" data-ready={ready ? "true" : "false"}>
      <div className="dg-top">
        <span className="dg-heading">{t("draftGate.title")}</span>
        <div className="dg-facts" data-testid="draft-gate-facts">
          <Tag tone={localTagTone(localCheck)} testId="draft-gate-local" extra={{ "data-status": localCheck }}>
            {t(`draftGate.local.${localCheck}` as Key)}
          </Tag>
          <Tag tone={ciTagTone(ciStatus)} testId="draft-gate-ci" extra={{ "data-status": ciStatus.kind }}>
            {ciTagText(ciStatus)}
          </Tag>
          <Tag tone={reviewTagTone(reviewState)} testId="draft-gate-review" extra={{ "data-status": reviewState.kind }}>
            {reviewTagText(reviewState)}
          </Tag>
        </div>
      </div>

      <dl className="dg-meta">
        <div className="dg-meta-item">
          <dt>{t("draftGate.issue")}</dt>
          <dd data-testid="draft-gate-issue">
            {preview.issue ? t("draftGate.issueVal", { n: preview.issue.number, title: preview.issue.title }) : t("draftGate.issueNone")}
          </dd>
        </div>
        {preview.repo && (
          <div className="dg-meta-item">
            <dt>{t("draftGate.repo")}</dt>
            <dd className="mono" data-testid="draft-gate-repo">
              {preview.repo}
            </dd>
          </div>
        )}
        <div className="dg-meta-item">
          <dt>{t("draftGate.base")}</dt>
          <dd className="mono" data-testid="draft-gate-base">
            {preview.base}
          </dd>
        </div>
        <div className="dg-meta-item">
          <dt>{t("draftGate.branch")}</dt>
          <dd className="mono" data-testid="draft-gate-branch">
            {preview.branch}
          </dd>
        </div>
        <div className="dg-meta-item">
          <dt>{t("draftGate.head")}</dt>
          <dd className="mono" data-testid="draft-gate-head">
            {preview.shortHead || t("draftGate.headUnknown")}
          </dd>
        </div>
        <div className="dg-meta-item">
          <dt>{t("draftGate.diff")}</dt>
          <dd data-testid="draft-gate-diff">{diffSummary}</dd>
        </div>
      </dl>

      {gate.invalidated && (
        <p className="dg-alert" role="alert" data-testid="draft-gate-invalidated">
          {t("draftGate.invalidatedBanner", {
            reason: t(`draftGate.reason.${gate.invalidated.reason}` as Key),
            head: shortHead(gate.invalidated.currentHead) || preview.shortHead || t("draftGate.headUnknown"),
          })}
        </p>
      )}

      {gate.lookupRequired && (
        <p className="dg-alert" role="alert" data-testid="draft-gate-lookup-banner">
          {t("draftGate.lookupBanner", { branch: gate.lookupRequired.branch || preview.branch })}
        </p>
      )}

      {gate.lookupNote && (
        <p className="dg-note" role="status" data-testid="draft-gate-lookup-result" data-outcome={gate.lookupNote.kind}>
          {gate.lookupNote.kind === "found"
            ? t("draftGate.lookupFound", { n: gate.lookupNote.number, branch: gate.lookupNote.branch || preview.branch })
            : t("draftGate.lookupNone", { branch: gate.lookupNote.branch || preview.branch })}
        </p>
      )}

      {gate.lastError && !gate.lookupRequired && gate.preservedDraft && (
        <p className="dg-note" role="status" data-testid="draft-gate-preserved">
          {t("draftGate.preservedNote")}
        </p>
      )}

      <div className="dg-verdict">
        <span className="dg-verdict-text" data-testid="draft-gate-verdict" data-ready={ready ? "true" : "false"}>
          {ready ? t("draftGate.gateReady") : t("draftGate.gateBlocked")}
        </span>
        <div className="dg-actions">
          {gate.lookupRequired && onLookupProvider && (
            <Button kind="primary" busy={lookupBusy} onClick={onLookupProvider} testId="draft-gate-lookup">
              {lookupBusy ? t("draftGate.actionLookingUp") : t("draftGate.actionLookup")}
            </Button>
          )}
          {!hasPull && onPrepareDraft && !gate.lookupRequired && (
            <Button kind="primary" disabled={!ready} onClick={onPrepareDraft} testId="draft-gate-prepare">
              {gate.preservedDraft && gate.lastError ? t("draftGate.actionRestore") : t("draftGate.actionPrepare")}
            </Button>
          )}
          {!hasPull && gate.preservedDraft && onRestoreDraft && !onPrepareDraft && (
            <Button kind="secondary" disabled={!ready} onClick={onRestoreDraft} testId="draft-gate-restore">
              {t("draftGate.actionRestore")}
            </Button>
          )}
          <Button
            kind="quiet"
            aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((v) => !v)}
            testId="draft-gate-preview-toggle"
          >
            {previewOpen ? t("draftGate.previewToggleHide") : t("draftGate.previewToggleShow")}
          </Button>
        </div>
      </div>

      {!ready && blockers.length > 0 && (
        <ul className="dg-blockers" data-testid="draft-gate-blockers">
          {blockers.map((b) => (
            <li key={b} data-blocker={b}>
              {blockerText(b, evaluation)}
            </li>
          ))}
        </ul>
      )}

      {previewOpen && (
        <div className="dg-preview" data-testid="draft-gate-preview">
          <p className="dg-preview-h">{t("draftGate.previewHeading")}</p>
          <p className="dg-note">
            {t("draftGate.previewTitle")}: <strong data-testid="draft-gate-preview-title">{preview.title}</strong>
          </p>
          <pre className="dg-preview-pre" data-testid="draft-gate-preview-body">
            {preview.body || t("draftGate.previewEmpty")}
          </pre>
          {preview.files.length > 0 && (
            <ul className="dg-preview-files" data-testid="draft-gate-preview-files">
              {preview.files.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          )}
          {preview.localCommand && (
            <p className="dg-note mono" data-testid="draft-gate-preview-cmd">
              $ {preview.localCommand}
            </p>
          )}
          <p className="dg-note" data-testid="draft-gate-no-auto">
            {t("draftGate.noAutoNote")}
          </p>
        </div>
      )}
    </section>
  );
}
