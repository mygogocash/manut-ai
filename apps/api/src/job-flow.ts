/// The control plane's side of the worker adapter contract (docs/phase-0-spikes.md, section 3): how one of Buddy's
/// team members, running as a worker, is given one attempt at a task and does all of its work through the control
/// plane.
///
/// - `startAttempt` gives the worker its job: the tenant, the task, one attempt and its fencing token (TaskObject's
///   claim), the goal (the task's objective), what is left of the shop's model cap, and a deadline.
/// - `workerPort` is everything the worker may do, bound to that one attempt. It reports agent events into the task's
///   own event log; calls a model only through the gateway, metered against the shop's cap; stops before an external
///   write to ask for the exact action; reads how its request settled; asks for a one-time grant for an outpost to
///   type a site sign-in, or reports one broken, and queues browser steps for an outpost and reads how they went
///   (sign-in-vault.ts); asks to submit a write through a browser, and queues it once approved (browser-writes.ts); and
///   finishes. The port holds the environment and
///   the worker holds only the port, so a worker never holds a credential: the port has no method that returns one.
/// - `decideRequest` is a person's decision on a worker's request, through approval-core in the task object, and on
///   approval the broker's one dispatch with the vault's credentials (`dispatchApproved`).
/// - `endSilentAttempts` and `cancelAttempt` end attempts on the control plane's own account.
///
/// Every step keeps the guarantees the session routes keep: the kill switches and the owner's consent are read again
/// before work continues, a decision passes approval-core's rules once, and the begin gate dispatches at most once.
/// Each step is also written to the shop's audit log (audit-log.ts): best effort, after the step, because the step's
/// own record lives in the task object.

import type { ApprovalKind, ApprovalRecord, ApprovalRequest, DecideResult, Role, Standing } from "@manut/approval-core";
import { canCustomMemberWork } from "@manut/shop-jobs";
import { refuseMemberApproval } from "../../../packages/team-mail/src/service";
import { APPROVAL_LINK_TTL_MS } from "./approval-link";
import { appendAudit, type AuditActor, type AuditOutcome } from "./audit-log";
import { booksText } from "./books-detail";
import { draftSheet, prepareBooks, readyBooks } from "./books-sheet";
import { beginDispatchAction, finishDispatchAction, type FetchImpl } from "./broker-actions";
import {
  auditAsk,
  BROWSER_SUBMIT,
  prepareSubmit,
  queueSubmitStep,
  submitText,
  type SubmitWrite,
} from "./browser-writes";
import type { GoogleEnv } from "./google";
import { fenceKeep, keepMade, keptMade, type KeepFence } from "./made";
import type { MadeBody, MadeKind, MadeView } from "./made-store";
import { callModel, type ModelGatewayEnv } from "./model-gateway";
import { isCharacterMemberId, isModelMember, NO_MEMBER } from "./model-members";
import { pilotWrite, prepareReplyAsk } from "./pilot";
import { readRoutines } from "./routine-setup";
import { pauseHold } from "./routine-store";
import type { UsageState } from "./model-meter";
import { bangkokMonth, floorSatang, gatewaySettings, MILLISATANG_PER_SATANG } from "./model-price";
import { shownCap } from "./self-serve-cap";
import type { ChatRequest, ChatUsage, ModelProvider } from "./model-provider";
import {
  issueSignInGrant,
  queueBrowserStep,
  readBrowserStep,
  reportSignInBroken,
  signInsFor,
  type AttemptRef,
  type BrowserStepView,
  type NewBrowserStep,
  type SignInGrant,
  type WorkerSignIn,
} from "./sign-in-vault";
import {
  JOB_REQUEST_OPTIONS,
  type ActionProposalJSON,
  type AskWithdrawal,
  type AttemptJSON,
  type DraftJSON,
  type TaskDocJSON,
} from "./task-object";
import { credStub, tenantCall, type TenantDataEnv } from "./tenant-data";

/// The Google settings are read by Ton's append (books-sheet.ts); without them that one job answers
/// `google_not_configured` and every other job runs as before.
export type JobFlowEnv = TenantDataEnv & ModelGatewayEnv & GoogleEnv;

/// The kill switches the job flow reads (index.ts `featureFlags`), passed in as the pilot's routes get them.
export type JobFlags = () => Promise<{ officeCloud: boolean; officeExternalWrites: boolean }>;

export type JobOptions = {
  flags: JobFlags;
  /// The provider's fetch, for the broker's one dispatch. Tests hand in a stub; production uses the global fetch.
  fetchImpl?: FetchImpl;
  /// The model provider the gateway calls, for tests that read what a worker sent: still through the gateway, so the
  /// call is priced, held against the shop's cap and settled like any other. Production leaves it unset and the
  /// gateway takes the provider from the environment.
  provider?: ModelProvider;
};

/// What a worker is given: one attempt at one task.
export type Job = {
  tenant: string;
  taskId: string;
  attemptId: string;
  /// The member the attempt was started for (the attempt's executor), which a pause of that member alone holds.
  executorId: string;
  /// Optional custom workspace member id (`ch-...`, item 386b) running on this attempt so team pause and custom
  /// member deletion hold/cancel it without conflating built-in member availability.
  characterId?: string;
  /// Fences every later step: only the holder of this attempt can report, ask or finish in it.
  fence: string;
  /// The task's objective.
  goal: string;
  /// The most the attempt can spend on models, in satang: what is left of the shop's monthly cap when the attempt
  /// starts. The gateway holds every call against the shop's cap, so the attempt can never spend more, and may get
  /// less if other work for the shop spends first. There is no separate cap per attempt.
  capSatang: number;
  /// When the attempt stops being allowed to act, whatever it is doing.
  deadline: string;
};

/// A refusal before anything was done: the switches, consent, or an object that could not be read.
export type Refused = { ok: false; status: number; error: string; feature?: string };

/// What the port answers a worker. `ended` says the attempt no longer runs, so the worker should stop for good.
export type PortAnswer<T> = { ok: true; value: T } | { ok: false; error: string; ended?: true };

/// An external write a worker wants to make: what, where, and with what. Which connection carries it, under which
/// grant revision, and until when the owner may answer are the control plane's to set.
type ProposedAction = { operationType: string; targetResourceId: string; payload: Record<string, unknown> };

type AskAnswer = { requestId: string; kind: ApprovalKind; revision: number; expiresAt: string };

/// What asking to submit through a browser came to (browser-writes.ts): a request raised for the owner, naming the exact
/// write; or, while the site is in practice mode, a draft of the write and no request.
type SubmitAsked =
  | ({ outcome: "asked" } & AskAnswer)
  | { outcome: "draft_only"; kind: ApprovalKind; draft: DraftJSON };

/// What asking to append a month of the books to the owner's Google Sheet came to (books-sheet.ts): a request raised for
/// the owner, naming the sheet, the month and the exact rows; or, while the Google connection is in practice mode, a
/// draft of the append and no request.
type BooksAsked =
  | ({ outcome: "asked" } & AskAnswer)
  | { outcome: "draft_only"; kind: ApprovalKind; draft: DraftJSON };

