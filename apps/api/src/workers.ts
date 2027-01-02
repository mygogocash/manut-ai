/// Buddy's three cloud team members as workers on the job flow (job-flow.ts; docs/phase-0-spikes.md, section 4). Nam
/// drafts a reply to a customer's message, Pim drafts a post about a topic an operator gives, and Ton writes the owner a
/// short summary of yesterday's sales from the order payments the shop has recorded, or asks to append a month of the
/// shop's books to the owner's Google Sheet. An operator starts each job from the console (`POST /v1/admin/workers/run`,
/// below), and the owner an append from their own session (`POST /v1/google/books`, google-connect.ts) and any other job by
/// asking Manut for it in the chat (`POST /v1/chat/jobs`, chat-jobs.ts); the runner does the rest. The console reads the jobs back
/// through `GET /v1/admin/workers/drafts` (`readJobs`, below): a read of the tasks the runner made, which writes nothing.
///
/// Pim also writes a page, and Ton a price list as a sheet (item 237q3), each kept privately in the workspace's Library
/// through the port's `keepMade` once per attempt (made-jobs.ts, made-store.ts), with a short draft on the task naming it.
///
/// Every other result is a draft, kept on the job's own task for the owner to read (task-object.ts, `DraftJSON`).
/// Nothing here sends, posts, pays or refunds by itself: the one external write a job asks for, Ton's append, is asked
/// through the port as an owner-only approval-core request naming the exact rows (books-sheet.ts), and only the owner's
/// decision sends it, once. A reply Nam drafts reaches a customer only if an operator proposes it through the pilot's
/// reply flow and the owner approves it there.
///
/// One run, in order:
///
/// 1. The switches and the owner's consent (the job flow's gate), then what the job names: the shop, and for a reply
///    the message. Nothing is created for a job that cannot run.
/// 2. A task for the job, in the shop's index so export and deletion find it, and an attempt on it for the member
///    asked, which the log says who started: the operator, or the owner.
/// 3. The member's permissions (@manut/member-grants `decide`), before anything else in the attempt. A job that is
///    another member's is passed on: the handover is reported on the task, the attempt ends done, and the member whose
///    job it is gets an attempt of its own on the same task. A reply whose connection the shop no longer has ends
///    `not_connected`.
/// 4. The request, built by @manut/agent-prompts from the shop's name, the facts the owner confirmed (memory.ts,
///    `usableFacts`) and the job, and one call through the model gateway on the attempt's port, metered against the
///    shop's cap. Past the cap the control plane ends the attempt (`budget`). Ton with no sales to count says so and
///    calls no model.
/// 5. The draft on the task, then the attempt's end.

import { buildRequest, characterPromptLines, type Job as PromptJob } from "@manut/agent-prompts";
import { dailySummary, type DailySummary, type Flag } from "@manut/books";
import { isCharacterId, sanitizeCharacter, type CharacterProfile } from "@manut/character-agents";
import { maskSecrets } from "@manut/mask-secrets";
import {
  decide,
  DEFAULT_ROSTER,
  newConnection,
  ownerOf,
  type Connection,
} from "@manut/member-grants";
import {
  canCustomMemberWork,
  makeJobSheet,
  MAX_MESSAGE_ID,
  MAX_TOPIC,
  parseJob,
  parseJobSheet,
  SHOP_JOBS,
  type JobSpec,
} from "@manut/shop-jobs";
import { emptyState } from "@manut/shop-memory";
import {
  buildLiveStepEnd,
  buildLiveStepStart,
  type LiveStepEndInput,
  type LiveStepMaskOptions,
  type LiveStepStartInput,
} from "../../../packages/agent-events/src/liveSteps";
import { formatCollaboratorInput } from "../../../packages/team-mail/src/service";
import { isAuditActorKind, type AuditActor } from "./audit-log";
import { readJsonBody } from "./body";
import { bahtText as baht, isBooksMonth } from "./books-detail";
import { entriesOf, readPayments } from "./books-sheet";
import { isValidTenant } from "./companies";
import {
  cancelAttempt,
  startAttempt,
  workGate,
  workerPort,
  type JobFlags,
  type JobFlowEnv,
  type JobOptions,
  type PortAnswer,
  type Refused,
  type WorkerPort,
} from "./job-flow";
import { readWorkspaceAnswerStyle } from "./answer-style";
import { madeNameOf, pageFromAnswer, sheetFromAnswer, titleOfPage } from "./made-jobs";
import type { MadeBody } from "./made-store";
import { usableFacts } from "./memory";
import { isPriorReplyOpen, operatorIdentity } from "./pilot";
import { bangkokDay } from "./pilot-gate";
import type { InboundMessage, PilotShopRecord } from "./pilot-store";
import { effectiveActionState, type ActionProposalJSON, type AttemptJSON, type DraftJSON, type TaskDocJSON, type TaskEventJSON } from "./task-object";
import { readRoutines } from "./routine-setup";
import { heldFor, resolveMemberPowerState } from "./routine-store";
import { JOB_TASK } from "./storage-ids";
import { TEAM_ROSTER } from "./team-roster";
import { credStub, tenantCall, type TenantDataEnv } from "./tenant-data";
import { postUpdate } from "./update-store";
export {
  askColleague,
  COLLABORATOR_INPUT_INSTRUCTION,
  decideApprovalFromActor,
  formatCollaboratorInput,
  readMemberExchanges,
  refuseMemberApproval,
  TEAM_MAIL_TOOLS,
  type ColleagueAskInput,
  type ColleagueAskResult,
} from "./team-mail-service";
export {
  lookupMultiJob,
  readMultiMemberJob,
  runMultiMemberJob,
  stopMultiMemberJob,
  type MultiMemberJobInput,
  type MultiMemberJobResult,
  type MultiMemberPartInput,
  type MultiMemberStopResult,
} from "./multi-job";

/// The roster (team-roster.ts): every member an operator may ask.
const WORKER_MEMBERS = TEAM_ROSTER;
export type WorkerMember = (typeof WORKER_MEMBERS)[number];

/// What an operator or owner asks a member to do, derived from `@manut/shop-jobs`.
export type WorkerJob = JobSpec;

/// The model every member drafts with: the cheapest the gateway prices, which a draft for a small shop needs, and the
/// one the Phase 2 stand-in worker uses. Choosing a model per member is a later decision.
export const WORKER_MODEL = "claude-haiku-5-5";

/// Each job in the roster's words, read directly from the `@manut/shop-jobs` register: the capability `decide` is asked
/// about and the most a draft may run to.
const JOBS = SHOP_JOBS;

/// The member a job belongs to: whoever holds its capability on the roster, which is who `decide` would pass it to. The chat
/// says who will do a job before it starts (chat-jobs.ts), so both read the one roster.
export function memberFor(kind: WorkerJob["kind"]): WorkerMember {
  const owner = ownerOf(DEFAULT_ROSTER, JOBS[kind].capability);
  if (!owner || !isWorkerMember(owner.id)) throw new Error(`no member of the team does ${kind}`);
  return owner.id;
}

export { MAX_TOPIC, parseJob };
const MAX_BODY_BYTES = 16 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const enc = encodeURIComponent;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isWorkerMember(value: unknown): value is WorkerMember {
  return typeof value === "string" && (WORKER_MEMBERS as readonly string[]).includes(value);
}

export type WorkerRunInput = {
  tenant: string;
  member: WorkerMember;
  /// Optional custom team member (`ch-...`, item 386b) executing this job. When set, the runner validates the custom
  /// member from this tenant's `team.characters`, requires a matching `jobKind` (talk-only characters fail closed),
  /// checks its connector allowlist through `characterContextForWorker`, enforces its per-shop and profile powers
  /// fail-closed, and fences its untrusted persona data inside the prompt AFTER immutable approval and safety rules.
  characterId?: string;
  job: WorkerJob;
  /// Who started the job, for the log: the operator, by their Access identity, or the owner.
  startedBy: AuditActor;
  /// The owner asked for this job in the chat, in these words (item 383b, chat-jobs.ts): already masked, and at most MAX_TOPIC
  /// characters. They are the goal on the job's task, so the owner reads there what they said, and nobody else does: a helper's list
  /// leaves them out (task-list.ts), and what the job makes is not named by them (`keepWhatWasMade`). The member is given them as the
  /// owner's: as what a post, a page or a price list is about (the job's topic is then these words), and for a reply or the day's
  /// summary beside the job (@manut/agent-prompts, `ownerAsk`). A job done again carries them on (`jobToRedo`).
  asked?: { words: string };
  /// The job done again on its own task (item 238g, jobs-redo.ts): the task, the day its job is about (Ton's summary is of
  /// the day it first ran for, not of yesterday again), and the owner's note, which the model reads as the owner's words.
  /// No new task is made: the run is a new attempt on this one. With no note it is the owner's Try this step again (item
  /// 237o2, jobs-next.ts), whose first claim is made only `after` the attempt the owner pressed it on (`startAttempt`).
  again?: { taskId: string; day: string; note?: string; after?: { attemptId: string; press: string } };
  /// The job as a new run on a new task whose id the caller chose, so that one press can never make two: the owner's Start it again
  /// (item 237o2, jobs-next.ts), with the id the press recorded and the day the stopped job was about, so the stopped one is kept
  /// as it was; and a job asked for in the chat (item 383b), whose id is made from the press and whose day is the usual one.
  fresh?: { taskId: string; day?: string };
  /// Dedicated untrusted collaborator message channel (item 385b): strictly placed in a user-role
  /// message fenced outside system-prompt owner authority, NEVER via `asked`/`ownerAsk` or `x-asked: 1`.
  collaboratorNote?: {
    readonly fromMember: WorkerMember;
    readonly text: string;
    readonly mailTurnId?: string;
    readonly talkId?: string;
    readonly chain?: readonly string[];
  };
  /// Multi-member job part identifier threaded onto every emitted live step event (item 385d).
  partId?: string;
  /// Fail-closed pre-start / post-start stop fence (item 385d): returns true when the parent
  /// multi-member job was stopped or this part is no longer runnable.
  stopCheck?: () => Promise<boolean>;
  /// The routine runner's own job: its routine's run posts how it ended to Manut's feed (routine-store.ts), so the job does
  /// not post a second line about the same work.
  quiet?: true;
};

