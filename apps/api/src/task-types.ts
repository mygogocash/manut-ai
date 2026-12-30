// The types the task's Durable Object stores and answers with: the task document and its events, an attempt and its
// steps, an action proposal, a worker's draft, an outpost's row, and the answers its routes work out. They are apart
// from `task-object.ts` so the class file is not also the file everything else reads the shapes from (rfc7a: moved
// out of it unchanged; `task-object.ts` still exports each name it exported before).
import type { ApprovalRecord, DecideResult } from "@manut/approval-core";
import type { JobSheetV1 as ShopJobSheetV1 } from "@manut/shop-jobs";
import type { AuditActor } from "./audit-log";

/// The versioned job sheet kept on a worker task (item 399), bound to the audit log's own `AuditActor["kind"]`.
export type JobSheetV1 = ShopJobSheetV1<AuditActor["kind"]>;

export type TaskCriterionJSON = {
  id: string;
  text: string;
  satisfied: boolean;
  /// Who satisfied it: "human", or a deterministic check as "check:<name>".
  /// A satisfied criterion without provenance is a model claim, never evidence.
  by?: string;
};

export type TaskRecordJSON = {
  id: string;
  title: string;
  objective: string;
  state: string;
  location: "local" | "cloud";
  funding: "localProvider" | "cloudBYOK" | "managedAI";
  criteria: TaskCriterionJSON[];
  updatedAt: string;
  /// Owning tenant, stamped by the worker from the verified session. Absent
  /// on prototype-era records, which stay readable to preserve upgrades.
  tenantId?: string;
  /// Set on a job the owner asked for in the chat (item 383b, workers.ts): the objective is then the owner's own words, masked,
  /// which only the owner is shown (task-list.ts), and a reply keeps here the id of the customer's message it answers, which its
  /// objective holds otherwise. Never trusted from the client body (see PUT), and kept with the title and the objective by
  /// every later write of the task.
  asked?: { messageId?: string };
  /// The versioned sheet the worker runner gave this task when creating it (item 399). Absent on tasks made before item 399,
  /// which continue to read from their title and objective. Never trusted from a client body (see PUT), and preserved across
  /// every later write of the task.
  sheet?: JobSheetV1;
  /// Owning company, stamped by the worker after it verifies membership and
  /// grants — never trusted from the client body (see PUT). Absent on tasks
  /// outside any company, which keep tenant-only isolation.
  companyId?: string;
};

/// One entry in a task's durable event log. Sequence numbers are monotonic per
/// task: replay filters on them, and compaction only ever moves the floor
/// forward, so a cursor below the floor means the client must resync.
export type TaskEventJSON = {
  seq: number;
  /// `agent` is what a worker reported (job-flow.ts): `event` holds it exactly
  /// as it arrived and `attemptId` names the attempt that reported it.
  kind: "created" | "migrated" | "state" | "updated" | "agent";
  at: string;
  from?: string;
  to?: string;
  rev: number;
  /// Which write produced the entry: "put", "command:<type>",
  /// "attempt:<action>:<id>", or "action:<step>:<id>".
  via?: string;
  attemptId?: string;
  /// An agent event in the wire shape of packages/agent-events: one object
  /// with a `type`. Kept whole whatever its kind, a kind no reader knows yet
  /// included, because readers decode tolerantly and the log is the record.
  event?: unknown;
};

/// Versioned task document. Carries the prototype record's fields unchanged so
/// older readers tolerate it, plus a schema tag and a revision that writes
/// fence on: a PUT carrying a stale expected revision is rejected.
export type TaskDocJSON = TaskRecordJSON & {
  schema: 1;
  rev: number;
};

