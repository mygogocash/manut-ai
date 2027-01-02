// Mission Control on the connected runtime: the shop's jobs, its activity log and its team's state, read from what the
// runtime already reads of a shop (shop.ts). A job is a task: the member whose run has it now (`memberOf`), where its
// runs and the exact actions it asked for say it stands, and what its runs reported (their model, tokens and cost). This
// is how apps/api's own jobs list reads a shop's jobs (workers.ts `jobOf`), so the console and the app say the same.
//
// Nothing here is a number or a claim of its own. A time the API did not keep is no time (a trace step's `-1` milliseconds
// is the page's dash), a cost no run reported is no cost, a customer the API names only by a LINE id is not listed as a
// recipient, and an activity log with no fixed span says none (`keptMonths: null`). Words come from the dictionaries.
//
// The team's state is `GET /v1/routines`' team, which apps/api's Pause everyone changes. Before item 239 it held the team's
// routines and nothing else (`holds: "routines"`), so the jobs running now went on running, and the page said so. Since,
// the API says its pause stops a running job at its next safe point (`jobs: "safe_point"`, `holds: "jobs"`).
import { allowanceIdOf } from "@manut/approval-core";
import { maskSecrets } from "@manut/mask-secrets";
import { isJobKind, JOB_ICONS, type JobKind } from "@manut/shop-jobs";
import { foldLiveSteps, type FoldLiveStepsEntry, type LiveStepRecord } from "../../../../../packages/agent-events/src/liveSteps";
import { deriveDeliveryStage, type FetchedOperationStatus } from "../../chat/cards/reconcileOp";
import { isObj } from "../../lib/guards";
import { t, type Key } from "../../i18n";
import type { ActivityEvent, ActivityKind, Job, JobNextAct, JobRow, JobStage, JobStep, TeamState, TraceStep } from "../mission";
import { isAsk, parseAskId, parseShopAskId } from "./approvals";
import { shownTasks } from "./older";
import { ROSTER_ORDER, type ShopAction, type ShopAttempt, type ShopSnapshot, type ShopTask } from "./shop";
import { formatStepOutcome, plainStepReason } from "./stepReason";
import { actionText, attemptLive, memberName, memberOf, taskRunning, TEAM, titleOf } from "./view";

const sec = (ms: number) => ms / 1000;

/** An action's states that are settled one way or another, and whether it went out. */
const WENT_OUT = new Set(["confirmed"]);
const ON_ITS_WAY = new Set(["approved", "dispatching"]);
const DID_NOT = new Set(["failed"]);
const DROPPED = new Set(["rejected", "expired"]);
/** An action in one of these never left: it was declined, it ran out of time, or it still waited when its job was stopped. Every other
 *  state, one this build does not know included, says that it went, may have gone or still may. */
const STAYED = new Set([...DROPPED, "proposed"]);

/** True when any action on the task settled `unknown`, meaning a send may have gone out and its outcome could not be confirmed. */
const mayHaveGone = (task: ShopTask): boolean => task.actions.some((a) => a.state === "unknown");

/** The tasks whose request still waits for the owner, from the open asks of the read. */
const waitingTasks = (s: ShopSnapshot) => new Set(s.approvals.filter(isAsk).map((a) => a.taskId));

/** How a task's actions settled, as a stage, or null while none settled (or it asked for none). One that went out is
 *  `sent`, one on its way `approved`, one whose outcome is unknown `unconfirmed`, one that failed `failed`, and a task
 *  whose every action was declined or ran out of time sent nothing: `cancelled`. */
function actionStage(task: ShopTask): JobStage | null {
  const states = task.actions.map((a) => a.state);
  if (states.some((x) => WENT_OUT.has(x))) return "sent";
  if (states.some((x) => ON_ITS_WAY.has(x))) return "approved";
  if (mayHaveGone(task)) return "unconfirmed";
  if (states.some((x) => DID_NOT.has(x))) return "failed";
  if (states.length > 0 && states.every((x) => DROPPED.has(x))) return "cancelled";
  return null;
}

/** How the newest run left its job (workers.ts `endingOf`). A run done with a draft drafted; done with none, it checked
 *  and found nothing to write. A run that passed the job on is still working while the member it went to takes it up. A
 *  finished run with no outcome recorded is never read as a success. */
