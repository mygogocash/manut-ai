// Read-only view of changes recorded for one agent reply (UX E09, #1123):
// displays strictly the recorded `tool.diff` files for that reply, the recorded revision SHA when known,
// explicit coverage-gap notices, error recovery, and a distinct route back to the full working-tree diff.
import { Banner, Button, Tag } from "@manut/ui-kit";
import { useEffect, type ReactNode } from "react";
import { DiffView, type DiffLayout } from "../chat/activity/Work";
import { t, type Key } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import type { CoverageGapKind, ReplyAttribution, ReplyAttributionError } from "./replyAttribution";
import "./replyChanges.css";

const GAP_KEY: Record<CoverageGapKind, Key> = {
  missing_patch: "replyDiff.gap.missing_patch",
  oversized_patch: "replyDiff.gap.oversized_patch",
  rebased: "replyDiff.gap.rebased",
  later_agent_edit: "replyDiff.gap.later_agent_edit",
  later_human_edit: "replyDiff.gap.later_human_edit",
  partial_evidence: "replyDiff.gap.partial_evidence",
};

export interface ReplySwitchOption {
  replyId: string;
  label: string;
}

export interface ReplyChangesViewProps {
  attribution: ReplyAttribution | null;
  error?: Pick<ReplyAttributionError, "message" | "retry"> | null;
  layout?: DiffLayout;
  /** Optional list of recorded replies so the reviewer can switch between replies without leaving the read-only view. */
  replies?: readonly ReplySwitchOption[];
  onSelectReply?: (replyId: string) => void;
  /** Always provided: returns cleanly to the full working-tree diff (the 3 untouched Git scopes). */
  onOpenFullDiff: () => void;
  /** Optional status announcement text for the single polite live region. */
  announcement?: string;
}

function filesCountLabel(count: number): string {
  return count === 1 ? t("replyDiff.filesOne") : t("replyDiff.filesMany", { n: count });
}

