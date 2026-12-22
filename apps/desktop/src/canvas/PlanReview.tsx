// Review a member's plan before starting (UX C02, #1156): shows the plan, assigned member, sources, expected output, and
// required permissions; allows revision before starting (which bumps `planRev` and invalidates the old Start action); never
// grants photo access, publication, spending, or standing permission on Start; and guarantees idempotent Start creating one
// logical job that retains its `SourceReturnTarget`.
import { useState } from "react";
import { Button, Tag } from "@manut/ui-kit";
import { t, type Key } from "../i18n";
import {
  confirmPlanRevision,
  isPlanStartValid,
  planStartRefusal,
  revisePlanDraft,
  type PlanDraft,
  type PlanRevisionPatch,
  type PlanStartAvailability,
  type PlanStartOutcome,
  type PlanStartRefusal,
  type SourceReturnTarget,
} from "./planState";

export interface PlanReviewProps {
  readonly plan: PlanDraft;
  readonly availability: PlanStartAvailability;
  readonly onRevise: (next: PlanDraft) => void;
  readonly onConfirmRevision?: (next: PlanDraft) => void;
  readonly onStart: (seenRev: number) => Promise<PlanStartOutcome>;
  readonly onOpenJob?: (jobId: string) => void;
  readonly onReturnToSource?: (target: SourceReturnTarget) => void;
  readonly onClose?: () => void;
}

const REFUSAL_KEY: Record<PlanStartRefusal, Key> = {
  offline: "job.plan.why.offline",
  owner_only: "job.plan.why.ownerOnly",
  team_paused: "job.plan.why.teamPaused",
  member_paused: "job.plan.why.memberPaused",
  member_removed: "job.plan.why.memberRemoved",
  plan_revised: "job.plan.why.needsReview",
  invalid_plan: "job.plan.why.invalid",
  forbidden_grant: "job.plan.boundary",
  start_unconfirmed: "job.plan.startUnconfirmed",
  start_failed: "rt.change.refused",
};

function memberStatusTag(availability: PlanStartAvailability): { word: Key; tone: "ok" | "wait" | "bad" } {
  if (availability.memberRemoved) return { word: "job.plan.memberRemoved", tone: "bad" };
  if (availability.teamPaused || availability.memberPaused) return { word: "job.plan.memberPaused", tone: "wait" };
  return { word: "job.plan.memberActive", tone: "ok" };
}