/// How a job went. `member` is who did it: the member asked, or the one it was passed to, with `passedFrom` naming
/// the member who passed it on, and `characterId` naming the custom member when a shop-created member ran it (item 386b).
/// A refusal means nothing was started.
export type WorkerRun =
  | { ok: true; taskId: string; member: WorkerMember; passedFrom?: WorkerMember; characterId?: string; outcome: "done"; draft: DraftJSON }
  | { ok: true; taskId: string; member: WorkerMember; passedFrom?: WorkerMember; characterId?: string; outcome: "failed"; reason: string }
  /// Pause everyone, pausing this member, or removing this member stopped the job once it had started (items 239 and
  /// 359b): at a step of its attempt, or at the pass-on to the next member. Nothing went wrong, so it is not a failure.
  | { ok: true; taskId: string; member: WorkerMember; passedFrom?: WorkerMember; characterId?: string; outcome: "cancelled";
    reason: "team_paused" | "member_off" | "member_paused" | "owner_stopped" }
  /// The member asked the owner for an approval and stopped: the request's id and kind. Approving it sends the write.
  | { ok: true; taskId: string; member: WorkerMember; passedFrom?: WorkerMember; characterId?: string; outcome: "asked"; requestId: string;
    kind: string }
  | Refused;

/// What the job reads before anything is created for it.
type Inputs = {
  shop: PilotShopRecord;
  message: InboundMessage | null;
  day: string;
  note?: string;
  asked?: { words: string };
  collaboratorNote?: NonNullable<WorkerRunInput["collaboratorNote"]>;
  partId?: string;
  characterId?: string;
};

export type WorkerRunOptions = JobOptions & {
  /// Called once, when the job's first attempt is claimed: from then on the job has started, however it ends. A run that is
  /// refused never calls it. It lets a caller say that a job started before it is done (job-run-object.ts).
  started?: () => void;
};

/// Runs one job for a shop. See the module note for the order of things.
export async function runWorker(env: JobFlowEnv, input: WorkerRunInput, options: WorkerRunOptions): Promise<WorkerRun> {
  const run = await runJob(env, input, options);
  // Manut's feed says how a job that started ended, from the member who did it (update-store.ts): its task's id, and a
  // failure's code, never the draft. A refusal started nothing and says nothing there, and an ask is in Needs you already.
  // The post waits for its answer only so a test can read it at once; it never throws and never changes the job's answer.
  if (!input.quiet && run.ok && (run.outcome === "done" || run.outcome === "failed")) {
    await postUpdate(env, input.tenant, { kind: run.outcome === "done" ? "job.done" : "job.failed", member: run.member,
      at: Date.now(), opens: { task: run.taskId }, params: { taskId: run.taskId,
        ...(run.outcome === "failed" && /^[a-z][a-z0-9_]{0,63}$/.test(run.reason) ? { reason: run.reason } : {}) } });
  }
  return run;
}

/// Runs a job assigned to a custom (shop-created) member (`ch-...`, item 386b). Loads the tenant's team state,
/// verifies the custom member declares a real `jobKind` matching `job.kind` (talk-only characters fail closed), and
/// delegates through `runWorker` so every pause, consent, budget, connector, and power gate holds.
export async function runCustomMemberWorker(
  env: JobFlowEnv,
  input: Omit<WorkerRunInput, "member" | "characterId"> & { readonly characterId: string },
  options: WorkerRunOptions,
): Promise<WorkerRun> {
  if (!isCharacterId(input.characterId)) return { ok: false, status: 400, error: "invalid_character" };
  const routines = await readRoutines(env, input.tenant);
  if (!routines) return { ok: false, status: 503, error: "powers_unavailable" };
  if (routines.team.paused) return { ok: false, status: 409, error: "team_paused" };
  const ctx = characterContextForWorker(routines.team, input.characterId);
  if (!ctx.ok) {
    return ctx.reason === "not_found"
      ? { ok: false, status: 404, error: "character_not_found" }
      : { ok: false, status: 503, error: ctx.reason === "powers_unavailable" ? "powers_unavailable" : "invalid_character" };
  }
  const clean = ctx.character;
  if (!canCustomMemberWork(clean)) return { ok: false, status: 403, error: "member_cannot_work" };
  if (clean.jobKind !== input.job.kind) return { ok: false, status: 403, error: "job_not_allowed" };
  return runWorker(
    env,
    { ...input, member: memberFor(clean.jobKind), characterId: clean.id },
    options,
  );
}

async function runJob(env: JobFlowEnv, input: WorkerRunInput, options: WorkerRunOptions): Promise<WorkerRun> {
  const { tenant, job } = input;
  const refused = await workGate(env, tenant, options.flags, false);
  if (refused) return refused;
  const shop = await readShop(env, tenant);
  if (shop === undefined) return { ok: false, status: 503, error: "shop_unavailable" };
  if (shop === null) return { ok: false, status: 404, error: "shop_not_found" };
  let message: InboundMessage | null = null;
  if (job.kind === "reply") {
    const read = await readMessage(env, tenant, job.messageId);
    if (read === undefined) return { ok: false, status: 503, error: "message_unavailable" };
    if (read === null) return { ok: false, status: 404, error: "message_not_found" };
    message = read;
  }
  const { again, fresh, asked, collaboratorNote, partId, stopCheck, characterId } = input;
  // Fail-closed pre-check for custom members before creating a task or claiming an attempt (item 386b).
  if (characterId !== undefined) {
    if (!isCharacterId(characterId)) return { ok: false, status: 400, error: "invalid_character" };
    const routines = await readRoutines(env, tenant);
    if (!routines) return { ok: false, status: 503, error: "powers_unavailable" };
    if (routines.team.paused) return { ok: false, status: 409, error: "team_paused" };
    const requestedConnector =
      job.kind === "reply" && message ? { kind: "channel", id: message.connectionId } : undefined;
    const ctx = characterContextForWorker(routines.team, characterId, requestedConnector);
    if (!ctx.ok) {
      if (ctx.reason === "not_found") return { ok: false, status: 404, error: "character_not_found" };
      if (ctx.reason === "connector_not_allowed") return { ok: false, status: 403, error: "connector_not_allowed" };
      return { ok: false, status: 503, error: ctx.reason === "powers_unavailable" ? "powers_unavailable" : "invalid_character" };
    }
    const clean = ctx.character;
    if (!canCustomMemberWork(clean)) return { ok: false, status: 403, error: "member_cannot_work" };
    if (clean.jobKind !== job.kind) return { ok: false, status: 403, error: "job_not_allowed" };
    if (input.member !== memberFor(clean.jobKind)) return { ok: false, status: 400, error: "wrong_member" };
  }
  const inputs: Inputs = {
    shop,
    message,
    day: (again ?? fresh)?.day ?? bangkokYesterday(Date.now()),
    ...(again?.note !== undefined ? { note: again.note } : {}),
    ...(asked ? { asked } : {}),
    ...(collaboratorNote ? { collaboratorNote } : {}),
    ...(partId ? { partId } : {}),
    ...(characterId !== undefined ? { characterId } : {}),
  };
  const taskId = again ? again.taskId : fresh ? fresh.taskId : `worker-task-${crypto.randomUUID()}`;
  if (stopCheck && (await stopCheck())) {
    return { ok: true, taskId, member: input.member, ...(characterId ? { characterId } : {}), outcome: "cancelled", reason: "owner_stopped" };
  }
  if (!again && !(await createTask(env, tenant, taskId, job, inputs.day, input.startedBy, asked))) {
    return { ok: false, status: 503, error: "task_unavailable" };
  }

  let member = input.member;
  let passedFrom: WorkerMember | undefined;
  let startedBy = input.startedBy;
  const charTag = characterId !== undefined ? { characterId } : {};
  // Only the job's first claim waits on the attempt the owner pressed Try again on; a member it is passed to claims after it.
  let after = again?.after;
  for (;;) {
    const by = passedFrom !== undefined ? { passedFrom } : {};
    if (stopCheck && (await stopCheck())) {
      return { ok: true, taskId, member, ...by, ...charTag, outcome: "cancelled", reason: "owner_stopped" };
    }
    const started = await startAttempt(env, {
      tenant,
      taskId,
      executorId: member,
      ...(characterId !== undefined ? { characterId } : {}),
      startedBy,
      ...(after ? { after } : {}),
    }, options);
    after = undefined;
    if (!started.ok) {
      // The job's first attempt is refused as the run is. Once one member has passed the job on, the run did start,
      // so the refusal is how it ended: a pause cancelled it, anything else failed it.
      if (passedFrom === undefined) return started;
      if (started.error === "team_paused" || started.error === "member_off" || started.error === "member_paused") {
        return { ok: true, taskId, member, ...by, ...charTag, outcome: "cancelled", reason: started.error };
      }
      return { ok: true, taskId, member, ...by, ...charTag, outcome: "failed", reason: started.error };
    }
    // Dekker post-claim fence (item 385d): if Stop committed to TenantObject while startAttempt was
    // in flight, cancel this freshly claimed attempt immediately before calling any model or write.
    if (stopCheck && (await stopCheck())) {
      let cancelled: Awaited<ReturnType<typeof cancelAttempt>>;
      try {
        cancelled = await cancelAttempt(env, tenant, taskId, started.job.attemptId, { kind: "system" });
      } catch {
        return { ok: false, status: 503, error: "task_unavailable" };
      }
      if (!cancelled.ok) {
        return { ok: false, status: 503, error: "task_unavailable" };
      }
      return { ok: true, taskId, member, ...by, ...charTag, outcome: "cancelled", reason: "owner_stopped" };
    }
    if (passedFrom === undefined) options.started?.();
    const worked = await work(env, workerPort(env, started.job, options), member, job, inputs, passedFrom !== undefined);
    if (worked.outcome === "done") return { ok: true, taskId, member, ...by, ...charTag, outcome: "done", draft: worked.draft };
    if (worked.outcome === "failed" && (worked.reason === "team_paused" || worked.reason === "member_off" || worked.reason === "member_paused")) {
      return { ok: true, taskId, member, ...by, ...charTag, outcome: "cancelled", reason: worked.reason };
    }
    if (worked.outcome === "failed") return { ok: true, taskId, member, ...by, ...charTag, outcome: "failed", reason: worked.reason };
    if (worked.outcome === "asked") {
      return { ok: true, taskId, member, ...by, ...charTag, outcome: "asked", requestId: worked.requestId, kind: worked.kind };
    }
    // Passed on: the member whose job it is starts on the same task, and the control plane, not the operator, started it.
    passedFrom = member;
    member = worked.to;
    startedBy = { kind: "system" };
  }
}