function attemptStage(a: ShopAttempt, task: ShopTask, nowMs: number): JobStage {
  if (a.status === "active") return attemptLive(a, nowMs) ? "working" : "failed";
  switch (a.outcome) {
    case "done":
      return a.handedTo ? "working" : task.draft ? "drafted" : "checked";
    case "failed":
      // A failed run the owner chose to Skip (item 237o2): its step was not done, and the job goes on as Partly done.
      return a.skippedAt !== null ? "partly" : "failed";
    case "cancelled":
      return "cancelled";
    case "awaiting_owner":
      return "proposed";
    default:
      return "failed";
  }
}

/** True when a listed task has no attempts left because the retention prune cleared finished runs after 30 days
 *  (docs/pilot-api.md, apps/api task-listing.ts `neverStarted`), rather than a brand-new job whose first run has not started. */
export function runsPruned(task: ShopTask): boolean {
  if (task.attempts.length > 0) return false;
  if (!isObj(task.raw) || !Array.isArray(task.raw.events)) return false;
  const events = task.raw.events;
  const hasClaim = events.some((e) => isObj(e) && typeof e.via === "string" && e.via.startsWith("attempt:claim:"));
  const hasCreated = events.some((e) => isObj(e) && e.kind === "created");
  return hasClaim || !hasCreated;
}

/** Where a task stands as a job. Waiting for the owner comes first, as everywhere; then a member's run; then its actions;
 *  then the task's own state. A run that stopped to ask, whose request is no longer waiting, stands where its actions
 *  settled, or `cancelled` when none did (the request expired or was withdrawn). A failed or cancelled run or task whose action may
 *  have gone out reads `unconfirmed` so the owner knows to check first. */
export function stageOf(task: ShopTask, waiting: boolean, nowMs: number): JobStage {
  if (waiting) return "proposed";
  const run = memberOf(task) === task.attempts.at(-1)?.executor ? task.attempts.at(-1) : undefined;
  if (run) {
    const stage = attemptStage(run, task, nowMs);
    if (stage === "proposed") return actionStage(task) ?? "cancelled";
    return (stage === "failed" || stage === "cancelled") && mayHaveGone(task) ? "unconfirmed" : stage;
  }
  if (task.state === "paused") return "paused";
  if (task.state === "failed" || task.state === "cancelled") return mayHaveGone(task) ? "unconfirmed" : task.state;
  const settled = actionStage(task);
  if (settled) return settled;
  if (task.state === "completed") return "checked";
  if (runsPruned(task)) return task.draft ? "drafted" : "checked";
  return "working";
}

/** The steps a task took, oldest first, each when the API says it happened: each member's run starting, each action asked
 *  for, approved and sent. The last step is always where the job stands, at the latest moment the read knows of it. */
function stepsOf(task: ShopTask, stage: JobStage, lastMs: number): JobStep[] {
  const steps: { stage: JobStage; ms: number }[] = [];
  for (const a of task.attempts) if (a.claimedAt !== null) steps.push({ stage: "working", ms: a.claimedAt });
  for (const a of task.actions) {
    if (a.proposedAt !== null) steps.push({ stage: "proposed", ms: a.proposedAt });
    if (a.approvedAt !== null) steps.push({ stage: "approved", ms: a.approvedAt });
    if (WENT_OUT.has(a.state) && (a.dispatchedAt ?? a.approvedAt) !== null) steps.push({ stage: "sent", ms: (a.dispatchedAt ?? a.approvedAt) as number });
  }
  steps.sort((x, y) => x.ms - y.ms);
  const last = steps.at(-1);
  if (!last || last.stage !== stage) steps.push({ stage, ms: Math.max(lastMs, last?.ms ?? lastMs) });
  return steps.map((s) => ({ stage: s.stage, at: sec(s.ms) }));
}

/** The latest moment the read knows of a task: its document, its runs, its actions and its draft. */
function lastMsOf(task: ShopTask, readAt: number): number {
  const times = [
    task.updatedAt,
    task.createdAt,
    task.draft?.at ?? null,
    ...task.attempts.flatMap((a) => [a.claimedAt, a.finishedAt, a.skippedAt]),
    ...task.actions.flatMap((a) => [a.proposedAt, a.approvedAt, a.dispatchedAt]),
  ].filter((x): x is number => x !== null);
  return times.length ? Math.max(...times) : readAt;
}