export function PlanReview({
  plan,
  availability,
  onRevise,
  onConfirmRevision,
  onStart,
  onOpenJob,
  onReturnToSource,
}: PlanReviewProps) {
  const [editing, setEditing] = useState(false);
  const [goalInput, setGoalInput] = useState(plan.goal);
  const [outputInput, setOutputInput] = useState(plan.expectedOutput);
  const [sourcesInput, setSourcesInput] = useState(plan.sources.join("\n"));
  const [stepsInput, setStepsInput] = useState(plan.steps.map((s) => s.title).join("\n"));
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<{ kind: PlanStartRefusal; rev: number; message?: string } | null>(null);

  const needsReview = plan.reviewedRev !== plan.planRev;
  const busy = starting || plan.status === "starting";
  const started = plan.status === "started" && plan.startedJobId !== null;
  const unconfirmed = plan.status === "unconfirmed_start";
  const refusal = started ? null : planStartRefusal(plan, plan.reviewedRev, availability);
  const canStart = !busy && !started && refusal === null && isPlanStartValid(plan, plan.reviewedRev);
  const memberTag = memberStatusTag(availability);

  const openEditor = () => {
    setGoalInput(plan.goal);
    setOutputInput(plan.expectedOutput);
    setSourcesInput(plan.sources.join("\n"));
    setStepsInput(plan.steps.map((s) => s.title).join("\n"));
    setStartError(null);
    setEditing(true);
  };

  const saveEdit = () => {
    const rawLines = (text: string) =>
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    const nextSources = rawLines(sourcesInput);
    const nextStepTitles = rawLines(stepsInput);
    const patch: PlanRevisionPatch = {
      goal: goalInput,
      expectedOutput: outputInput,
      sources: nextSources,
      steps: nextStepTitles.map((title, i) => ({
        id: plan.steps[i]?.id ?? `step-${i + 1}`,
        title,
        externalEffect: plan.steps[i]?.externalEffect ?? false,
      })),
    };
    const revised = revisePlanDraft(plan, patch);
    onRevise(revised);
    setStartError(null);
    setEditing(false);
  };

  const confirmRev = () => {
    const confirmed = confirmPlanRevision(plan, plan.planRev);
    setStartError(null);
    if (onConfirmRevision) onConfirmRevision(confirmed);
    else onRevise(confirmed);
  };

  const triggerStart = async () => {
    if (busy || started) return;
    setStarting(true);
    setStartError(null);
    try {
      const outcome = await onStart(plan.reviewedRev);
      if (!outcome.ok) {
        setStartError({ kind: outcome.reason, rev: outcome.currentRev, message: outcome.message });
      }
    } finally {
      setStarting(false);
    }
  };

  const refusalText = (kind: PlanStartRefusal, rev: number, message?: string): string => {
    if (kind === "plan_revised") return t("job.plan.invalidated", { rev });
    if (kind === "member_paused" || kind === "member_removed") return t(REFUSAL_KEY[kind], { who: plan.memberName });
    if (kind === "start_failed" && message) return message;
    return t(REFUSAL_KEY[kind], { rev, who: plan.memberName });
  };

  return (
    <section className="cv-plan" aria-label={t("job.plan.heading")} data-testid="plan-review" data-plan-rev={plan.planRev}>
      <div className="cv-plan-head">
        <div className="cv-plan-title-group">
          <h3 className="cv-plan-title" data-testid="plan-title">
            {plan.title}
          </h3>
          <div className="cv-plan-badges">
            <Tag tone="idle" testId="plan-rev">
              {t("job.plan.rev", { rev: plan.planRev })}
            </Tag>
            <span className="mut" data-testid="plan-member">
              {t("job.plan.member")}: {plan.memberName}
            </span>
            <Tag tone={memberTag.tone} testId="plan-member-status">
              {t(memberTag.word)}
            </Tag>
          </div>
        </div>
        {!plan.sourceDeleted && onReturnToSource ? (
          <button
            type="button"
            className="lk"
            onClick={() => onReturnToSource(plan.source)}
            data-testid="plan-source-return"
          >
            {t("job.backToChat")}
          </button>
        ) : plan.sourceDeleted ? (
          <span className="hint" data-testid="plan-source-deleted">
            {t("job.sourceDeleted")}
          </span>
        ) : null}
      </div>

      {editing ? (
        <form
          className="cv-plan-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveEdit();
          }}
          data-testid="plan-revise-form"
        >
          <div className="cv-plan-field">
            <label htmlFor={`plan-goal-${plan.planId}`}>{t("job.plan.goalLabel")}</label>
            <textarea
              id={`plan-goal-${plan.planId}`}
              className="input"
              rows={2}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              data-testid="plan-goal-input"
            />
          </div>
          <div className="cv-plan-field">
            <label htmlFor={`plan-output-${plan.planId}`}>{t("job.plan.outputLabel")}</label>
            <input
              id={`plan-output-${plan.planId}`}
              className="input"
              type="text"
              value={outputInput}
              onChange={(e) => setOutputInput(e.target.value)}
              data-testid="plan-output-input"
            />
          </div>
          <div className="cv-plan-field">
            <label htmlFor={`plan-sources-${plan.planId}`}>{t("job.plan.sourcesLabel")}</label>
            <textarea
              id={`plan-sources-${plan.planId}`}
              className="input"
              rows={2}
              value={sourcesInput}
              onChange={(e) => setSourcesInput(e.target.value)}
              data-testid="plan-sources-input"
            />
          </div>
          <div className="cv-plan-field">
            <label htmlFor={`plan-steps-${plan.planId}`}>{t("job.plan.stepsLabel")}</label>
            <textarea
              id={`plan-steps-${plan.planId}`}
              className="input"
              rows={3}
              value={stepsInput}
              onChange={(e) => setStepsInput(e.target.value)}
              data-testid="plan-steps-input"
            />
          </div>
          <div className="cv-plan-actions">
            <Button kind="primary" type="submit" testId="plan-revise-save">
              {t("job.plan.saveRevision")}
            </Button>
            <Button kind="quiet" onClick={() => setEditing(false)} testId="plan-revise-cancel">
              {t("job.plan.cancelRevision")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="cv-plan-sections">
          <div className="cv-plan-block">
            <span className="cv-plan-label">{t("job.plan.goal")}</span>
            <p className="cv-plan-text" data-testid="plan-goal">
              {plan.goal}
            </p>
          </div>

          <div className="cv-plan-block">
            <span className="cv-plan-label">{t("job.plan.steps")}</span>
            <ol className="cv-plan-list" data-testid="plan-steps">
              {plan.steps.map((step) => (
                <li key={step.id} data-testid="plan-step-item">
                  <span className="cv-plan-item">
                    <span>{step.title}</span>
                    {step.externalEffect && (
                      <Tag tone="wait" testId={`plan-step-asks-${step.id}`}>
                        {t("job.plan.stepAsks")}
                      </Tag>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <div className="cv-plan-block">
            <span className="cv-plan-label">{t("job.plan.sources")}</span>
            {plan.sources.length > 0 ? (
              <ul className="cv-plan-list" data-testid="plan-sources">
                {plan.sources.map((src, i) => (
                  <li key={`${src}-${i}`}>{src}</li>
                ))}
              </ul>
            ) : (
              <p className="hint" data-testid="plan-sources-none">
                {t("job.plan.sourcesNone")}
              </p>
            )}
          </div>

          <div className="cv-plan-block">
            <span className="cv-plan-label">{t("job.plan.output")}</span>
            <p className="cv-plan-text" data-testid="plan-output">
              {plan.expectedOutput}
            </p>
          </div>

          <div className="cv-plan-block">
            <span className="cv-plan-label">{t("job.plan.permissions")}</span>
            {plan.permissions.length > 0 ? (
              <ul className="cv-plan-list" data-testid="plan-permissions">
                {plan.permissions.map((perm) => (
                  <li key={perm.id} data-permission-kind={perm.kind}>
                    <span className="cv-plan-item">
                      <span>{perm.label}</span>
                      <Tag tone={perm.requiresSeparateApproval ? "wait" : "idle"}>
                        {t(perm.requiresSeparateApproval ? "job.plan.permAsks" : "job.plan.permRead")}
                      </Tag>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint" data-testid="plan-permissions-none">
                {t("job.plan.permissionsNone")}
              </p>
            )}
            <p className="cv-banner" data-testid="plan-permission-boundary">
              {t("job.plan.boundary")}
            </p>
          </div>
        </div>
      )}

      {needsReview && !started && (
        <div className="cv-banner" role="status" data-testid="plan-revised-notice">
          <span>{t("job.plan.revisedNotice", { rev: plan.planRev })}</span>
          <Button kind="secondary" onClick={confirmRev} testId="plan-confirm-rev">
            {t("job.plan.confirmRev", { rev: plan.planRev })}
          </Button>
        </div>
      )}

      {unconfirmed && !started && (
        <p className="cv-banner" role="status" data-testid="plan-start-unconfirmed">
          {t("job.plan.startUnconfirmed")}
        </p>
      )}

      {startError && !started && (
        <p className="err" role="alert" data-testid="plan-start-error">
          {refusalText(startError.kind, startError.rev, startError.message)}
        </p>
      )}

      {!started && refusal && refusal !== "plan_revised" && (
        <p className="hint" role="status" data-testid="plan-unavailable-reason">
          {refusalText(refusal, plan.planRev)}
        </p>
      )}

      {started && plan.startedJobId && (
        <div className="cv-banner" role="status" data-testid="plan-started-notice">
          <span>{t("job.plan.started", { rev: plan.planRev })}</span>
          {onOpenJob && (
            <Button kind="primary" onClick={() => onOpenJob(plan.startedJobId!)} testId="plan-open-job">
              {t("job.plan.openJob")}
            </Button>
          )}
        </div>
      )}

      {!editing && !started && (
        <div className="cv-plan-actions">
          <Button
            kind="primary"
            busy={busy}
            busyLabel={t("job.plan.starting")}
            disabled={!canStart}
            onClick={() => void triggerStart()}
            testId="plan-start"
          >
            {unconfirmed ? t("job.plan.retryStart") : t("job.plan.start")}
          </Button>
          <Button kind="secondary" disabled={busy} onClick={openEditor} testId="plan-revise-toggle">
            {t("job.plan.revise")}
          </Button>
        </div>
      )}
    </section>
  );
}