type Worked =
  | { outcome: "done"; draft: DraftJSON }
  | { outcome: "failed"; reason: string }
  | { outcome: "asked"; requestId: string; kind: string }
  | { outcome: "passed"; to: WorkerMember };

/// One member's attempt at the job, through its port only.
async function work(
  env: JobFlowEnv,
  port: WorkerPort,
  member: WorkerMember,
  job: WorkerJob,
  inputs: Inputs,
  passedAlready: boolean,
): Promise<Worked> {
  const tenant = port.job.tenant;
  const isCustomerReply = job.kind === "reply";
  /// Masking options shared by every live step event in this attempt so secrets and raw customer
  /// words are masked identically to the job (item 384b).
  const stepMask: LiveStepMaskOptions = {
    mask: maskSecrets,
    ...(inputs.message ? { customerTexts: [inputs.message.text] } : {}),
  };

  const stepStart = ({
    customerMasked,
    ...spec
  }: Omit<LiveStepStartInput, "member" | "mask" | "customerMasked" | "partId"> & { customerMasked?: boolean }) =>
    buildLiveStepStart({
      ...spec,
      member,
      mask: stepMask,
      ...(inputs.partId ? { partId: inputs.partId } : {}),
      ...(customerMasked ?? isCustomerReply ? { customerMasked: true } : {}),
    });

  const stepEnd = ({
    customerMasked,
    ...spec
  }: Omit<LiveStepEndInput, "member" | "mask" | "customerMasked" | "partId"> & { customerMasked?: boolean }) =>
    buildLiveStepEnd({
      ...spec,
      member,
      mask: stepMask,
      ...(inputs.partId ? { partId: inputs.partId } : {}),
      ...(customerMasked ?? isCustomerReply ? { customerMasked: true } : {}),
    });

  /// Ends the attempt failed with `reason`, unless it has already ended (the control plane ends it at the cap), and
  /// answers how it went. What is reported on the way out is best effort: the end is what counts.
  const fail = async (
    reason: string,
    answer?: PortAnswer<unknown>,
    closingStep?: Omit<LiveStepEndInput, "member" | "mask" | "customerMasked" | "status" | "reason">,
  ): Promise<Worked> => {
    if (!(answer && !answer.ok && answer.ended)) {
      const events: unknown[] = [];
      if (closingStep) events.push(stepEnd({ ...closingStep, status: "failed", reason }));
      events.push({ type: "turnCompleted", status: "failed", error: reason });
      await port.report(events);
      await port.finish("failed", reason);
    }
    return { outcome: "failed", reason };
  };

  /// Keeps the draft on the task and ends the attempt done.
  const keep = async (text: string, extra: { about?: Record<string, string>; send?: DraftJSON["send"] }):
    Promise<Worked> => {
    if (text.trim().length === 0) return fail("empty_draft");
    const startedDraft = await port.report([
      stepStart({
        stepId: "step:save_draft",
        kind: "save_draft",
        title: "Saving the draft",
        page: "draft",
        ...(isCustomerReply ? { customerMasked: true } : {}),
      }),
    ]);
    if (!startedDraft.ok) return fail(startedDraft.error, startedDraft);
    const drafted = await port.draft({ member, job: job.kind, text, ...(extra.about ? { about: extra.about } : {}),
      ...(extra.send ? { send: extra.send } : {}) });
    if (!drafted.ok) {
      return fail(drafted.error, drafted, { stepId: "step:save_draft", kind: "save_draft", page: "draft" });
    }
    const closed = await port.report([
      stepEnd({
        stepId: "step:save_draft",
        kind: "save_draft",
        status: "done",
        title: "Saved the draft",
        page: "draft",
        ...(isCustomerReply ? { customerMasked: true } : {}),
      }),
      { type: "turnCompleted", status: "completed" },
    ]);
    if (!closed.ok) return fail(closed.error, closed);
    const finished = await port.finish("done");
    if (!finished.ok) return { outcome: "failed", reason: finished.error };
    return { outcome: "done", draft: drafted.value };
  };

  /// Passes the job to the member whose job it is, once: the member it goes to owns the capability, so a second handover
  /// would mean the roster is wrong, and the job ends rather than going round.
  const passOn = async (
    to: string,
    closePermStep?: Omit<LiveStepEndInput, "member" | "mask" | "customerMasked" | "partId" | "status">,
  ): Promise<Worked> => {
    if (passedAlready || !isWorkerMember(to)) return fail("not_my_job");
    // Report stepStart + handoffNote first; commit step:handoff `done` atomically inside
    // port.finish("done") so it NEVER shows done unless the service confirms finish("done") (L1).
    const handed = await port.report([
      ...(closePermStep ? [stepEnd({ ...closePermStep, status: "done" })] : []),
      stepStart({ stepId: "step:handoff", kind: "handoff", title: `Passing to ${to}`, askedMember: to }),
      { type: "handoffNote", from: member, to, job: job.kind },
    ]);
    if (!handed.ok) return fail(handed.error, handed);
    const finished = await port.finish("done", undefined, [
      stepEnd({ stepId: "step:handoff", kind: "handoff", status: "done", title: `Passed to ${to}`, askedMember: to }),
      { type: "turnCompleted", status: "completed" },
    ]);
    if (!finished.ok) return { outcome: "failed", reason: finished.error };
    return { outcome: "passed", to };
  };

  // An append asks through the port, which runs the member's permissions itself, as a browser write's ask does.
  if (job.kind === "books_sheet") {
    const opened = await port.report([
      { type: "turnStarted" },
      stepStart({ stepId: "step:ask_books", kind: "ask_approval", title: "Preparing books append", page: "approval", refId: job.month }),
    ]);
    if (!opened.ok) return fail(opened.error, opened);
    return appendBooks(port, job.month, { fail, keep, passOn, stepStart, stepEnd });
  }

  const opened = await port.report([
    { type: "turnStarted" },
    stepStart({ stepId: "step:permissions", kind: "check_permissions", title: "Checking permissions" }),
  ]);
  if (!opened.ok) return fail(opened.error, opened);

  // Permissions come first: nothing is read for the model, and nothing is spent, for a job the member may not do.
  // Read live per-shop member powers and custom character context fail-closed BEFORE any model or tool call (item 386b).
  const routines = await readRoutines(env, tenant);
  if (!routines) {
    return fail("powers_unavailable", undefined, { stepId: "step:permissions", kind: "check_permissions" });
  }
  let activeCharacter: CharacterProfile | undefined;
  if (inputs.characterId !== undefined) {
    const requestedConnector =
      job.kind === "reply" && inputs.message ? { kind: "channel", id: inputs.message.connectionId } : undefined;
    const charCtx = characterContextForWorker(routines.team, inputs.characterId, requestedConnector);
    if (!charCtx.ok) {
      return fail(charCtx.reason, undefined, { stepId: "step:permissions", kind: "check_permissions" });
    }
    const cleanChar = charCtx.character;
    if (!canCustomMemberWork(cleanChar)) {
      return fail("member_cannot_work", undefined, { stepId: "step:permissions", kind: "check_permissions" });
    }
    if (cleanChar.jobKind !== job.kind) {
      return fail("job_not_allowed", undefined, { stepId: "step:permissions", kind: "check_permissions" });
    }
    activeCharacter = cleanChar;
  }
  const effectiveMember = activeCharacter?.id ?? member;
  const powerState = resolveMemberPowerState(routines.team, effectiveMember, activeCharacter);
  if (!powerState.ok) {
    return fail(powerState.reason, undefined, { stepId: "step:permissions", kind: "check_permissions" });
  }
  let connection: Connection | null = null;
  if (job.kind === "reply" && inputs.message) {
    const found = await replyConnection(env, tenant, inputs.message.connectionId);
    if (found === undefined) {
      return fail("vault_unavailable", undefined, { stepId: "step:permissions", kind: "check_permissions" });
    }
    connection = found;
  }
  const decision = decide(
    effectiveMember,
    JOBS[job.kind].capability,
    connection,
    Date.now(),
    powerState.roster,
    powerState.choices,
  );
  let send: DraftJSON["send"] = undefined;
  switch (decision.answer) {
    case "not_my_job":
      // A custom member never silently escalates or hands off a job outside its own declared capability.
      if (activeCharacter) {
        return fail("job_not_allowed", undefined, { stepId: "step:permissions", kind: "check_permissions" });
      }
      // A built-in member never does another member's job. It passes it on once.
      return passOn(decision.member, { stepId: "step:permissions", kind: "check_permissions", title: "Checked permissions" });
    case "not_connected":
      return fail("not_connected", undefined, { stepId: "step:permissions", kind: "check_permissions" });
    case "refused":
      return fail(decision.reason, undefined, { stepId: "step:permissions", kind: "check_permissions" });
    case "draft_only":
    case "ask":
      // Practice mode, and after it: either way this phase only drafts. What sending would take goes with the draft.
      send = { answer: decision.answer, kind: decision.kind };
      break;
    case "allowed":
      break;
  }

  const permDone = stepEnd({ stepId: "step:permissions", kind: "check_permissions", status: "done", title: "Checked permissions" });

  let promptJob: PromptJob;
  let about: Record<string, string> | undefined = undefined;
  switch (job.kind) {
    case "reply": {
      // For a live chat-started reply that will open an approval card in Needs you (item 383g), refuse fast before
      // spending model tokens when another reply for this customer message is already pending or in flight.
      if (inputs.asked !== undefined && decision.answer === "ask" && activeCharacter === undefined && inputs.message?.replyActionId) {
        const prior = await isPriorReplyOpen(env, tenant, inputs.shop.taskId, inputs.message.replyActionId);
        if (!prior.ok) {
          const permClosed = await port.report([permDone]);
          if (!permClosed.ok) return fail(permClosed.error, permClosed);
          return fail(prior.error);
        }
        if (prior.open) {
          const permClosed = await port.report([permDone]);
          if (!permClosed.ok) return fail(permClosed.error, permClosed);
          return fail("reply_pending");
        }
      }
      // Only the message it answers, for now. The conversation's earlier turns need the shop's replies with them,
      // which live on the pilot's own task; without them a model would answer old questions again.
      // Never embed raw customer words into step metadata: reference the message id and mark it customerMasked.
      const readMsg = await port.report([
        permDone,
        stepStart({
          stepId: "step:read_message",
          kind: "read_message",
          title: "Reading customer message",
          page: "message",
          refId: job.messageId,
          customerMasked: true,
        }),
        stepEnd({
          stepId: "step:read_message",
          kind: "read_message",
          status: "done",
          title: "Read customer message",
          page: "message",
          refId: job.messageId,
          sources: [{ kind: "message", refId: job.messageId, masked: true }],
          customerMasked: true,
        }),
        stepStart({ stepId: "step:read_facts", kind: "read_facts", title: "Reading confirmed facts", page: "facts" }),
      ]);
      if (!readMsg.ok) return fail(readMsg.error, readMsg);
      promptJob = { member: "nam", conversation: [], newest: inputs.message?.text ?? "" };
      about = { messageId: job.messageId };
      break;
    }
    case "post": {
      const readFactsStart = await port.report([
        permDone,
        stepStart({ stepId: "step:read_facts", kind: "read_facts", title: "Reading confirmed facts", page: "facts" }),
      ]);
      if (!readFactsStart.ok) return fail(readFactsStart.error, readFactsStart);
      promptJob = { member: "pim", topic: job.topic };
      break;
    }
    case "page": {
      const readFactsStart = await port.report([
        permDone,
        stepStart({ stepId: "step:read_facts", kind: "read_facts", title: "Reading confirmed facts", page: "facts" }),
      ]);
      if (!readFactsStart.ok) return fail(readFactsStart.error, readFactsStart);
      promptJob = { member: "pim", page: job.topic };
      break;
    }
    case "price_sheet": {
      const readFactsStart = await port.report([
        permDone,
        stepStart({ stepId: "step:read_facts", kind: "read_facts", title: "Reading confirmed facts", page: "facts" }),
      ]);
      if (!readFactsStart.ok) return fail(readFactsStart.error, readFactsStart);
      promptJob = { member: "ton", priceList: job.topic };
      break;
    }
    case "daily_summary": {
      about = { date: inputs.day };
      const payStart = await port.report([
        permDone,
        stepStart({ stepId: "step:read_payments", kind: "read_payments", title: "Reading recorded payments", page: "payments", refId: inputs.day }),
      ]);
      if (!payStart.ok) return fail(payStart.error, payStart);
      const payments = await readPayments(env, tenant);
      if (!payments) {
        return fail("payments_unavailable", undefined, { stepId: "step:read_payments", kind: "read_payments", page: "payments", refId: inputs.day });
      }
      const summary = dailySummary(entriesOf(payments), inputs.day);
      const payEnd = stepEnd({
        stepId: "step:read_payments",
        kind: "read_payments",
        status: "done",
        title: "Read recorded payments",
        detail: `${summary.sales.count} paid orders`,
        page: "payments",
        refId: inputs.day,
        sources: [{ kind: "payments", refId: inputs.day, masked: true }],
      });
      // A quiet day needs no model, but the owner's own words, a redo's note or a request in the chat, may ask for something the
      // fixed line cannot give (the summary in Thai, say), so a job that has them goes on to the model.
      if (summary.sales.count === 0 && summary.refunds.count === 0 && summary.flags.length === 0 && inputs.note === undefined &&
          !inputs.asked && !inputs.collaboratorNote) {
        const payClosed = await port.report([payEnd]);
        if (!payClosed.ok) return fail(payClosed.error, payClosed);
        return keep(`No sales were recorded on ${inputs.day}.`, { about });
      }
      const readFactsStart = await port.report([
        payEnd,
        stepStart({ stepId: "step:read_facts", kind: "read_facts", title: "Reading confirmed facts", page: "facts" }),
      ]);
      if (!readFactsStart.ok) return fail(readFactsStart.error, readFactsStart);
      promptJob = { member: "ton", numbers: numbersOf(summary) };
      break;
    }
  }

  const facts = await usableFacts(env, tenant);
  if (!facts.ok) return fail(facts.error, undefined, { stepId: "step:read_facts", kind: "read_facts", page: "facts" });
  const answerStyle = await readWorkspaceAnswerStyle(env, tenant);
  if (!answerStyle.ok) return fail("answer_style_unavailable", undefined, { stepId: "step:read_facts", kind: "read_facts", page: "facts" });
  const built = buildRequest({
    shop: { name: inputs.shop.name },
    memory: { ...emptyState(), facts: facts.facts },
    job: promptJob,
    model: WORKER_MODEL,
    maxOutputTokens: JOBS[job.kind].maxOutputTokens,
    // The owner's note on a job done again: the owner's words, masked by the app's one masker, in the system prompt and never
    // in a customer's message (@manut/agent-prompts).
    ...(inputs.note !== undefined ? { ownerNote: inputs.note, mask: maskSecrets } : {}),
    // What the owner asked for in the chat, for a job whose topic does not carry it already.
    ...(inputs.asked && !("topic" in job) ? { ownerAsk: inputs.asked.words, mask: maskSecrets } : {}),
    ...(answerStyle.style.updatedAt !== null ? { answerStyle: answerStyle.style, mask: maskSecrets } : {}),
    // Custom member persona (item 386b): untrusted persona data strictly fenced AFTER immutable safety rules.
    ...(activeCharacter ? { character: activeCharacter, mask: maskSecrets } : {}),
  });
  if (!built.ok) return fail(built.reason, undefined, { stepId: "step:read_facts", kind: "read_facts", page: "facts" });

  const modelStart = await port.report([
    stepEnd({
      stepId: "step:read_facts",
      kind: "read_facts",
      status: "done",
      title: "Read confirmed facts",
      detail: `${facts.facts.length} confirmed facts`,
      page: "facts",
      sources: [{ kind: "facts", lineIds: facts.facts.map((fact) => fact.id), masked: true }],
    }),
    stepStart({ stepId: "step:call_model", kind: "call_model", title: "Preparing the draft" }),
  ]);
  if (!modelStart.ok) return fail(modelStart.error, modelStart);

  const collaboratorMessage = inputs.collaboratorNote
    ? formatCollaboratorInput(inputs.collaboratorNote.fromMember, inputs.collaboratorNote.text, maskSecrets)
    : null;
  const modelRequest = collaboratorMessage
    ? {
        ...built.request,
        messages: [...built.request.messages, { role: "user" as const, content: collaboratorMessage }],
      }
    : built.request;

  const answered = await port.callModel(modelRequest);
  if (!answered.ok) {
    return fail(answered.error === "budget_exceeded" ? "budget" : answered.error, answered, {
      stepId: "step:call_model",
      kind: "call_model",
    });
  }
  const { usage, costSatang } = answered.value;
  const totalTokens = usage.inputTokens + usage.outputTokens;
  // The cost rides with the spend report because nothing else links a job to the meter's record of its call (the meter
  // keeps no task or attempt id, by design: metadata only). It is the gateway's own price in whole satang, so the job
  // list can show what a job cost without reading the meter. The agent-events decoder ignores a field it does not know.
  const spent = await port.report([
    stepEnd({
      stepId: "step:call_model",
      kind: "call_model",
      status: "done",
      title: "Prepared the draft",
      costSatang,
      tokens: totalTokens,
    }),
    { type: "spend", tokens: totalTokens, model: WORKER_MODEL, costSatang },
  ]);
  if (!spent.ok) return fail(spent.error, spent);
  if (job.kind === "page" || job.kind === "price_sheet") {
    return keepWhatWasMade(port, job, inputs.asked !== undefined, answered.value, { fail, keep, passOn, stepStart, stepEnd });
  }
  // A reply drafted by a job started from chat, once the LINE connection is past its 3-day practice mode, opens one
  // approval-core `reply` card in Needs you and waits for the owner's decision (item 383g). Practice-mode replies
  // (`draft_only`), custom-member replies (whose removal is not yet tracked by `approval-index`), and non-chat replies
  // stay draft-only.
  if (job.kind === "reply" && inputs.asked !== undefined && decision.answer === "ask" && activeCharacter === undefined) {
    return askReplyApproval(port, member, job.messageId, answered.value.text, send, { fail, keep, passOn, stepStart, stepEnd });
  }
  return keep(answered.value.text, { ...(about ? { about } : {}), ...(send ? { send } : {}) });
}