/** How long the task's runs took, each from its claim to its end, in seconds; null while one has no end yet, or a time is missing. */
function tookOf(task: ShopTask): number | null {
  const spans = task.attempts.map((a) => (a.claimedAt !== null && a.finishedAt !== null && a.finishedAt >= a.claimedAt ? a.finishedAt - a.claimedAt : null));
  if (!spans.length || spans.includes(null)) return null;
  return Math.round(spans.reduce<number>((n, x) => n + (x ?? 0), 0) / 1000);
}

/** Whether nothing of a stopped task went out, for certain: each action it asked for is known never to have left, and the read could make
 *  out every action the API answered. Fails closed when raw.actions is absent or not an array. */
function noneLeft(task: ShopTask): boolean {
  if (!isObj(task.raw) || !Array.isArray(task.raw.actions)) return false;
  return task.actions.length === task.raw.actions.length && task.actions.every((a) => STAYED.has(a.state));
}

function jobRowOf(task: ShopTask, s: ShopSnapshot, waiting: Set<string>): JobRow & { steps: JobStep[] } {
  const isWaiting = waiting.has(task.id);
  const stage = stageOf(task, isWaiting, s.readAt);
  const steps = stepsOf(task, stage, lastMsOf(task, s.readAt));
  const took = tookOf(task);
  const historyPruned =
    !isWaiting &&
    runsPruned(task) &&
    !task.draft &&
    actionStage(task) === null &&
    !["paused", "failed", "cancelled", "completed"].includes(task.state);
  return {
    id: task.id,
    title: titleOf(task),
    bot: memberOf(task),
    stage,
    at: steps.at(-1)?.at ?? sec(s.readAt),
    ...(task.rev != null ? { rev: task.rev } : {}),
    ...(took !== null ? { tookSeconds: took } : {}),
    ...(stage === "cancelled" && noneLeft(task) ? { unsent: true as const } : {}),
    ...(historyPruned ? { historyPruned: true as const } : {}),
    steps,
  };
}

/** Every task as a job, newest moved first (`jobs.list`): the newest read and, once Show older has read them, the older tasks
 *  (older.ts), each marked `older`. What is live (who is working, what runs now) is only ever the newest read's. */
export function jobRows(s: ShopSnapshot): JobRow[] {
  const waiting = waitingTasks(s);
  const older = new Set(s.older?.tasks);
  return shownTasks(s)
    .map((task) => {
      const { steps: _steps, ...row } = jobRowOf(task, s, waiting);
      return { ...row, ...(older.has(task) ? { older: true as const } : {}) };
    })
    .sort((a, b) => b.at - a.at);
}

/** The jobs of the newest read, as a read is compared with the one before it (host.ts `teamSig`): whose each is, its id, its title, where it
 *  stands and when it last moved. Every one of them, since the job that says what a member does is the one that runs, which need not be
 *  their newest. What Show older read is left out, as nothing reads it again. A job the read gives no time of its own is said without one:
 *  it would carry the read's time (`lastMsOf`), which is another at every read, and a job that did not move would look as if it had. */
export function jobsTold(s: ShopSnapshot): [member: string, id: string, title: string, stage: JobStage, at: number | null][] {
  return jobRows(s)
    .filter((j) => !j.older)
    .map((j) => [j.bot, j.id, j.title, j.stage, j.at === sec(s.readAt) ? null : j.at]);
}

/** One run as a step of the trace: the model it called, how it ended in plain words for failed, lapsed, and cancelled
 *  runs (item 359b, `formatStepOutcome`) or whom it passed the job to, how long it ran, and what its spend reports said
 *  it used and cost. */
