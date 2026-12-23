// Inspectable unsent handoff preview for continuing in a selected comparison lane (UX E10, #1124).
// Shows exact option letter, agent/model, branch, lane ID, included context, omitted context, and any access/approval/
// output blocks. Never merges other agents' work, never auto-sends, and keeps the chosen lane's existing draft intact.
import { Button, Tag } from "@manut/ui-kit";
import { t } from "../i18n";
import type { CompareHandoffPreview } from "./compareOptions";

export interface CompareHandoffProps {
  preview: CompareHandoffPreview;
  staged?: boolean;
  onOpenLane: (laneId: string) => void;
  onStageDraft?: (laneId: string, note: string) => void;
  onClear: () => void;
}

export function CompareHandoffView({ preview, staged = false, onOpenLane, onStageDraft, onClear }: CompareHandoffProps) {
  const { letter, laneId, shortId, agent, model, branch, filesCount, otherOptionLetters, helperCount, blockedReason } = preview;
  const otherLabels = otherOptionLetters.map((l) => t("side.compare.option", { letter: l })).join(", ");

  return (
    <section
      className="gt-handoff"
      role="region"
      aria-label={t("side.compare.handoffRegion")}
      data-testid="compare-handoff"
      data-option={letter}
      data-lane-id={laneId}
    >
      <div className="gt-handoff-top">
        <div className="gt-handoff-id">
          <Tag tone={blockedReason ? "wait" : "ok"} testId="compare-handoff-letter" extra={{ "data-option": letter }}>
            {t("side.compare.option", { letter })}
          </Tag>
          <strong data-testid="compare-handoff-title">{t("side.compare.handoffTitle", { letter })}</strong>
          <span className="mut mono" data-testid="compare-handoff-lane-id">
            {t("side.compare.laneId", { id: shortId })}
          </span>
        </div>
        <Button kind="quiet" onClick={onClear} testId="compare-handoff-clear">
          {t("side.compare.clear")}
        </Button>
      </div>

      {blockedReason === "access_revoked" && (
        <p className="gt-handoff-alert" role="alert" data-testid="compare-handoff-revoked">
          {t("side.compare.blockedRevoked", { letter })}
        </p>
      )}
      {blockedReason === "pending_approval" && (
        <p className="gt-handoff-alert" role="alert" data-testid="compare-handoff-pending">
          {t("side.compare.blockedPending", { letter })}
        </p>
      )}
      {blockedReason === "output_unavailable" && (
        <p className="gt-handoff-alert" role="alert" data-testid="compare-handoff-unavailable">
          {t("side.compare.blockedUnavailable", { letter })}
        </p>
      )}

      <div className="gt-handoff-cols">
        <div className="gt-handoff-col">
          <p className="gt-handoff-h">{t("side.compare.includedHeading")}</p>
          <ul className="gt-handoff-list" data-testid="compare-handoff-included">
            <li>
              {t("side.compare.incSelected", {
                letter,
                agent,
                model: model || t("several.own"),
                id: shortId,
              })}
            </li>
            {branch && <li className="mono">{t("side.compare.incBranch", { branch })}</li>}
            {filesCount > 0 && (
              <li>{filesCount === 1 ? t("side.compare.incFileOne", { letter }) : t("side.compare.incFiles", { letter, n: filesCount })}</li>
            )}
            <li>{t("side.compare.incDraftKept", { letter })}</li>
          </ul>
        </div>
        <div className="gt-handoff-col">
          <p className="gt-handoff-h">{t("side.compare.omittedHeading")}</p>
          <ul className="gt-handoff-list" data-testid="compare-handoff-omitted">
            <li>
              {otherOptionLetters.length > 0
                ? t("side.compare.omitOthers", { others: otherLabels })
                : t("side.compare.omitNoOthers")}
            </li>
            {helperCount > 0 && <li>{t("side.compare.omitHelpers", { n: helperCount })}</li>}
            {preview.pendingApproval && <li>{t("side.compare.omitPending", { letter })}</li>}
            {preview.outputUnavailable && <li>{t("side.compare.omitUnavailable", { letter })}</li>}
            <li>{t("side.compare.omitNoAuto")}</li>
          </ul>
        </div>
      </div>

      <div className="gt-handoff-draft-box">
        <p className="gt-handoff-h">{t("side.compare.draftPreview")}</p>
        <pre className="gt-handoff-pre" data-testid="compare-handoff-draft">
          {preview.draftNote || t("side.compare.draftEmpty")}
        </pre>
      </div>

      {staged && (
        <p className="gt-handoff-status" role="status" data-testid="compare-handoff-staged">
          {t("side.compare.staged", { letter })}
        </p>
      )}

      <div className="gt-handoff-acts">
        <Button kind="primary" disabled={preview.accessRevoked} onClick={() => onOpenLane(laneId)} testId="compare-handoff-open">
          {t("side.compare.openLane", { letter })}
        </Button>
        {onStageDraft && (
          <Button
            kind="secondary"
            disabled={blockedReason !== null || !preview.draftNote}
            onClick={() => onStageDraft(laneId, preview.draftNote)}
            testId="compare-handoff-stage"
          >
            {t("side.compare.stageDraft", { letter })}
          </Button>
        )}
      </div>
    </section>
  );
}