export type WorkerCharacterContext =
  | { readonly ok: true; readonly promptLines: string[]; readonly character: CharacterProfile }
  | { readonly ok: false; readonly reason: "not_found" | "connector_not_allowed" | "invalid_character" | "powers_unavailable" };

/// Builds fenced prompt lines for a workspace character and checks any requested connector ID against the
/// character's allowlist fail-closed. Sanitizes stored character data before reading connectors or rendering prompt
/// lines so malformed stored records never throw `TypeError`. Empty connector lists leave workspace gating unchanged.
export function characterContextForWorker(
  team: { readonly characters?: readonly CharacterProfile[] },
  characterId: string,
  requestedConnector?: { readonly kind: string; readonly id: string },
): WorkerCharacterContext {
  if (team.characters !== undefined && !Array.isArray(team.characters)) {
    return { ok: false, reason: "powers_unavailable" };
  }
  const raw = (team.characters ?? []).find((c) => isRecord(c) && c.id === characterId);
  if (!raw) return { ok: false, reason: "not_found" };
  const character = sanitizeCharacter(raw);
  if (!character) return { ok: false, reason: "invalid_character" };
  if (requestedConnector && character.connectors.length > 0) {
    const allowed = character.connectors.some(
      (c) => c.kind === requestedConnector.kind && c.id === requestedConnector.id,
    );
    if (!allowed) return { ok: false, reason: "connector_not_allowed" };
  }
  return {
    ok: true,
    character,
    promptLines: characterPromptLines(character, maskSecrets),
  };
}