function traceStep(a: ShopAttempt, nowMs: number): TraceStep {
  const live = attemptLive(a, nowMs);
  const end = a.finishedAt ?? (live ? nowMs : null);
  const ended = formatStepOutcome(a, live, nowMs);
  return {
    tool: [a.executor, a.model].filter(Boolean).join(" · ") || a.id,
    found: ended,
    // the page writes a dash for a time it is not told (job.ts `stepTime`), never a guess
    ms: a.claimedAt !== null && end !== null && end >= a.claimedAt ? end - a.claimedAt : -1,
    costSatang: a.costSatang,
    tokens: a.tokens,
    // A run a stop ended is neither a pass nor a fail, and is said as such, so the canvas never ticks it as done.
    result: live ? "running" : a.skippedAt !== null ? "skipped" : a.outcome === "done" ? "pass" : a.outcome === "failed" || a.status === "active" ? "fail" : a.outcome === "cancelled" ? "stopped" : null,
  };
}

/** Localized label for one live worker step (item 384b). Known step kinds always render in the
 *  user's active locale (`livestep.kind.*`) rather than hardcoded English wire strings; wire
 *  `detail`/`title` are used only as fallback for generic `"other"` steps. */
function liveStepLabel(step: LiveStepRecord): string {
  if (step.reason && (step.status === "failed" || step.status === "stopped")) return plainStepReason(step.reason);
  if (step.kind === "other") {
    if (step.detail) return step.detail;
    if (step.title && step.title !== step.kind) return step.title;
    return t("livestep.kind.other");
  }
  if (step.kind === "handoff" || step.kind === "ask_member") {
    return t(`livestep.kind.${step.kind}` as Key, { who: step.askedMember ? memberName(step.askedMember) : "" });
  }
  return t(`livestep.kind.${step.kind}` as Key);
}

/** Converts one deduplicated, fail-closed `LiveStepRecord` from the service into a desktop `TraceStep` (item 384b).
 *  `confirmedDone` is true ONLY when the service explicitly confirmed `status === "done"`. */
function liveStepToTrace(step: LiveStepRecord): TraceStep {
  const confirmedDone = step.serviceConfirmedDone && step.status === "done";
  const result: TraceStep["result"] = confirmedDone
    ? "pass"
    : step.status === "failed"
      ? "fail"
      : step.status === "stopped"
        ? "stopped"
        : "running";
  return {
    stepId: step.attemptId ? `${step.attemptId}:${step.stepId}` : step.stepId,
    tool: step.tool,
    found: liveStepLabel(step),
    ms: step.ms,
    costSatang: step.costSatang,
    tokens: step.tokens,
    result,
    confirmedDone,
    ...(step.saw ? { saw: step.saw } : {}),
    live: {
      kind: step.kind,
      status: step.status,
      ...(step.member ? { member: step.member } : {}),
      ...(step.page ? { page: step.page } : {}),
      ...(step.refId ? { refId: step.refId } : {}),
      ...(step.sources ? { sources: step.sources } : {}),
      customerMasked: step.customerMasked,
      ...(step.askedMember ? { askedMember: step.askedMember } : {}),
      ...(step.mailMessageId ? { mailMessageId: step.mailMessageId } : {}),
      ...(step.partId ? { partId: step.partId } : {}),
    },
  };
}

/** Extracts live step entries from `task.raw.events` and folds each attempt's live steps in claim order (item 384b).
 *  Attempts that reported live step events emit their deduplicated, masked per-step trace; legacy attempts without live
 *  step events fall back to the single-line `traceStep` summary so older records read unchanged. */
export function liveTraceSteps(task: ShopTask, nowMs: number): TraceStep[] {
  const rawEvents = isObj(task.raw) && Array.isArray(task.raw.events) ? task.raw.events : [];
  if (rawEvents.length === 0) return task.attempts.map((a) => traceStep(a, nowMs));

  const byAttempt = new Map<string, FoldLiveStepsEntry[]>();
  const orphanEntries: FoldLiveStepsEntry[] = [];
  for (const raw of rawEvents) {
    if (!isObj(raw) || raw.kind !== "agent" || !isObj(raw.event)) continue;
    const attemptId = typeof raw.attemptId === "string" && raw.attemptId.length > 0 ? raw.attemptId : undefined;
    const entry: FoldLiveStepsEntry = {
      ...(attemptId ? { attemptId } : {}),
      ...(typeof raw.at === "string" ? { at: raw.at } : {}),
      event: raw.event,
    };
    if (attemptId) {
      const list = byAttempt.get(attemptId) ?? [];
      list.push(entry);
      byAttempt.set(attemptId, list);
    } else {
      orphanEntries.push(entry);
    }
  }

  const out: TraceStep[] = [];
  const mask = { mask: maskSecrets, stripPii: true } as const;
  for (const a of task.attempts) {
    const entries = byAttempt.get(a.id);
    if (entries && entries.length > 0) {
      const live = attemptLive(a, nowMs);
      const folded = foldLiveSteps(entries, {
        nowMs,
        fallbackAttempt: { status: a.status, outcome: a.outcome, live },
        mask,
      });
      if (folded.length > 0) {
        for (const step of folded) out.push(liveStepToTrace(step));
        continue;
      }
    }
    out.push(traceStep(a, nowMs));
  }

  if (task.attempts.length === 0 && orphanEntries.length > 0) {
    const folded = foldLiveSteps(orphanEntries, { nowMs, mask });
    for (const step of folded) out.push(liveStepToTrace(step));
  }
  return out;
}