/// What asking to send a chat-started LINE reply came to (item 383g): one approval-core `reply` request opened on the
/// job's task and bound to the customer's message; or, while the LINE connection is still in its 3-day practice mode,
/// `draft_only` with no approval request.
type ReplyAsked =
  | ({ outcome: "asked" } & AskAnswer)
  | { outcome: "draft_only"; kind: ApprovalKind };

/// A write that is another member's job is refused naming whose it is, so the worker can pass it on.
type NotMyJob = { ok: false; error: "not_my_job"; member: string };

/// What a worker wrote for the owner to read, as it hands it to `draft`. The task object keeps it with the attempt
/// that wrote it and the time (task-object.ts, `DraftJSON`).
export type NewDraft = Omit<DraftJSON, "attemptId" | "at">;

/// How a request a worker asked stands: approval-core's standing, which way it was decided once it was, and where
/// the action stands with the broker.
type RequestOutcome = {
  standing: Standing["state"];
  reason: string;
  approved?: boolean;
  action: ActionProposalJSON["state"];
  providerOperationId?: string;
};

export interface WorkerPort {
  readonly job: Job;
  report(events: readonly unknown[]): Promise<PortAnswer<{ stored: number }>>;
  heartbeat(): Promise<PortAnswer<{ leaseUntil: number }>>;
  callModel(request: ChatRequest): Promise<PortAnswer<{ text: string; stopReason: string; usage: ChatUsage;
    costSatang: number }>>;
  ask(action: ProposedAction): Promise<PortAnswer<AskAnswer>>;
  outcome(requestId: string): Promise<PortAnswer<RequestOutcome>>;
  draft(draft: NewDraft): Promise<PortAnswer<DraftJSON>>;
  /// Keeps a page or a sheet this attempt made in the workspace's Library (made.ts `keepMade`, made-store.ts), privately:
  /// nothing is published, shared or sent, which stays the artifact links' publish ask. The member is the task object's
  /// record of the attempt and the item is keyed by this attempt's id, so a second call from the same attempt answers the
  /// item the first kept (`again`), or `item: null` once the owner deleted it, and never keeps a second one; it does so even
  /// once the attempt has ended, since the store's read writes nothing. Refused `stopped_before_kept` with `ended` when the
  /// owner's Stop came first (made-store.ts, "The fence against Stop"), and `made_unknown` when the store's answer was lost
  /// and a read after it was lost too.
  keepMade(made: { kind: MadeKind; name: string; body: MadeBody }):
    Promise<PortAnswer<{ item: MadeView | null; again: boolean }>>;
  waitForOwner(): Promise<PortAnswer<{ outcome: "awaiting_owner" }>>;
  finish(
    outcome: "done" | "failed",
    reason?: string,
    events?: readonly unknown[],
  ): Promise<PortAnswer<{ outcome: "done" | "failed" }>>;
  /// Browser control (docs/browser-control.md): a one-time grant for the outpost named to type one of the shop's site
  /// sign-ins in this attempt's browser step. It names the grant and never holds an account or a password.
  signIn(signInId: string, outpostId: string): Promise<PortAnswer<SignInGrant>>;
  /// The shop's site sign-ins this attempt's member is named on, oldest first, each by its id, its site's name, its
  /// origins and whether it works, so the worker can choose one to ask `signIn` for. Never an account or a password.
  signIns(): Promise<PortAnswer<{ signIns: WorkerSignIn[] }>>;
  /// The site refused a sign-in's saved password: nobody uses it until the owner types a new one.
  signInBroken(signInId: string): Promise<PortAnswer<{ signInId: string; state: "broken" }>>;
  /// A browser step for one of the shop's online outposts to run in this attempt: open a page, read it, or sign in with
  /// a grant from `signIn`. Reading only; a step that would submit anything is refused. The step goes only to origins
  /// of a working sign-in this attempt's member is named on, and lives two minutes at most.
  browserStep(step: NewBrowserStep): Promise<PortAnswer<BrowserStepView>>;
  /// How one of this attempt's browser steps stands; once it is done, what a read read. An outcome is here once it is
  /// in the attempt's events.
  browserStepOutcome(stepId: string): Promise<PortAnswer<BrowserStepView>>;
  /// Asks to submit a write through a browser (browser-writes.ts): member-grants' `decide` first, then one approval-core
  /// request naming the site, the page and every value, of the kind the action has in the control plane's table. Once
  /// the request is approved, `browserStep` with `kind: "submit"` and the request queues the write for an outpost.
  askSubmit(write: SubmitWrite): Promise<PortAnswer<SubmitAsked> | NotMyJob>;
  /// Asks to append one month of the shop's books to the owner's Google Sheet (books-sheet.ts): member-grants' `decide`
  /// first, then the month's exact rows from the shop's payments, the sheet (made on first use), and one owner-only
  /// approval-core request naming the sheet, the month, the rows and their totals. The worker names only the month: the
  /// rows are the shop's own, read by the control plane. Once approved, the decision sends it, once.
  askBooks(month: string): Promise<PortAnswer<BooksAsked> | NotMyJob>;
  /// Asks to send one drafted LINE reply for a customer's stored message (item 383g): re-checks switches, consent,
  /// shop, message, live LINE connection metadata, member-grants `decide`, and no prior open reply; opens one
  /// approval-core `reply` request on this task and binds it to the message so approving sends that exact text once.
  askReply(reply: { messageId: string; text: string }): Promise<PortAnswer<ReplyAsked> | NotMyJob>;
}

/// The provider each operation a worker may ask for writes to. The connection that carries it is the shop's live
/// connection to that provider whose grant covers the target. The task object sets the approval kind of each
/// operation (`REQUEST_KINDS` in task-object.ts), and LINE replies stay on the pilot's own flow.
const PROVIDER_OF: Readonly<Record<string, string>> = { "linear.issue.create": "linear" };

/// The task object's answers that mean the attempt no longer runs.
const ENDED: ReadonlySet<string> = new Set(["stale_attempt", "fence_mismatch", "lease_expired", "task_settled"]);

const enc = encodeURIComponent;