/// One execution of a task by one executor. The fencing token plus the lease
/// decide who may publish: a stale or fenced-out executor's steps and finish
/// are rejected, and a lapsed lease marks the attempt instead of letting it
/// act indefinitely.
export type AttemptJSON = {
  id: string;
  executorId: string;
  /// Optional custom team member (`ch-...`, item 386b) that owns this attempt. Persisted authoritatively on the task
  /// object so `WorkerPort` control-plane gates and `redo`/`next` retries never escalate back to a built-in member.
  characterId?: string;
  /// New attempts use a random 128-bit token. Numeric prototype-era records
  /// remain exportable but cannot authorize another mutation; claim anew.
  fence: string | number;
  leaseUntil: number;
  inputRevision: string;
  model?: string;
  maxSteps: number;
  deadline: number;
  /// The attempt's lifecycle: whether it may still publish. It says nothing
  /// about how the work went, so a failed run is `done` too.
  status: "active" | "done";
  /// What the executor reported when it finished. Kept apart from `status` so
  /// recovery and audit can tell a clean finish from a failure instead of
  /// trusting every closed attempt. Records finished before this field
  /// existed have none; a reader must take that as unknown, never as success.
  /// `cancelled` is the control plane stopping the attempt (job-flow.ts).
  /// `awaiting_owner` is a worker that asked and stopped until the owner
  /// answers: its attempt can do nothing more, and while it is the newest
  /// claim its open requests stay open until their own expiry, not its
  /// deadline (`runningAttemptSync`).
  outcome?: "done" | "failed" | "cancelled" | "awaiting_owner";
  /// Why it failed or was cancelled, as a code: `budget`, `silent` (it stopped
  /// reporting), `deadline`, or one the worker gave.
  reason?: string;
  /// Epoch seconds when the attempt finished. Stamped at finish; absent on
  /// older records, whose age is unknown and which the retention sweep
  /// therefore never prunes.
  finishedAt?: number;
  steps: StepJSON[];
  /// Epoch seconds when the owner chose Skip for this failed attempt (item 237o2, `POST /next`): its step was not done, and
  /// the job reads Partly done. Absent on every attempt nobody skipped, so an older reader still reads it as failed.
  skippedAt?: number;
  /// The owner's press that took this failed attempt on (Try this step again or Skip) and when, so a second press made on the
  /// same view, with another id, is refused `moved` rather than run beside it. Cleared when that press is forgotten; a Try again
  /// whose run has not claimed within `NEXT_HOLD_SECONDS` holds it no longer (its route stopped), and only a claim by the press
  /// that holds it can start the run (`claimAttempt`).
  nextPress?: { id: string; at: number };
};

/// One press of the owner's next step for a job (item 237o2; jobs-next.ts), as the task keeps it under `next:<press id>`:
/// what was pressed, on which attempt, and the task to show next (this one, or a restart's new task). A second delivery of the
/// same press answers this and does nothing more.
/// `claimed` is the attempt a Try again's run claimed for it, written in that claim: once set, the press started.
export type NextPressJSON = { act: "retry" | "skip" | "restart"; attemptId: string; job: string; at: number; claimed?: string };

export type StepJSON = {
  id: string;
  name: string;
  status: "done" | "failed";
  outputRef?: string;
};

/// A stored idempotency outcome: the canonical request hash it belongs to,
/// plus the exact status and body to replay.
export type IdemEntry = {
  hash: string;
  status: number;
  body: TaskDocJSON;
};

/// An immutable external-action proposal with its approval and dispatch
/// history. The id is the stable logical operation id: retries and recovery
/// attempts reference it, and exactly one receipt ever attaches to it.
export type ActionProposalJSON = {
  id: string;
  tenant: string;
  /// Owning company, copied from the task at propose time. Lets fellow
  /// members read the proposal through the same company-member assertion as
  /// tasks. Absent on pre-company proposals, which keep tenant-only reads.
  companyId?: string;
  connectionId: string;
  providerAccountId: string;
  operationType: string;
  targetResourceId: string;
  resourceScope: string[];
  payload: Record<string, unknown>;
  payloadHash: string;
  recipients?: string[];
  attachmentHashes?: string[];
  expectedTargetRevision?: string;
  grantRevision: number;
  proposedAt: string;
  expiresAt: string;
  state:
    | "proposed"
    | "approved"
    | "rejected"
    | "expired"
    | "dispatching"
    | "confirmed"
    | "failed"
    | "unknown";
  approval?: { by: string; at: string };
  dispatch?: { at: string; providerOperationId?: string; receipt?: unknown };
  /// Set on an action an approval-core request alone decides: one a worker
  /// asked for (job-flow.ts), and every reply. It is the id of that request,
  /// which is the action's own id. The older decision route refuses a
  /// worker's action, and decides a reply only through its request, so the
  /// request's rules (who may decide, once, while its attempt runs, before it
  /// expires) have no way round. A reply stored before replies carried
  /// requests has none until its first decision stores one.
  requestId?: string;
  /// What the routine runner says a night reply is about (item 237j), copied into the reply's request `detail` for
  /// approval-core's `allowanceCovers` to read. Only the runner sets it (`x-routines`, `proposeAction`); a reply proposed
  /// any other way has none, so no allowance can ever cover it.
  claim?: ReplyClaim;
  /// Optional grouping identifier stamped on up to three LINE replies prepared together by one team member for
  /// different customers (item 383d). Copied into `ReplyDetail` for display grouping only; every reply remains its own
  /// independent approval-core request and settles individually once.
  batchId?: string;
  /// The team member who asked this action's request, as the shop's approval lookup named it when the request opened
  /// (item 373, approval-index.ts `POST /approvals/asked`): the asking attempt's executor, or the member whose routine
  /// claimed a night reply, and null when no member asked it. A removal ends the request by it, so a night reply stays
  /// its member's ask after the routine that claimed it is deleted. Absent on an action from before askers were bound,
  /// and on one with no shop, which a removal checks by the asking attempt and the member's routines instead.
  askedBy?: string | null;
  /// Why approval-core withdrew this action's request, set in the same write as the withdrawal (item 373): the team
  /// member who asked was removed. The action itself stays as it was asked and is never begun, since only a decided
  /// request moves it on; this says only why every surface shows the ask ended.
  withdrawal?: AskWithdrawal;
};

