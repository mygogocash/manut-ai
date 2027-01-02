// Pure state derivation for the multi-member rows desk (item 385d; docs/design/team-first, rule 8):
// - Maps a validated `MultiJobPlan` + any loaded child `Job` snapshots into rows on one desk, each with
//   its member face, masked title, explicit color+text status, waiting-on / blocked-by / stopped note,
//   and compact masked small-page preview from real runtime data only (never fabricated).
// - Enforces owner-only Stop eligibility and zero busy indicators once stopped, blocked, or failed.
import {
  summarizeMultiJob,
  type MultiJobPlan,
  type MultiJobStage,
  type MultiJobSummary,
  type PartStatus,
} from "../../../../packages/team-mail/src/multiJob";
import type { Job } from "../runtime/mission";
import { plainStepReason } from "../runtime/http/stepReason";
import { cleanDeskText, deskPageInHand } from "./deskState";
import { multiJobText, type MultiJobKey } from "./multiJobCopy";
import { multiJobPartSteps, type StepState } from "./steps";

export type MultiJobTone = "work" | "wait" | "ok" | "bad" | "idle";

export interface MultiJobSmallPage {
  readonly kindLabel: string | null;
  readonly text: string;
  readonly masked: boolean;
}

export interface MultiJobDeskRow {
  readonly partId: string;
  readonly member: string;
  readonly memberName: string;
  readonly title: string;
  readonly status: PartStatus;
  readonly stepState: StepState;
  readonly statusLabel: string;
  readonly tone: MultiJobTone;
  readonly busy: boolean;
  readonly note: string | null;
  readonly taskId: string | null;
  readonly blockedBy: string | null;
  readonly smallPage: MultiJobSmallPage | null;
  readonly canOpenDesk: boolean;
  readonly needsApproval: boolean;
}

export interface MultiJobDeskView {
  readonly groupId: string;
  readonly summary: MultiJobSummary;
  readonly stageLabel: string;
  readonly stageTone: MultiJobTone;
  readonly progressText: string;
  readonly stopped: boolean;
  readonly canStop: boolean;
  readonly hasAwaitingOwner: boolean;
  readonly rows: readonly MultiJobDeskRow[];
}

export const MULTI_JOB_POLL_MS = 5_000;
const SMALL_PAGE_MAX_CHARS = 180;

const ACTIVE_STOPPABLE_STATUSES: ReadonlySet<PartStatus> = new Set<PartStatus>(["pending", "waiting", "running"]);
const POLLABLE_STATUSES: ReadonlySet<PartStatus> = new Set<PartStatus>(["pending", "waiting", "running", "awaiting_owner"]);

/** True ONLY when the viewer owns the workspace, the plan is not already stopped, and at least one part can still be stopped. */
export function canStopMultiJob(plan: MultiJobPlan, isOwner: boolean): boolean {
  if (!isOwner || plan.stopped) return false;
  return plan.parts.some((p) => ACTIVE_STOPPABLE_STATUSES.has(p.status));
}

/** True while any part of the multi-member job may still change state on the server. */
export function isMultiJobActive(plan: MultiJobPlan): boolean {
  if (plan.stopped) return plan.parts.some((p) => p.status === "awaiting_owner");
  return plan.parts.some((p) => POLLABLE_STATUSES.has(p.status));
}

function stageBadge(stage: MultiJobStage): { key: MultiJobKey; tone: MultiJobTone } {
  switch (stage) {
    case "working":
      return { key: "mj.stage.working", tone: "work" };
    case "proposed":
      return { key: "mj.stage.waiting", tone: "wait" };
    case "done":
      return { key: "mj.stage.done", tone: "ok" };
    case "failed":
      return { key: "mj.stage.failed", tone: "bad" };
    case "partly":
      return { key: "mj.stage.partly", tone: "wait" };
    case "cancelled":
      return { key: "mj.stage.stopped", tone: "idle" };
  }
}

