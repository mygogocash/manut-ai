// Restart survival and safe recovery banner (UX E07, #1121).
//
// Uses @manut/ui-kit Tag, Banner, and Button to clearly separate process continuity from
// restored transcript text, identify missing or truncated history, show queue position
// without auto-replaying, and distinguish "Resume existing conversation" from
// "Start new agent with resume draft".
import { Banner, Button, Tag, type BannerTone, type TagTone } from "@manut/ui-kit";
import { useEffect, useRef, useState } from "react";
import { t, type Key } from "../i18n";
import type { ChatItem } from "../state/types";
import {
  buildSafeResumeDraft,
  clearRecoveryDraft,
  getRecoveryDraft,
  MAX_RESUME_DRAFT_CHARS,
  setRecoveryDraft,
  type HistoryState,
  type RecoveryInput,
  type RecoveryKind,
  type RecoverySummary,
} from "./recoveryState";

const KIND_TAG_TONE: Record<RecoveryKind, TagTone> = {
  live: "ok",
  reconnecting: "work",
  queued: "wait",
  interrupted: "bad",
  transcript_only: "idle",
};

const KIND_TAG_KEY: Record<RecoveryKind, Key> = {
  live: "resume.state.live",
  reconnecting: "resume.state.reconnecting",
  queued: "resume.state.queued",
  interrupted: "resume.state.interrupted",
  transcript_only: "resume.state.transcriptOnly",
};

export function recoveryBannerTone(summary: RecoverySummary): BannerTone {
  if (summary.kind === "reconnecting") return "info";
  if (summary.kind === "live") {
    if (summary.history === "missing") return "bad";
    if (summary.history === "truncated") return "warn";
    return "ok";
  }
  if (summary.kind === "queued") return "warn";
  if (summary.kind === "interrupted") return summary.reason ? "bad" : "warn";
  return summary.accountMismatch ? "warn" : "info";
}

/** Compact @manut/ui-kit Tag for any surface showing a session's restart survival state. */
export function RecoveryTag({ summary, testId = "recovery-state-tag" }: { summary: RecoverySummary; testId?: string }) {
  const tone: TagTone =
    summary.kind === "interrupted" && !summary.reason ? "wait" : KIND_TAG_TONE[summary.kind];
  const label =
    summary.kind === "queued" && summary.queuePosition !== null
      ? `${t(KIND_TAG_KEY.queued)} #${summary.queuePosition}/${summary.queuedCount}`
      : t(KIND_TAG_KEY[summary.kind]);
  return (
    <Tag
      tone={tone}
      testId={testId}
      extra={{
        "data-recovery": summary.kind,
        "data-process-alive": String(summary.processAlive),
      }}
    >
      {label}
    </Tag>
  );
}

/** Consistent @manut/ui-kit Tag marking missing or truncated history across surfaces. */
export function HistoryTag({ history, testId = "recovery-history-tag" }: { history: HistoryState; testId?: string }) {
  if (history === "complete") return null;
  const missing = history === "missing";
  return (
    <Tag
      tone={missing ? "bad" : "wait"}
      testId={testId}
      extra={{ "data-history": history }}
    >
      {t(missing ? "resume.history.missing" : "resume.history.truncated")}
    </Tag>
  );
}

function processContinuityText(summary: RecoverySummary): string {
  if (summary.kind === "reconnecting") return t("resume.process.reconnecting");
  if (summary.processAlive) return t("resume.process.alive");
  return t("resume.process.stopped");
}

function detailText(summary: RecoverySummary): string {
  if (summary.kind === "reconnecting") return t("resume.detail.reconnecting");
  if (summary.kind === "queued" && summary.queuePosition !== null) {
    return t("resume.detail.queued", { pos: summary.queuePosition, total: summary.queuedCount });
  }
  if (summary.kind === "interrupted") {
    return summary.reason
      ? t("resume.detail.interruptedWhy", { why: summary.reason })
      : t("resume.detail.interrupted");
  }
  if (summary.kind === "transcript_only") {
    if (summary.accountMismatch) return t("resume.detail.accountMismatch");
    if (!summary.canOfferDraft && !summary.canResumeProcess) return t("resume.detail.unsupported");
    return t("resume.detail.transcriptOnly");
  }
  if (summary.history === "missing") return t("resume.history.missingNote");
  return t("resume.detail.liveKept");
}

export interface RecoveryBannerProps {
  readonly rec: RecoveryInput["rec"];
  readonly summary: RecoverySummary;
  readonly items?: readonly ChatItem[];
  readonly queuedIds?: readonly string[];
  /** Explicit action to continue the existing process/conversation (never auto-fired). */
  readonly onResumeProcess?: () => void;
  /** Explicit action to open a new agent draft pre-filled with the editable text (never auto-sends). */
  readonly onStartNewDraft?: (draftText: string) => void;
  /** Explicit action to stop a running process without history (never shown when !processAlive or reconnecting). */
  readonly onStopRunning?: () => void;
  /** Hide duplicate Stop/Resume buttons when KeptHistory already renders them below. */
  readonly showLiveHistoryActions?: boolean;
  /** Force render even when summary.showBanner is false (useful for focused tests). */
  readonly forceShow?: boolean;
}