function taskCall(
  env: Pick<TenantDataEnv, "TASK">,
  tenant: string,
  taskId: string,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; control?: boolean } = {},
): Promise<Response> {
  const headers = new Headers({ "x-tenant": tenant });
  if (init.body !== undefined) headers.set("content-type", "application/json");
  if (init.control) headers.set("x-control", "1");
  return env.TASK.get(env.TASK.idFromName(taskId)).fetch(new Request(`https://task${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  }));
}

async function errorOf(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : fallback;
}

/// A refusal from the task object, as the port tells it to the worker.
async function portRefusal(response: Response): Promise<{ ok: false; error: string; ended?: true }> {
  const error = await errorOf(response, "unavailable");
  return ENDED.has(error) ? { ok: false, error, ended: true } : { ok: false, error };
}

async function consented(env: Pick<TenantDataEnv, "TENANT">, tenant: string): Promise<boolean> {
  const response = await tenantCall(env, tenant, `/consent?tenant=${enc(tenant)}`).catch(() => null);
  if (!response?.ok) return false;
  const record = (await response.json().catch(() => null)) as { cloudWork?: unknown } | null;
  return record?.cloudWork === true;
}

/// Whether work for the shop may go on now: the switches and the owner's consent, read again at every step as the
/// session routes read them (index.ts, `consentGate`). Withdrawing consent stops new and continuing work; a worker
/// refused here stops reporting, and its lease lapses. `writes` adds the external-writes switch. Exported for the
/// workers' runner (workers.ts), which reads it before it creates anything for a job.
export async function workGate(env: Pick<TenantDataEnv, "TENANT">, tenant: string, flags: JobFlags, writes: boolean):
  Promise<Refused | null> {
  const current = await flags();
  if (!current.officeCloud) return { ok: false, status: 403, error: "feature_disabled", feature: "officeCloud" };
  if (writes && !current.officeExternalWrites) {
    return { ok: false, status: 403, error: "feature_disabled", feature: "officeExternalWrites" };
  }
  if (!(await consented(env, tenant))) return { ok: false, status: 403, error: "consent_required" };
  return null;
}

/// The team hold that stops `member` (routine-store.ts `pauseHold`): Pause everyone (`team_paused`), a removed member
/// (`member_off`, item 359b), the owner's pause of that member alone (`member_paused`), or null. Undefined when the
/// shop's routines cannot be read, which starts and continues nothing, as a team the operator's start cannot read starts
/// nothing (workers.ts).
async function teamHold(
  env: Pick<TenantDataEnv, "TENANT">,
  tenant: string,
  member: string,
  characterId?: string,
): Promise<"team_paused" | "member_off" | "member_paused" | null | undefined> {
  const routines = await readRoutines(env, tenant);
  if (!routines) return undefined;
  if (characterId !== undefined) {
    if (routines.team.paused) return "team_paused";
    if (routines.team.characters !== undefined && !Array.isArray(routines.team.characters)) return undefined;
    const found = (routines.team.characters ?? []).find((c) => c.id === characterId);
    return found && canCustomMemberWork(found) ? null : "member_off";
  }
  return pauseHold(routines.team, member);
}

/// What a missing team read, a paused team, or a removed member means for one step of a running attempt (items 239 and
/// 359b): the step goes on (null), or the worker is told to stop.
///
/// While the team is paused, the attempt's member was removed (`member_off`), or the member is paused alone
/// (`member_paused`), the step is the attempt's next safe point: the control plane ends the attempt as cancelled with
/// that reason, and the worker learns it has ended, so it drafts, asks and calls nothing more. A model call already on
/// its way finishes and is billed; what the worker does with it next is refused.
/// The exceptions are an attempt with a request still waiting for the owner, and one whose request the owner approved
/// and whose action has not begun yet. Ending the first would supersede its request (`attempt_ended`), whereas a pause
/// must never cancel or answer an ask and a removal withdraws pending asks with `member_removed` (item 373); ending the
/// second would strand a write the owner already approved, since a browser write begins only while its attempt holds
/// the task. So the task object refuses the end in the same transaction (`unlessWaiting`: `waiting_for_owner`,
/// `approved_not_begun`), and the attempt is held rather than ended. A held attempt may only read (`read`: its
/// heartbeat, how its request stands, its sign-ins and its steps) and carry out what the owner already approved
/// (`carry`: the write step that names an approved request, which the one-use begin gate sends once). Every other step
/// (`act`: a model call, a new ask, a draft, a report, a read step on a site) is refused with the hold's reason without
/// ending it, so a held job spends nothing and asks nothing more. Once the request settles or is withdrawn by removal,
/// the attempt's next step is its safe point. Resuming or re-adding starts nothing: a stopped attempt stays ended, and
/// nothing was queued.
type PauseStep = "read" | "act" | "carry";
const HELD = new Set(["waiting_for_owner", "approved_not_begun"]);
async function pausedStop(env: JobFlowEnv, job: Job, step: PauseStep):
  Promise<{ ok: false; error: string; ended?: true } | null> {
  const held = await teamHold(env, job.tenant, job.executorId, job.characterId);
  if (held === undefined) return { ok: false, error: "team_unavailable" };
  if (!held) return null;
  const ended = await endAndRecord(env, job.tenant, job.taskId, job.attemptId,
    { outcome: "cancelled", reason: held, unlessWaiting: true }, { kind: "system" });
  if (ended.ok) return { ok: false, error: held, ended: true };
  const error = await errorOf(ended.response, "unavailable");
  if (HELD.has(error)) return step === "act" ? { ok: false, error: held } : null;
  return ENDED.has(error) ? { ok: false, error, ended: true } : { ok: false, error };
}

/// What is left of the shop's model cap this Bangkok month, rounded down and never below nothing, the way the
/// operator's usage page rounds it (model-gateway.ts). Null when the meter or its settings cannot be read.
async function remainingSatang(env: JobFlowEnv, tenant: string, nowMs: number): Promise<number | null> {
  const settings = gatewaySettings(env);
  if (!settings.ok) return null;
  const response = await tenantCall(env, tenant, `/model/usage?tenant=${enc(tenant)}&month=${bangkokMonth(nowMs)}`)
    .catch(() => null);
  if (!response?.ok) return null;
  const state = await response.json<UsageState>();
  // The same cap the reserve holds the team to and `GET /v1/budget` shows (self-serve-cap.ts).
  const cap = shownCap(env, settings.settings.defaultCapSatang, state);
  const held = state.holds.reduce((sum, hold) => sum + hold.worstMillisatang, 0);
  const left = cap.capSatang * MILLISATANG_PER_SATANG - state.totals.spentMillisatang - held;
  return left > 0 ? floorSatang(left) : 0;
}

/// Gives a worker one attempt at a task. Refused while the switches or consent forbid work; nothing is claimed
/// unless the task and the meter can both be read, so no attempt starts that could not be told its cap. The log names
/// `startedBy` as the one who started it: an operator through the console, or Manut AI's system (the default).
export async function startAttempt(
  env: JobFlowEnv,
  input: { tenant: string; taskId: string; executorId: string; characterId?: string; maxActiveSeconds?: number; startedBy?: AuditActor;
    /// The owner's Try this step again (item 237o2): the claim is made only while `attemptId` is still the task's newest and
    /// taken by `press`, which the task object checks in the claim itself, and refuses `moved` otherwise.
    after?: { attemptId: string; press: string } },
  options: JobOptions,
): Promise<{ ok: true; job: Job } | Refused> {
  const { tenant, taskId } = input;
  const refused = await workGate(env, tenant, options.flags, false);
  if (refused) return refused;
  // Pause everyone starts nothing (item 239): not a routine's run, not the operator's, and not the next member a job is
  // passed on to, so a pass-on is a safe point where the job stops. Nothing is queued to start on resume either: a job a
  // pause stopped stays stopped, and one waiting for the owner waits on its own request, as it would without a pause.
  const team = await teamHold(env, tenant, input.executorId, input.characterId);
  if (team === undefined) return { ok: false, status: 503, error: "team_unavailable" };
  if (team) return { ok: false, status: 409, error: team };
  const read = await taskCall(env, tenant, taskId, "/");
  if (read.status === 404) return { ok: false, status: 404, error: "not_found" };
  if (!read.ok) return { ok: false, status: 503, error: "task_unavailable" };
  const doc = await read.json<TaskDocJSON>();
  const capSatang = await remainingSatang(env, tenant, Date.now());
  if (capSatang === null) return { ok: false, status: 503, error: "meter_unavailable" };
  const claimed = await taskCall(env, tenant, taskId, "/attempts", { method: "POST", body: {
    executorId: input.executorId,
    ...(input.characterId !== undefined ? { characterId: input.characterId } : {}),
    inputRevision: `rev:${doc.rev}`,
    ...(input.maxActiveSeconds !== undefined ? { maxActiveSeconds: input.maxActiveSeconds } : {}),
    ...(input.after ? { after: input.after.attemptId, press: input.after.press } : {}),
  } });
  if (!claimed.ok) return { ok: false, status: claimed.status, error: await errorOf(claimed, "attempt_unavailable") };
  const attempt = await claimed.json<AttemptJSON>();
  await appendAudit(env, tenant, { actor: input.startedBy ?? { kind: "system" }, action: "attempt.started",
    subject: { taskId, attemptId: attempt.id }, outcome: "ok" });
  return { ok: true, job: {
    tenant,
    taskId,
    attemptId: attempt.id,
    executorId: input.executorId,
    ...(input.characterId !== undefined ? { characterId: input.characterId } : {}),
    fence: String(attempt.fence),
    goal: doc.objective,
    capSatang,
    deadline: new Date(attempt.deadline * 1000).toISOString(),
  } };
}

/// Writes an attempt's end to the shop's log, and each request it left waiting, which its end superseded.
async function recordEnded(
  env: JobFlowEnv,
  tenant: string,
  taskId: string,
  ended: { attempt: AttemptJSON; superseded: string[] },
  actor: AuditActor,
): Promise<void> {
  const { attempt } = ended;
  const outcome: AuditOutcome = attempt.outcome ?? "failed";
  await appendAudit(env, tenant, { actor, action: "attempt.ended", subject: { taskId, attemptId: attempt.id }, outcome,
    ...(attempt.reason ? { reason: attempt.reason } : {}) });
  for (const requestId of ended.superseded) {
    await appendAudit(env, tenant, { actor: { kind: "system" }, action: "approval.superseded",
      subject: { taskId, attemptId: attempt.id, requestId, actionId: requestId }, outcome: "superseded",
      reason: "attempt_ended" });
  }
}

type Ended = { ok: true; attempt: AttemptJSON; superseded: string[] } | { ok: false; response: Response };

/// Ends an attempt through the task object and records it. With the fence, only while that worker still holds it.
async function endAndRecord(
  env: JobFlowEnv,
  tenant: string,
  taskId: string,
  attemptId: string,
  end: {
    fence?: string;
    outcome: "done" | "failed" | "cancelled" | "awaiting_owner";
    reason?: string;
    unlessWaiting?: true;
    events?: readonly unknown[];
  },
  actor: AuditActor,
): Promise<Ended> {
  const response = await taskCall(env, tenant, taskId, `/attempts/${enc(attemptId)}/end`, { method: "POST", body: end,
    control: true });
  if (!response.ok) return { ok: false, response };
  const ended = await response.json<{ attempt: AttemptJSON; superseded: string[] }>();
  await recordEnded(env, tenant, taskId, ended, actor);
  return { ok: true, ...ended };
}

async function readAction(env: JobFlowEnv, tenant: string, taskId: string, actionId: string):
  Promise<ActionProposalJSON | null> {
  // The task object's read settles a send orphaned for more than five minutes as unknown, never by sending again.
  const response = await taskCall(env, tenant, taskId, `/actions/${enc(actionId)}`).catch(() => null);
  if (!response?.ok) return null;
  return await response.json<ActionProposalJSON>();
}

type StoredRequest = { record: ApprovalRecord; standing: Standing; action: ActionProposalJSON };

/// The live grant for a worker's write: the shop's connection to `provider` that allows actions and whose granted
/// resources include `target`. The vault lists only connections not revoked, with their grant and never a secret.
/// Undefined when the vault cannot be read.
async function liveGrant(env: JobFlowEnv, tenant: string, provider: string, target: string):
  Promise<{ id: string; accountId: string; grantRevision: number } | null | undefined> {
  const response = await credStub(env, tenant).fetch(new Request(`https://cred/connections?tenant=${enc(tenant)}`,
    { headers: { "x-tenant": tenant } })).catch(() => null);
  if (!response?.ok) return undefined;
  const { connections } = await response.json<{ connections?: Record<string, unknown>[] }>();
  for (const connection of connections ?? []) {
    const { id, accountId, grantRevision, resourceIds } = connection;
    // A connection the provider refused (google-vault.ts, `brokenAt`) carries nothing until the owner connects again.
    if (connection.brokenAt !== undefined) continue;
    if (connection.provider === provider && connection.allowsActions === true && typeof id === "string" &&
        typeof accountId === "string" && typeof grantRevision === "number" && Number.isInteger(grantRevision) &&
        Array.isArray(resourceIds) && resourceIds.includes(target)) {
      return { id, accountId, grantRevision };
    }
  }
  return null;
}