/** One job, whole (`jobs.get`), or null when the read holds no such task. The goal is the task's own; what happened is the
 *  draft a member wrote, when one did. The cost is what the runs reported, in whole satang, and how long it took is `tookOf`. */
export function jobOf(s: ShopSnapshot, id: string): Job | null {
  const task = shownTasks(s).find((x) => x.id === id);
  if (!task) return null;
  return {
    ...jobRowOf(task, s, waitingTasks(s)),
    goal: task.objective || titleOf(task),
    again: null,
    summary: task.draft?.text ?? "",
    recipients: [],
    costSatang: task.attempts.reduce((n, a) => n + (a.costSatang ?? 0), 0),
    tookSeconds: tookOf(task),
    trace: liveTraceSteps(task, s.readAt),
    ...(task.draft?.text ? { draft: task.draft.text } : {}),
    ...nextField(task, s.readAt),
  };
}

/** Action states that mean a request was answered no or ran out, so nothing of it went and nothing is on its way. */
const DECLINED = new Set(["rejected", "expired"]);

/** What a member's job offers next on Connected (item 237o2; `POST /v1/jobs/next`), as apps/api/src/jobs-next.ts `nextOffers`
 *  decides it: Try again and Skip for a newest run that failed (or can no longer act) and was not skipped; Start it again for one
 *  the owner stopped, or one that asked and whose every request was declined or ran out; nothing for one still running, done,
 *  skipped or waiting. Any unknown action blocks retry, skip and restart even after a failure or stop, because the send may
 *  have gone out. Only a member's job has the road: any other task has no `next`, and
 *  the canvas says it cannot be tried again from here. */
export function nextOf(task: ShopTask, nowMs: number): JobNextAct[] | undefined {
  const run = task.attempts.at(-1);
  if (!WORKER_TASK.test(task.id) || memberOf(task) === TEAM || !run) return undefined;
  if (attemptLive(run, nowMs) || run.skippedAt !== null) return [];
  // A send whose outcome is unknown may have gone out, so it is never offered to retry, skip or restart.
  if (mayHaveGone(task)) return [];
  if (run.outcome === "failed" || run.status === "active") return ["retry", "skip"];
  // An approval that ran out without a decision is still `proposed` in the task, so it reads as expired from its time.
  const states = task.actions.map((a) => (a.state === "proposed" && a.expiresAt !== null && a.expiresAt <= nowMs ? "expired" : a.state));
  // A stop ends the run but not a send the owner approved that is dispatching, which may still go: no restart then.
  if (run.outcome === "cancelled") return states.includes("dispatching") ? [] : ["restart"];
  if (run.outcome === "awaiting_owner" && states.length > 0 && states.every((x) => DECLINED.has(x))) return ["restart"];
  return [];
}

const nextField = (task: ShopTask, nowMs: number): { next?: JobNextAct[] } => {
  const next = nextOf(task, nowMs);
  return next ? { next } : {};
};

/** The tasks the API's runner makes for a member's job (apps/api/src/workers.ts `JOB_TASK`), the only ones `POST /v1/jobs/redo` does
 *  again. */
const WORKER_TASK = /^worker-task-./;
/** Ton's append to Google Sheets, titled so by the runner (`TITLE_BOOKS`), which calls no model and is asked for again by month. */
const BOOKS_TITLE = "Books to Google Sheets for ";