/// Why an ask was withdrawn: its member was removed from the team (member-asks.ts), with the member's roster id and when
/// that removal was made. The removal's own time, not the withdrawal's, so the withdrawal names the one removal that made
/// it, and a later removal of the same member finds it was not its own (task-object.ts `withdrawForRemovalSync`).
export type AskWithdrawal = { reason: "member_removed"; member: string; at: string };

/// The routine runner's claim about a night reply: an order status, for an order the shop found, under one routine.
/// approval-core's `OrderStatusReplyDetail` without the text, which the request takes from the reply itself.
export type ReplyClaim = { routineId: string; topic: "order_status"; orderId: string; orderFound: true };

export type HashedActionFields = Pick<
  ActionProposalJSON,
  | "connectionId"
  | "providerAccountId"
  | "operationType"
  | "targetResourceId"
  | "resourceScope"
  | "payload"
  | "recipients"
  | "attachmentHashes"
  | "expectedTargetRevision"
  | "grantRevision"
  | "expiresAt"
>;

/// Everything a proposal carries about the action itself, checked, with its hash.
export type ProposalFields = HashedActionFields & { payloadHash: string };

/// What settling a decision through a request came to: approval-core's result with the record and the action as they
/// now stand, or a refusal from before approval-core was asked.
export type Settled =
  | { asked: true; result: DecideResult; record: ApprovalRecord; action: ActionProposalJSON }
  | { asked: false; status: 404 | 409; error: "not_found" | "action_not_open" };

/// An outpost's row: a browser step's tool call in the log, started as its outpost was handed it, and ended once,
/// whoever gets there first (item 275b, docs/browser-control.md, "Every step's row ends"): its report, a report taken
/// back, the attempt's end, or the step's own time running out. Kept per call id under `outpostRow:`, so a second end
/// for a row already ended is found and refused, and the log never says two things about one call.
export type OutpostRowJSON = {
  attemptId: string;
  /// When the row is closed if nothing ended it first, in epoch ms: the step's own expiry, after which the vault takes
  /// no report for it.
  closeAt: number;
  /// When it ended, in epoch ms, or null while it runs.
  endedAt: number | null;
};

/// A worker's result for the owner to read (job-flow.ts, `draft`; workers.ts): what one attempt wrote, and for which
/// job. A draft is not an action: it proposes nothing and opens no request, so nothing can ever be sent from it here.
/// Anything that leaves the app still goes through an approval of its own.
export type DraftJSON = {
  /// The attempt that wrote it. One draft per attempt, so a retried write can never leave two.
  attemptId: string;
  /// Who wrote it and for what, as codes: `nam` and `reply`, `pim` and `post`, `ton` and `daily_summary`.
  member: string;
  job: string;
  /// The words, for the owner to read.
  text: string;
  /// What it is about, as ids only: the message a reply answers, the day a summary covers.
  about?: Record<string, string>;
  /// What sending it would take, as the member's permissions answered (@manut/member-grants `decide`): `draft_only`
  /// while the connection is in practice mode, `ask` with the approval kind after it. Absent for a draft that never
  /// leaves the app.
  send?: { answer: "draft_only" | "ask"; kind: string };
  at: string;
};

/// An answer worked out inside a synchronous storage transaction, sent once the transaction has committed.
export type SyncAnswer = { status: number; body: unknown };

