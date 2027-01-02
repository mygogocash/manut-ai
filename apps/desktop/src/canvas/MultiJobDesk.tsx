// Multi-member rows desk (item 385d; docs/design/team-first, "The desk" rule 8):
// Several team members on one job shown as rows on one desk, each with a small page preview from real runtime data,
// plain dependency/blocked/stopped notes, owner-only cascading Stop (never deciding open approvals), and per-part
// Needs you links so every member still asks for its own yes.
import { Button, Tag } from "@manut/ui-kit";
import { t } from "../i18n";
import { memberName } from "../lib/lead";
import type { Bot } from "../lib/protocol";
import type { Job } from "../runtime/mission";
import type { MultiJobPlan } from "../../../../packages/team-mail/src/multiJob";
import { Avatar, IconButton } from "../ui";
import { Icon } from "../ui/icons";
import { multiJobText } from "./multiJobCopy";
import { deriveMultiJobDesk } from "./multiJobDeskState";

export interface MultiJobDeskProps {
  plan: MultiJobPlan;
  partJobs: Readonly<Record<string, Job>>;
  bots: readonly Bot[];
  isOwner: boolean;
  stopping: boolean;
  stopError: string | null;
  onStop: () => void;
  onOpenPart: (taskId: string) => void;
  onNeeds: () => void;
  onClose?: () => void;
}

export function MultiJobDesk({
  plan,
  partJobs,
  bots,
  isOwner,
  stopping,
  stopError,
  onStop,
  onOpenPart,
  onNeeds,
  onClose,
}: MultiJobDeskProps) {
  const view = deriveMultiJobDesk(plan, partJobs, {
    isOwner,
    memberLabel: (id) => memberName(bots, id),
  });

  return (
    <section
      className="mj-wrap"
      aria-label={multiJobText("mj.region")}
      data-testid="multi-job-desk"
      data-group={view.groupId}
      data-stopped={view.stopped ? "true" : "false"}
    >
      <header className="cv-head mj-head">
        <div className="cv-titles">
          <h2 className="cv-title" data-testid="multi-job-title">
            {multiJobText("mj.title")}
          </h2>
          <div className="cv-meta">
            <Tag tone={view.stageTone} testId="multi-job-stage">
              {view.stageLabel}
            </Tag>
            <span className="mut" data-testid="multi-job-progress">
              {view.progressText}
            </span>
          </div>
        </div>
        {onClose && (
          <IconButton label={t("canvas.close")} className="cv-close" onClick={onClose} data-testid="canvas-close">
            <Icon name="x" />
          </IconButton>
        )}
        {view.canStop && (
          <div className="cv-acts">
            <Button
              kind="secondary"
              aria-disabled={stopping || undefined}
              aria-busy={stopping || undefined}
              onClick={() => {
                if (!stopping) onStop();
              }}
              testId="multi-job-stop"
            >
              {stopping ? multiJobText("mj.stopping") : multiJobText("mj.stopAll")}
            </Button>
          </div>
        )}
      </header>

      <div className="cv-body mj-body">
        {stopError && (
          <p className="cv-banner err" role="alert" data-testid="multi-job-stop-error">
            {stopError}
          </p>
        )}

        {view.stopped && (
          <div className="mj-notice" role="status" data-testid="multi-job-stopped-note">
            <p className="mj-notice-line">{multiJobText("mj.stoppedBanner")}</p>
            {view.hasAwaitingOwner && (
              <p className="mj-notice-sub">{multiJobText("mj.stoppedKeepAsks")}</p>
            )}
          </div>
        )}

        {view.hasAwaitingOwner && (
          <p className="hint mj-each-asks" data-testid="multi-job-each-asks">
            {multiJobText("mj.eachAsks")}
          </p>
        )}

        <ol className="mj-rows" data-testid="multi-job-rows">
          {view.rows.map((row) => {
            const faceState = row.busy ? "work" : row.needsApproval ? "ask" : undefined;
            return (
              <li
                key={row.partId}
                className="mj-row"
                data-testid="multi-job-row"
                data-part={row.partId}
                data-status={row.status}
                data-state={row.stepState}
              >
                <div className="mj-row-head">
                  <Avatar bot={row.member} size={32} state={faceState} />
                  <div className="mj-row-meta">
                    <div className="mj-row-top">
                      <span className="mj-row-who" data-testid="multi-job-row-who">
                        {row.memberName}
                      </span>
                      <Tag tone={row.tone} testId="multi-job-row-status">
                        {row.statusLabel}
                      </Tag>
                    </div>
                    <p className="mj-row-title" data-testid="multi-job-row-title">
                      {row.title}
                    </p>
                  </div>
                </div>

                {row.note && (
                  <p className="mj-row-note" data-testid="multi-job-row-note">
                    {row.note}
                  </p>
                )}

                {row.smallPage && (
                  <div
                    className="mj-small-page"
                    aria-label={multiJobText("mj.smallPage.label")}
                    data-testid="multi-job-small-page"
                  >
                    {row.smallPage.kindLabel && (
                      <span className="mj-small-page-kind">{row.smallPage.kindLabel}</span>
                    )}
                    <p className="mj-small-page-text">{row.smallPage.text}</p>
                    {row.smallPage.masked && (
                      <span className="mj-small-page-masked">{multiJobText("mj.smallPage.masked")}</span>
                    )}
                  </div>
                )}

                {(row.needsApproval || row.canOpenDesk) && (
                  <div className="mj-row-acts">
                    {row.needsApproval && (
                      <Button kind="secondary" onClick={onNeeds} testId="multi-job-row-needs">
                        {multiJobText("mj.openNeeds")}
                      </Button>
                    )}
                    {row.canOpenDesk && row.taskId && (
                      <Button
                        kind="quiet"
                        onClick={() => onOpenPart(row.taskId!)}
                        testId="multi-job-row-open"
                      >
                        {multiJobText("mj.openDesk")}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