/** Why the job named `id` cannot be done again with a note, as the API would refuse it, or null when it can: `not_found` for no
 *  such job in the read, `unconfirmed` when an external action's outcome is unknown (reconcile first so nothing duplicates),
 *  `running` while its newest run can act, waits on the owner's answer, or an approved send is dispatching, and `not_redoable`
 *  for a task that is not a member's job or Ton's append. Whether the person owns the shop is the host's to check. */
export function redoRefusal(s: ShopSnapshot, id: string, nowMs: number): "not_found" | "unconfirmed" | "running" | "not_redoable" | null {
  const task = shownTasks(s).find((x) => x.id === id);
  if (!task) return "not_found";
  if (!WORKER_TASK.test(task.id) || memberOf(task) === TEAM || task.title.startsWith(BOOKS_TITLE)) return "not_redoable";
  if (mayHaveGone(task)) return "unconfirmed";
  const last = task.attempts.at(-1);
  if (taskRunning(task, nowMs) || last?.outcome === "awaiting_owner" || task.actions.some((a) => a.state === "dispatching")) return "running";
  return null;
}

// ---- the activity log ---------------------------------------------------------------------------------------------

/** An approval-core kind as the log's kind (approval-core's six; apps/api's requests carry them). */
const KIND_OF_REQUEST: Readonly<Record<string, ActivityKind>> = {
  message: "msg",
  reply: "msg",
  money: "money",
  payment_confirmation: "money",
  public_post: "post",
  command: "code",
};
/** What a member's draft is, as the log's kind, read from the shop-jobs register. */
const KIND_OF_JOB: Readonly<Record<JobKind, ActivityKind>> = JOB_ICONS;

const LINE = "line.message.push";

/** An action's kind: its request's, while the read holds the request, else what its operation is. */
function actionKind(a: ShopAction, kinds: Map<string, string>): ActivityKind {
  const kind = KIND_OF_REQUEST[kinds.get(a.id) ?? ""];
  if (kind) return kind;
  if (a.operationType.startsWith("linear.")) return "code";
  return "msg";
}

/** How it was allowed, in words, from who decided it (the action's `approval.by`, approval-core's decider). A decision an allowance
 *  settled names itself `allowance:<id>` (allowance.ts `deciderOf`), and an allowance's id must follow that prefix, so a bare prefix
 *  names none. The owner's own is the link, the shop's own session or their account (`owner…`). Anyone else is a helper or a decider
 *  this app cannot place, and is said as approved with no name given: never as the owner's and never as an allowance's. That one
 *  says "before it went out" only for a line that went out; on one that failed or is not confirmed it says "before we tried it",
 *  since the line beside it must not be contradicted.
 *
 *  There is no "Automatic" here because there is nothing to read it from. An action that goes out is approved first, and
 *  task-object.ts records a decider where it writes `approved` (`settleSync` and `decideAction`, the only two). What needs no
 *  approval at all, a member's draft, says so in its own words (`draftEvent`, `rt.ev.inApp`). */
function approvedWords(a: ShopAction, wentOut: boolean): string {
  if (allowanceIdOf(a.approvedBy)) return t("rt.ev.allowance");
  if (a.approvedBy.startsWith("owner")) return t("rt.ev.youApproved");
  return t(wentOut ? "rt.ev.approved" : "rt.ev.approvedTried");
}

/** An action as an event: one waiting for the owner, one that went out, or one that was approved and did not end as sent: refused
 *  (`failed`) or with no outcome anyone can state (`unknown`). An action declined, expired or not yet settled made nothing happen
 *  outside, and the log is what happened. A LINE reply's words are the customer's conversation, so they are private: hidden until
 *  the owner shows them. */