/// Everything a worker may do, bound to the attempt it was given. See the module note.
export function workerPort(env: JobFlowEnv, job: Job, options: JobOptions): WorkerPort {
  const attemptPath = `/attempts/${enc(job.attemptId)}`;
  const worker: AuditActor = { kind: "worker", attemptId: job.attemptId };

  /// The switches and consent, then Pause everyone (`pausedStop`). Every step but `finish` and `waitForOwner` passes it:
  /// those two end the attempt themselves, which a pause would only do the same way. `step` says what a held attempt
  /// may still do (`pausedStop`); a step that acts is the default, so a new step is refused while held unless it says
  /// otherwise.
  const gate = async (writes = false, step: PauseStep = "act"):
    Promise<{ ok: false; error: string; ended?: true } | null> => {
    const refused = await workGate(env, job.tenant, options.flags, writes);
    if (refused) return { ok: false, error: refused.error };
    return pausedStop(env, job, step);
  };

  /// The attempt's heartbeat: the task object checks the fence, the lease, the deadline and the task, and extends
  /// the lease. Every step that is not a report starts with it, so a worker whose attempt ended learns so first. It
  /// answers the attempt as the task object holds it, whose executor is the member the control plane started it for.
  const beat = async (): Promise<PortAnswer<AttemptJSON>> => {
    const response = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/heartbeat`, { method: "POST",
      body: { fence: job.fence } });
    if (!response.ok) return portRefusal(response);
    return { ok: true, value: await response.json<AttemptJSON>() };
  };
  const heartbeat = async (): Promise<PortAnswer<{ leaseUntil: number }>> => {
    const live = await beat();
    return live.ok ? { ok: true, value: { leaseUntil: live.value.leaseUntil } } : live;
  };
  /// Where a browser control step happens (a grant, a broken sign-in, a browser step), after the switches, consent and
  /// the heartbeat: the member comes from the task object's record of the attempt, never from the worker's word.
  /// `writes` adds the external-writes switch, for asking to submit and for queuing a write step.
  const browserControlAt = async (writes = false, step: PauseStep = "act"): Promise<PortAnswer<AttemptRef>> => {
    const refused = await gate(writes, step);
    if (refused) return refused;
    const live = await beat();
    if (!live.ok) return live;
    // Bind control-plane browser, vault, and Google Sheets gates to the task object's authoritative custom member
    // identity (`characterId`) whenever set, so a custom member never inherits built-in `nam`/`pim`/`ton` privileges.
    return { ok: true, value: { tenant: job.tenant, taskId: job.taskId, attemptId: job.attemptId,
      member: live.value.characterId ?? live.value.executorId } };
  };

  return {
    job,

    async report(events) {
      const refused = await gate();
      if (refused) return refused;
      const response = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/events`, { method: "POST",
        body: { fence: job.fence, events } });
      if (!response.ok) return portRefusal(response);
      return { ok: true, value: { stored: (await response.json<{ stored: number }>()).stored } };
    },

    async heartbeat() {
      return (await gate(false, "read")) ?? heartbeat();
    },

    /// One model call through the gateway, held against the shop's cap. A refusal at the cap ends the attempt with
    /// the reason `budget`: the control plane ends it, not the worker, so a worker that ignores the refusal still
    /// cannot go on.
    async callModel(request) {
      const refused = await gate();
      if (refused) return refused;
      // Read the member from the task object's authoritative attempt record (matching `browserControlAt`).
      // Custom workspace members bill under their own `characterId` (never the built-in delegate `executorId`);
      // known roster executors bill under `executorId`; a non-team test executor (such as the Phase 2 stand-in
      // worker) bills as `no_member`. A malformed `characterId` fails closed without billing a built-in delegate.
      const live = await beat();
      if (!live.ok) return live;
      if (live.value.characterId !== undefined && !isCharacterMemberId(live.value.characterId)) {
        return { ok: false, error: "invalid_member" };
      }
      const rawMember = live.value.characterId ?? live.value.executorId;
      const member = isModelMember(rawMember) ? rawMember : NO_MEMBER;
      const result = await callModel(env, job.tenant, "team_work", member, request, options.provider ? { provider: options.provider } : {});
      if (result.ok) {
        return { ok: true, value: { text: result.text, stopReason: result.stopReason, usage: result.usage,
          costSatang: result.costSatang } };
      }
      if (result.status === 402) {
        await endAndRecord(env, job.tenant, job.taskId, job.attemptId, { fence: job.fence, outcome: "failed",
          reason: "budget" }, { kind: "system" });
        return { ok: false, error: "budget_exceeded", ended: true };
      }
      return { ok: false, error: result.error };
    },

    /// Stops before an external write and proposes it. The control plane picks the connection whose live grant
    /// covers the target and stamps its grant revision, so the worker names only what to do; the task object then
    /// stores the exact action and opens its approval request, stamped with this attempt, in one step.
    async ask(proposed) {
      const refused = await gate(true);
      if (refused) return refused;
      const live = await beat();
      if (!live.ok) return live;
      if (live.value.characterId !== undefined) return { ok: false, error: "member_not_allowed" };
      const provider = PROVIDER_OF[proposed.operationType];
      if (!provider) return { ok: false, error: "unsupported_operation" };
      const grant = await liveGrant(env, job.tenant, provider, proposed.targetResourceId);
      if (grant === undefined) return { ok: false, error: "vault_unavailable" };
      if (grant === null) return { ok: false, error: "no_grant" };
      const response = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/ask`, { method: "POST", body: {
        fence: job.fence,
        action: {
          connectionId: grant.id,
          providerAccountId: grant.accountId,
          operationType: proposed.operationType,
          targetResourceId: proposed.targetResourceId,
          resourceScope: [proposed.targetResourceId],
          payload: proposed.payload,
          grantRevision: grant.grantRevision,
          expiresAt: new Date(Date.now() + APPROVAL_LINK_TTL_MS).toISOString(),
        },
      } });
      if (!response.ok) return portRefusal(response);
      const { request } = await response.json<{ request: ApprovalRequest }>();
      await appendAudit(env, job.tenant, { actor: worker, action: "approval.requested",
        subject: { taskId: job.taskId, attemptId: job.attemptId, requestId: request.id, actionId: request.id },
        outcome: "ok" });
      return { ok: true, value: { requestId: request.id, kind: request.kind, revision: request.revision,
        expiresAt: new Date(request.expiresAt ?? 0).toISOString() } };
    },

    /// How the worker's request settled. An approval whose send never began (the dispatching process stopped after
    /// the decision was recorded) would otherwise wait for ever, so this read starts the send the person approved,
    /// as a read of the pilot's link does; the begin gate is one-use, so however many reads arrive, it sends once.
    /// While the team is paused this is a read: it goes on while the attempt is held, which an approved action not yet
    /// begun holds it (`pausedStop`), so the send the owner approved still begins here once, and the next step stops.
    async outcome(requestId) {
      const refused = await gate(false, "read");
      if (refused) return refused;
      const live = await heartbeat();
      if (!live.ok) return live;
      const read = await taskCall(env, job.tenant, job.taskId, `/requests/${enc(requestId)}`);
      if (!read.ok) return portRefusal(read);
      const stored = await read.json<StoredRequest>();
      if (stored.action.state === "approved") await dispatchApproved(env, job.tenant, job.taskId, requestId, options);
      const action = (await readAction(env, job.tenant, job.taskId, requestId)) ?? stored.action;
      return { ok: true, value: outcomeOf(stored, action) };
    },

    /// Keeps what the worker wrote on the task for the owner to read, one draft per attempt. A draft sends nothing and
    /// asks nothing: anything that would leave the app still needs `ask` and the owner's decision.
    async draft(draft) {
      const refused = await gate();
      if (refused) return refused;
      const response = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/draft`, { method: "POST",
        body: { fence: job.fence, draft } });
      if (!response.ok) return portRefusal(response);
      return { ok: true, value: await response.json<DraftJSON>() };
    },

    /// The heartbeat is not what keeps an ended attempt from keeping: the owner's Stop can end it after the heartbeat and
    /// before the store writes. The store is (made-store.ts, "The fence against Stop"): Stop fences the attempt there before
    /// it ends it, so either the keep landed first and stands, or it is refused `stopped_before_kept` with `ended`.
    async keepMade(made) {
      const refused = await gate();
      if (refused) return refused;
      // The heartbeat checks the attempt still holds its fence, and names the member from the task object's record.
      const live = await beat();
      if (!live.ok) {
        // A second delivery of a keep whose attempt has ended since (Stop after the first landed, or the answer was lost)
        // answers what the first did, and never keeps anything: the store's read writes nothing.
        if (!live.ended) return live;
        const first = await keptMade(env, job.tenant, job.attemptId);
        if (first.ok) return { ok: true, value: { item: first.item, again: first.again } };
        return first.error === "stopped_before_kept" ? { ok: false, error: first.error, ended: true } : live;
      }
      const kept = await keepMade(env, job.tenant, { member: live.value.executorId, taskId: job.taskId,
        attemptId: job.attemptId, ...made });
      if (kept.ok) return { ok: true, value: { item: kept.item, again: kept.again } };
      if (kept.error === "stopped_before_kept") return { ok: false, error: kept.error, ended: true };
      if (kept.error !== "made_unknown") return { ok: false, error: kept.error };
      // The answer was lost, so the keep may have landed: read before anything else, and say unknown if that is lost too.
      const read = await keptMade(env, job.tenant, job.attemptId);
      if (read.ok) return { ok: true, value: { item: read.item, again: read.again } };
      if (read.error === "stopped_before_kept") return { ok: false, error: read.error, ended: true };
      // `not_kept` here is not proof: the lost request may still be on its way to the store, so it stays unknown.
      return { ok: false, error: "made_unknown" };
    },

    /// Stops the worker until the owner answers what it asked. The attempt ends as `awaiting_owner`, so neither its
    /// lease nor its 20-minute deadline can cut the question off: the request stays open until its own expiry, and
    /// an owner who answers in an hour or a day is still heard. The worker can do nothing more in this attempt; the
    /// control plane gives it a new one to read the outcome and carry on. Refused (`nothing_waiting`) while nothing the
    /// attempt asked waits for a decision.
    async waitForOwner() {
      const ended = await endAndRecord(env, job.tenant, job.taskId, job.attemptId,
        { fence: job.fence, outcome: "awaiting_owner" }, worker);
      if (!ended.ok) return portRefusal(ended.response);
      return { ok: true, value: { outcome: "awaiting_owner" } };
    },

    async finish(outcome, reason, events) {
      const ended = await endAndRecord(env, job.tenant, job.taskId, job.attemptId, {
        fence: job.fence,
        outcome,
        ...(reason !== undefined ? { reason } : {}),
        ...(events !== undefined && events.length > 0 ? { events } : {}),
      }, worker);
      if (!ended.ok) return portRefusal(ended.response);
      return { ok: true, value: { outcome } };
    },

    /// The vault issues the grant (sign-in-vault.ts) if the member is named on a working sign-in and the outpost is
    /// online; only that outpost can redeem it, once, within a minute, with its own credential.
    async signIn(signInId, outpostId) {
      const at = await browserControlAt();
      return at.ok ? issueSignInGrant(env, at.value, signInId, outpostId) : at;
    },

    /// The vault's live sign-ins, only those naming this attempt's member, and only what a worker needs of each.
    async signIns() {
      const at = await browserControlAt(false, "read");
      return at.ok ? signInsFor(env, at.value) : at;
    },

    async signInBroken(signInId) {
      const at = await browserControlAt();
      return at.ok ? reportSignInBroken(env, at.value, signInId) : at;
    },

    /// The vault queues the step (sign-in-vault.ts) for the outpost named, bound to this attempt and its member. Only
    /// that outpost is handed it, once; what it did comes back into this attempt's events through the control plane.
    /// A write step (`kind: "submit"`) needs the external-writes switch as well, and is queued from the approved request
    /// it names (browser-writes.ts); any other kind reads, and is queued as the worker asked. While the team is paused a
    /// write step carries out what the owner already approved, so it goes on while the attempt is held
    /// (`pausedStop`); a read step on a site acts, and is refused.
    async browserStep(step) {
      const writes = (step as { kind?: unknown } | null)?.kind === "submit";
      const at = await browserControlAt(writes, writes ? "carry" : "act");
      if (!at.ok) return at;
      return writes ? queueSubmitStep(env, at.value, step) : queueBrowserStep(env, at.value, step);
    },

    async browserStepOutcome(stepId) {
      const at = await browserControlAt(false, "read");
      return at.ok ? readBrowserStep(env, at.value, stepId) : at;
    },

    /// After the switches (with `officeExternalWrites`), consent and the heartbeat, which gives the member from the task
    /// object's record: the write's shape, member-grants' `decide` and the sign-in's own rules (browser-writes.ts,
    /// `prepareSubmit`). In practice mode the write is kept as the attempt's draft, for the owner to read, and no
    /// request is raised. Otherwise the task object stores the exact write and opens its request in one step. Every
    /// answer from here is written to the audit log, with ids only.
    async askSubmit(write) {
      const at = await browserControlAt(true);
      if (!at.ok) return at;
      const prepared = await prepareSubmit(env, at.value, write, Date.now());
      if (!prepared.ok) {
        await auditAsk(env, at.value, write, { refused: prepared.error });
        return prepared.error === "not_my_job" && prepared.member !== undefined
          ? { ok: false, error: "not_my_job", member: prepared.member } : { ok: false, error: prepared.error };
      }
      if (prepared.answer === "draft_only") {
        const drafted = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/draft`, { method: "POST", body: {
          fence: job.fence,
          draft: { member: at.value.member, job: prepared.write.action, text: submitText(prepared.write, prepared.site),
            about: { signInId: prepared.write.signInId }, send: { answer: "draft_only", kind: prepared.kind } },
        } });
        if (!drafted.ok) {
          const refusal = await portRefusal(drafted);
          await auditAsk(env, at.value, write, { refused: refusal.error });
          return refusal;
        }
        await auditAsk(env, at.value, write, { skipped: "draft_only" });
        return { ok: true, value: { outcome: "draft_only", kind: prepared.kind,
          draft: await drafted.json<DraftJSON>() } };
      }
      const response = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/ask-submit`, { method: "POST", body: {
        fence: job.fence,
        write: prepared.write,
        site: prepared.site,
        expiresAt: new Date(Date.now() + APPROVAL_LINK_TTL_MS).toISOString(),
      } });
      if (!response.ok) {
        const refusal = await portRefusal(response);
        await auditAsk(env, at.value, write, { refused: refusal.error });
        return refusal;
      }
      const { request } = await response.json<{ request: ApprovalRequest }>();
      await auditAsk(env, at.value, write, { requestId: request.id });
      return { ok: true, value: { outcome: "asked", requestId: request.id, kind: request.kind,
        revision: request.revision, expiresAt: new Date(request.expiresAt ?? 0).toISOString() } };
    },

    /// After the switches (with `officeExternalWrites`), consent and the heartbeat, which gives the member from the task
    /// object's record: Google configured, `decide`, the month and its books (books-sheet.ts, `prepareBooks`). In
    /// practice mode the append is kept as the attempt's draft, for the owner to read, and nothing reaches Google.
    /// Otherwise a fresh access token, the sheet (made on first use), and the task object stores the exact rows and opens
    /// the owner-only request in one step. Every answer from here is written to the audit log, with ids only.
    async askBooks(month) {
      const at = await browserControlAt(true);
      if (!at.ok) return at;
      const attempt = at.value;
      const audit = async (result: { requestId: string } | { skipped: "draft_only" } | { refused: string }) => {
        const subject = { taskId: job.taskId, attemptId: job.attemptId };
        await appendAudit(env, job.tenant, { actor: worker, action: "approval.requested",
          ...("requestId" in result ? { subject: { ...subject, requestId: result.requestId, actionId: result.requestId },
            outcome: "ok" as const }
            : "skipped" in result ? { subject, outcome: "skipped" as const, reason: result.skipped }
              : { subject, outcome: "refused" as const, reason: result.refused }) });
      };
      const prepared = await prepareBooks(env, attempt, month, Date.now());
      if (!prepared.ok) {
        await audit({ refused: prepared.error });
        return prepared.error === "not_my_job" && prepared.member !== undefined
          ? { ok: false, error: "not_my_job", member: prepared.member } : { ok: false, error: prepared.error };
      }
      if (prepared.answer === "draft_only") {
        const drafted = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/draft`, { method: "POST", body: {
          fence: job.fence,
          draft: { member: attempt.member, job: "books_sheet",
            text: booksText({ ...prepared.books, sheet: draftSheet(prepared) }),
            about: { month: prepared.books.month }, send: { answer: "draft_only", kind: prepared.kind } },
        } });
        if (!drafted.ok) {
          const refusal = await portRefusal(drafted);
          await audit({ refused: refusal.error });
          return refusal;
        }
        await audit({ skipped: "draft_only" });
        return { ok: true, value: { outcome: "draft_only", kind: prepared.kind,
          draft: await drafted.json<DraftJSON>() } };
      }
      const ready = await readyBooks(env, job.tenant, prepared, options.fetchImpl ?? fetch);
      if (!ready.ok) {
        await audit({ refused: ready.error });
        return { ok: false, error: ready.error };
      }
      const response = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/ask-books`, { method: "POST", body: {
        fence: job.fence,
        books: ready.ask.books,
        connection: ready.ask.connection,
        expiresAt: new Date(Date.now() + APPROVAL_LINK_TTL_MS).toISOString(),
      } });
      if (!response.ok) {
        const refusal = await portRefusal(response);
        await audit({ refused: refusal.error });
        return refusal;
      }
      const { request } = await response.json<{ request: ApprovalRequest }>();
      await audit({ requestId: request.id });
      return { ok: true, value: { outcome: "asked", requestId: request.id, kind: request.kind,
        revision: request.revision, expiresAt: new Date(request.expiresAt ?? 0).toISOString() } };
    },

    /// Opens one approval-core `reply` request in Needs you for a chat-started LINE reply (item 383g). Every check runs
    /// fail-closed against live storage via `prepareReplyAsk` (pilot.ts): switches (`officeCloud` +
    /// `officeExternalWrites`), consent, pause hold, attempt heartbeat, shop, message, matching live LINE connection,
    /// live member powers + custom member allowlist, `decide("reply_customers")`, and `isPriorReplyOpen`. Opens the
    /// proposal + request on `TaskObject` atomically, then binds it in `TenantObject /pilot/replies` with
    /// `expectedReplyActionId` CAS so two open replies can never target one message.
    async askReply(reply) {
      const at = await browserControlAt(true);
      if (!at.ok) return at;
      const attempt = at.value;
      const audit = async (result: { requestId: string } | { skipped: "draft_only" } | { refused: string }) => {
        const subject = { taskId: job.taskId, attemptId: job.attemptId };
        await appendAudit(env, job.tenant, { actor: worker, action: "approval.requested",
          ...("requestId" in result ? { subject: { ...subject, requestId: result.requestId, actionId: result.requestId },
            outcome: "ok" as const }
            : "skipped" in result ? { subject, outcome: "skipped" as const, reason: result.skipped }
              : { subject, outcome: "refused" as const, reason: result.refused }) });
      };
      const prepared = await prepareReplyAsk(env, attempt, reply, Date.now());
      if (!prepared.ok) {
        await audit({ refused: prepared.error });
        return prepared.error === "not_my_job" && prepared.member !== undefined
          ? { ok: false, error: "not_my_job", member: prepared.member } : { ok: false, error: prepared.error };
      }
      if (prepared.answer === "draft_only") {
        await audit({ skipped: "draft_only" });
        return { ok: true, value: { outcome: "draft_only", kind: prepared.kind } };
      }
      const expiresAt = new Date(Date.now() + APPROVAL_LINK_TTL_MS).toISOString();
      const response = await taskCall(env, job.tenant, job.taskId, `${attemptPath}/ask-reply`, {
        method: "POST",
        body: {
          fence: job.fence,
          action: {
            ...prepared.action,
            expiresAt,
          },
        },
      });
      if (!response.ok) {
        const refusal = await portRefusal(response);
        await audit({ refused: refusal.error });
        return refusal;
      }
      const { action, request } = await response.json<{ action: ActionProposalJSON; request: ApprovalRequest }>();
      const bound = await pilotWrite(env, job.tenant, "/pilot/replies", {
        taskId: job.taskId,
        actionId: action.id,
        messageId: prepared.messageId,
        proposedAt: action.proposedAt,
        expiresAt: action.expiresAt,
        expectedReplyActionId: prepared.priorReplyActionId,
        actor: worker,
      }).catch(() => null);
      if (!bound?.ok) {
        const error = bound?.status === 409 ? "reply_pending" : "reply_unavailable";
        await bound?.body?.cancel().catch(() => undefined);
        await audit({ refused: error });
        // End the attempt immediately so the just-opened TaskObject request is superseded without waiting on the caller.
        const ended = await endAndRecord(env, job.tenant, job.taskId, job.attemptId, {
          fence: job.fence,
          outcome: "failed",
          reason: error,
        }, worker).catch(() => ({ ok: false as const }));
        return ended.ok ? { ok: false, error, ended: true } : { ok: false, error };
      }
      await bound.body?.cancel().catch(() => undefined);
      await audit({ requestId: request.id });
      return { ok: true, value: { outcome: "asked", requestId: request.id, kind: request.kind,
        revision: request.revision, expiresAt: new Date(request.expiresAt ?? 0).toISOString() } };
    },
  };
}