export function RecoveryBanner({
  rec,
  summary,
  items,
  queuedIds,
  onResumeProcess,
  onStartNewDraft,
  onStopRunning,
  showLiveHistoryActions = false,
  forceShow = false,
}: RecoveryBannerProps) {
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftOpenedNotice, setDraftOpenedNotice] = useState(false);
  const defaultDraft = buildSafeResumeDraft({ rec, summary, items, queuedIds }) ?? "";
  const [draftText, setDraftText] = useState<string>(() => getRecoveryDraft(rec.id) ?? defaultDraft);
  const toggleWrapRef = useRef<HTMLSpanElement | null>(null);
  const draftInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync draft editor when switching sessions or when default changes and user has no saved edit.
  useEffect(() => {
    const saved = getRecoveryDraft(rec.id);
    setDraftText(saved ?? defaultDraft);
    setDraftOpen(false);
    setDraftOpenedNotice(false);
  }, [rec.id, defaultDraft]);

  if (!forceShow && !summary.showBanner) return null;

  const tone = recoveryBannerTone(summary);
  const canResume = summary.canResumeProcess && Boolean(onResumeProcess);
  const canDraft = summary.canOfferDraft && Boolean(onStartNewDraft) && Boolean(defaultDraft);
  const canStop = showLiveHistoryActions && summary.processAlive && summary.kind !== "reconnecting" && summary.history === "missing" && Boolean(onStopRunning);

  const openEditor = () => {
    setDraftOpen(true);
    setDraftOpenedNotice(false);
    requestAnimationFrame(() => draftInputRef.current?.focus());
  };

  const closeEditor = () => {
    setDraftOpen(false);
    requestAnimationFrame(() => toggleWrapRef.current?.querySelector<HTMLButtonElement>("button")?.focus());
  };

  const handleDraftChange = (next: string) => {
    setDraftText(next);
    setRecoveryDraft(rec.id, next);
  };

  const handleResetDraft = () => {
    clearRecoveryDraft(rec.id);
    setDraftText(defaultDraft);
    draftInputRef.current?.focus();
  };

  const handleLaunchNewDraft = () => {
    const text = draftText.trim();
    if (!text || !onStartNewDraft) return;
    onStartNewDraft(text);
    setDraftOpen(false);
    setDraftOpenedNotice(true);
  };

  const actions = (canResume || canDraft || canStop) ? (
    <span className="ss-recovery-actions" data-testid="recovery-actions">
      {canResume && (
        <Button
          kind="primary"
          testId="recovery-resume-process"
          onClick={onResumeProcess}
        >
          {t("resume.action.resumeProcess")}
        </Button>
      )}
      {canDraft && (
        <span ref={toggleWrapRef}>
          <Button
            kind="secondary"
            aria-expanded={draftOpen}
            testId="recovery-draft-toggle"
            onClick={() => (draftOpen ? closeEditor() : openEditor())}
          >
            {t(draftOpen ? "resume.action.hideDraft" : "resume.action.prepareDraft")}
          </Button>
        </span>
      )}
      {canStop && (
        <Button
          kind="secondary"
          testId="recovery-stop-running"
          onClick={onStopRunning}
        >
          {t("resume.action.stopRunning")}
        </Button>
      )}
    </span>
  ) : undefined;

  return (
    <section
      className="ss-recovery"
      aria-label={t(KIND_TAG_KEY[summary.kind])}
      data-testid="recovery-section"
      data-recovery={summary.kind}
      data-process-alive={String(summary.processAlive)}
      data-history={summary.history}
    >
      <Banner
        tone={tone}
        testId="recovery-banner"
        say={t(KIND_TAG_KEY[summary.kind])}
        urgent={summary.kind === "interrupted" && Boolean(summary.reason)}
        action={actions}
      >
        <span className="ss-recovery-head">
          <RecoveryTag summary={summary} />
          <HistoryTag history={summary.history} />
          <span className="ss-recovery-proc" data-testid="recovery-process-state">
            {processContinuityText(summary)}
          </span>
        </span>
        <span className="ss-recovery-detail" data-testid="recovery-detail">
          {detailText(summary)}
          {summary.history === "truncated" ? ` ${t("resume.history.truncatedNote")}` : ""}
        </span>
      </Banner>

      {draftOpen && canDraft && (
        <div
          className="ss-recovery-draft"
          data-testid="recovery-draft-panel"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeEditor();
            }
          }}
        >
          <div className="ss-recovery-draft-head">
            <label className="ss-recovery-draft-title" htmlFor={`recovery-draft-${rec.id}`}>
              {t("resume.draft.heading")}
            </label>
            <button
              type="button"
              className="ss-recovery-link"
              data-testid="recovery-draft-reset"
              onClick={handleResetDraft}
            >
              {t("resume.action.resetDraft")}
            </button>
          </div>
          <textarea
            ref={draftInputRef}
            id={`recovery-draft-${rec.id}`}
            className="ss-recovery-draft-input"
            rows={4}
            maxLength={MAX_RESUME_DRAFT_CHARS}
            aria-label={t("resume.draft.label")}
            value={draftText}
            onChange={(e) => handleDraftChange(e.target.value)}
            data-testid="recovery-draft-input"
          />
          <div className="ss-recovery-draft-foot">
            <span className="ss-recovery-draft-note">{t("resume.draft.note")}</span>
            <Button
              kind="primary"
              disabled={!draftText.trim()}
              testId="recovery-open-new-draft"
              onClick={handleLaunchNewDraft}
            >
              {t("resume.action.openNewDraft")}
            </Button>
          </div>
        </div>
      )}

      {draftOpenedNotice && (
        <p className="ss-recovery-notice" role="status" data-testid="recovery-draft-opened">
          {t("resume.draft.opened")}
        </p>
      )}
    </section>
  );
}