function actionEvent(task: ShopTask, a: ShopAction, waiting: boolean, kinds: Map<string, string>): ActivityEvent | null {
  const line = a.operationType === LINE;
  const who = memberOf(task);
  const base = {
    id: `${task.id}:${a.id}`,
    who,
    kind: actionKind(a, kinds),
    item: titleOf(task),
    job: task.id,
    where: line ? t("rt.ev.line") : a.operationType,
    note: "",
    text: line && typeof a.payload.text === "string" ? { body: a.payload.text, private: true } : null,
  };
  const name = { who: memberName(who), action: actionText(a) };
  if (a.state === "proposed" && waiting && a.proposedAt !== null) {
    return { ...base, at: sec(a.proposedAt), title: t(line ? "rt.ev.askReply" : "rt.ev.ask", name), approval: t("rt.ev.waiting"), status: "needs_you", undo: t("rt.ev.undoAsk") };
  }
  const at = a.dispatchedAt ?? a.approvedAt;
  if (WENT_OUT.has(a.state) && at !== null) {
    const status = base.kind === "post" ? "posted" : "sent";
    return { ...base, at: sec(at), title: t(line ? "rt.ev.sentReply" : "rt.ev.did", name), approval: approvedWords(a, true), status, undo: line ? t("rt.ev.undoLine") : "" };
  }
  // Failures are lines of the log too (flows/more.md, Activity: "Failures are listed too, in red words"): it answers "did that
  // actually send?", and "it did not", or "nobody can tell", is an answer. The time is when the action was handed to its provider,
  // which the API keeps for every settled action (task-object.ts `settle`); the earlier times stand in only so that a failure never
  // drops out of the log for want of one.
  const tried = a.dispatchedAt ?? a.approvedAt ?? a.proposedAt;
  if (tried !== null && a.state === "failed") {
    // A LINE reply is said not to have gone out: its `failed` is a refusal before sending (connectors/line.ts `pushLineMessage`: an
    // invalid payload, or a 4xx, of which LINE documents that the messages are not sent). Older outposts still report
    // `submit_refused` after a press, and pre-360b Linear creates with no issue id could settle as failed. Keep
    // `rt.ev.undoFailedOther` for those records because a failure alone cannot prove nothing went out.
    const undo = t(line ? "rt.ev.undoFailed" : "rt.ev.undoFailedOther");
    return { ...base, at: sec(tried), title: t(line ? "rt.ev.failedReply" : "rt.ev.failed", name), approval: approvedWords(a, false), status: "failed", undo };
  }
  if (tried !== null && a.state === "unknown") {
    // `unknown` is a call whose answer was lost or doubtful, and the broker never sends it again by itself. It is said as not
    // confirmed, never as failed (it may have gone out) and never as done (it may not have), with the one thing the owner can do.
    return {
      ...base,
      at: sec(tried),
      title: t(line ? "rt.ev.unsureReply" : "rt.ev.unsure", name),
      approval: approvedWords(a, false),
      status: "unconfirmed",
      undo: line ? t("rt.ev.undoLine") : "",
      note: t("rt.ev.checkFirst"),
    };
  }
  return null;
}

/** A member's draft as an event: written for the owner to read, kept in the app, sent nowhere. A reply's draft is to a
 *  customer, so its words are private like the reply's. */
function draftEvent(task: ShopTask): ActivityEvent | null {
  const draft = task.draft;
  if (!draft || draft.at === null) return null;
  const who = draft.member || memberOf(task);
  return {
    id: `${task.id}:draft`,
    at: sec(draft.at),
    who,
    kind: isJobKind(draft.job) ? KIND_OF_JOB[draft.job] : "msg",
    title: t("rt.ev.draft", { who: memberName(who) }),
    item: titleOf(task),
    job: task.id,
    approval: t("rt.ev.inApp"),
    status: "drafted",
    where: t("rt.ev.app"),
    undo: t("rt.ev.undoDraft"),
    note: "",
    text: { body: draft.text, private: draft.job === "reply" },
  };
}

/** The activity log (`activity.list`), newest first: every draft a member wrote, every action waiting for the owner, every action
 *  that went out and every one that was approved and failed or cannot be confirmed (item 360), of the newest tasks and, once Show
 *  older has read them, of the older ones. */
export function activityOf(s: ShopSnapshot): ActivityEvent[] {
  const waiting = waitingTasks(s);
  const kinds = new Map(s.approvals.map((a) => [a.record.request.id, typeof a.record.request.kind === "string" ? a.record.request.kind : ""] as const));
  return shownTasks(s)
    .flatMap((task) => [draftEvent(task), ...task.actions.map((a) => actionEvent(task, a, waiting.has(task.id), kinds))])
    .filter((e): e is ActivityEvent => !!e)
    .sort((a, b) => b.at - a.at);
}