function partBadge(status: PartStatus): { key: MultiJobKey; tone: MultiJobTone } {
  switch (status) {
    case "running":
      return { key: "mj.status.working", tone: "work" };
    case "pending":
    case "waiting":
      return { key: "mj.status.waiting", tone: "idle" };
    case "awaiting_owner":
      return { key: "mj.status.needsYou", tone: "wait" };
    case "done":
      return { key: "mj.status.done", tone: "ok" };
    case "failed":
      return { key: "mj.status.failed", tone: "bad" };
    case "blocked":
      return { key: "mj.status.blocked", tone: "idle" };
    case "cancelled":
      return { key: "mj.status.stopped", tone: "idle" };
  }
}

function clipPreview(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  const chars = [...singleLine];
  if (chars.length <= SMALL_PAGE_MAX_CHARS) return singleLine;
  return `${chars.slice(0, SMALL_PAGE_MAX_CHARS - 1).join("").trimEnd()}…`;
}

/** Builds a small-page preview strictly from real runtime data of a started part; returns null when no real preview exists. */
function buildSmallPage(partJob: Job | undefined, memberName: string): MultiJobSmallPage | null {
  if (!partJob) return null;
  const page = deskPageInHand(partJob, memberName, null);
  const draftText = cleanDeskText(partJob.draft);
  const summaryText = cleanDeskText(partJob.summary);
  const latestTraceFound = partJob.trace.length > 0 ? cleanDeskText(partJob.trace[partJob.trace.length - 1]?.found) : "";
  const raw =
    page.contentKind === "saw" || page.contentKind === "draft"
      ? page.content
      : draftText || summaryText || latestTraceFound;
  if (!raw) return null;
  return {
    kindLabel: page.contentKind === "saw" || page.contentKind === "draft" ? page.pageKindLabel : null,
    text: clipPreview(raw),
    masked: page.customerMasked,
  };
}

export function deriveMultiJobDesk(
  plan: MultiJobPlan,
  partJobs: Readonly<Record<string, Job>>,
  opts: {
    readonly isOwner: boolean;
    readonly memberLabel: (memberId: string) => string;
  },
): MultiJobDeskView {
  const summary = summarizeMultiJob(plan);
  const stage = stageBadge(summary.stage);
  const stepRows = multiJobPartSteps(plan.parts, (id) => cleanDeskText(opts.memberLabel(id)) || cleanDeskText(id));
  const stepById = new Map(stepRows.map((r) => [r.partId, r]));

  const rows: MultiJobDeskRow[] = plan.parts.map((part) => {
    const projected = stepById.get(part.partId);
    const memberName = cleanDeskText(opts.memberLabel(part.member)) || cleanDeskText(part.member);
    const title = cleanDeskText(projected?.title ?? part.title);
    const badge = partBadge(part.status);
    const partJob = part.taskId ? partJobs[part.taskId] : undefined;
    const busy = !plan.stopped && part.status === "running";

    let note = projected?.note ? cleanDeskText(projected.note) : null;
    if (part.status === "failed" && part.reason) {
      const explained = cleanDeskText(plainStepReason(part.reason));
      if (explained) note = explained;
    }

    return {
      partId: part.partId,
      member: part.member,
      memberName,
      title,
      status: part.status,
      stepState: projected?.state ?? "planned",
      statusLabel: multiJobText(badge.key),
      tone: badge.tone,
      busy,
      note,
      taskId: part.taskId ?? null,
      blockedBy: part.blockedBy ?? null,
      smallPage: buildSmallPage(partJob, memberName),
      canOpenDesk: Boolean(part.taskId),
      needsApproval: part.status === "awaiting_owner",
    };
  });

  return {
    groupId: plan.groupId,
    summary,
    stageLabel: multiJobText(stage.key),
    stageTone: stage.tone,
    progressText: multiJobText("mj.progress", { done: summary.done, total: summary.total }),
    stopped: plan.stopped,
    canStop: canStopMultiJob(plan, opts.isOwner),
    hasAwaitingOwner: summary.awaitingOwner > 0,
    rows,
  };
}