/// Pim's page or Ton's price list, kept privately in the workspace's Library through the port, once per attempt
/// (job-flow.ts `keepMade`), then a short draft on the job's task naming it, and the attempt's end. The page is cut to its
/// limit with a notice; a price list that is not one, or is past its limits, keeps nothing and fails the job with the
/// reason as a code (made-jobs.ts). The draft is the control plane's own words and the item's name, never the page or the
/// sheet, so the job list stays small and the item has one home. Should the draft or the end fail after the keep, the item
/// stays kept (it is the owner's to delete) and the job fails with that code; a job done again keeps a new item.
///
/// An item is named by the job's topic. The topic of a job the owner asked for in the chat (`asked`) is what they wrote to Manut,
/// which only they may read, while a helper they let see the team's work reads the Library's names. So that item is named by
/// itself: a page by its own title, and one without a title, or a price list, by what it is.
async function keepWhatWasMade(port: WorkerPort, job: Extract<WorkerJob, { kind: "page" | "price_sheet" }>, asked: boolean,
  answer: { text: string; stopReason: string }, steps: Steps): Promise<Worked> {
  const cut = answer.stopReason === "max_tokens";
  let body: MadeBody;
  if (job.kind === "page") {
    const page = pageFromAnswer(answer.text, cut);
    if (!page) return steps.fail("empty_draft");
    body = page;
  } else {
    const sheet = sheetFromAnswer(answer.text);
    // An answer the model was stopped in the middle of is no JSON, and is too long rather than the wrong shape. One that still parses
    // is refused too: rows may be missing after the stop, and a price list missing rows would be wrong, not short (CodeRabbit on #929).
    if (cut || !sheet.ok) return steps.fail(cut ? "sheet_too_large" : (sheet as { reason: string }).reason);
    body = sheet.body;
  }
  const name = asked ? (body.format === "markdown" ? titleOfPage(body.text) : null) ?? (job.kind === "page" ? TITLE_PAGE : TITLE_PRICES)
    : madeNameOf(job.topic);
  if (name === null) return steps.fail("invalid_job");
  const madeStart = await port.report([
    steps.stepStart({ stepId: "step:save_made", kind: "save_made", title: "Saving to the Library", page: "made" }),
  ]);
  if (!madeStart.ok) return steps.fail(madeStart.error, madeStart);
  const kept = await port.keepMade({ kind: job.kind === "page" ? "page" : "sheet", name, body });
  if (!kept.ok) return steps.fail(kept.error, kept, { stepId: "step:save_made", kind: "save_made", page: "made" });
  const madeDone = await port.report([
    steps.stepEnd({
      stepId: "step:save_made",
      kind: "save_made",
      status: "done",
      title: "Saved to the Library",
      page: "made",
      ...(kept.value.item ? { refId: kept.value.item.id } : {}),
    }),
  ]);
  if (!madeDone.ok) return steps.fail(madeDone.error, madeDone);
  const what = job.kind === "page" ? "page" : "price list";
  // A second keep from the same attempt whose item the owner deleted since answers no item: it stays deleted.
  if (!kept.value.item) return steps.keep(`The ${what} this job made was deleted from the Library.`, {});
  return steps.keep(`The ${what} "${name}" is kept privately in the Library. Nothing was published or sent.`,
    { about: { madeId: kept.value.item.id } });
}

/// The steps of an attempt an append ends with, shared with `work`.
type Steps = {
  fail: (
    reason: string,
    answer?: PortAnswer<unknown>,
    closingStep?: Omit<LiveStepEndInput, "member" | "mask" | "customerMasked" | "partId" | "status" | "reason">,
  ) => Promise<Worked>;
  keep: (text: string, extra: { about?: Record<string, string>; send?: DraftJSON["send"] }) => Promise<Worked>;
  passOn: (
    to: string,
    closePermStep?: Omit<LiveStepEndInput, "member" | "mask" | "customerMasked" | "partId" | "status">,
  ) => Promise<Worked>;
  stepStart: (
    spec: Omit<LiveStepStartInput, "member" | "mask" | "customerMasked" | "partId"> & { customerMasked?: boolean },
  ) => ReturnType<typeof buildLiveStepStart>;
  stepEnd: (
    spec: Omit<LiveStepEndInput, "member" | "mask" | "customerMasked" | "partId"> & { customerMasked?: boolean },
  ) => ReturnType<typeof buildLiveStepEnd>;
};

/// Ton's append of a month of the books to the owner's Google Sheet: the port asks (books-sheet.ts), naming only the
/// month. In practice mode the port keeps a draft of the append, and the attempt ends done. With a request raised, the
/// attempt stops for the owner (`awaiting_owner`) and the owner's decision sends it. A month with nothing recorded is
/// said in a draft, and nothing is asked.
async function appendBooks(port: WorkerPort, month: string, steps: Steps): Promise<Worked> {
  const asked = await port.askBooks(month);
  if (!asked.ok) {
    if ("member" in asked) {
      return steps.passOn(asked.member, { stepId: "step:ask_books", kind: "ask_approval", title: "Checked permissions", page: "approval", refId: month });
    }
    if (asked.error === "nothing_to_append") {
      const done = await port.report([
        steps.stepEnd({ stepId: "step:ask_books", kind: "ask_approval", status: "done", title: "No payments to append", page: "approval", refId: month }),
      ]);
      if (!done.ok) return steps.fail(done.error, done);
      return steps.keep(`No payments were recorded in ${month}, so there is nothing to append.`, { about: { month } });
    }
    return steps.fail(asked.error, asked, { stepId: "step:ask_books", kind: "ask_approval", page: "approval", refId: month });
  }
  const closed = await port.report([
    steps.stepEnd({
      stepId: "step:ask_books",
      kind: "ask_approval",
      status: asked.value.outcome === "draft_only" ? "done" : "waiting",
      title: asked.value.outcome === "draft_only" ? "Prepared books draft" : "Waiting for your approval",
      page: "approval",
      refId: asked.value.outcome === "draft_only" ? month : asked.value.requestId,
    }),
    { type: "turnCompleted", status: "completed" },
  ]);
  // A pause that lands after the request was stored refuses this report, but the request is the owner's to decide: the
  // ordinary failure cleanup would end the attempt and supersede it, so the attempt goes on to wait for the owner.
  // A refusal that already ended the attempt (the pause cancelled it because the owner had declined the request first)
  // has nothing left to wait on, and is reported as the cancellation it was.
  const pausedWithRequest = !closed.ok && !closed.ended && asked.value.outcome !== "draft_only" &&
    (closed.error === "team_paused" || closed.error === "member_paused");
  if (!closed.ok && !pausedWithRequest) return steps.fail(closed.error, closed);
  if (asked.value.outcome === "draft_only") {
    const finished = await port.finish("done");
    if (!finished.ok) return { outcome: "failed", reason: finished.error };
    return { outcome: "done", draft: asked.value.draft };
  }
  const waited = await port.waitForOwner();
  if (!waited.ok) return { outcome: "failed", reason: waited.error };
  return { outcome: "asked", requestId: asked.value.requestId, kind: asked.value.kind };
}