// ---- the team ------------------------------------------------------------------------------------------------------

/** Read-only status lookup for an existing approval operation ID (raw actionId, askId, or shopAskId) across the workspace snapshot (item #1153, UX B02).
 *  Separates accepted vs delivered vs read vs failed vs unknown and extracts providerReceiptId when recorded, never resending. */
export function operationStatusOf(s: ShopSnapshot, operationId: string): FetchedOperationStatus | null {
  const shopRef = parseShopAskId(operationId);
  const plainRef = shopRef ? null : parseAskId(operationId);
  const targetId = shopRef?.id ?? plainRef?.id ?? operationId;
  const taskLists: readonly ShopTask[][] = shopRef && s.shops
    ? [s.shops.find((p) => p.shop.id === shopRef.shop)?.work?.tasks ?? []]
    : s.shops
      ? [
          shownTasks(s),
          ...(s.viewing ? [s.shops.find((p) => p.shop.id === s.viewing)?.work?.tasks ?? []] : []),
          ...s.shops.filter((p) => p.shop.id !== s.viewing).map((p) => p.work?.tasks ?? []),
        ]
      : [shownTasks(s)];
  for (const tasks of taskLists) {
    for (const task of tasks) {
      const action = task.actions.find((a) => a.id === targetId || a.id === operationId);
      if (!action) continue;
      const raw = isObj(action.raw) ? action.raw : null;
      const dispatch = raw && isObj(raw.dispatch) ? raw.dispatch : null;
      const receipt = dispatch && isObj(dispatch.receipt) ? dispatch.receipt : null;
      const providerReceiptId =
        dispatch && typeof dispatch.providerOperationId === "string" && dispatch.providerOperationId
          ? dispatch.providerOperationId
          : undefined;
      const stage = deriveDeliveryStage({
        actionState: action.state,
        ...(typeof receipt?.delivered === "boolean" ? { providerDelivered: receipt.delivered } : {}),
        ...(typeof receipt?.read === "boolean" ? { providerRead: receipt.read } : {}),
      });
      const decidedAt = action.dispatchedAt ?? action.approvedAt ?? undefined;
      return {
        operationId,
        stage,
        ...(providerReceiptId ? { providerReceiptId } : {}),
        ...(decidedAt !== undefined ? { decidedAt } : {}),
      };
    }
  }
  return null;
}

/** The team's state (`team.state`) for a shop the person owns, or null for a read with no team (the signed-in tenant, a
 *  shop they help at). Pause everyone holds every member the shop has on and their routines; the routines that would skip
 *  their runs are the ones switched on; the jobs running now are the ones that go on running, since the API's pause does
 *  not stop them (`holds: "routines"`). An API whose team says `jobs: "safe_point"` (item 239) stops each at its next safe
 *  point (`holds: "jobs"`), except a job whose request waits for the owner, which is marked waiting and keeps waiting. */
export function teamStateOf(s: ShopSnapshot): TeamState | null {
  if (!s.team) return null;
  const stops = s.team.stopsJobs === true;
  const waiting = waitingTasks(s);
  return {
    paused: s.team.paused,
    since: s.team.since === null ? null : sec(s.team.since),
    members: [...s.team.members],
    routines: (s.routines ?? []).filter((r) => !r.paused).length,
    running: s.tasks
      .filter((task) => taskRunning(task, s.readAt))
      .map((task) => ({ id: task.id, title: titleOf(task), bot: memberOf(task), out: null, ...(stops && waiting.has(task.id) ? { waiting: true } : {}) })),
    holds: stops ? "jobs" : "routines",
    // The members the owner can still add from their templates (item 237e), in the roster's order.
    templates: ROSTER_ORDER.filter((m) => !s.team!.members.includes(m)),
    // Who the owner paused alone, in seconds as `since` is. Always present here, empty when nobody is: the API pauses one member.
    pausedMembers: Object.fromEntries(Object.entries(s.team.pausedMembers ?? {}).map(([m, at]) => [m, sec(at)])),
    ...(s.team.memberLimit !== undefined ? { memberLimit: s.team.memberLimit } : {}),
  };
}