function approvedIn(record: ApprovalRecord): boolean | undefined {
  if (record.status !== "decided") return undefined;
  return record.request.options.find((option) => option.id === record.decision.optionId)?.effect === "approve";
}

function outcomeOf(stored: StoredRequest, action: ActionProposalJSON): RequestOutcome {
  const approved = approvedIn(stored.record);
  return {
    standing: stored.standing.state,
    reason: stored.standing.reason,
    ...(approved !== undefined ? { approved } : {}),
    action: action.state,
    ...(action.dispatch?.providerOperationId ? { providerOperationId: action.dispatch.providerOperationId } : {}),
  };
}

export type DecisionInput = {
  tenant: string;
  taskId: string;
  requestId: string;
  optionId: string;
  seenRevision: number;
  /// Optional SHA-256 hex digest of the exact action content shown on the approval card (item 383g). When supplied,
  /// TaskObject refuses the decision with `409 payload_changed` if it disagrees with the stored action's `payloadHash`.
  seenPayloadHash?: string;
  /// Who is deciding: an account or device id. The role is the control plane's to set from who that is, never a
  /// client's word (approval-core's `Decision`).
  decidedBy: string;
  role: Role;
};

/// The code an audit entry gives a refused decision: approval-core's refusal, or for a superseded request, why.
function refusalReason(result: Exclude<DecideResult, { ok: true }>): string {
  return result.refused === "superseded" ? result.reason : result.refused;
}