/// A chat-started LINE reply once past practice mode (item 383g): keeps the draft on the task, asks the control plane
/// to open one approval-core `reply` request in Needs you bound to the customer's message, and stops the attempt
/// `awaiting_owner`. Approving through the service sends that exact text once; declining or removing the member ends it
/// with nothing sent. If live re-checking finds the connection is in practice mode (`draft_only`), the saved draft
/// finishes `done` without opening an approval card.
async function askReplyApproval(
  port: WorkerPort,
  member: WorkerMember,
  messageId: string,
  text: string,
  send: DraftJSON["send"],
  steps: Steps,
): Promise<Worked> {
  if (text.trim().length === 0) return steps.fail("empty_draft");
  const startedDraft = await port.report([
    steps.stepStart({
      stepId: "step:save_draft",
      kind: "save_draft",
      title: "Saving the draft",
      page: "draft",
      customerMasked: true,
    }),
  ]);
  if (!startedDraft.ok) return steps.fail(startedDraft.error, startedDraft);
  const drafted = await port.draft({
    member,
    job: "reply",
    text,
    about: { messageId },
    ...(send ? { send } : {}),
  });
  if (!drafted.ok) {
    return steps.fail(drafted.error, drafted, { stepId: "step:save_draft", kind: "save_draft", page: "draft" });
  }
  const openedAsk = await port.report([
    steps.stepEnd({
      stepId: "step:save_draft",
      kind: "save_draft",
      status: "done",
      title: "Saved the draft",
      page: "draft",
      customerMasked: true,
    }),
    steps.stepStart({
      stepId: "step:ask_approval",
      kind: "ask_approval",
      title: "Preparing reply approval",
      page: "approval",
      refId: messageId,
      customerMasked: true,
    }),
  ]);
  if (!openedAsk.ok) return steps.fail(openedAsk.error, openedAsk);
  const asked = await port.askReply({ messageId, text });
  if (!asked.ok) {
    if ("member" in asked) {
      return steps.passOn(asked.member, {
        stepId: "step:ask_approval",
        kind: "ask_approval",
        title: "Checked permissions",
        page: "approval",
        refId: messageId,
      });
    }
    return steps.fail(asked.error, asked, {
      stepId: "step:ask_approval",
      kind: "ask_approval",
      page: "approval",
      refId: messageId,
    });
  }
  const closed = await port.report([
    steps.stepEnd({
      stepId: "step:ask_approval",
      kind: "ask_approval",
      status: asked.value.outcome === "draft_only" ? "done" : "waiting",
      title: asked.value.outcome === "draft_only" ? "Saved reply draft" : "Waiting for your approval",
      page: "approval",
      refId: asked.value.outcome === "draft_only" ? messageId : asked.value.requestId,
      customerMasked: true,
    }),
    { type: "turnCompleted", status: "completed" },
  ]);
  // Preserve an already-stored approval card if a pause landed right after `port.askReply` (same rule as `appendBooks`).
  const pausedWithRequest = !closed.ok && !closed.ended && asked.value.outcome !== "draft_only" &&
    (closed.error === "team_paused" || closed.error === "member_paused");
  if (!closed.ok && !pausedWithRequest) return steps.fail(closed.error, closed);
  if (asked.value.outcome === "draft_only") {
    const finished = await port.finish("done");
    if (!finished.ok) return { outcome: "failed", reason: finished.error };
    return { outcome: "done", draft: drafted.value };
  }
  const waited = await port.waitForOwner();
  if (!waited.ok) return { outcome: "failed", reason: waited.error };
  return { outcome: "asked", requestId: asked.value.requestId, kind: asked.value.kind };
}

/// Yesterday as the calendar reads in Bangkok, `YYYY-MM-DD`.
function bangkokYesterday(nowMs: number): string {
  return new Date((bangkokDay(nowMs) - 1) * DAY_MS).toISOString().slice(0, 10);
}

/// The shop's record, null when the tenant is not a pilot shop, undefined when it cannot be read.
async function readShop(env: Pick<TenantDataEnv, "TENANT">, tenant: string): Promise<PilotShopRecord | null | undefined> {
  try {
    const response = await tenantCall(env, tenant, `/pilot/shop?tenant=${enc(tenant)}`);
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const { shop } = await response.json<{ shop?: PilotShopRecord }>();
    return shop && typeof shop.name === "string" ? shop : undefined;
  } catch {
    return undefined;
  }
}

/// A customer's message the shop holds, null when it holds none by that id, undefined when it cannot be read.
async function readMessage(env: JobFlowEnv, tenant: string, id: string): Promise<InboundMessage | null | undefined> {
  try {
    const response = await tenantCall(env, tenant, `/pilot/message?tenant=${enc(tenant)}&id=${enc(id)}`);
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const { message } = await response.json<{ message?: InboundMessage }>();
    return message && typeof message.text === "string" && typeof message.connectionId === "string" ? message
      : undefined;
  } catch {
    return undefined;
  }
}

/// The connection a reply would go out through: the shop's connection the customer wrote to, as the vault lists it
/// (only connections not revoked, and never a secret). Its practice clock starts when it was made
/// (`newConnection`): nothing records an owner ending practice early yet, so practice runs its full three days. Null
/// when the shop no longer has that connection; undefined when the vault cannot be read.
async function replyConnection(env: JobFlowEnv, tenant: string, connectionId: string):
  Promise<Connection | null | undefined> {
  try {
    const response = await credStub(env, tenant).fetch(new Request(`https://cred/connections?tenant=${enc(tenant)}`,
      { headers: { "x-tenant": tenant } }));
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const { connections } = await response.json<{ connections?: Record<string, unknown>[] }>();
    const found = (connections ?? []).find((connection) => connection.id === connectionId);
    if (!found) return null;
    // A time that does not read as one is left to `decide`, which answers not_connected for it.
    return newConnection(typeof found.createdAt === "string" ? Date.parse(found.createdAt) : Number.NaN);
  } catch {
    return undefined;
  }
}

/// The day's numbers as @manut/agent-prompts takes Ton's: how many orders were paid and for how much, then anything
/// the books flagged for the owner to check. Ton raises flags and never fixes them.
function numbersOf(summary: DailySummary): { label: string; value: string }[] {
  const numbers = [
    { label: "Paid orders", value: String(summary.sales.count) },
    { label: "Sales", value: baht(summary.sales.totalSatang) },
  ];
  if (summary.refunds.count > 0) {
    numbers.push({ label: "Refunds", value: `${summary.refunds.count}, ${baht(summary.refunds.totalSatang)}` });
  }
  for (const flag of summary.flags) numbers.push({ label: "To check", value: flagText(flag) });
  return numbers;
}

function flagText(flag: Flag): string {
  const what = flag.ref ? `order ${flag.ref}` : "an entry";
  switch (flag.kind) {
    case "duplicate_sale_ref":
      return `${what} was recorded as paid twice`;
    case "refund_without_sale":
      return `a refund for ${what} has no sale`;
    case "refund_exceeds_sale":
      return `refunds for ${what} are more than it sold for`;
    case "invalid_amount":
      return `${what} has an amount that cannot be counted`;
    case "invalid_entry":
      return `${what} cannot be counted`;
  }
}

/// What a job's task is titled, in the runner's own words. The drafts list (`readJobs`, below) reads a job's kind back
/// from the title, because a job that failed before it wrote anything has no draft to say what it was and the task
/// holds no other record of its kind. One table writes the titles and reads them, so the two cannot drift apart.
const TITLE_REPLY = "A reply to a customer";
const TITLE_POST = "A post";
const TITLE_SUMMARY = "Sales summary for ";
const TITLE_BOOKS = "Books to Google Sheets for ";
const TITLE_PAGE = "A page";
const TITLE_PRICES = "A price list";

export function taskTitle(job: WorkerJob, day: string): string {
  switch (job.kind) {
    case "reply":
      return TITLE_REPLY;
    case "post":
      return TITLE_POST;
    case "page":
      return TITLE_PAGE;
    case "price_sheet":
      return TITLE_PRICES;
    case "daily_summary":
      return `${TITLE_SUMMARY}${day}`;
    case "books_sheet":
      return `${TITLE_BOOKS}${job.month}`;
  }
}

/// Pim's objective is written around the topic, and a job done again reads the topic back from it (`jobToRedo`), since the
/// task keeps the topic nowhere else. The same two pieces write it and read it.
const POST_GOAL_HEAD = "Draft a post about ";
const POST_GOAL_TAIL = ", for the owner to read.";
/// A page's and a price list's objectives keep their topic the same way, for a job done again. The Library was called Artifacts
/// before item 381b, and a task made then says so still: it is read by both endings, and written with the new one only.
const PAGE_GOAL_HEAD = "Write a page about ";
const PRICES_GOAL_HEAD = "Make a price list of ";
const MADE_GOAL_TAIL = ", kept privately in the Library.";
const MADE_GOAL_TAIL_BEFORE = ", kept privately in Artifacts.";

/// The topic between an objective's two fixed pieces, or "" when the objective is not exactly that sentence.
function topicOf(objective: string, head: string, tail: string): string {
  return objective.startsWith(head) && objective.endsWith(tail) && objective.length >= head.length + tail.length
    ? objective.slice(head.length, objective.length - tail.length).trim() : "";
}

/// A reply's objective keeps the id of the message it answers (never its words, which stay a customer's), so a job that failed
/// before any draft can still be done again (item 238g2): a draft's `about` was the only other place the id lived, and a job
/// that failed first left no draft. A task made before this has the bare sentence, and `jobToRedo` falls back to its drafts.
const REPLY_GOAL = "Draft a reply to a customer's message for the owner to read.";
const REPLY_ID_HEAD = " Message id: ";

export function kindOfTitle(title: unknown): WorkerJob["kind"] | null {
  if (title === TITLE_REPLY) return "reply";
  if (title === TITLE_POST) return "post";
  if (title === TITLE_PAGE) return "page";
  if (title === TITLE_PRICES) return "price_sheet";
  if (typeof title === "string" && title.startsWith(TITLE_BOOKS)) return "books_sheet";
  return typeof title === "string" && title.startsWith(TITLE_SUMMARY) ? "daily_summary" : null;
}