export function ReplyChangesView({
  attribution,
  error = null,
  layout = "unified",
  replies,
  onSelectReply,
  onOpenFullDiff,
  announcement,
}: ReplyChangesViewProps): ReactNode {
  // Escape returns to the full working-tree diff, ignoring IME composition and modified shortcuts.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      onOpenFullDiff();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpenFullDiff]);

  const safeLabel = attribution?.label ? maskSecrets(attribution.label) : "";
  const safeError = error?.message ? maskSecrets(error.message) : "";
  const coverageTone =
    attribution?.coverage === "complete" ? "ok" : attribution?.coverage === "partial" ? "wait" : "idle";
  const coverageText =
    attribution?.coverage === "complete"
      ? t("replyDiff.coverageComplete")
      : attribution?.coverage === "partial"
        ? t("replyDiff.coveragePartial")
        : t("replyDiff.coverageNone");

  return (
    <section
      className="rc"
      aria-label={t("replyDiff.heading")}
      data-testid="reply-changes-view"
      data-readonly="true"
      data-reply-id={attribution?.replyId ?? ""}
      data-coverage={attribution?.coverage ?? "error"}
    >
      <div className="rc-head">
        <div className="rc-head-top">
          <h2 className="rc-title">{t("replyDiff.heading")}</h2>
          <div className="rc-meta">
            <Tag tone="idle" testId="reply-changes-readonly">
              {t("replyDiff.readOnly")}
            </Tag>
            {attribution && (
              <Tag tone={coverageTone} testId="reply-changes-coverage">
                {coverageText}
              </Tag>
            )}
            {attribution &&
              (attribution.shortRevision ? (
                <span className="rc-rev" data-testid="reply-changes-revision" title={attribution.revision ?? undefined}>
                  {t("replyDiff.revision", { sha: attribution.shortRevision })}
                </span>
              ) : (
                <span className="rc-rev" data-testid="reply-changes-no-revision">
                  {t("replyDiff.noRevision")}
                </span>
              ))}
          </div>
        </div>

        {safeLabel && (
          <p className="rc-label" data-testid="reply-changes-label">
            {safeLabel}
          </p>
        )}

        {replies && replies.length > 1 && onSelectReply && (
          <div className="rc-switcher" role="group" aria-label={t("replyDiff.switcherLabel")} data-testid="reply-changes-switcher">
            {replies.map((item, idx) => {
              const active = attribution?.replyId === item.replyId;
              const text = item.label ? maskSecrets(item.label) : t("replyDiff.replyLabel", { n: idx + 1 });
              return (
                <button
                  key={item.replyId}
                  type="button"
                  className="rc-reply-choice"
                  aria-pressed={active}
                  data-testid={`reply-changes-pick-${item.replyId}`}
                  onClick={() => onSelectReply(item.replyId)}
                >
                  {text}
                </button>
              );
            })}
          </div>
        )}

        <div className="rc-actions">
          <p className="rc-hint">{t("replyDiff.fullDiffHint")}</p>
          <Button onClick={onOpenFullDiff} testId="reply-changes-full-diff">
            {t("replyDiff.fullDiff")}
          </Button>
        </div>
      </div>

      {error && (
        <div data-testid="reply-changes-error">
          <Banner
            tone="bad"
            urgent
            say={t("replyDiff.errorHeading")}
            action={
              error.retry ? (
                <Button onClick={error.retry} testId="reply-changes-retry">
                  {t("replyDiff.tryAgain")}
                </Button>
              ) : undefined
            }
          >
            <strong>{t("replyDiff.errorHeading")}.</strong> {safeError}
          </Banner>
        </div>
      )}

      {attribution && attribution.gaps.length > 0 && (() => {
        const partialGap = attribution.gaps.find((g) => g.kind === "partial_evidence");
        const detailGaps = attribution.gaps.filter((g) => g.kind !== "partial_evidence");
        return (
          <div className="rc-gaps" data-testid="reply-changes-gaps" role="region" aria-label={t("replyDiff.gapsTitle")}>
            <div data-testid={partialGap ? "reply-changes-gap" : undefined} data-gap={partialGap ? "partial_evidence" : undefined}>
              <Banner tone="warn" say={t("replyDiff.coveragePartial")}>
                {t("replyDiff.gap.partial_evidence")}
              </Banner>
            </div>
            {detailGaps.length > 0 && (
              <>
                <p className="rc-gaps-title">{t("replyDiff.gapsTitle")}</p>
                <ul className="rc-gap-list">
                  {detailGaps.map((gap) => (
                    <li key={gap.kind} className="rc-gap-row" data-testid="reply-changes-gap" data-gap={gap.kind}>
                      <span>{t(GAP_KEY[gap.kind])}</span>
                      {gap.paths.length > 0 && (
                        <span className="rc-gap-paths">
                          {gap.paths.map((p) => (
                            <code key={p} className="rc-gap-path">
                              {maskSecrets(p)}
                            </code>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        );
      })()}

      {attribution && attribution.files.length > 0 && (
        <div data-testid="reply-changes-files">
          <p className="rc-label" data-testid="reply-changes-file-count">
            {filesCountLabel(attribution.files.length)}
          </p>
          <DiffView files={attribution.files} scroll={false} testId="reply-diff" layout={layout} numbered />
        </div>
      )}

      {attribution && attribution.files.length === 0 && !error && (
        <div className="rc-empty" data-testid="reply-changes-empty">
          <p>{t("replyDiff.none")}</p>
          <Button onClick={onOpenFullDiff} testId="reply-changes-empty-full-diff">
            {t("replyDiff.fullDiff")}
          </Button>
        </div>
      )}

      <span className="rc-live" role="status" aria-live="polite" data-testid="reply-changes-live">
        {announcement ?? (attribution ? t("replyDiff.liveOpened") : "")}
      </span>
    </section>
  );
}