/// A person's decision on a worker's request. The switches and consent are read first, as the pilot's link reads
/// them: any decision needs `officeCloud`, and approving needs `officeExternalWrites` and the owner's consent, all
/// before anything is recorded. approval-core then settles the request once in the task object (who may decide,
/// whether its attempt still runs, expiry, revision), and an approval goes straight to the broker's one dispatch.
/// Answers approval-core's result and where the action stands after it.
export async function decideRequest(
  env: JobFlowEnv,
  input: DecisionInput,
  options: JobOptions,
): Promise<{ ok: true; result: DecideResult; action: ActionProposalJSON["state"]; withdrawal?: AskWithdrawal } | Refused> {
  // Defense-in-depth (item 385b): a team member or worker can never decide an approval request.
  const memberRefused = refuseMemberApproval({ role: input.role, decidedBy: input.decidedBy });
  if (memberRefused) return { ok: false, status: 403, error: memberRefused.reason };
  const { tenant, taskId, requestId } = input;
  const approving = JOB_REQUEST_OPTIONS.find((option) => option.id === input.optionId)?.effect === "approve";
  const current = await options.flags();
  if (!current.officeCloud) return { ok: false, status: 403, error: "feature_disabled", feature: "officeCloud" };
  if (approving) {
    if (!current.officeExternalWrites) {
      return { ok: false, status: 403, error: "feature_disabled", feature: "officeExternalWrites" };
    }
    if (!(await consented(env, tenant))) return { ok: false, status: 403, error: "consent_required" };
  }
  const response = await taskCall(env, tenant, taskId, `/requests/${enc(requestId)}/decision`, { method: "POST", body: {
    optionId: input.optionId,
    seenRevision: input.seenRevision,
    ...(input.seenPayloadHash !== undefined ? { seenPayloadHash: input.seenPayloadHash } : {}),
    decidedBy: input.decidedBy,
    role: input.role,
  } });
  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, status: 404, error: "not_found" };
  }
  if (response.status === 400 || response.status === 403 || response.status === 409) {
    const error = await errorOf(response, "decision_refused");
    if (response.status === 409) {
      const actor: AuditActor = input.role === "owner" ? { kind: "owner", id: input.decidedBy } :
        { kind: "helper", id: input.decidedBy };
      await appendAudit(env, tenant, {
        actor,
        action: "approval.decided",
        subject: { taskId, requestId, actionId: requestId },
        outcome: "refused",
        reason: error,
      });
    }
    return { ok: false, status: response.status, error };
  }
  if (!response.ok) return { ok: false, status: 503, error: await errorOf(response, "decision_unavailable") };
  const decided = await response.json<{ result: DecideResult; record: ApprovalRecord; action: ActionProposalJSON }>();
  const { result, record } = decided;
  const actor: AuditActor = input.role === "owner" ? { kind: "owner", id: input.decidedBy } :
    { kind: "helper", id: input.decidedBy };
  await appendAudit(env, tenant, {
    actor,
    action: "approval.decided",
    subject: { taskId, ...(record.request.attemptId ? { attemptId: record.request.attemptId } : {}), requestId,
      actionId: requestId },
    outcome: result.ok ? (approvedIn(record) ? "approved" : "declined") : "refused",
    ...(result.ok ? {} : { reason: refusalReason(result) }),
  });
  const action = result.ok && decided.action.state === "approved"
    ? await dispatchApproved(env, tenant, taskId, requestId, options)
    : decided.action.state;
  return { ok: true, result, action, ...(decided.action.withdrawal ? { withdrawal: decided.action.withdrawal } : {}) };
}