/// The job's own task, indexed for the shop before it is created, as `POST /v1/tasks` and the pilot's reply task are,
/// so export and deletion always find it. It stays a draft: its attempts carry the work, and what they leave is drafts.
/// The title and objective say what the job is and never quote a customer. A job the owner asked for in the chat has their own words
/// as its objective, and `asked` says so and keeps what a job done again needs besides them.
async function createTask(env: JobFlowEnv, tenant: string, taskId: string, job: WorkerJob, day: string,
  startedBy: AuditActor, asked?: { words: string }): Promise<boolean> {
  const named = asked ? {
    title: taskTitle(job, day),
    objective: asked.words,
    asked: job.kind === "reply" ? { messageId: job.messageId } : {},
  } : {
    title: taskTitle(job, day),
    objective: job.kind === "reply" ? `${REPLY_GOAL}${REPLY_ID_HEAD}${job.messageId}`
      : job.kind === "post" ? `${POST_GOAL_HEAD}${job.topic}${POST_GOAL_TAIL}`
        : job.kind === "page" ? `${PAGE_GOAL_HEAD}${job.topic}${MADE_GOAL_TAIL}`
        : job.kind === "price_sheet" ? `${PRICES_GOAL_HEAD}${job.topic}${MADE_GOAL_TAIL}`
        : job.kind === "books_sheet"
          ? `Append the books for ${job.month} to the owner's Google Sheet, once the owner approves the rows.`
          : `Write the owner a short summary of the sales recorded on ${day}.`,
  };
  try {
    // Build the sheet inside try before indexing the task so an invalid job from an internal caller returns false cleanly
    // (503 task_unavailable) instead of throwing or leaving an unindexed task entry.
    const sheet = makeJobSheet(job, { askedBy: startedBy.kind });
    const indexed = await tenantCall(env, tenant, "/index", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant, taskId }) });
    await indexed.body?.cancel();
    if (!indexed.ok) return false;
    const created = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request("https://task/", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-task-id": taskId, "x-tenant": tenant,
        "x-route": "POST /v1/admin/workers/run", "x-create-only": "1", "x-sheet": "1",
        ...(asked ? { "x-asked": "1" } : {}) },
      body: JSON.stringify({ id: taskId, ...named, sheet, state: "draft", location: "cloud", funding: "cloudBYOK",
        criteria: [], updatedAt: new Date().toISOString(), tenantId: tenant }),
    }));
    await created.body?.cancel();
    return created.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// What the console reads back: a shop's jobs, newest first
// ---------------------------------------------------------------------------

/// How a job stands, said by the attempt that has it now. `running` is an attempt that can still act. `failed` carries
/// the code the attempt ended with, or, for an attempt that can no longer act and that nothing has swept yet, the code the
/// sweep will give it (`deadline` or `silent`). `awaiting_owner` is a worker that asked and stopped for the owner.
/// `handed_over` is a job passed on to a member who has not taken it up. A job that was passed on and taken up shows the
/// member who took it up, and `passedFrom`, and its ending is theirs.
type WorkerJobEnding =
  | { state: "running" }
  | { state: "done" }
  | { state: "failed"; reason: string }
  | { state: "awaiting_owner" }
  | { state: "handed_over"; to: WorkerMember }
  | { state: "cancelled" };

/// One job of a shop, as the console lists it. `draft` carries only metadata (when it was written, what it is about, and
/// what sending would take) and omits draft text on the wire so operator reads cannot expose customer replies or private
/// shop drafts. `costSatang` is what the job's model calls cost, in whole satang as the gateway priced them, and is absent
/// for a job that called none.
export type WorkerJobEntry = {
  taskId: string;
  member: WorkerMember;
  passedFrom?: WorkerMember;
  job: WorkerJob["kind"];
  /// When the job started: when its first attempt was claimed.
  at: string;
  ending: WorkerJobEnding;
  draft: { at: string; about?: Record<string, string>; send?: DraftJSON["send"] } | null;
  costSatang?: number;
};

type WorkerJobsPage = { tenant: string; jobs: WorkerJobEntry[]; next: string | null };

/// Jobs one page reads when the caller does not say, and the most it may ask for. Each job is one read of its task
/// object, and one request may make only so many calls to other objects, so the bound stays well inside it.
const DEFAULT_JOBS = 10;
const MAX_JOBS = 25;

/// The page asked for, or null when the cursor is not a job's task id (`JOB_TASK`) or the size is not a whole number in range.
function jobsQuery(url: URL): { before: string | null; limit: number } | null {
  const before = url.searchParams.get("before");
  const rawLimit = url.searchParams.get("limit");
  if (before !== null && !JOB_TASK.test(before)) return null;
  const limit = rawLimit === null ? DEFAULT_JOBS : Number(rawLimit);
  if (!/^\d+$/.test(rawLimit ?? "1") || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_JOBS) return null;
  return { before, limit };
}