/// Sends an approved action once, through the broker: the begin gate moves it to dispatching exactly once and hands
/// over the approved copy, and the finish half re-checks the live grant, takes the credential from the vault and
/// settles it confirmed, failed or unknown. Any other state answers as it is, so a retry after a crash, at any
/// point, never sends twice. The switches and consent are read again first; while they forbid it the action stays
/// approved for a later try.
export async function dispatchApproved(
  env: JobFlowEnv,
  tenant: string,
  taskId: string,
  actionId: string,
  options: JobOptions,
): Promise<ActionProposalJSON["state"]> {
  const current = await readAction(env, tenant, taskId, actionId);
  if (!current) return "unknown";
  if (current.state !== "approved") return current.state;
  // A browser write is begun only as its step is handed to an outpost (browser-writes.ts); approved, it waits for that.
  if (current.operationType === BROWSER_SUBMIT) return current.state;
  if (await workGate(env, tenant, options.flags, true)) return current.state;
  const dispatch = { tenant, grantRevision: current.grantRevision,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) };
  // A begin that cannot be reached leaves the action approved, and the next read or retry begins it. A finish that
  // stops part way leaves it dispatching, which the task object settles as unknown once it is too old to be running.
  const begun = await beginDispatchAction(env, taskId, actionId, dispatch).catch(() => null);
  if (begun?.ok) {
    await finishDispatchAction(env, taskId, actionId, { ...dispatch, proposal: begun.proposal }).catch(() => null);
  }
  return (await readAction(env, tenant, taskId, actionId))?.state ?? current.state;
}

/// Ends every attempt of the task that stopped reporting or ran out of time, and records each with the requests it
/// superseded. Decisions on those requests are refused from the moment the lease lapses, whether or not this has
/// run; this writes the end down. Throws when the task object cannot be reached, so a scheduler retries.
export async function endSilentAttempts(env: JobFlowEnv, tenant: string, taskId: string): Promise<{ ended: string[] }> {
  const response = await taskCall(env, tenant, taskId, "/attempts/sweep", { method: "POST", control: true });
  if (!response.ok) throw new Error(`sweep_unavailable_${response.status}`);
  const { ended } = await response.json<{ ended: { attempt: AttemptJSON; superseded: string[] }[] }>();
  for (const entry of ended) await recordEnded(env, tenant, taskId, entry, { kind: "system" });
  return { ended: ended.map((entry) => entry.attempt.id) };
}

/// Stops an attempt on behalf of `actor` (the owner, an operator, or the system), whatever its worker is doing.
///
/// It fences the attempt's keep in the workspace's store first (made.ts `fenceKeep`), then ends it, so a page or a sheet
/// the worker was keeping either landed before the fence and stands (`keep: "kept"`), or never lands (`fenced`). The fence
/// is bounded (`KEEP_FENCE_MS`, `KEEP_FENCE_TRIES`): a store that does not answer leaves it `unknown`, and the attempt is
/// ended all the same, since a Stop must always stop. A fence whose end is then refused (the attempt had already ended)
/// is harmless: that attempt keeps nothing more either way.
export async function cancelAttempt(
  env: JobFlowEnv,
  tenant: string,
  taskId: string,
  attemptId: string,
  actor: AuditActor,
): Promise<{ ok: true; attempt: AttemptJSON; superseded: string[]; keep: KeepFence } | { ok: false; error: string }> {
  const keep = await fenceKeep(env, tenant, attemptId);
  const ended = await endAndRecord(env, tenant, taskId, attemptId, { outcome: "cancelled" }, actor);
  if (!ended.ok) return { ok: false, error: await errorOf(ended.response, "unavailable") };
  return { ok: true, attempt: ended.attempt, superseded: ended.superseded, keep };
}