/// The ids of the shop's tasks, oldest first as the index keeps them, or null when the index cannot be read. The task
/// list reads it too (task-list.ts).
export async function readIndex(env: Pick<TenantDataEnv, "TENANT">, tenant: string): Promise<string[] | null> {
  try {
    const response = await tenantCall(env, tenant, `/index?tenant=${enc(tenant)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const { taskIds } = await response.json<{ taskIds?: unknown }>();
    return Array.isArray(taskIds) ? taskIds.filter((id): id is string => typeof id === "string") : null;
  } catch {
    return null;
  }
}

/// What one task's export holds that a job is made of: the task, its log, its attempts and the drafts kept on it.
type TaskExport = { task?: TaskDocJSON; events?: TaskEventJSON[]; attempts?: AttemptJSON[]; drafts?: DraftJSON[];
  actions?: ActionProposalJSON[] };

/// One job read from its task, null when the task is not a job the runner made (there is no such task, or none of this
/// shop's, since the task object answers another tenant's task as missing; it has no attempt, which a refused start can
/// leave; or it names an executor or a title the runner never gives), and undefined when it cannot be read.
async function readJob(env: Pick<TenantDataEnv, "TASK">, tenant: string, taskId: string, nowMs: number):
  Promise<WorkerJobEntry | null | undefined> {
  try {
    const response = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request("https://task/export",
      { headers: { "x-tenant": tenant } }));
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    return jobOf(taskId, await response.json<TaskExport>(), nowMs);
  } catch {
    return undefined;
  }
}

/// A job as the owner would do it again (item 238g, jobs-redo.ts): how it stands now, read as the console reads it, and the job
/// rebuilt from its own task, with the day it is about. `job` is null when the task no longer holds enough to rebuild it: a
/// reply whose attempts never kept a draft naming the customer's message. Null for no job of this shop, undefined when the
/// task cannot be read.
///
/// `newest` is the attempt that has the job now, as it is kept (its fence left out), and `actions` the states of the exact actions
/// the task asked for: what the owner's next step reads (item 237o2, `nextOffers`). `asked` is the owner's own words, for a job they
/// asked for in the chat, which every run of it is given.
export type JobToRedo = { entry: WorkerJobEntry; job: WorkerJob | null; day: string; asked?: { words: string };
  /// Authoritative custom member (`ch-...`, item 386b) that originated this task's attempt, so `redo`/`next` never
  /// escalate a custom-member task back to a built-in worker.
  characterId?: string;
  newest: Omit<AttemptJSON, "fence">; actions: ActionProposalJSON["state"][] };

export async function jobToRedo(env: Pick<TenantDataEnv, "TASK">, tenant: string, taskId: string, nowMs: number):
  Promise<JobToRedo | null | undefined> {
  if (!JOB_TASK.test(taskId)) return null;
  let exported: TaskExport;
  try {
    const response = await env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request("https://task/export",
      { headers: { "x-tenant": tenant } }));
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    exported = await response.json<TaskExport>();
  } catch {
    return undefined;
  }
  const entry = jobOf(taskId, exported, nowMs);
  const title = exported.task?.title ?? "";
  const objective = exported.task?.objective ?? "";
  const asked = exported.task?.asked;
  if (!entry) return null;
  // The day a summary is about is in its title; any other job keeps the day it started, which nothing reads.
  const day = entry.job === "daily_summary" ? title.slice(TITLE_SUMMARY.length) : entry.at.slice(0, 10);
  let job: WorkerJob | null = null;
  switch (entry.job) {
    case "reply": {
      // The id the task's objective keeps, else the newest draft that names the message it answers, of any attempt (a task made
      // before the objective kept it). Only the exact sentence is read, so an objective a client edited names nothing.
      // A reply asked for in the chat has the owner's words there, and keeps the id beside them.
      const kept = asked ? asked.messageId ?? "" : objective.startsWith(`${REPLY_GOAL}${REPLY_ID_HEAD}`)
        ? objective.slice(REPLY_GOAL.length + REPLY_ID_HEAD.length) : "";
      const named = kept.length > 0 ? kept : [...(exported.drafts ?? [])]
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
        .map((draft) => draft.about?.messageId).find((id): id is string => typeof id === "string" && id.length > 0);
      job = named && named.length <= MAX_MESSAGE_ID ? { kind: "reply", messageId: named } : null;
      break;
    }
    case "post":
    case "page":
    case "price_sheet": {
      const head = entry.job === "post" ? POST_GOAL_HEAD : entry.job === "page" ? PAGE_GOAL_HEAD : PRICES_GOAL_HEAD;
      const tails = entry.job === "post" ? [POST_GOAL_TAIL] : [MADE_GOAL_TAIL, MADE_GOAL_TAIL_BEFORE];
      const topic = asked ? objective : tails.map((tail) => topicOf(objective, head, tail)).find((kept) => kept.length > 0) ?? "";
      job = topic.length > 0 && [...topic].length <= MAX_TOPIC && madeNameOf(topic) !== null
        ? { kind: entry.job, topic } : null;
      break;
    }
    case "daily_summary":
      job = /^\d{4}-\d{2}-\d{2}$/.test(day) ? { kind: "daily_summary" } : null;
      break;
    case "books_sheet":
      job = isBooksMonth(title.slice(TITLE_BOOKS.length)) ? { kind: "books_sheet", month: title.slice(TITLE_BOOKS.length) }
        : null;
      break;
  }
  const orderedAttempts = claimOrder(exported.events ?? [], exported.attempts ?? []).ordered;
  const last = orderedAttempts.at(-1);
  if (!last) return null;
  const characterId = [...orderedAttempts]
    .reverse()
    .find((attempt) => typeof attempt.characterId === "string" && isCharacterId(attempt.characterId))?.characterId;
  const { fence: _fence, ...newest } = last;
  return {
    entry,
    job,
    day,
    ...(asked ? { asked: { words: objective } } : {}),
    ...(characterId !== undefined ? { characterId } : {}),
    newest,
    actions: (exported.actions ?? []).map((action) => effectiveActionState(action, nowMs)),
  };
}

/// A task's attempts in the order they were claimed, with each claim's place and time. The task keeps them by random id, and
/// its log noted each claim; an attempt whose claim the log no longer holds goes first, by its deadline: the log drops its oldest entries first, so a
/// claim it lacks is older than any it keeps.
function claimOrder(events: readonly TaskEventJSON[], attempts: readonly AttemptJSON[]):
  { claims: Map<string, { seq: number; at: string }>; ordered: AttemptJSON[] } {
  const claims = new Map<string, { seq: number; at: string }>();
  for (const event of events) {
    const claimed = /^attempt:claim:(.+)$/.exec(event.via ?? "")?.[1];
    if (claimed) claims.set(claimed, { seq: event.seq, at: event.at });
  }
  const claimedAt = (attempt: AttemptJSON) => claims.get(attempt.id)?.seq ?? -1;
  return { claims, ordered: [...attempts].sort((a, b) => claimedAt(a) - claimedAt(b) || a.deadline - b.deadline) };
}

function jobOf(taskId: string, exported: TaskExport, nowMs: number): WorkerJobEntry | null {
  const { task, events = [], attempts = [], drafts = [] } = exported;
  // A task with a stored sheet of a newer or unknown version is refused rather than guessed from the title. A v1 sheet
  // whose metadata no longer matches today's register (for example a lowered topic limit or edited output form) falls back
  // to the title so historical jobs do not silently vanish. A task made before item 399 has no sheet and reads from title.
  let kind: WorkerJob["kind"] | null;
  if (task?.sheet !== undefined) {
    if (!isRecord(task.sheet) || task.sheet.v !== 1) return null;
    const sheet = parseJobSheet(task.sheet, isAuditActorKind);
    kind = sheet ? sheet.kind : kindOfTitle(task.title);
  } else {
    kind = kindOfTitle(task?.title);
  }
  if (!task || !kind || attempts.length === 0) return null;

  const { claims, ordered } = claimOrder(events, attempts);
  const runs: { attempt: AttemptJSON; member: WorkerMember }[] = [];
  for (const attempt of ordered) {
    if (!isWorkerMember(attempt.executorId)) return null;
    runs.push({ attempt, member: attempt.executorId });
  }
  const first = runs[0];
  const last = runs.at(-1);
  if (!first || !last) return null;

  // A job taken up by another member shows who passed it: the attempt before reported the handover to that member.
  const before = runs.at(-2);
  const passedFrom = before && handoverOf(before.attempt.id, events) === last.member ? before.member : null;

  const newest = [...drafts].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).at(-1);
  // Draft text is omitted on the wire because a draft may quote a customer message or private shop content.
  const draft = newest && typeof newest.text === "string"
    ? { at: newest.at, ...(newest.about ? { about: newest.about } : {}),
      ...(newest.send ? { send: newest.send } : {}) }
    : null;

  // The cost each spend report carries, added over the attempts. A report from before the cost was kept adds nothing.
  let cost: number | null = null;
  for (const event of events) {
    const said = event.kind === "agent" && isRecord(event.event) && event.event.type === "spend"
      ? event.event.costSatang : undefined;
    if (typeof said === "number" && Number.isSafeInteger(said) && said >= 0) cost = (cost ?? 0) + said;
  }

  return {
    taskId,
    member: last.member,
    ...(passedFrom ? { passedFrom } : {}),
    job: kind,
    at: claims.get(first.attempt.id)?.at ?? task.updatedAt,
    ending: endingOf(last.attempt, handoverOf(last.attempt.id, events), nowMs / 1000),
    draft,
    ...(cost !== null ? { costSatang: cost } : {}),
  };
}

/// The member an attempt passed its job to, by the newest `handoffNote` it reported, or null. A note that does not name
/// one of the team is kept in the log for other readers and is not a handover here.
function handoverOf(attemptId: string, events: readonly TaskEventJSON[]): WorkerMember | null {
  for (const event of [...events].reverse()) {
    if (event.kind !== "agent" || event.attemptId !== attemptId) continue;
    const note = event.event;
    if (isRecord(note) && note.type === "handoffNote" && isWorkerMember(note.to)) return note.to;
  }
  return null;
}

/// How the attempt that has the job now left it. An attempt still marked active whose deadline or lease has passed can no
/// longer act (the task object refuses it), so it reads as the sweep will settle it, deadline first
/// (`sweepAttempts` in task-object.ts), without this read writing anything. A finished attempt with no recorded outcome
/// predates outcomes: it is never read as a success.
function endingOf(attempt: AttemptJSON, handedTo: WorkerMember | null, nowS: number): WorkerJobEnding {
  if (attempt.status === "active") {
    const reason = attempt.deadline <= nowS ? "deadline" : attempt.leaseUntil <= nowS ? "silent" : null;
    return reason ? { state: "failed", reason } : { state: "running" };
  }
  switch (attempt.outcome) {
    case "done":
      return handedTo ? { state: "handed_over", to: handedTo } : { state: "done" };
    case "failed":
      return { state: "failed", reason: attempt.reason ?? "unknown" };
    case "awaiting_owner":
      return { state: "awaiting_owner" };
    case "cancelled":
      return { state: "cancelled" };
    default:
      return { state: "failed", reason: "unknown" };
  }
}

/// `GET /v1/admin/workers/drafts?tenant=&before=&limit=`: a shop's jobs, newest first, a page at a time, and the cursor
/// of the page before it. The shop first (404 `shop_not_found` for a tenant that is no pilot shop), then its index of
/// tasks: the jobs are the ones the runner made, which are the tasks named `worker-task-…`. A page reads up to `limit`
/// jobs, going on past any task that is not one, so it can come back short or empty while `next` says there is more to
/// read. A task that cannot be read fails the page (503 `drafts_unavailable`) rather than leave a job out of it. Nothing
/// here writes or calls a model, and no cache may keep the answer, which holds per-shop job metadata.
async function readJobs(url: URL, env: Pick<TenantDataEnv, "TENANT" | "TASK">): Promise<Response> {
  const answer = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "cache-control": "no-store" } });
  const tenant = url.searchParams.get("tenant") ?? "";
  if (!isValidTenant(tenant)) return answer({ error: "tenant_required" }, 400);
  const query = jobsQuery(url);
  if (!query) return answer({ error: "invalid_request" }, 400);
  const shop = await readShop(env, tenant);
  if (shop === undefined) return answer({ error: "shop_unavailable" }, 503);
  if (shop === null) return answer({ error: "shop_not_found" }, 404);
  const index = await readIndex(env, tenant);
  if (!index) return answer({ error: "drafts_unavailable" }, 503);

  const candidates = index.filter((id) => JOB_TASK.test(id)).reverse();
  let next = 0;
  if (query.before !== null) {
    const at = candidates.indexOf(query.before);
    if (at < 0) return answer({ error: "invalid_request" }, 400);
    next = at + 1;
  }
  const nowMs = Date.now();
  const jobs: WorkerJobEntry[] = [];
  while (jobs.length < query.limit && next < candidates.length) {
    const chunk = candidates.slice(next, next + (query.limit - jobs.length));
    const read = await Promise.all(chunk.map((id) => readJob(env, tenant, id, nowMs)));
    if (read.includes(undefined)) return answer({ error: "drafts_unavailable" }, 503);
    for (const job of read) if (job) jobs.push(job);
    next += chunk.length;
  }
  const last = candidates[next - 1];
  return answer({ tenant, jobs, next: next < candidates.length && last ? last : null } satisfies WorkerJobsPage);
}

/// `POST /v1/admin/workers/run` with `{ tenant, member, job }`, after the admin gate's exact ADMIN_METHODS entry
/// (index.ts): starts one member's job for a shop and answers how it went, the draft included. The route calls no
/// model: the runner does, through the gateway. `GET /v1/admin/workers/drafts` reads a shop's jobs back (`readJobs`).
/// Answers null for any other path.
export async function workersAdminRoute(
  request: Request,
  url: URL,
  env: JobFlowEnv,
  ctx: ExecutionContext,
  flags: JobFlags,
): Promise<Response | null> {
  if (!url.pathname.startsWith("/v1/admin/workers/")) return null;
  const route = `${request.method} ${url.pathname}`;
  if (route === "GET /v1/admin/workers/drafts") return readJobs(url, env);
  if (route !== "POST /v1/admin/workers/run") return json({ error: "not_found" }, 404);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body)) return json({ error: "invalid_request" }, 400);
  if (!isValidTenant(body.tenant)) return json({ error: "tenant_required" }, 400);
  const job = parseJob(body.job);
  if (!job) return json({ error: "invalid_job" }, 400);
  const startedBy: AuditActor = { kind: "operator", email: await operatorIdentity(ctx) };
  if (isCharacterId(body.member)) {
    const run = await runCustomMemberWorker(
      env,
      { tenant: body.tenant, characterId: body.member, job, startedBy },
      { flags },
    );
    if (!run.ok) return json({ error: run.error, ...(run.feature ? { feature: run.feature } : {}) }, run.status);
    const { ok: _ok, ...answer } = run;
    return json(answer);
  }
  if (!isWorkerMember(body.member)) return json({ error: "unknown_member" }, 400);
  // Pause everyone, a member the shop's template left off, and a member the owner paused alone start nothing new. The
  // team's routines already skip a run then (routine-store.ts, `heldFor`), and the operator's own start keeps the same
  // rule, with the same reasons, so the Team page's "Starts nothing new" holds whoever starts the job. A team that cannot be read starts nothing either.
  const routines = await readRoutines(env, body.tenant);
  if (!routines) return json({ error: "unavailable" }, 503);
  const held = heldFor(routines.team, body.member);
  if (held) return json({ error: held }, 409);
  const run = await runWorker(env, { tenant: body.tenant, member: body.member, job, startedBy }, { flags });
  if (!run.ok) return json({ error: run.error, ...(run.feature ? { feature: run.feature } : {}) }, run.status);
  const { ok: _ok, ...answer } = run;
  return json(answer);
}
