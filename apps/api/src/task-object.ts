import { DurableObject } from "cloudflare:workers";
import {
  decideTransition,
  openTransition,
  requestStanding,
  ROLES,
  settleByAllowance,
  type ApprovalKind,
  type ApprovalStore,
  type StandingAllowance,
  type ApprovalOption,
  type ApprovalRecord,
  type DecideResult,
  type Decision,
  type NewApprovalRequest,
  type Role,
  type Standing,
} from "@manut/approval-core";
import { indexRequest, isReportableRequestId, OPEN_WINDOW_MS, reportGone } from "./approval-index";
import { readJsonBody } from "./body";
import { FEED_QUIET_MS, notifyEvent, touchFeed } from "./feed-touch";
import { BOOKS_KIND, booksDetail, booksPayloadOf, SHEETS_APPEND, type BooksDetail } from "./books-detail";
import {
  BROWSER_SUBMIT,
  SUBMIT_GRANT_REVISION,
  SUBMIT_KINDS,
  submitText,
  submitWriteOf,
  type SubmitDetail,
  type SubmitPayload,
} from "./browser-writes";
import { isValidCompanyId } from "./companies";
import { isValidLinePushProposal, LINE_PUSH_OPERATION, lineReplyText } from "./connectors/line";
import { isPrunableAction, isPrunableAttempt } from "./retention";
import { listingOf, MAX_LISTED_ATTEMPTS } from "./task-listing";
import { drainTallies, enqueueTally, sentOf } from "./tally-queue";
import { tenantCall, type TenantDataEnv } from "./tenant-data";
import { tallyOutcome } from "@manut/member-grants";

type TaskCriterionJSON = {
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

const MAX_BODY_BYTES = 256 * 1024;
const MAX_WRITES_PER_MINUTE = 120;
const MAX_IDEMPOTENCY_KEYS = 200;
/// Retained events per task. Past this, the oldest entries are dropped and the
/// floor advances; replay below the floor answers resync-required instead of a
/// partial history.
const MAX_EVENTS = 100;
/// Pilot execution bounds, applied per attempt unless the claim narrows them:
/// at most this many tool operations, this long of active runtime. Waiting
/// for a human approval holds the attempt without consuming either.
const DEFAULT_MAX_STEPS = 40;
const DEFAULT_MAX_ACTIVE_SECONDS = 1200;
const LEASE_SECONDS = 300;
const MAX_REPLAY_LIMIT = 1000;
/// Most attempts a single export carries. Claims can grow without bound, so
/// an unbounded read would let one hot task swell the whole export.
const MAX_EXPORT_ATTEMPTS = 200;
/// The most requests one read of named requests may name (`GET /requests?id=`). The approvals list asks a task for at
/// most this many at a time (approvals.ts), so the read stays bounded by what it asks for, however much the task holds.
export const MAX_NAMED_REQUESTS = 100;
/// The longest request id that read takes: every request shares its action's id, a UUID.
const MAX_REQUEST_ID = 128;
/// The ids of the requests the retention prune removed that the shop's approval lookup has not yet heard of
/// (`pruneExpired`), kept until a report lands.
const LOOKUP_GONE = "lookup-gone";
/// The most ids that note keeps, newest last. It grows only while reports fail, prune after prune; 2,000 UUIDs stay far
/// inside what one stored value may hold. An id it drops is the old case: its entry stays until a read reaches it.
const MAX_LOOKUP_GONE = 2_000;
/// The most presses of the owner's next step one task remembers (`POST /next`), oldest forgotten first. A press is
/// delivered again within moments of its first delivery, and a job is pressed a handful of times, so this is far past any
/// real use; it keeps one task's storage bounded however often a client presses.
export const MAX_NEXT_PRESSES = 100;
/// A press's id: what the desktop makes (`crypto.randomUUID()`), or any id of the same alphabet and size.
const PRESS_ID = /^[A-Za-z0-9_-]{8,64}$/;
/// How long a Try this step again holds the attempt it was pressed on before its run claims a new one. The route claims within
/// moments (a few reads), so a hold this old belongs to a route that stopped part way, and a new press may take the attempt.
export const NEXT_HOLD_SECONDS = 60;

/// One execution of a task by one executor. The fencing token plus the lease
/// decide who may publish: a stale or fenced-out executor's steps and finish
/// are rejected, and a lapsed lease marks the attempt instead of letting it
/// act indefinitely.
export type AttemptJSON = {
  id: string;
  executorId: string;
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

/// Legal state transitions, mirroring SparkTaskState.canTransition in Swift.
/// Terminal states never leave; failed may retry through queued.
const TRANSITIONS: Record<string, string[]> = {
  draft: ["draft", "queued", "cancelled"],
  queued: ["queued", "running", "cancelled", "failed"],
  running: [
    "running",
    "verifying",
    "waitingForInput",
    "waitingForAuthorization",
    "waitingForProvider",
    "paused",
    "recovering",
    "failed",
    "cancelled",
  ],
  verifying: ["verifying", "completed", "failed", "running", "paused", "recovering", "cancelled"],
  waitingForInput: ["waitingForInput", "running", "paused", "cancelled", "failed"],
  waitingForAuthorization: ["waitingForAuthorization", "running", "paused", "cancelled", "failed"],
  waitingForProvider: ["waitingForProvider", "running", "paused", "cancelled", "failed"],
  paused: ["paused", "queued", "running", "cancelled", "failed", "recovering"],
  recovering: ["recovering", "running", "failed", "cancelled"],
  failed: ["failed", "queued", "cancelled"],
  completed: ["completed"],
  cancelled: ["cancelled"],
};

/// Every state a task can be in. The task list (task-list.ts) refuses a filter on any other.
export const KNOWN_STATES: ReadonlySet<string> = new Set(Object.keys(TRANSITIONS));
const KNOWN_FUNDING = new Set(["localProvider", "cloudBYOK", "managedAI"]);

function canTransition(from: string, to: string): boolean {
  return from === to || (TRANSITIONS[from] ?? []).includes(to);
}

/// A completed or cancelled task is finished for good: it never leaves those
/// states, so nothing may start or continue work on it. Attempts and action
/// dispatch share this one rule.
function isSettled(doc: TaskDocJSON): boolean {
  return doc.state === "completed" || doc.state === "cancelled";
}

/// Why the begin gate will not move an action in `state` (anything but approved or dispatching): settled already,
/// waiting for its decision, or decided against.
function notBeginReason(state: ActionProposalJSON["state"]): string {
  if (state === "confirmed" || state === "failed" || state === "unknown") return "already_settled";
  return state === "proposed" ? "not_approved" : "already_decided";
}

/// Client-submittable lifecycle commands. Every edge is legal in the base
/// table except replan, which returns a paused or failed task to draft for a
/// new plan: a deliberate, recorded extension, not a silent extra.
/// No command reaches running, verifying, or completed; those stay on the
/// trusted execution path with their evidence.
const COMMANDS: Record<string, { from: string[]; to: string }> = {
  queue: { from: ["draft", "paused", "failed"], to: "queued" },
  pause: {
    from: ["running", "verifying", "waitingForInput", "waitingForAuthorization", "waitingForProvider"],
    to: "paused",
  },
  cancel: {
    from: [
      "draft",
      "queued",
      "running",
      "verifying",
      "waitingForInput",
      "waitingForAuthorization",
      "waitingForProvider",
      "paused",
      "recovering",
      "failed",
    ],
    to: "cancelled",
  },
  retry: { from: ["failed", "paused"], to: "queued" },
  replan: { from: ["paused", "failed"], to: "draft" },
};

/// A stored idempotency outcome: the canonical request hash it belongs to,
/// plus the exact status and body to replay.
type IdemEntry = {
  hash: string;
  status: number;
  body: TaskDocJSON;
};

/// Deterministic serialization for request hashing: object keys sorted
/// recursively, so equivalent payloads hash alike regardless of key order.
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

/// Binds an idempotency key to one exact request: method, normalized route,
/// and canonical body. The same key with a different payload is a client bug,
/// answered 409 rather than replaying somebody else's outcome.
async function requestHash(method: string, route: string, raw: string): Promise<string> {
  let normalized: unknown = raw;
  try {
    normalized = JSON.parse(raw);
  } catch {
    // Unparseable bodies keep their raw form; shape validation answers 400.
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${method}\n${route}\n${canonical(normalized)}`),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/// External operations the pilot may perform after exact approval. Anything
/// else is rejected at propose time; adding a type is a deliberate,
/// separately reviewed change. `line.message.push` is the Manut AI pilot's
/// owner-approved LINE reply (docs/pilot-api.md).
const ACTION_ALLOWLIST = new Set(["linear.issue.create", LINE_PUSH_OPERATION]);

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
};

/// The routine runner's claim about a night reply: an order status, for an order the shop found, under one routine.
/// approval-core's `OrderStatusReplyDetail` without the text, which the request takes from the reply itself.
export type ReplyClaim = { routineId: string; topic: "order_status"; orderId: string; orderFound: true };

/// A claim as the runner sends it, or null for anything else: exactly its four fields, each of its type.
function replyClaimOf(value: unknown): ReplyClaim | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const claim = value as Record<string, unknown>;
  const keys = Object.keys(claim);
  if (keys.length !== 4 || !["routineId", "topic", "orderId", "orderFound"].every((key) => keys.includes(key))) return null;
  if (typeof claim.routineId !== "string" || !/^rt-[0-9a-z-]{1,64}$/.test(claim.routineId) ||
      claim.topic !== "order_status" || typeof claim.orderId !== "string" || claim.orderId.trim() === "" ||
      claim.orderId.length > 128 || claim.orderFound !== true) {
    return null;
  }
  return { routineId: claim.routineId, topic: "order_status", orderId: claim.orderId, orderFound: true };
}

/// A standing allowance's id as routine-store.ts mints it (`alw-` and a UUID).
const ALLOWANCE_ID = /^alw-[0-9a-f-]{36}$/;

/// A standing allowance as the routine's own record holds it (routine-store.ts, `GET /routines/allowance`), or null when
/// it is not one. Checked for shape only: what it covers is approval-core's to decide (`allowanceCovers`).
function standingAllowanceOf(value: unknown): StandingAllowance | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const a = value as Record<string, unknown>;
  const window = a.window as Record<string, unknown> | null | undefined;
  const time = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
  if (typeof a.id !== "string" || !ALLOWANCE_ID.test(a.id) || a.scope !== "order_status_reply" ||
      typeof a.routineId !== "string" || typeof a.grantedBy !== "string" || a.grantedBy === "" || !time(a.grantedAt) ||
      (a.revokedAt !== undefined && !time(a.revokedAt)) || window === null || typeof window !== "object" ||
      typeof window.from !== "string" || typeof window.to !== "string" || typeof window.timeZone !== "string") {
    return null;
  }
  return {
    id: a.id,
    scope: "order_status_reply",
    routineId: a.routineId,
    window: { from: window.from, to: window.to, timeZone: window.timeZone },
    grantedBy: a.grantedBy,
    grantedAt: a.grantedAt as number,
    ...(a.revokedAt !== undefined ? { revokedAt: a.revokedAt as number } : {}),
  };
}

/// Deterministic serialization for hashing: object keys sorted recursively,
/// so equivalent payloads hash alike regardless of key order.
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
}

async function payloadHash(content: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableStringify(content)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

type HashedActionFields = Pick<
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

/// Everything a human approves, in the one shape that is hashed. Propose
/// hashes the validated request through it and dispatch begin hashes the
/// stored record through it, so the two digests agree exactly when the
/// content is what was approved. Lists are sorted because their order
/// carries no meaning, and absent optionals hash as empty or null so a
/// stored record, which omits them, matches the request that proposed it.
function actionHashable(fields: HashedActionFields): Record<string, unknown> {
  return {
    connectionId: fields.connectionId,
    providerAccountId: fields.providerAccountId,
    operationType: fields.operationType,
    targetResourceId: fields.targetResourceId,
    resourceScope: [...fields.resourceScope].sort(),
    payload: fields.payload,
    recipients: [...(fields.recipients ?? [])].sort(),
    attachmentHashes: [...(fields.attachmentHashes ?? [])].sort(),
    expectedTargetRevision: fields.expectedTargetRevision ?? null,
    grantRevision: fields.grantRevision,
    expiresAt: fields.expiresAt,
  };
}

/// Everything a proposal carries about the action itself, checked, with its hash.
type ProposalFields = HashedActionFields & { payloadHash: string };

/// Checks an exact-action proposal as written by its proposer, and hashes what a human will approve. Shared by the
/// propose route and a worker's ask (job-flow.ts), so an action is held to the same rules whichever way it comes.
async function proposalFields(
  value: unknown,
): Promise<{ ok: true; fields: ProposalFields } | { ok: false; error: "invalid_request" | "unknown_operation" }> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "invalid_request" };
  const body = value as Record<string, unknown>;
  const text = (item: unknown, max: number): string | null =>
    typeof item === "string" && item.length > 0 && item.length <= max ? item : null;
  const connectionId = text(body.connectionId, 256);
  const providerAccountId = text(body.providerAccountId, 256);
  const operationType = text(body.operationType, 128);
  const targetResourceId = text(body.targetResourceId, 512);
  const resourceScope = Array.isArray(body.resourceScope)
    ? body.resourceScope.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
    : [];
  const payload =
    body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>)
      : null;
  const recipients = body.recipients === undefined ? [] : body.recipients;
  const attachmentHashes = body.attachmentHashes === undefined ? [] : body.attachmentHashes;
  const expectedTargetRevision =
    body.expectedTargetRevision === undefined ? undefined : text(body.expectedTargetRevision, 128);
  if (
    !connectionId ||
    !providerAccountId ||
    !operationType ||
    !targetResourceId ||
    !payload ||
    resourceScope.length === 0 ||
    resourceScope.length > 100 ||
    !resourceScope.includes(targetResourceId) ||
    !Array.isArray(recipients) ||
    recipients.length > 50 ||
    !recipients.every((entry): entry is string => typeof entry === "string" && entry.length <= 256) ||
    !Array.isArray(attachmentHashes) ||
    attachmentHashes.length > 20 ||
    !attachmentHashes.every((entry): entry is string => typeof entry === "string" && entry.length <= 128) ||
    (body.expectedTargetRevision !== undefined && expectedTargetRevision === null) ||
    !Number.isInteger(body.grantRevision) ||
    (body.grantRevision as number) < 1 ||
    typeof body.expiresAt !== "string"
  ) {
    return { ok: false, error: "invalid_request" };
  }
  if (!ACTION_ALLOWLIST.has(operationType)) return { ok: false, error: "unknown_operation" };
  // A LINE reply is exactly one text of 1 to 5,000 characters to exactly
  // one LINE user, so the owner approves nothing that LINE would refuse or
  // that reaches more than the one customer.
  if (operationType === LINE_PUSH_OPERATION &&
      !isValidLinePushProposal({ payload, recipients: recipients as unknown[], targetResourceId })) {
    return { ok: false, error: "invalid_request" };
  }
  const expiresAt = Date.parse(body.expiresAt as string);
  const now = Date.now();
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 30 * 24 * 3600 * 1000) {
    return { ok: false, error: "invalid_request" };
  }
  const fields: HashedActionFields = {
    connectionId,
    providerAccountId,
    operationType,
    targetResourceId,
    resourceScope,
    payload,
    ...(recipients.length > 0 ? { recipients: recipients as string[] } : {}),
    ...(attachmentHashes.length > 0 ? { attachmentHashes: attachmentHashes as string[] } : {}),
    ...(expectedTargetRevision ? { expectedTargetRevision } : {}),
    grantRevision: body.grantRevision as number,
    expiresAt: body.expiresAt as string,
  };
  return { ok: true, fields: { ...fields, payloadHash: await payloadHash(actionHashable(fields)) } };
}

/// The stored proposal for checked fields, in one shape whichever route proposed it.
function newProposal(
  id: string,
  tenant: string,
  companyId: string | undefined,
  fields: ProposalFields,
  proposedAt: string,
): ActionProposalJSON {
  return {
    id,
    tenant,
    ...(companyId ? { companyId } : {}),
    connectionId: fields.connectionId,
    providerAccountId: fields.providerAccountId,
    operationType: fields.operationType,
    targetResourceId: fields.targetResourceId,
    resourceScope: fields.resourceScope,
    payload: fields.payload,
    payloadHash: fields.payloadHash,
    ...(fields.recipients ? { recipients: fields.recipients } : {}),
    ...(fields.attachmentHashes ? { attachmentHashes: fields.attachmentHashes } : {}),
    ...(fields.expectedTargetRevision ? { expectedTargetRevision: fields.expectedTargetRevision } : {}),
    grantRevision: fields.grantRevision,
    proposedAt,
    expiresAt: fields.expiresAt,
    state: "proposed",
  };
}

// ---------------------------------------------------------------------------
// The worker adapter contract (job-flow.ts, docs/phase-0-spikes.md section 3)
// ---------------------------------------------------------------------------

/// What every request a worker or a reply opens offers. One approves the exact action and one declines it;
/// approval-core keeps what the chosen option does apart from its label, so the decision says whether the action was
/// approved without anyone reading a label.
export const JOB_REQUEST_OPTIONS: readonly ApprovalOption[] = [
  { id: "approve", label: "Approve", effect: "approve" },
  { id: "decline", label: "Decline", effect: "decline" },
];

/// The approval kind of each operation an approval-core request decides, set here from the operation and never taken
/// from whoever proposes it, so nobody can ask for a write to the shop's systems as if it were a reply a helper may
/// decide. A LINE reply answers a customer who wrote first, privately: approval-core's `reply`. An issue in the shop's
/// own tracker changes the shop's records: the owner-only `command`.
const REQUEST_KINDS: Readonly<Record<string, ApprovalKind>> = {
  [LINE_PUSH_OPERATION]: "reply",
  "linear.issue.create": "command",
  // A month of Ton's books into the owner's own Google Sheet changes the shop's records, and is owner-only
  // (books-detail.ts).
  [SHEETS_APPEND]: BOOKS_KIND,
};

/// The operations a worker may ask for (job-flow.ts). A LINE reply is not one: it needs the reply record binding it
/// to the message it answers, which only the pilot's reply flow writes, so a worker's LINE reply would always fail at
/// dispatch.
const WORKER_OPERATIONS: ReadonlySet<string> = new Set(["linear.issue.create"]);

/// Whether an action is a reply, which only its approval-core request decides, whichever route proposed it.
function isReply(action: Pick<ActionProposalJSON, "operationType">): boolean {
  return REQUEST_KINDS[action.operationType] === "reply";
}

/// Replies are never revised: a changed reply is a new proposal with a link of its own. So the one revision anyone
/// deciding a reply can have seen is the first, and every decision on one names it. Were a revision ever added, the
/// older decisions would be refused as changed, never applied to something nobody saw.
export const REPLY_REVISION = 1;

/// What a reply's approval-core request asks: approve or decline that exact reply, its draft and the one customer it
/// goes to, until the reply's own expiry, which is its link's. It is built from the stored reply alone, so a reply
/// stored before replies carried requests reads as the very request it would have opened (`decidingRecordSync`).
function replyRequest(action: ActionProposalJSON): NewApprovalRequest {
  return {
    id: action.id,
    kind: "reply",
    options: JOB_REQUEST_OPTIONS,
    expiresAt: Date.parse(action.expiresAt),
    detail: {
      actionId: action.id,
      operationType: action.operationType,
      targetResourceId: action.targetResourceId,
      recipient: action.recipients?.[0] ?? null,
      text: lineReplyText(action.payload),
      payloadHash: action.payloadHash,
      // The runner's claim, when it made one, beside the exact text it is about (item 237j).
      ...action.claim,
    },
  };
}

/// A reply's request as approval-core opens it: at revision 1, asked when the reply was proposed.
function openReply(existing: ApprovalRecord | undefined, action: ActionProposalJSON) {
  return openTransition(existing, replyRequest(action), Date.parse(action.proposedAt));
}

/// What settling a decision through a request came to: approval-core's result with the record and the action as they
/// now stand, or a refusal from before approval-core was asked.
type Settled =
  | { asked: true; result: DecideResult; record: ApprovalRecord; action: ActionProposalJSON }
  | { asked: false; status: 404 | 409; error: "not_found" | "action_not_open" };

/// What the control plane reports to approval-core as the running attempt when no attempt holds the task.
/// approval-core reads a missing attempt as unknown and lets a stamped request through, but here it is known that
/// nothing runs, so a request asked in an attempt that has ended must be refused as `attempt_ended`. Attempt ids are
/// UUIDs, so no attempt can ever be called this.
const NO_ATTEMPT = "none";

/// The most one agent event may take, serialized. The task's log keeps its last MAX_EVENTS entries in one stored
/// value, which may not pass 2 MB; at this size a full log stays well inside it.
const MAX_AGENT_EVENT_BYTES = 8 * 1024;
const MAX_EVENTS_PER_REPORT = 100;
/// The most the control plane appends for an outpost at once: a browser step's outcome is two events.
const MAX_OUTPOST_EVENTS = 10;
/// Why an attempt ended, as a code a person never writes free text into.
const REASON_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/// An outpost's row: a browser step's tool call in the log, started as its outpost was handed it, and ended once,
/// whoever gets there first (item 275b, docs/browser-control.md, "Every step's row ends"): its report, a report taken
/// back, the attempt's end, or the step's own time running out. Kept per call id under `outpostRow:`, so a second end
/// for a row already ended is found and refused, and the log never says two things about one call.
type OutpostRowJSON = {
  attemptId: string;
  /// When the row is closed if nothing ended it first, in epoch ms: the step's own expiry, after which the vault takes
  /// no report for it.
  closeAt: number;
  /// When it ended, in epoch ms, or null while it runs.
  endedAt: number | null;
};
const OUTPOST_ROW = "outpostRow:";
/// A row's close time when the control plane names none: a browser step's own time in the vault (`STEP_TTL_MS`).
const DEFAULT_OUTPOST_ROW_OPEN_MS = 120_000;
/// The latest close time a row may be given, so no value keeps a row running for long.
const MAX_OUTPOST_ROW_OPEN_MS = 10 * 60_000;
/// How long an ended row's record is kept past its close time, so a report that the vault held just in time and that
/// lands after the close still finds the row ended. A report lands in the request that holds it, so this is ample.
const OUTPOST_ROW_KEEP_MS = 10 * 60_000;
/// Row records one task keeps at once, running or ended within their keep time. A batch that would open more is
/// refused whole (`too_many_rows`); the step is handed out all the same, and its report lands its row whole: a row that
/// starts and ends in one batch counts against `MAX_OUTPOST_ROWS + MAX_OUTPOST_ENDED_HEADROOM` instead.
export const MAX_OUTPOST_ROWS = 100;
/// How many rows beyond MAX_OUTPOST_ROWS a task keeps when they arrive already ended, so a report always lands.
export const MAX_OUTPOST_ENDED_HEADROOM = 100;
/// The longest call id a row is kept under.
const MAX_ROW_ID = 128;

/// An action's state as it stands in time: a request that ran out without a decision keeps its stored action `proposed`
/// (`readRequest` computes its standing and writes nothing), so a `proposed` action past its time reads as `expired`.
export function effectiveActionState(action: Pick<ActionProposalJSON, "state" | "expiresAt">, nowMs: number):
  ActionProposalJSON["state"] {
  return action.state === "proposed" && Date.parse(action.expiresAt) <= nowMs ? "expired" : action.state;
}

/// The call id of a tool event, or null for any other event or an id no row is kept under.
function toolEventId(event: unknown): string | null {
  const { type, id } = event as { type?: unknown; id?: unknown };
  if (type !== "toolStarted" && type !== "toolUpdated") return null;
  return typeof id === "string" && id.length > 0 && id.length <= MAX_ROW_ID ? id : null;
}

/// Whether a tool event ends its call: an update, or a start, that carries a status other than running. A start or an
/// update with no status, or a running one, leaves the call as it is.
function endsCall(event: unknown): boolean {
  const { type, update, call } = event as { type?: unknown; update?: { status?: unknown }; call?: { status?: unknown } };
  const status = type === "toolUpdated" ? update?.status : type === "toolStarted" ? call?.status : undefined;
  return status !== undefined && status !== "running";
}

/// The end the control plane gives a row whose report did not land: failed, cut off (`packages/agent-events`, a call
/// whose outcome is unknown, which readers show as unconfirmed rather than as a failure), with why as a code. Nothing the
/// step read or typed is in it. A step the outpost itself reported failed, whose report was taken back, ends failed
/// with the outpost's code and no cut-off mark: that much is known.
function closingEnd(id: string, code: string, known: "failed" | "unknown"): Record<string, unknown> {
  return { type: "toolUpdated", id, update: { status: "failed", output: code, ...(known === "unknown" ? { cutOff: true } : {}) } };
}

/// An agent event the log can keep: one object with a `type` naming its kind (packages/agent-events), small enough to
/// store whole. The kind is not checked against any list, so a kind this build does not know is kept, as the
/// contract asks; a reader decodes it as `unknown` and still shows that something arrived.
function isAgentEvent(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const type = (value as { type?: unknown }).type;
  if (typeof type !== "string" || type.length === 0 || type.length > 64) return false;
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_AGENT_EVENT_BYTES;
}

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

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

/// The most one draft may take, serialized. A reply, a post or a day's summary is far shorter, and the bound keeps
/// every draft one small stored value.
const MAX_DRAFT_BYTES = 16 * 1024;
const DRAFT_FIELDS: ReadonlySet<string> = new Set(["member", "job", "text", "about", "send"]);
const ABOUT_KEY = /^[a-z][A-Za-z0-9]{0,31}$/;
const ABOUT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_ABOUT = 8;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/// A draft the task can keep as given: known fields only, codes for who wrote it and what for, and ids for what it is
/// about, so nothing but the draft's own words can carry free text. A field the task does not know is refused, not
/// dropped, so a caller's mistake shows.
function isDraft(value: unknown): value is Omit<DraftJSON, "attemptId" | "at"> {
  if (!isPlainObject(value) || !Object.keys(value).every((key) => DRAFT_FIELDS.has(key))) return false;
  const { member, job, text, about, send } = value;
  if (typeof member !== "string" || !REASON_CODE.test(member) || typeof job !== "string" || !REASON_CODE.test(job)) {
    return false;
  }
  if (typeof text !== "string" || text.trim().length === 0) return false;
  if (about !== undefined) {
    if (!isPlainObject(about)) return false;
    const entries = Object.entries(about);
    if (entries.length > MAX_ABOUT ||
        !entries.every(([key, id]) => ABOUT_KEY.test(key) && typeof id === "string" && ABOUT_ID.test(id))) {
      return false;
    }
  }
  if (send !== undefined) {
    if (!isPlainObject(send) || Object.keys(send).some((key) => key !== "answer" && key !== "kind")) return false;
    if ((send.answer !== "draft_only" && send.answer !== "ask") || typeof send.kind !== "string" ||
        !REASON_CODE.test(send.kind)) {
      return false;
    }
  }
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_DRAFT_BYTES;
}

/// An answer worked out inside a synchronous storage transaction, sent once the transaction has committed.
type SyncAnswer = { status: number; body: unknown };

/// The routes whose writes change what the shop's task list shows (task-listing.ts), and so what its desktops show: the
/// task itself, its commands, a run claimed, a run's asks, its draft and its end, a sweep of runs that ran out, an action
/// proposed, decided, begun or settled, and a request decided. A run's progress (its heartbeats, steps and events) is left
/// out: its start, its draft, its asks and its end are what the screens show, and progress would ping every few seconds
/// while a job runs. Reads, the wipe and the prune are left out too: the wipe closes the shop's feed itself, and a prune
/// only ages out what no screen shows.
const FEED_ROUTES =
  /^(PUT \/|POST \/commands|POST \/attempts|POST \/attempts\/sweep|POST \/attempts\/[^/]+\/(finish|end|ask|ask-submit|ask-books|draft)|POST \/actions|POST \/actions\/[^/]+\/(decision|begin|settle)|POST \/requests\/[^/]+\/(decision|allowance))$/;

/// Whether a write to this route, once it succeeded, tells the shop's live feed (`FEED_ROUTES`).
export function touchesFeed(method: string, pathname: string): boolean {
  return FEED_ROUTES.test(`${method} ${pathname}`);
}

/// Authoritative cloud copy of one SparkTaskRecord. SQLite-backed. Every caller is
/// already authenticated in index.ts; this object validates shape, transitions,
/// revisions, and write rate per record.
export class TaskObject extends DurableObject {
  /// Static so tests can shorten it, as the relay's are (feed-touch.ts `FEED_QUIET_MS`).
  static feedQuietMs = FEED_QUIET_MS;

  /// Until when this task tells its shop nothing: its shop said nobody follows it. Held in memory only, so a task object
  /// that wakes again asks once more.
  private feedQuietUntil = 0;

  /// Every request goes to `route`, and a write that changed what the shop's screens read tells the shop's object, which
  /// pings its live feed (feed.ts). The call is never waited on and can fail nothing: the task's caller has its answer
  /// first, and the desktops' one-minute read stands whatever becomes of it. This is the one extra call the feed costs a
  /// task, and none while the shop has nobody following it, beyond one a minute.
  override async fetch(request: Request): Promise<Response> {
    // A write that leaves the task failed, from any state but failed, is a job its owner hears of by push (item 349,
    // workspace-push.ts). The state before is read only for writes, and both reads are the object's own storage.
    const before = request.method === "GET" ? null : await this.stateNow().catch(() => null);
    const response = await this.route(request);
    if (response.ok && touchesFeed(request.method, new URL(request.url).pathname)) this.touchFeed(request);
    if (request.method !== "GET" && response.ok && before !== "failed") this.pushIfFailed(request);
    return response;
  }

  /// The task's state as stored, read without the legacy migration `load` may write, or null with no task.
  private async stateNow(): Promise<string | null> {
    const doc = await this.ctx.storage.get<TaskDocJSON>("task");
    if (doc) return doc.state;
    return (await this.ctx.storage.get<TaskRecordJSON>("record"))?.state ?? null;
  }

  /// Tells the task's workspace that its job failed, if it did. Never waited on, and it can fail nothing: the push is a
  /// nudge, and the task's own answer stands whatever becomes of it.
  private pushIfFailed(request: Request): void {
    this.ctx.waitUntil((async () => {
      const doc = await this.load();
      if (doc?.state !== "failed") return;
      await notifyEvent(this.tenantEnv, this.ownerOf(doc, request), "job_failed");
    })().catch(() => undefined));
  }

  /// Tells the task's shop that the task changed, unless the shop said a moment ago that nobody follows it. The shop is
  /// the task's own tenant, as for its approval requests (`ownerOf`).
  private touchFeed(request: Request): void {
    if (Date.now() < this.feedQuietUntil) return;
    this.ctx.waitUntil((async () => {
      const doc = await this.load();
      if (!doc) return;
      const listening = await touchFeed(this.tenantEnv, this.ownerOf(doc, request));
      if (listening === 0) this.feedQuietUntil = Date.now() + TaskObject.feedQuietMs;
    })().catch(() => undefined));
  }

  private async route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      const doc = await this.load();
      if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
      return Response.json(doc);
    }
    if (request.method === "GET" && url.pathname === "/export") {
      // One task's full history for tenant export: the document, the event
      // log with its compaction floor, every action proposal, and every
      // attempt. One tenancy check covers the bundle; proposals from another
      // tenant are filtered rather than trusted to the task's. Attempts are
      // capped with a flag, because claims grow without bound while the log
      // and the proposal set stay small by construction.
      const doc = await this.load();
      if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
      const events = (await this.ctx.storage.get<TaskEventJSON[]>("events")) ?? [];
      const eventFloor = (await this.ctx.storage.get<number>("eventFloor")) ?? 0;
      const actions: ActionProposalJSON[] = [];
      for (const [, value] of await this.ctx.storage.list({ prefix: "action:" })) {
        const action = value as ActionProposalJSON;
        if (!this.foreignAction(action, request)) actions.push(action);
      }
      const attemptEntries = await this.ctx.storage.list({ prefix: "attempt:" });
      const allAttempts = [...attemptEntries.values()].map((value) => value as AttemptJSON);
      const truncated = allAttempts.length > MAX_EXPORT_ATTEMPTS;
      // Each approval request a worker opened shares its action's id, so it
      // goes out exactly when its action does.
      const requests: ApprovalRecord[] = [];
      for (const [, value] of await this.ctx.storage.list({ prefix: "request:" })) {
        const record = value as ApprovalRecord;
        if (actions.some((action) => action.id === record.request.id)) requests.push(record);
      }
      return Response.json({
        task: doc,
        events,
        eventFloor,
        actions,
        attempts: allAttempts.slice(0, MAX_EXPORT_ATTEMPTS),
        attemptsTruncated: truncated,
        requests,
        drafts: await this.drafts(),
      });
    }
    if (request.method === "GET" && url.pathname === "/listing") {
      // One task as the shop's task list gives it (task-listing.ts): what the lists show, built here so the rest of the
      // log, the runs' steps and every older draft never leave the task. One tenancy check covers it, and proposals of
      // another tenant are left out, as in the export. Runs are read no further than the list keeps, so a task claimed
      // again and again costs a page no more than the export's cap; the ones kept are the export's, in the same order.
      const doc = await this.load();
      if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
      const actions: ActionProposalJSON[] = [];
      for (const [, value] of await this.ctx.storage.list({ prefix: "action:" })) {
        const action = value as ActionProposalJSON;
        if (!this.foreignAction(action, request)) actions.push(action);
      }
      const attempts = await this.ctx.storage.list<AttemptJSON>({ prefix: "attempt:", limit: MAX_LISTED_ATTEMPTS + 1 });
      return Response.json(listingOf({
        task: doc,
        events: (await this.ctx.storage.get<TaskEventJSON[]>("events")) ?? [],
        actions,
        attempts: [...attempts.values()],
        drafts: await this.drafts(),
      }));
    }
    if (request.method === "GET" && url.pathname === "/events") {
      return this.replay(request, url);
    }
    if (request.method === "GET" && url.pathname === "/drafts") {
      const doc = await this.load();
      if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
      return Response.json({ drafts: await this.drafts() });
    }
    if (request.method === "DELETE" && url.pathname === "/wipe") {
      // Tenant deletion, worker-orchestrated. The headers are set by the
      // worker, which never copies client headers through, so reaching here
      // already means the caller's tenant was verified at the route. The
      // tenant rides x-tenant so an id planted in the caller's index cannot
      // destroy state this tenant does not own: a foreign task answers
      // notOwned and stays for its real owner, while the caller's own
      // deletion still completes.
      if (request.headers.get("x-wipe") !== "1") {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      const doc = await this.load();
      if (doc && this.foreign(doc, request)) {
        return Response.json({ wiped: false, notOwned: true });
      }
      await this.ctx.storage.deleteAll();
      // The alarm closes outpost rows, and a wiped task has none; one that fired anyway would find no task and stop.
      await this.ctx.storage.deleteAlarm();
      return Response.json({ wiped: true });
    }
    if (request.method === "POST" && url.pathname === "/prune") {
      // Retention sweep, worker-orchestrated like /wipe above: the header is
      // set by the worker, which never copies client headers through. The
      // clock arrives in the worker-built body; a missing or unusable value
      // falls back to the server clock, so no caller can age records out
      // early. Only finished attempts with a known finish time and dead
      // (rejected/expired) proposals past the ops-metadata window go: the
      // task document, the event log, idempotency records, and
      // confirmed/failed/unknown proposals stay, because duplicates replay
      // receipts off them and reconciliation reads the unknowns.
      if (request.headers.get("x-prune") !== "1") {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      // The same ownership rule as /wipe: a planted foreign id in the
      // caller's index must not age out records the caller does not own.
      const doc = await this.load();
      if (doc && this.foreign(doc, request)) {
        return Response.json({ wiped: false, notOwned: true });
      }
      let nowMs = Date.now();
      try {
        const body = (await request.json()) as { nowMs?: unknown };
        if (typeof body.nowMs === "number" && Number.isFinite(body.nowMs)) nowMs = body.nowMs;
      } catch {
        // No body on the worker-built call is fine; the server clock stands.
      }
      // The shop whose lookup lists this task's requests, as `openingInLookup` wrote them. A task with no document holds
      // no proposal, so it has nothing to tell a lookup.
      return Response.json(await this.pruneExpired(nowMs, doc ? { tenant: this.ownerOf(doc, request), taskId: doc.id } : null));
    }
    if (request.method === "POST" && url.pathname === "/detach-company") {
      return this.detachCompany(request);
    }
    if (request.method === "POST" && url.pathname === "/actions") {
      return this.proposeAction(request);
    }
    const actionRead = url.pathname.match(/^\/actions\/([^/]+)$/);
    if (request.method === "GET" && actionRead) {
      const actionId = actionRead[1];
      if (!actionId) return Response.json({ error: "invalid_request" }, { status: 400 });
      return this.readAction(request, actionId);
    }
    const actionDecision = url.pathname.match(/^\/actions\/([^/]+)\/decision$/);
    if (request.method === "POST" && actionDecision) {
      const actionId = actionDecision[1];
      if (!actionId) return Response.json({ error: "invalid_request" }, { status: 400 });
      return this.decideAction(request, actionId);
    }
    const actionBegin = url.pathname.match(/^\/actions\/([^/]+)\/begin$/);
    if (request.method === "POST" && actionBegin) {
      const actionId = actionBegin[1];
      if (!actionId) return Response.json({ error: "invalid_request" }, { status: 400 });
      return this.beginDispatch(request, actionId);
    }
    const actionSettle = url.pathname.match(/^\/actions\/([^/]+)\/settle$/);
    if (request.method === "POST" && actionSettle) {
      const actionId = actionSettle[1];
      if (!actionId) return Response.json({ error: "invalid_request" }, { status: 400 });
      return this.settleDispatch(request, actionId);
    }
    if (request.method === "PUT" && url.pathname === "/") {
      const parsed = await readJsonBody<TaskRecordJSON>(request, MAX_BODY_BYTES);
      if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
      const { raw, value: body } = parsed;
      if (!body?.id || typeof body.id !== "string") {
        return Response.json({ error: "id_required" }, { status: 400 });
      }
      const routeID = request.headers.get("x-task-id");
      if (routeID && routeID !== body.id) {
        return Response.json({ error: "id_mismatch" }, { status: 400 });
      }
      if (body.location !== "cloud") return Response.json({ error: "cloud_tasks_only" }, { status: 400 });
      if (!KNOWN_STATES.has(body.state)) return Response.json({ error: "unknown_state" }, { status: 400 });
      if (!KNOWN_FUNDING.has(body.funding)) return Response.json({ error: "unknown_funding" }, { status: 400 });
      // Authoritative tenancy comes from the x-tenant header the worker sets
      // from the verified session — never from the client body. Overwriting
      // here keeps direct object callers and stale clients from clearing or
      // spoofing tenantId; the empty header is the tenantless operator path.
      const headerTenant = request.headers.get("x-tenant") ?? "";
      if (headerTenant) body.tenantId = headerTenant;
      // Company scope is stamped the same way: the worker verifies
      // membership and the tasks.create grant, then asserts the company in
      // x-company-verified. Scope is sticky: omitting it preserves the
      // stored company, and only a verified assertion can set or move it —
      // direct object callers cannot self-assign, move, or strip scope.
      const verifiedCompany = request.headers.get("x-company-verified") ?? "";
      if (verifiedCompany && !isValidCompanyId(verifiedCompany)) {
        return Response.json({ error: "invalid_company_id" }, { status: 400 });
      }

      const stored = await this.load();
      if (stored && this.foreign(stored, request)) {
        return Response.json({ error: "not_found" }, { status: 404 });
      }
      if (verifiedCompany) {
        body.companyId = verifiedCompany;
        if (stored?.companyId && stored.companyId !== verifiedCompany) {
          return Response.json(
            { error: "company_changed", current: stored.companyId },
            { status: 409 },
          );
        }
      } else if (body.companyId !== stored?.companyId) {
        if (body.companyId === undefined && stored?.companyId) {
          body.companyId = stored.companyId;
        } else {
          return Response.json({ error: "company_not_verified" }, { status: 400 });
        }
      }
      const idempotencyKey = request.headers.get("idempotency-key");
      const hash = await requestHash(
        "PUT",
        request.headers.get("x-route") ?? "PUT /v1/tasks/:id",
        raw,
      );
      const replayed = await this.checkIdem(idempotencyKey, hash);
      if (replayed) return replayed;

      if (stored) {
        if (request.headers.get("x-create-only") === "1") {
          return Response.json({ error: "already_exists" }, { status: 409 });
        }
        const expected = request.headers.get("x-expected-rev");
        if (expected !== null) {
          const want = Number(expected);
          if (!Number.isInteger(want) || want < 0) {
            return Response.json({ error: "invalid_revision" }, { status: 400 });
          }
          if (want !== stored.rev) {
            return Response.json(
              { error: "stale_revision", current: stored.rev },
              { status: 409 },
            );
          }
        }
        if (!canTransition(stored.state, body.state)) {
          return Response.json(
            { error: "illegal_transition", from: stored.state, to: body.state },
            { status: 409 },
          );
        }
      }
      if (body.state === "completed") {
        const criteria = Array.isArray(body.criteria) ? body.criteria : [];
        if (criteria.length === 0 || !criteria.every((c) => c && c.satisfied === true)) {
          return Response.json({ error: "criteria_unsatisfied" }, { status: 409 });
        }
        // Evidence, not claims: a satisfied criterion names its prover — a
        // human acceptance or a deterministic check. Anything else is a model
        // asserting its own success, which never completes a task.
        if (!criteria.every((c) => c.by === "human" || (typeof c.by === "string" && c.by.startsWith("check:")))) {
          return Response.json({ error: "criteria_unverified" }, { status: 409 });
        }
      }
      // Managed compute has no ledger behind it yet: fail closed instead of running
      // work nobody can bill. BYOK and local-provider funding carry no GoSpark cost.
      if (body.funding === "managedAI" && (body.state === "running" || body.state === "verifying")) {
        return Response.json({ error: "managed_billing_not_configured" }, { status: 403 });
      }
      const stamps = await this.takeWriteStamp();
      if (stamps === null) {
        return Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } });
      }
      const doc = await this.commit(stored, body, stamps, "put");
      await this.storeIdem(idempotencyKey, hash, 200, doc);
      return Response.json(doc);
    }
    if (request.method === "POST" && url.pathname === "/commands") {
      return this.command(request);
    }
    if (request.method === "POST" && url.pathname === "/attempts") {
      return this.claimAttempt(request);
    }
    const attemptMatch = url.pathname.match(/^\/attempts\/([^/]+)\/(heartbeat|steps|finish)$/);
    if (request.method === "POST" && attemptMatch) {
      const attemptId = attemptMatch[1];
      const action = attemptMatch[2];
      if (!attemptId || !action) return Response.json({ error: "invalid_request" }, { status: 400 });
      return this.mutateAttempt(request, attemptId, action);
    }
    // The worker adapter contract (job-flow.ts). No public route reaches these
    // paths: the control plane calls them in code, with the attempt's fence
    // for what the worker does, and with `x-control` for what the control
    // plane does on its own.
    if (request.method === "POST" && url.pathname === "/attempts/sweep") {
      return this.sweepAttempts(request);
    }
    const attemptJob = url.pathname.match(
      /^\/attempts\/([^/]+)\/(events|ask|ask-submit|ask-books|draft|end|outpost-events|outpost-close)$/);
    if (request.method === "POST" && attemptJob) {
      const attemptId = attemptJob[1];
      if (!attemptId) return Response.json({ error: "invalid_request" }, { status: 400 });
      if (attemptJob[2] === "events") return this.reportEvents(request, attemptId);
      if (attemptJob[2] === "outpost-events") return this.outpostEvents(request, attemptId);
      if (attemptJob[2] === "outpost-close") return this.outpostClose(request, attemptId);
      if (attemptJob[2] === "ask") return this.askApproval(request, attemptId);
      if (attemptJob[2] === "ask-submit") return this.askSubmit(request, attemptId);
      if (attemptJob[2] === "ask-books") return this.askBooks(request, attemptId);
      if (attemptJob[2] === "draft") return this.storeDraft(request, attemptId);
      return this.endAttempt(request, attemptId);
    }
    if (request.method === "GET" && url.pathname === "/attempts/current") return this.currentAttempt(request);
    // The owner's next step for a job that ended badly (item 237o2, jobs-next.ts): control plane only.
    if (request.method === "POST" && url.pathname === "/next") return this.takeNext(request);
    if (request.method === "POST" && url.pathname === "/next/forget") return this.forgetNext(request);
    const nextRead = url.pathname.match(/^\/next\/([^/]+)$/);
    if (request.method === "GET" && nextRead) return this.readNext(request, nextRead[1] ?? "");
    if (request.method === "GET" && url.pathname === "/requests") return this.listRequests(request, url);
    const requestItem = url.pathname.match(/^\/requests\/([^/]+)(\/decision|\/allowance)?$/);
    if (requestItem) {
      const requestId = requestItem[1];
      if (!requestId) return Response.json({ error: "invalid_request" }, { status: 400 });
      if (request.method === "GET" && !requestItem[2]) return this.readRequest(request, requestId);
      if (request.method === "POST" && requestItem[2] === "/decision") {
        return this.reportTallies(await this.decideRequest(request, requestId));
      }
      if (request.method === "POST" && requestItem[2] === "/allowance") return this.settleByAllowance(request, requestId);
    }
    return new Response("Method Not Allowed", { status: 405 });
  }

  /// Every attempt route below works out its answer inside one synchronous
  /// storage transaction (the synchronous KV API of a SQLite-backed object),
  /// so its checks and writes see one state and commit together: no other
  /// request runs in between, and a throw rolls all of it back. Bodies are
  /// read first, because reading one is I/O that lets other requests in.
  private respond(answer: SyncAnswer): Response {
    return Response.json(answer.body, { status: answer.status });
  }

  /// The task document inside a transaction, with the same tenancy rules as
  /// `foreignForWrite`. Load the document once beforehand (`load`) so a
  /// prototype-era record is migrated before anything here reads it.
  private writableDocSync(kv: SyncKvStorage, request: Request): TaskDocJSON | SyncAnswer {
    const doc = kv.get<TaskDocJSON>("task");
    if (!doc || this.foreign(doc, request)) return { status: 404, body: { error: "not_found" } };
    if (doc.companyId && request.headers.get("x-tenant") && request.headers.get("x-company-writer") !== doc.companyId) {
      return { status: 403, body: { error: "grant_required" } };
    }
    return doc;
  }

  /// The checks every fenced attempt call makes (`mutateAttempt`): the attempt is active, the fence is its holder's,
  /// and neither the lease nor the deadline has lapsed. Ending an attempt stays open once its task is settled, as
  /// finishing does; anything else is refused then.
  private liveAttemptSync(
    kv: SyncKvStorage,
    doc: TaskDocJSON,
    attemptId: string,
    fence: unknown,
    nowS: number,
    ending = false,
  ): { ok: true; attempt: AttemptJSON } | { ok: false; answer: SyncAnswer } {
    const refuse = (status: number, error: string) => ({ ok: false as const, answer: { status, body: { error } } });
    const attempt = kv.get<AttemptJSON>(`attempt:${attemptId}`);
    if (!attempt) return refuse(404, "not_found");
    if (attempt.status !== "active") return refuse(409, "stale_attempt");
    if (typeof attempt.fence !== "string" || fence !== attempt.fence) return refuse(409, "fence_mismatch");
    if (attempt.leaseUntil <= nowS || attempt.deadline <= nowS) return refuse(409, "lease_expired");
    if (!ending && isSettled(doc)) return refuse(409, "task_settled");
    return { ok: true, attempt };
  }

  /// The attempt that holds the task now, for approval-core's binding: the newest claim, while it is active and
  /// neither its lease nor its deadline has lapsed. A worker that stopped reporting therefore stops holding the task
  /// the moment its lease lapses, before anything sweeps it. When nothing holds it, `NO_ATTEMPT`.
  ///
  /// The one exception is a worker that asked and stopped until the owner answers (`awaiting_owner`): it did not go
  /// silent, it handed the next step to a person, who may take longer than any attempt's deadline. It holds the task
  /// until a newer claim, so its requests stay open until their own expiry. It can do nothing itself meanwhile, since
  /// every fenced call needs an active attempt.
  private runningAttemptSync(kv: SyncKvStorage, nowS: number): string {
    const id = kv.get<string>("current-attempt");
    if (!id) return NO_ATTEMPT;
    const attempt = kv.get<AttemptJSON>(`attempt:${id}`);
    if (attempt?.outcome === "awaiting_owner") return id;
    if (!attempt || attempt.status !== "active" || attempt.leaseUntil <= nowS || attempt.deadline <= nowS) {
      return NO_ATTEMPT;
    }
    return id;
  }

  /// `appendEvent` for a transaction: entries outside a document revision, in one write with the compaction floor.
  /// Answers the log's new tip.
  private appendEventsSync(
    kv: SyncKvStorage,
    doc: TaskDocJSON,
    entries: { kind: "updated" | "agent"; via: string; attemptId?: string; event?: unknown }[],
  ): number {
    const prior = kv.get<TaskEventJSON[]>("events") ?? [];
    const floor = kv.get<number>("eventFloor") ?? 0;
    let seq = prior.length > 0 ? (prior[prior.length - 1]?.seq ?? floor) : floor;
    const at = new Date().toISOString();
    const grown: TaskEventJSON[] = [
      ...prior,
      ...entries.map((entry) => ({
        seq: ++seq,
        kind: entry.kind,
        at,
        from: doc.state,
        to: doc.state,
        rev: doc.rev,
        via: entry.via,
        ...(entry.attemptId !== undefined ? { attemptId: entry.attemptId } : {}),
        ...(entry.event !== undefined ? { event: entry.event } : {}),
      })),
    ];
    const dropped = grown.length - MAX_EVENTS;
    const events = dropped > 0 ? grown.slice(dropped) : grown;
    const first = events[0];
    kv.put("events", events);
    kv.put("eventFloor", dropped > 0 && first ? first.seq - 1 : floor);
    return seq;
  }

  /// `takeWriteStamp` for a transaction.
  private takeWriteStampSync(kv: SyncKvStorage): number[] | null {
    const now = Date.now();
    const recent = (kv.get<number[]>("writeStamps") ?? []).filter((t) => t > now - 60_000);
    if (recent.length >= MAX_WRITES_PER_MINUTE) return null;
    recent.push(now);
    return recent;
  }

  /// `POST /attempts/:id/events` with `{ fence, events }`: what the worker did, as agent events, appended to the
  /// task's log in the order given and kept exactly as they arrived. A report is a sign of life too, so it extends
  /// the lease as a heartbeat does.
  private async reportEvents(request: Request, attemptId: string): Promise<Response> {
    const parsed = await readJsonBody<{ fence?: unknown; events?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { fence, events } = parsed.value;
    if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS_PER_REPORT ||
        !events.every(isAgentEvent)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = this.writableDocSync(kv, request);
      if ("status" in doc) return doc;
      const nowS = Date.now() / 1000;
      const live = this.liveAttemptSync(kv, doc, attemptId, fence, nowS);
      if (!live.ok) return live.answer;
      const stamps = this.takeWriteStampSync(kv);
      if (stamps === null) return { status: 429, body: { error: "rate_limited" } };
      const leaseUntil = nowS + LEASE_SECONDS;
      kv.put(`attempt:${attemptId}`, { ...live.attempt, leaseUntil } satisfies AttemptJSON);
      kv.put("writeStamps", stamps);
      const tip = this.appendEventsSync(kv, doc, events.map((event) => ({ kind: "agent" as const,
        via: `attempt:events:${attemptId}`, attemptId, event })));
      return { status: 200, body: { stored: events.length, leaseUntil, tip } };
    }));
  }

  /// `POST /attempts/:id/outpost-events` with `{ events }` and `x-control`: what an outpost did for the attempt (a
  /// browser step's outcome, browser-control.ts), as agent events the control plane appends to the task's log on the
  /// outpost's behalf. Only while the attempt still runs: active, neither its lease nor its deadline passed, its task not
  /// settled. It needs no fence, since an outpost never holds one, and unlike the worker's own report it never extends
  /// the lease, so an outpost can never keep a silent worker's attempt alive.
  ///
  /// `closeAt`, in epoch ms, is when a row these events start is closed if nothing ends it first (the step's expiry; at
  /// most ten minutes ahead, two when absent). Each tool call is one row, ended once (`OutpostRowJSON`): a batch that
  /// would end a row already ended is refused whole, 409 `row_ended`, and lands nothing, so a late report after the
  /// row's close changes nothing in the log.
  private async outpostEvents(request: Request, attemptId: string): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<{ events?: unknown; closeAt?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { events, closeAt } = parsed.value;
    if (!Array.isArray(events) || events.length === 0 || events.length > MAX_OUTPOST_EVENTS ||
        !events.every(isAgentEvent) || (closeAt !== undefined && (typeof closeAt !== "number" || !Number.isFinite(closeAt)))) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    const answer = this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = this.writableDocSync(kv, request);
      if ("status" in doc) return doc;
      const nowMs = Date.now();
      const nowS = nowMs / 1000;
      const attempt = kv.get<AttemptJSON>(`attempt:${attemptId}`);
      if (!attempt) return { status: 404, body: { error: "not_found" } };
      if (attempt.status !== "active") return { status: 409, body: { error: "stale_attempt" } };
      if (attempt.leaseUntil <= nowS || attempt.deadline <= nowS) return { status: 409, body: { error: "lease_expired" } };
      if (isSettled(doc)) return { status: 409, body: { error: "task_settled" } };
      const closing = Math.min(Math.max(closeAt ?? nowMs + DEFAULT_OUTPOST_ROW_OPEN_MS, nowMs), nowMs + MAX_OUTPOST_ROW_OPEN_MS);
      const rows = this.planOutpostRowsSync(kv, attemptId, events, closing, nowMs);
      if ("status" in rows) return rows;
      const stamps = this.takeWriteStampSync(kv);
      if (stamps === null) return { status: 429, body: { error: "rate_limited" } };
      kv.put("writeStamps", stamps);
      for (const [id, row] of rows) kv.put(`${OUTPOST_ROW}${id}`, row);
      const tip = this.appendEventsSync(kv, doc, events.map((event) => ({ kind: "agent" as const,
        via: `attempt:outpost:${attemptId}`, attemptId, event })));
      return { status: 200, body: { stored: events.length, tip } };
    });
    if (answer.status === 200) await this.armOutpostRows();
    return this.respond(answer);
  }

  /// The rows a batch of an outpost's events starts and ends, in the order given, as they are to be stored; or the
  /// refusal: `row_ended` when an event ends a row already ended, `wrong_attempt` when a call id is another attempt's
  /// row, `too_many_rows` when the task would keep more than MAX_OUTPOST_ROWS. A second start of a row changes nothing,
  /// as readers keep one row per call id. Ended rows past their keep time are pruned first.
  private planOutpostRowsSync(kv: SyncKvStorage, attemptId: string, events: unknown[], closeAt: number, nowMs: number):
    Map<string, OutpostRowJSON> | SyncAnswer {
    const changed = new Map<string, OutpostRowJSON>();
    const added = new Set<string>();
    for (const event of events) {
      const id = toolEventId(event);
      if (id === null) continue;
      const row = changed.get(id) ?? kv.get<OutpostRowJSON>(`${OUTPOST_ROW}${id}`);
      if (row && row.attemptId !== attemptId) return { status: 409, body: { error: "wrong_attempt" } };
      if (row?.endedAt != null) {
        if (endsCall(event)) return { status: 409, body: { error: "row_ended" } };
        continue;
      }
      if (!row) added.add(id);
      if (endsCall(event)) changed.set(id, { attemptId, closeAt: row?.closeAt ?? nowMs, endedAt: nowMs });
      else if (!row) changed.set(id, { attemptId, closeAt, endedAt: null });
    }
    if (added.size === 0) return changed;
    this.pruneOutpostRowsSync(kv, nowMs);
    const kept = [...kv.list<OutpostRowJSON>({ prefix: OUTPOST_ROW })].length;
    // A row that starts and ends in this one batch is stored whole (already ended), so it never keeps the alarm or a
    // run open: it is how a step whose own start was refused at the limit still lands its outcome. It counts against a
    // higher ceiling, so the limit stays a limit.
    let ended = 0;
    for (const id of added) if (changed.get(id)?.endedAt != null) ended += 1;
    const running = added.size - ended;
    if ((running > 0 && kept + running > MAX_OUTPOST_ROWS) || kept + running + ended > MAX_OUTPOST_ROWS + MAX_OUTPOST_ENDED_HEADROOM) {
      return { status: 409, body: { error: "too_many_rows" } };
    }
    return changed;
  }

  /// Deletes the records of rows that ended and whose keep time has passed.
  private pruneOutpostRowsSync(kv: SyncKvStorage, nowMs: number): void {
    for (const [key, row] of [...kv.list<OutpostRowJSON>({ prefix: OUTPOST_ROW })]) {
      if (row.endedAt !== null && row.closeAt + OUTPOST_ROW_KEEP_MS < nowMs) kv.delete(key);
    }
  }

  /// Ends every running row `pick` names with the end it answers, in one append, and marks each ended. Answers how many
  /// it ended. The attempt need not run: these ends are the control plane's own word that a step's report did not land,
  /// and carry only a code.
  private closeOutpostRowsSync(kv: SyncKvStorage, doc: TaskDocJSON, nowMs: number,
    pick: (row: OutpostRowJSON, id: string) => Record<string, unknown> | null): number {
    const entries: { kind: "agent"; via: string; attemptId: string; event: Record<string, unknown> }[] = [];
    for (const [key, row] of [...kv.list<OutpostRowJSON>({ prefix: OUTPOST_ROW })]) {
      if (row.endedAt !== null) continue;
      const event = pick(row, key.slice(OUTPOST_ROW.length));
      if (!event) continue;
      kv.put(key, { ...row, endedAt: nowMs } satisfies OutpostRowJSON);
      entries.push({ kind: "agent", via: `attempt:outpost:${row.attemptId}`, attemptId: row.attemptId, event });
    }
    if (entries.length > 0) this.appendEventsSync(kv, doc, entries);
    return entries.length;
  }

  /// Whether an attempt still runs, by the rules `outpostEvents` lands by.
  private attemptRunsSync(kv: SyncKvStorage, doc: TaskDocJSON, attemptId: string, nowS: number): boolean {
    const attempt = kv.get<AttemptJSON>(`attempt:${attemptId}`);
    return attempt !== undefined && attempt.status === "active" && attempt.leaseUntil > nowS && attempt.deadline > nowS &&
      !isSettled(doc);
  }

  /// Sets the object's alarm to the earliest close time of a running row, or clears it when none runs. Rows are the only
  /// thing this object's alarm is for.
  private async armOutpostRows(): Promise<void> {
    let earliest: number | null = null;
    for (const [, row] of [...this.ctx.storage.kv.list<OutpostRowJSON>({ prefix: OUTPOST_ROW })]) {
      if (row.endedAt === null && (earliest === null || row.closeAt < earliest)) earliest = row.closeAt;
    }
    if (earliest === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(earliest);
  }

  /// The alarm: every running row whose close time has passed ends now, as the step's report can no longer come (the
  /// vault takes none after the step's expiry): `attempt_ended` when its attempt no longer runs, `step_expired` when it
  /// does. Both are cut off, as the outcome is unknown: the outpost may have done the step and died before it said so.
  /// A task wiped meanwhile has nothing to close.
  override async alarm(): Promise<void> {
    if (!(await this.load())) return;
    this.ctx.storage.transactionSync(() => {
      const kv = this.ctx.storage.kv;
      const doc = kv.get<TaskDocJSON>("task");
      if (!doc) return;
      const nowMs = Date.now();
      this.closeOutpostRowsSync(kv, doc, nowMs, (row, id) => row.closeAt > nowMs ? null
        : closingEnd(id, this.attemptRunsSync(kv, doc, row.attemptId, nowMs / 1000) ? "step_expired" : "attempt_ended",
          "unknown"));
      this.pruneOutpostRowsSync(kv, nowMs);
    });
    await this.armOutpostRows();
  }

  /// `POST /attempts/:id/outpost-close` with `{ stepId, code, outcome? }` and `x-control`: the control plane took back a
  /// step's report (browser-control.ts, `takeReport`), so the step's row ends now rather than at its close time. It ends
  /// cut off with `code`, or, with `outcome: "failed"`, failed with `code` as the outpost's own failure. Only a running
  /// row of this attempt is ended; any other answers `{ closed: false }` and changes nothing, so the end lands once
  /// whoever gets there first. Open whether or not the attempt still runs, and never rate limited: a row must always be
  /// able to end. It never extends the lease.
  private async outpostClose(request: Request, attemptId: string): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<{ stepId?: unknown; code?: unknown; outcome?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { stepId, code, outcome } = parsed.value;
    if (typeof stepId !== "string" || stepId.length === 0 || stepId.length > MAX_ROW_ID || typeof code !== "string" ||
        !REASON_CODE.test(code) || (outcome !== undefined && outcome !== "failed")) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    const answer = this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = this.writableDocSync(kv, request);
      if ("status" in doc) return doc;
      if (!kv.get<AttemptJSON>(`attempt:${attemptId}`)) return { status: 404, body: { error: "not_found" } };
      const closed = this.closeOutpostRowsSync(kv, doc, Date.now(), (row, id) => id === stepId && row.attemptId === attemptId
        ? closingEnd(id, code, outcome === "failed" ? "failed" : "unknown") : null);
      return { status: 200, body: { closed: closed > 0 } };
    });
    if (answer.status === 200) await this.armOutpostRows();
    return this.respond(answer);
  }

  /// `POST /attempts/:id/draft` with `{ fence, draft }`: what the worker wrote, kept on the task under its attempt for
  /// the owner to read. One per attempt: a second is refused, so a retried write never leaves two. Like a report, it is
  /// a sign of life and extends the lease. It proposes nothing and opens no request.
  private async storeDraft(request: Request, attemptId: string): Promise<Response> {
    const parsed = await readJsonBody<{ fence?: unknown; draft?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { fence, draft } = parsed.value;
    if (!isDraft(draft)) return Response.json({ error: "invalid_request" }, { status: 400 });
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = this.writableDocSync(kv, request);
      if ("status" in doc) return doc;
      const nowMs = Date.now();
      const nowS = nowMs / 1000;
      const live = this.liveAttemptSync(kv, doc, attemptId, fence, nowS);
      if (!live.ok) return live.answer;
      if (kv.get(`draft:${attemptId}`) !== undefined) return { status: 409, body: { error: "draft_exists" } };
      const stamps = this.takeWriteStampSync(kv);
      if (stamps === null) return { status: 429, body: { error: "rate_limited" } };
      const kept: DraftJSON = {
        attemptId,
        member: draft.member,
        job: draft.job,
        text: draft.text,
        ...(draft.about !== undefined ? { about: draft.about } : {}),
        ...(draft.send !== undefined ? { send: draft.send } : {}),
        at: new Date(nowMs).toISOString(),
      };
      kv.put(`draft:${attemptId}`, kept);
      kv.put(`attempt:${attemptId}`, { ...live.attempt, leaseUntil: nowS + LEASE_SECONDS } satisfies AttemptJSON);
      kv.put("writeStamps", stamps);
      this.appendEventsSync(kv, doc, [{ kind: "updated", via: `attempt:draft:${attemptId}` }]);
      return { status: 200, body: kept };
    }));
  }

  /// The task's drafts, oldest first.
  private async drafts(): Promise<DraftJSON[]> {
    const drafts = [...(await this.ctx.storage.list<DraftJSON>({ prefix: "draft:" })).values()];
    return drafts.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  }

  /// `POST /attempts/:id/ask` with `{ fence, action }`: the worker stops before an external write and proposes the
  /// exact action. In one transaction the action is stored as a proposal bound to its request, and the request is
  /// opened through approval-core: the kind set from the operation, the two options, an expiry with the action's,
  /// and the stamp of the asking attempt. Only the attempt that holds the task may ask, since a request from any
  /// other would be superseded the moment it opened.
  private async askApproval(request: Request, attemptId: string): Promise<Response> {
    const parsed = await readJsonBody<{ fence?: unknown; action?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const checked = await proposalFields(parsed.value.action);
    if (!checked.ok) return Response.json({ error: checked.error }, { status: 400 });
    const kind = WORKER_OPERATIONS.has(checked.fields.operationType)
      ? REQUEST_KINDS[checked.fields.operationType]
      : undefined;
    if (!kind) return Response.json({ error: "unsupported_operation" }, { status: 400 });
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.openAsked(request, attemptId, parsed.value.fence, checked.fields, (proposal) => ({
      kind,
      detail: {
        actionId: proposal.id,
        operationType: proposal.operationType,
        targetResourceId: proposal.targetResourceId,
        payloadHash: proposal.payloadHash,
      },
    }));
  }

  /// `POST /attempts/:id/ask-submit` with exactly `{ fence, write, site, expiresAt }`: a worker's browser write
  /// (browser-writes.ts), after the control plane ran member-grants' `decide` and checked the write's sign-in. The write
  /// is checked again here and stored as an immutable proposal whose payload is the write with the site's name, and its
  /// request opened in the same transaction: of the kind the fixed table gives the write's action, never one the caller
  /// names (a body naming a kind, or anything else, is refused), with a detail naming the site, the page, the form and
  /// every value, and the control plane's own sentence saying so. Only the attempt that holds the task may ask.
  private async askSubmit(request: Request, attemptId: string): Promise<Response> {
    const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    const keys = isPlainObject(body) ? Object.keys(body) : [];
    const write = isPlainObject(body) ? submitWriteOf(body.write) : "invalid_write";
    const site = isPlainObject(body) && typeof body.site === "string" ? body.site.trim() : "";
    const expiresAt = isPlainObject(body) && typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : Number.NaN;
    const nowMs = Date.now();
    if (keys.length !== 4 || !["fence", "write", "site", "expiresAt"].every((key) => keys.includes(key)) ||
        typeof write === "string" || site.length === 0 || [...site].length > 80 || /[\u0000-\u001f\u007f]/.test(site) ||
        !Number.isFinite(expiresAt) || expiresAt <= nowMs || expiresAt > nowMs + 30 * 24 * 3600 * 1000) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const origin = new URL(write.url).origin;
    const payload: SubmitPayload = { ...write, site };
    const fields: HashedActionFields = {
      connectionId: write.signInId,
      providerAccountId: write.signInId,
      operationType: BROWSER_SUBMIT,
      targetResourceId: origin,
      resourceScope: [origin],
      payload,
      grantRevision: SUBMIT_GRANT_REVISION,
      expiresAt: new Date(expiresAt).toISOString(),
    };
    const hashed: ProposalFields = { ...fields, payloadHash: await payloadHash(actionHashable(fields)) };
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.openAsked(request, attemptId, body.fence, hashed, (proposal) => ({
      kind: SUBMIT_KINDS[write.action],
      detail: {
        actionId: proposal.id,
        operationType: BROWSER_SUBMIT,
        action: write.action,
        site,
        signInId: write.signInId,
        origin,
        url: write.url,
        form: write.form,
        values: write.values,
        text: submitText(write, site),
        payloadHash: proposal.payloadHash,
      } satisfies SubmitDetail,
    }));
  }

  /// `POST /attempts/:id/ask-books` with exactly `{ fence, books, connection, expiresAt }`: Ton asks to append a month
  /// of the shop's books to the owner's Google Sheet (books-sheet.ts), after the control plane ran member-grants'
  /// `decide`, read the books from the shop's payments and made sure of the sheet. The books are checked again here
  /// (books-detail.ts, `booksPayloadOf`) and stored as an immutable proposal whose payload is the month's exact rows and
  /// the sheet, bound to the Google connection and grant revision the control plane named, and its request is opened in
  /// the same transaction: of the owner-only kind this module's table gives an append, never one the caller names, with
  /// a detail naming the sheet, the month, how many rows, the totals as text from integer satang, and the rows. Only the
  /// attempt that holds the task may ask.
  private async askBooks(request: Request, attemptId: string): Promise<Response> {
    const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    const keys = isPlainObject(body) ? Object.keys(body) : [];
    const books = isPlainObject(body) ? booksPayloadOf(body.books) : null;
    const connection = isPlainObject(body) && isPlainObject(body.connection) ? body.connection : null;
    const expiresAt = isPlainObject(body) && typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : Number.NaN;
    const nowMs = Date.now();
    if (keys.length !== 4 || !["fence", "books", "connection", "expiresAt"].every((key) => keys.includes(key)) || !books ||
        !connection || Object.keys(connection).length !== 3 || typeof connection.id !== "string" ||
        connection.id.length === 0 || connection.id.length > 256 || typeof connection.accountId !== "string" ||
        connection.accountId.length === 0 || connection.accountId.length > 256 ||
        !Number.isSafeInteger(connection.grantRevision) || (connection.grantRevision as number) < 1 ||
        !Number.isFinite(expiresAt) || expiresAt <= nowMs || expiresAt > nowMs + 30 * 24 * 3600 * 1000) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const fields: HashedActionFields = {
      connectionId: connection.id,
      providerAccountId: connection.accountId,
      operationType: SHEETS_APPEND,
      targetResourceId: books.sheet.id,
      resourceScope: [books.sheet.id],
      payload: books,
      grantRevision: connection.grantRevision as number,
      expiresAt: new Date(expiresAt).toISOString(),
    };
    const hashed: ProposalFields = { ...fields, payloadHash: await payloadHash(actionHashable(fields)) };
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.openAsked(request, attemptId, body.fence, hashed, (proposal) => ({
      kind: REQUEST_KINDS[SHEETS_APPEND] ?? BOOKS_KIND,
      detail: booksDetail(proposal.id, books, proposal.payloadHash) satisfies BooksDetail,
    }));
  }

  /// A worker's ask, in one transaction: the exact action stored as a proposal bound to its request, and the request
  /// opened through approval-core with the two options, an expiry with the action's, and the stamp of the asking
  /// attempt. Only the attempt that holds the task may ask, since a request from any other would be superseded the
  /// moment it opened. `asked` gives the request's kind and detail from the stored proposal.
  ///
  /// Before it, the shop's approval lookup is told which task holds the request (`openingInLookup`), as the task index is
  /// told of a task before it is made. The checks run first, writing nothing, so an ask that would be refused leaves no
  /// entry; the transaction runs them again, since awaiting the lookup let other requests in.
  private async openAsked(request: Request, attemptId: string, fence: unknown, fields: ProposalFields,
    asked: (proposal: ActionProposalJSON) => { kind: ApprovalKind; detail: unknown }): Promise<Response> {
    const id = crypto.randomUUID();
    const checks = (kv: SyncKvStorage): SyncAnswer | { doc: TaskDocJSON; live: AttemptJSON; stamps: number[] } => {
      const doc = this.writableDocSync(kv, request);
      if ("status" in doc) return doc;
      const nowS = Date.now() / 1000;
      const live = this.liveAttemptSync(kv, doc, attemptId, fence, nowS);
      if (!live.ok) return live.answer;
      if (this.runningAttemptSync(kv, nowS) !== attemptId) return { status: 409, body: { error: "stale_attempt" } };
      const stamps = this.takeWriteStampSync(kv);
      if (stamps === null) return { status: 429, body: { error: "rate_limited" } };
      return { doc, live: live.attempt, stamps };
    };
    const first = this.ctx.storage.transactionSync(() => checks(this.ctx.storage.kv));
    if ("status" in first) return this.respond(first);
    const opening = await this.openingInLookup(request, first.doc, id);
    if (opening instanceof Response) return opening;
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const checked = checks(kv);
      if ("status" in checked) return checked;
      const { doc, live, stamps } = checked;
      const refused = opening.refusal(doc);
      if (refused) return refused;
      const nowMs = Date.now();
      const nowS = nowMs / 1000;
      const proposal: ActionProposalJSON = {
        ...newProposal(id, this.ownerOf(doc, request), doc.companyId, fields, new Date(nowMs).toISOString()),
        requestId: id,
      };
      const { kind, detail } = asked(proposal);
      const opened = openTransition(kv.get<ApprovalRecord>(`request:${id}`), {
        id,
        kind,
        options: JOB_REQUEST_OPTIONS,
        attemptId,
        expiresAt: Date.parse(proposal.expiresAt),
        detail,
      }, nowMs);
      if (!opened.result.ok || !opened.next) return { status: 400, body: { error: "invalid_request" } };
      kv.put(`action:${id}`, proposal);
      kv.put(`request:${id}`, opened.next);
      kv.put(`attempt:${attemptId}`, { ...live, leaseUntil: nowS + LEASE_SECONDS } satisfies AttemptJSON);
      kv.put("writeStamps", stamps);
      this.appendEventsSync(kv, doc, [{ kind: "updated", via: `action:propose:${id}` }]);
      return { status: 200, body: { action: proposal, request: opened.result.request } };
    }));
  }

  /// The tenant a proposal on this task carries, and so the shop whose approvals list its request: the task's own, or,
  /// on a task from before tasks carried one, the caller's.
  private ownerOf(doc: TaskDocJSON, request: Request): string {
    return doc.tenantId ?? request.headers.get("x-tenant") ?? "";
  }

  /// Writes the entry of a request about to open into its shop's approval lookup (approval-index.ts), before the request
  /// opens: a request whose entry could not be written is never opened, so the shop can always find it. Answers 503
  /// `approvals_unavailable` when the lookup cannot be written, or the check the opening transaction must make: the
  /// request still belongs to the shop whose lookup was written, and it opens within `OPEN_WINDOW_MS` of the write, so a
  /// read that later finds no request behind an older entry may clear it without racing this open.
  private async openingInLookup(request: Request, doc: TaskDocJSON, requestId: string):
    Promise<Response | { refusal: (now: TaskDocJSON) => SyncAnswer | null }> {
    const tenant = this.ownerOf(doc, request);
    const startedAt = Date.now();
    if (!(await indexRequest(this.tenantEnv, tenant, requestId, doc.id))) {
      return Response.json({ error: "approvals_unavailable" }, { status: 503 });
    }
    return {
      refusal: (now) => this.ownerOf(now, request) !== tenant || Date.now() - startedAt > OPEN_WINDOW_MS
        ? { status: 503, body: { error: "approvals_unavailable" } } : null,
    };
  }

  /// The shop's objects, which a request's lookup entry is written to before it opens.
  private get tenantEnv(): Pick<TenantDataEnv, "TENANT"> {
    return this.env as unknown as Pick<TenantDataEnv, "TENANT">;
  }

  /// The approval-core record that decides `action`: its stored request, or, for a reply stored before replies carried
  /// requests and still waiting, the request it would have opened when it was proposed (`replyRequest`). Reading that
  /// one writes nothing; the first decision that settles it stores it (`settleSync`). So every decision on an old reply
  /// still goes through approval-core, and no task object has to be swept to give old replies their requests. An old
  /// reply decided before then has no record: its decision stands as it was made, and nothing can settle it again.
  private decidingRecordSync(kv: SyncKvStorage, action: ActionProposalJSON): ApprovalRecord | undefined {
    const stored = kv.get<ApprovalRecord>(`request:${action.id}`);
    if (stored !== undefined) return stored;
    if (action.requestId !== undefined || !isReply(action) || action.state !== "proposed") return undefined;
    return openReply(undefined, action).next;
  }

  /// Settles `decision` on the request that decides `action`, through approval-core's transition, in the caller's
  /// transaction: who decided first, who may decide its kind (`mayDecide`), whether its attempt still holds the task
  /// (`bindingHolds`), its expiry and revision, and the option. The action moves with the request: an approval to
  /// approved, the only state the broker's begin gate dispatches from, and a decline to rejected. This is the only way
  /// an action a request decides leaves `proposed` on a decision. A refusal writes nothing.
  private settleSync(kv: SyncKvStorage, doc: TaskDocJSON, action: ActionProposalJSON, decision: Decision,
    now: number): Settled {
    const record = this.decidingRecordSync(kv, action);
    if (record === undefined) return { asked: false, status: 404, error: "not_found" };
    const { result, next } = decideTransition(record, decision,
      { running: { attemptId: this.runningAttemptSync(kv, now / 1000) }, now });
    if (!result.ok || next?.status !== "decided") return { asked: true, result, record, action };
    // A pending request's action is always proposed: nothing else decides it. If that ever stops holding, nothing is
    // written rather than settling a request whose action cannot follow.
    if (action.state !== "proposed") return { asked: false, status: 409, error: "action_not_open" };
    const approved = next.request.options.find((option) => option.id === next.decision.optionId)?.effect === "approve";
    // An old reply carries its request's id from its first decision on, as every reply proposed since does.
    const bound: ActionProposalJSON = { ...action, requestId: action.id };
    const decided: ActionProposalJSON = approved
      ? { ...bound, state: "approved", approval: { by: decision.decidedBy, at: new Date(now).toISOString() } }
      : { ...bound, state: "rejected" };
    kv.put(`request:${action.id}`, next);
    kv.put(`action:${action.id}`, decided);
    this.appendEventsSync(kv, doc, [{ kind: "updated", via: `action:decision:${action.id}` }]);
    // A person's decision on a routine's claimed reply counts towards offering the owner that routine's allowance (item
    // 237p). It is reported once the transaction has written it (`reportTallies`); the allowance's own settle counts nothing.
    const outcome = action.claim ? tallyOutcome(next) : null;
    if (outcome && action.claim) {
      // queued in this transaction, so it is kept with the decision it reports until the shop's object has counted it (tally-queue.ts)
      enqueueTally(kv, { tenant: action.tenant, routineId: action.claim.routineId, requestId: action.id, outcome });
    }
    return { asked: true, result, record: next, action: decided };
  }

  /// `GET /requests/:id`: a request, its action, and where it stands for whoever shows it, at its current revision and
  /// against the attempt holding the task now.
  private async readRequest(request: Request, requestId: string): Promise<Response> {
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const action = kv.get<ActionProposalJSON>(`action:${requestId}`);
      if (!action || this.foreignAction(action, request)) return { status: 404, body: { error: "not_found" } };
      const record = this.decidingRecordSync(kv, action);
      if (!record) return { status: 404, body: { error: "not_found" } };
      const now = Date.now();
      const standing = requestStanding(record, { seenRevision: record.request.revision,
        running: { attemptId: this.runningAttemptSync(kv, now / 1000) }, now });
      return { status: 200, body: { record, standing, action } };
    }));
  }

  /// `GET /requests`: every approval-core record in this task the caller may read, each with where it stands now, at
  /// its current revision and against the attempt holding the task, for a session's list of approvals (approvals.ts).
  /// It walks the actions, because every request shares its action's id and an old reply's request exists only as the
  /// one it would have opened. An action of another tenant is never listed, whatever task it sits in.
  ///
  /// `GET /requests?id=…&id=…` answers only the requests named, at most `MAX_NAMED_REQUESTS`, each read by its own key,
  /// so the read costs what it asks for and not what the task has held: the approvals list asks for the ones the shop's
  /// lookup names (approval-index.ts). A named request the task does not hold for the caller is simply not answered, which
  /// the list reads as the lookup's entry being stale.
  private async listRequests(request: Request, url: URL): Promise<Response> {
    const named = url.searchParams.has("id") ? [...new Set(url.searchParams.getAll("id"))] : null;
    if (named !== null && (named.length > MAX_NAMED_REQUESTS ||
        named.some((id) => id.length === 0 || id.length > MAX_REQUEST_ID))) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const doc = await this.load();
    if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const now = Date.now();
      const running = { attemptId: this.runningAttemptSync(kv, now / 1000) };
      const requests: { record: ApprovalRecord; standing: Standing }[] = [];
      const actions = named === null ? [...kv.list<ActionProposalJSON>({ prefix: "action:" })].map(([, action]) => action)
        : named.flatMap((id) => kv.get<ActionProposalJSON>(`action:${id}`) ?? []);
      for (const action of actions) {
        if (this.foreignAction(action, request)) continue;
        const record = this.decidingRecordSync(kv, action);
        if (record === undefined) continue;
        requests.push({ record, standing: requestStanding(record, { seenRevision: record.request.revision, running,
          now }) });
      }
      return { status: 200, body: { requests } };
    }));
  }

  /// `POST /requests/:id/decision` with approval-core's `{ optionId, seenRevision, decidedBy, role }`, the role set
  /// by the control plane from who is deciding, never by a client: the job flow's person deciding a worker's request,
  /// or the owner's link deciding a reply (pilot.ts). approval-core settles the request once and the action moves with
  /// it (`settleSync`). Every refusal answers 200 with approval-core's result and writes nothing.
  private async decideRequest(request: Request, requestId: string): Promise<Response> {
    const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { optionId, seenRevision, decidedBy, role } = parsed.value;
    if (typeof optionId !== "string" || !optionId || optionId.length > 64 || typeof seenRevision !== "number" ||
        !Number.isSafeInteger(seenRevision) || seenRevision < 1 || typeof decidedBy !== "string" || !decidedBy ||
        decidedBy.length > 128 || !isRole(role)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = kv.get<TaskDocJSON>("task");
      const action = kv.get<ActionProposalJSON>(`action:${requestId}`);
      if (!doc || !action || this.foreignAction(action, request)) {
        return { status: 404, body: { error: "not_found" } };
      }
      const settled = this.settleSync(kv, doc, action, { requestId, optionId, seenRevision, decidedBy, role },
        Date.now());
      if (!settled.asked) return { status: settled.status, body: { error: settled.error } };
      return { status: 200, body: { result: settled.result, record: settled.record, action: settled.action } };
    }));
  }

  /// `POST /requests/:id/allowance` with `x-routines` and `{ allowanceId }` (item 237j): the routine runner, having opened
  /// a night reply's ordinary request, asks approval-core's `settleByAllowance` whether the owner's standing allowance
  /// covers it. This route adds no rule of its own: it gives approval-core a store over this object (`allowanceStore`)
  /// whose `decide` is the very `settleSync` a person's press goes through, so a covered reply settles once, under every
  /// rule a press meets, naming the allowance as its decider; anything not covered is left pending for a person, with
  /// approval-core's reason. Only the runner calls it.
  ///
  /// The allowance it settles under is never the runner's copy. It is read here from the routine's own record, for the
  /// routine the reply's own claim names, as the last thing before the settle, and the id the runner saw must still be
  /// the one that holds. So an owner's Turn off (or a Turn off and on again, which mints a new id) that the shop's object
  /// wrote before this read settles nothing: the reply stays pending for the owner (`revoked` or `changed`). Between that
  /// read and the settle this object does only its own synchronous work, so nothing else it holds can move in between.
  private async settleByAllowance(request: Request, requestId: string): Promise<Response> {
    if (request.headers.get("x-routines") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const seen = parsed.value.allowanceId;
    if (typeof seen !== "string" || !ALLOWANCE_ID.test(seen)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const doc = await this.load();
    if (!doc) return Response.json({ error: "not_found" }, { status: 404 });
    const kv = this.ctx.storage.kv;
    const action = kv.get<ActionProposalJSON>(`action:${requestId}`);
    if (!action || this.foreignAction(action, request)) return Response.json({ error: "not_found" }, { status: 404 });
    // A reply with no runner's claim names no routine, so no allowance can cover it.
    if (!action.claim) return Response.json({ settled: false, reason: "not_covered" });
    const current = await this.currentAllowance(this.ownerOf(doc, request), action.claim.routineId);
    if (current === "unavailable") return Response.json({ error: "routines_unavailable" }, { status: 503 });
    if (current === null) return Response.json({ settled: false, reason: "revoked" });
    if (current.id !== seen) return Response.json({ settled: false, reason: "changed" });
    const allowance = current;
    const now = Date.now();
    const settled = await settleByAllowance(this.allowanceStore(request), allowance, requestId,
      { running: { attemptId: this.runningAttemptSync(kv, now / 1000) }, now });
    const after = kv.get<ActionProposalJSON>(`action:${requestId}`);
    if (settled.settled) return Response.json({ settled: true, action: after });
    return Response.json("reason" in settled ? { settled: false, reason: settled.reason }
      : { settled: false, refused: settled.result.refused });
  }

  /// Reports the decisions waiting in the queue (tally-queue.ts) to each routine's offer tally (item 237p, routine-store.ts
  /// `POST /routines/offer/tally`), then answers the route's own response unchanged. A report is removed only after the tally answered
  /// it, so one that failed, or was left by an earlier decision whose object went away, is sent again here, in order. The tally counts
  /// each request id once, so a report sent twice changes nothing; one that never succeeds can only make the offer later or earlier,
  /// never grant anything.
  private async reportTallies(answer: Response | Promise<Response>): Promise<Response> {
    const response = await answer;
    await drainTallies(this.ctx.storage.kv, async (t) => {
      const sent = await tenantCall(this.tenantEnv, t.tenant, "/routines/offer/tally", { method: "POST",
        headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant: t.tenant, routineId: t.routineId, requestId: t.requestId, outcome: t.outcome }) });
      await sent.body?.cancel();
      return sentOf(sent.status);
    });
    return response;
  }

  /// The allowance that holds on `routineId` at this instant, read from the routine's own record in the shop's object
  /// (routine-store.ts, `GET /routines/allowance`): null when there is none (never granted, turned off, or the routine
  /// gone), and `unavailable` when it cannot be read, which settles nothing either.
  private async currentAllowance(tenant: string, routineId: string): Promise<StandingAllowance | null | "unavailable"> {
    try {
      const response = await tenantCall(this.tenantEnv, tenant,
        `/routines/allowance?tenant=${encodeURIComponent(tenant)}&routineId=${encodeURIComponent(routineId)}`);
      if (!response.ok) {
        await response.body?.cancel();
        return "unavailable";
      }
      const body = (await response.json()) as { allowance?: unknown };
      if (body.allowance === null) return null;
      return standingAllowanceOf(body.allowance) ?? "unavailable";
    } catch {
      return "unavailable";
    }
  }

  /// approval-core's store over this object, for `settleByAllowance` only: it reads a request as a decision reads it
  /// (`decidingRecordSync`) and decides through `settleSync` in one storage transaction, so the action moves with the
  /// request exactly as on a person's press. Opening, revising and withdrawing are other routes' work and never asked of
  /// it, so they refuse rather than act.
  private allowanceStore(request: Request): ApprovalStore {
    const storage = this.ctx.storage;
    const notHere = async (): Promise<never> => {
      throw new Error("not_supported");
    };
    return {
      open: notHere,
      revise: notHere,
      withdraw: notHere,
      get: async (id) => {
        const action = storage.kv.get<ActionProposalJSON>(`action:${id}`);
        return action && !this.foreignAction(action, request) ? this.decidingRecordSync(storage.kv, action) : undefined;
      },
      standing: async (id, view) => {
        const action = storage.kv.get<ActionProposalJSON>(`action:${id}`);
        const record = action ? this.decidingRecordSync(storage.kv, action) : undefined;
        return requestStanding(record, { ...view, now: Date.now() });
      },
      decide: async (decision) => storage.transactionSync((): DecideResult => {
        const kv = storage.kv;
        const doc = kv.get<TaskDocJSON>("task");
        const action = kv.get<ActionProposalJSON>(`action:${decision.requestId}`);
        if (!doc || !action || this.foreignAction(action, request)) return { ok: false, refused: "not_found" };
        const settled = this.settleSync(kv, doc, action, decision, Date.now());
        // An action that moved on without its request is nothing approval-core may settle: it reads as already decided
        // would, and nothing is written.
        return settled.asked ? settled.result : { ok: false, refused: "not_found" };
      }),
    };
  }

  /// The requests an attempt asked that still wait for a decision.
  private pendingRequestsSync(kv: SyncKvStorage, attemptId: string): string[] {
    return [...kv.list<ApprovalRecord>({ prefix: "request:" })]
      .filter(([, record]) => record.status === "pending" && record.request.attemptId === attemptId)
      .map(([, record]) => record.request.id);
  }

  /// The requests this attempt asked that the owner approved and whose action has not begun yet, while still in time.
  /// A browser write begins only as its step is handed to an outpost, and only while its attempt still holds the task
  /// (`writeStepRefusalSync`), so ending such an attempt would strand a write the owner already approved; Pause
  /// everyone's stop waits for these as it waits for a pending request (item 239). One past its time can never begin,
  /// so it holds nothing.
  private approvedNotBegunSync(kv: SyncKvStorage, attemptId: string, nowMs: number): string[] {
    return [...kv.list<ApprovalRecord>({ prefix: "request:" })]
      .filter(([, record]) => record.status === "decided" && record.request.attemptId === attemptId)
      .map(([, record]) => record.request.id)
      .filter((id) => {
        const action = kv.get<ActionProposalJSON>(`action:${id}`);
        return action?.state === "approved" && nowMs < Date.parse(action.expiresAt);
      });
  }

  /// Closes an attempt with its outcome and answers the requests it leaves waiting, which approval-core's binding
  /// now supersedes (`attempt_ended`): nothing is written to them, since where an attempt stands is what decides it.
  /// An attempt that ends waiting for the owner supersedes nothing: its requests are what it waits on, and they stay
  /// open (`runningAttemptSync`).
  private closeAttemptSync(
    kv: SyncKvStorage,
    doc: TaskDocJSON,
    attempt: AttemptJSON,
    outcome: "done" | "failed" | "cancelled" | "awaiting_owner",
    reason: string | undefined,
    nowS: number,
    via: string,
  ): { attempt: AttemptJSON; superseded: string[] } {
    const ended: AttemptJSON = { ...attempt, status: "done", outcome, ...(reason ? { reason } : {}), finishedAt: nowS };
    kv.put(`attempt:${attempt.id}`, ended);
    this.appendEventsSync(kv, doc, [{ kind: "updated", via }]);
    // Its outposts' steps can land nothing from here, so each row still running ends now, cut off: whether the step was
    // done is unknown. An attempt that ends some other way (its lease lapsing unseen) has its rows closed by the alarm.
    this.closeOutpostRowsSync(kv, doc, nowS * 1000, (row, id) => row.attemptId !== attempt.id ? null
      : closingEnd(id, outcome === "cancelled" ? "cancelled" : "attempt_ended", "unknown"));
    const superseded = outcome === "awaiting_owner" ? [] : this.pendingRequestsSync(kv, attempt.id);
    return { attempt: ended, superseded };
  }

  /// `POST /attempts/:id/end` with `{ fence?, outcome, reason? }` and `x-control`: the control plane ends an attempt.
  /// With the fence it closes the attempt for its own worker (the worker's finish, through the control plane), under
  /// the same checks as `finish`; without, the control plane stops it on its own (budget, cancellation), which needs
  /// only that it is still active. Never rate limited: an attempt must always be able to end.
  ///
  /// `awaiting_owner` is the worker's own end only, with its fence, and only while a request it asked still waits:
  /// otherwise there is nobody to wait for, and the attempt would hold the task for nothing.
  ///
  /// `unlessWaiting: true` (Pause everyone's stop, item 239, job-flow.ts `pausedStop`) ends the attempt only while no
  /// request it asked still waits, and answers 409 `waiting_for_owner` otherwise, in the same transaction as the end, so
  /// a request asked a moment before is never superseded by a pause: a pause never cancels or answers an ask. It answers
  /// 409 `approved_not_begun` while a request it asked is approved and its action not yet begun
  /// (`approvedNotBegunSync`), so a pause never strands what the owner already approved either.
  private async endAttempt(request: Request, attemptId: string): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<{ fence?: unknown; outcome?: unknown; reason?: unknown; unlessWaiting?: unknown }>(
      request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { fence, outcome, reason, unlessWaiting } = parsed.value;
    const waits = outcome === "awaiting_owner";
    if ((outcome !== "done" && outcome !== "failed" && outcome !== "cancelled" && !waits) ||
        (reason !== undefined && (outcome === "done" || waits || typeof reason !== "string" ||
          !REASON_CODE.test(reason))) ||
        (unlessWaiting !== undefined && (unlessWaiting !== true || outcome !== "cancelled")) ||
        (fence !== undefined && typeof fence !== "string") || (waits && fence === undefined)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = kv.get<TaskDocJSON>("task");
      if (!doc || this.foreign(doc, request)) return { status: 404, body: { error: "not_found" } };
      const nowS = Date.now() / 1000;
      let attempt = kv.get<AttemptJSON>(`attempt:${attemptId}`);
      if (!attempt) return { status: 404, body: { error: "not_found" } };
      if (fence !== undefined) {
        const live = this.liveAttemptSync(kv, doc, attemptId, fence, nowS, true);
        if (!live.ok) return live.answer;
        attempt = live.attempt;
      } else if (attempt.status !== "active") {
        return { status: 409, body: { error: "stale_attempt" } };
      }
      if (waits && this.pendingRequestsSync(kv, attemptId).length === 0) {
        return { status: 409, body: { error: "nothing_waiting" } };
      }
      if (unlessWaiting === true && this.pendingRequestsSync(kv, attemptId).length > 0) {
        return { status: 409, body: { error: "waiting_for_owner" } };
      }
      if (unlessWaiting === true && this.approvedNotBegunSync(kv, attemptId, Date.now()).length > 0) {
        return { status: 409, body: { error: "approved_not_begun" } };
      }
      return { status: 200, body: this.closeAttemptSync(kv, doc, attempt, outcome, reason, nowS,
        `attempt:end:${attemptId}`) };
    }));
  }

  /// `GET /attempts/current` with `x-control`: the task's newest claim and whether it runs now, for the owner's Stop
  /// (jobs-stop.ts), so a client never names an attempt and cannot stop an old one. The fence never leaves: it is the
  /// worker's alone. `running` is the claim being active with neither its lease nor its deadline lapsed, as
  /// `runningAttemptSync` reads it, except that a claim waiting for the owner is not running: it does nothing, and what
  /// it waits on is a request, which only a decision closes. Only the task's own shop reads it: a task with no tenant (the
  /// operator's) or another shop's answers 404, as a task that is not there does.
  private async currentAttempt(request: Request): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const doc = await this.load();
    const tenant = request.headers.get("x-tenant") ?? "";
    if (!doc || !tenant || doc.tenantId !== tenant) return Response.json({ error: "not_found" }, { status: 404 });
    const id = await this.ctx.storage.get<string>("current-attempt");
    const attempt = id ? await this.ctx.storage.get<AttemptJSON>(`attempt:${id}`) : undefined;
    if (!attempt) return Response.json({ attempt: null, running: false });
    const nowS = Date.now() / 1000;
    const { fence: _fence, ...shown } = attempt;
    return Response.json({ attempt: shown,
      running: attempt.status === "active" && attempt.leaseUntil > nowS && attempt.deadline > nowS });
  }

  /// The task's own shop asking with `x-control`, or the refusal: another shop's task, or one with no tenant (the operator's),
  /// answers 404, as a task that is not there does.
  private nextDocSync(kv: SyncKvStorage, request: Request): TaskDocJSON | SyncAnswer {
    const doc = kv.get<TaskDocJSON>("task");
    const tenant = request.headers.get("x-tenant") ?? "";
    if (!doc || !tenant || doc.tenantId !== tenant) return { status: 404, body: { error: "not_found" } };
    return doc;
  }

  /// `GET /next/:press` with `x-control`: the press as the task keeps it, or `press: null` when it never took one by that id.
  private async readNext(request: Request, pressId: string): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    if (!PRESS_ID.test(pressId)) return Response.json({ error: "invalid_request" }, { status: 400 });
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = this.nextDocSync(kv, request);
      if ("status" in doc) return doc;
      return { status: 200, body: { press: kv.get<NextPressJSON>(`next:${pressId}`) ?? null } };
    }));
  }

  /// `POST /next` with `x-control` and `{ pressId, act, attemptId, job? }` (item 237o2, jobs-next.ts): takes the owner's press
  /// of Try this step again, Skip or Start it again, once, in one transaction with every check it rests on, read here and not
  /// only at the route (rule 4: the route's read is from before its awaits).
  ///
  /// The press's id comes first: a press this task already took answers `already` with what it answered, whatever moved since,
  /// so a second delivery does nothing more. Then the view it was made on: `attemptId` must still be the task's newest claim,
  /// with no Skip and no other press on it since, or it is refused `moved`. Then what that claim offers: a failed one (or an
  /// active one whose lease or deadline lapsed, which can no longer act) offers Try again and Skip; a stopped one, or one that
  /// asked and whose every request was declined or ran out, offers Start it again; anything else is refused `not_offered`.
  ///
  /// Skip is done here, whole: the attempt is closed (if it had only lapsed) and marked skipped, and nothing is sent. Try again
  /// marks the attempt with the press, and the route's claim of the new attempt is refused unless this attempt is still the
  /// newest (`claimAttempt`'s `after`). Start it again records `job`, the new task the route makes, so a second delivery shows
  /// the same new run. The task keeps the newest `MAX_NEXT_PRESSES` presses.
  private async takeNext(request: Request): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<{ pressId?: unknown; act?: unknown; attemptId?: unknown; job?: unknown }>(request,
      MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { pressId, act, attemptId, job } = parsed.value;
    if (typeof pressId !== "string" || !PRESS_ID.test(pressId) || (act !== "retry" && act !== "skip" && act !== "restart") ||
        typeof attemptId !== "string" || attemptId.length === 0 || attemptId.length > 128 ||
        (act === "restart") !== (typeof job === "string" && job.length > 0 && job.length <= 128)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = this.nextDocSync(kv, request);
      if ("status" in doc) return doc;
      const done = kv.get<NextPressJSON>(`next:${pressId}`);
      if (done) return { status: 200, body: { already: true, press: done } };
      const attempt = kv.get<AttemptJSON>(`attempt:${attemptId}`);
      const nowS = Date.now() / 1000;
      const held = attempt?.nextPress !== undefined && attempt.nextPress.id !== pressId &&
        attempt.nextPress.at > nowS - NEXT_HOLD_SECONDS;
      if (!attempt || kv.get<string>("current-attempt") !== attemptId || attempt.skippedAt !== undefined || held) {
        return { status: 409, body: { error: "moved" } };
      }
      const lapsed = attempt.status === "active" && (attempt.leaseUntil <= nowS || attempt.deadline <= nowS);
      const failed = attempt.outcome === "failed" || lapsed;
      if (act === "restart" ? !this.restartableSync(kv, attempt) : !failed) {
        return { status: 409, body: { error: "not_offered" } };
      }
      const press: NextPressJSON = { act, attemptId, job: act === "restart" ? (job as string) : doc.id, at: nowS };
      if (act === "skip") {
        // A lapsed attempt is closed as the sweep would close it, so it reads failed and skipped, and can never act again.
        const closed = lapsed
          ? this.closeAttemptSync(kv, doc, attempt, "failed", attempt.deadline <= nowS ? "deadline" : "silent", nowS,
            `attempt:sweep:${attempt.id}`).attempt
          : attempt;
        kv.put(`attempt:${attempt.id}`, { ...closed, skippedAt: nowS, nextPress: { id: pressId, at: nowS } });
        this.appendEventsSync(kv, doc, [{ kind: "updated", via: `next:skip:${attempt.id}` }]);
      } else if (act === "retry") {
        kv.put(`attempt:${attempt.id}`, { ...attempt, nextPress: { id: pressId, at: nowS } });
      }
      kv.put(`next:${pressId}`, press);
      const kept = [...(kv.get<string[]>("next-presses") ?? []), pressId];
      while (kept.length > MAX_NEXT_PRESSES) kv.delete(`next:${kept.shift()}`);
      kv.put("next-presses", kept);
      return { status: 200, body: { already: false, press } };
    }));
  }

  /// Whether a claim that is the newest may be started again as a new run: it was stopped, or it asked and stopped for the
  /// owner and every request the task holds was since declined or ran out of time, so nothing waits, nothing is on its way and
  /// nothing went. A claim that still runs, or one whose send went or may have gone, is not.
  private restartableSync(kv: SyncKvStorage, attempt: AttemptJSON): boolean {
    if (attempt.status === "active") return false;
    const nowMs = Date.now();
    const actions = [...kv.list<ActionProposalJSON>({ prefix: "action:" })].map(([, action]) => effectiveActionState(action, nowMs));
    if (attempt.outcome === "cancelled") return !actions.includes("dispatching");
    if (attempt.outcome !== "awaiting_owner") return false;
    return actions.length > 0 && actions.every((state) => state === "rejected" || state === "expired");
  }

  /// `POST /next/forget` with `x-control` and `{ pressId }`: lets go of a press of Try this step again or Start it again whose run
  /// the route knows never started (a refusal before any attempt was claimed), so the owner's next press of the same id is a new
  /// try, and the attempt it marked can be pressed again. Refused `started` once the press's own claim was made (`claimed`, written
  /// in `claimAttempt`): the run began, and the press stays done. A Skip is never forgotten: it was done whole in `takeNext`.
  private async forgetNext(request: Request): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const parsed = await readJsonBody<{ pressId?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { pressId } = parsed.value;
    if (typeof pressId !== "string" || !PRESS_ID.test(pressId)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = this.nextDocSync(kv, request);
      if ("status" in doc) return doc;
      const press = kv.get<NextPressJSON>(`next:${pressId}`);
      if (!press) return { status: 200, body: { forgot: false } };
      if (press.act === "skip" || press.claimed !== undefined) {
        return { status: 409, body: { error: "started" } };
      }
      const attempt = kv.get<AttemptJSON>(`attempt:${press.attemptId}`);
      if (attempt?.nextPress?.id === pressId) {
        const { nextPress: _press, ...rest } = attempt;
        kv.put(`attempt:${attempt.id}`, rest);
      }
      kv.delete(`next:${pressId}`);
      kv.put("next-presses", (kv.get<string[]>("next-presses") ?? []).filter((id) => id !== pressId));
      return { status: 200, body: { forgot: true } };
    }));
  }

  /// `POST /attempts/sweep` with `x-control`: ends every active attempt that stopped reporting (its lease lapsed:
  /// `silent`) or ran out of time (`deadline`), as failed, and answers each with the requests it superseded. The
  /// clock is the server's only, so no caller can end a live attempt early.
  private async sweepAttempts(request: Request): Promise<Response> {
    if (request.headers.get("x-control") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    if (!(await this.load())) return Response.json({ error: "not_found" }, { status: 404 });
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = kv.get<TaskDocJSON>("task");
      if (!doc || this.foreign(doc, request)) return { status: 404, body: { error: "not_found" } };
      const nowS = Date.now() / 1000;
      const ended: { attempt: AttemptJSON; superseded: string[] }[] = [];
      for (const [, attempt] of [...kv.list<AttemptJSON>({ prefix: "attempt:" })]) {
        if (attempt.status !== "active") continue;
        const reason = attempt.deadline <= nowS ? "deadline" : attempt.leaseUntil <= nowS ? "silent" : null;
        if (reason) ended.push(this.closeAttemptSync(kv, doc, attempt, "failed", reason, nowS, `attempt:sweep:${attempt.id}`));
      }
      return { status: 200, body: { ended } };
    }));
  }

  /// Releases a task from its company when the company is deleted. The
  /// worker calls this after the company authority confirms the deletion, so
  /// the header carries a decided outcome, not a request: tasks revert to
  /// tenant-only isolation under their creators instead of pointing at a
  /// company that no longer exists. Idempotent by design — a task already
  /// detached, or never attached, answers detached:false — so the worker's
  /// fan-out stays retryable and per-task failures never block the rest.
  private async detachCompany(request: Request): Promise<Response> {
    const company = request.headers.get("x-company-detach") ?? "";
    if (!company) return Response.json({ error: "forbidden" }, { status: 403 });
    const doc = await this.load();
    if (!doc) return Response.json({ error: "not_found" }, { status: 404 });
    if (doc.companyId !== company) return Response.json({ detached: false });
    const stamps = await this.takeWriteStamp();
    if (stamps === null) {
      return Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } });
    }
    const released: TaskDocJSON = await this.commit(
      doc,
      {
        id: doc.id,
        title: doc.title,
        objective: doc.objective,
        state: doc.state,
        location: doc.location,
        funding: doc.funding,
        criteria: doc.criteria,
        updatedAt: new Date().toISOString(),
        ...(doc.tenantId ? { tenantId: doc.tenantId } : {}),
      },
      stamps,
      "company:detach",
    );
    return Response.json({ detached: true, rev: released.rev });
  }

  /// A client lifecycle command: queue, pause, cancel, retry, or replan. The
  /// envelope carries only the command type; revision fencing rides the
  /// x-expected-rev header like any other write. Commands that land on the
  /// task's current state succeed without touching it, so a retried command
  /// is indistinguishable from a replayed one.
  private async command(request: Request): Promise<Response> {
    const parsed = await readJsonBody<{ type?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { raw, value: envelope } = parsed;
    // Only a string names a command, so the type is read once and the label stored with the change below is a string too.
    const type = typeof envelope.type === "string" ? envelope.type : "";
    const spec = type ? COMMANDS[type] : undefined;
    if (!spec) return Response.json({ error: "unknown_command" }, { status: 400 });
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey) return Response.json({ error: "idempotency_key_required" }, { status: 400 });
    const hash = await requestHash(
      "POST",
      request.headers.get("x-route") ?? "POST /v1/tasks/:id/commands",
      raw,
    );
    const stored = await this.load();
    if (!stored) return Response.json({ error: "not_found" }, { status: 404 });
    const refused = this.foreignForWrite(stored, request);
    if (refused) return refused;
    // A cached success or conflict can disclose the owner's task too, so
    // ownership is checked before idempotency, including same-state no-ops.
    const replayed = await this.checkIdem(idempotencyKey, hash);
    if (replayed) return replayed;
    if (stored.state === spec.to) {
      await this.storeIdem(idempotencyKey, hash, 200, stored);
      return Response.json(stored);
    }
    if (!spec.from.includes(stored.state)) {
      return Response.json(
        { error: "illegal_command", command: envelope.type, from: stored.state },
        { status: 409 },
      );
    }
    const expected = request.headers.get("x-expected-rev");
    if (expected !== null) {
      const want = Number(expected);
      if (!Number.isInteger(want) || want < 0) {
        return Response.json({ error: "invalid_revision" }, { status: 400 });
      }
      if (want !== stored.rev) {
        return Response.json(
          { error: "stale_revision", current: stored.rev },
          { status: 409 },
        );
      }
    }
    const stamps = await this.takeWriteStamp();
    if (stamps === null) {
      return Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } });
    }
    const doc = await this.commit(
      stored,
      { ...stored, state: spec.to, updatedAt: new Date().toISOString() },
      stamps,
      `command:${type}`,
    );
    await this.storeIdem(idempotencyKey, hash, 200, doc);
    return Response.json(doc);
  }

  /// Claims one attempt for one executor. The fencing token is minted here
  /// and checked on every later mutation; the lease bounds liveness and the
  /// budget bounds work. A handoff is an explicit new claim, never a silent
  /// migration of a running job. A completed or cancelled task takes no new
  /// claims: the refusal comes before validation and the write stamp, so it
  /// spends no rate budget and mints no fence.
  private async claimAttempt(request: Request): Promise<Response> {
    const doc = await this.load();
    if (!doc) return Response.json({ error: "not_found" }, { status: 404 });
    const refused = this.foreignForWrite(doc, request);
    if (refused) return refused;
    if (isSettled(doc)) return Response.json({ error: "task_settled" }, { status: 409 });
    let body: {
      executorId?: unknown;
      inputRevision?: unknown;
      model?: unknown;
      maxSteps?: unknown;
      maxActiveSeconds?: unknown;
      after?: unknown;
      press?: unknown;
    };
    const claimed = await readJsonBody<typeof body>(request, MAX_BODY_BYTES);
    if (!claimed.ok) return Response.json({ error: claimed.error }, { status: claimed.status });
    body = claimed.value;
    if (typeof body.executorId !== "string" || !body.executorId || body.executorId.length > 128) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (typeof body.inputRevision !== "string" || !body.inputRevision || body.inputRevision.length > 256) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (body.model !== undefined && (typeof body.model !== "string" || body.model.length > 128)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const maxSteps =
      body.maxSteps === undefined ? DEFAULT_MAX_STEPS : Number(body.maxSteps);
    const maxActiveSeconds =
      body.maxActiveSeconds === undefined ? DEFAULT_MAX_ACTIVE_SECONDS : Number(body.maxActiveSeconds);
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 1000) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!Number.isInteger(maxActiveSeconds) || maxActiveSeconds < 60 || maxActiveSeconds > 7200) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    // The owner's Try this step again (item 237o2, jobs-next.ts) claims only after the attempt it was pressed on, and only for
    // that press: `after` names the attempt and `press` the press `POST /next` took on it. Both or neither.
    const after = body.after;
    const press = body.press;
    if ((after === undefined) !== (press === undefined) || (after !== undefined &&
        (typeof after !== "string" || !after || after.length > 128 || typeof press !== "string" || !PRESS_ID.test(press)))) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    // Claims mint fresh attempts by design: a retried claim after a lost
    // response leaves an orphan that lease expiry fences off, and the
    // executor continues with the new attempt.
    const stamps = await this.takeWriteStamp();
    if (stamps === null) {
      return Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } });
    }
    // Read again here, after the last await and right before the write, with nothing between them that lets another request
    // in (rule 4): the attempt pressed on must still be the newest claim, still taken by this press and not skipped since, or
    // the job moved and this claim is refused `moved`, starting nothing.
    let pressRecord: NextPressJSON | undefined;
    if (typeof after === "string") {
      const pressed = this.ctx.storage.kv.get<AttemptJSON>(`attempt:${after}`);
      pressRecord = this.ctx.storage.kv.get<NextPressJSON>(`next:${String(press)}`);
      if (this.ctx.storage.kv.get<string>("current-attempt") !== after || !pressed || pressed.nextPress?.id !== press ||
          pressed.skippedAt !== undefined || !pressRecord || pressRecord.claimed !== undefined) {
        return Response.json({ error: "moved" }, { status: 409 });
      }
    }
    const now = Date.now() / 1000;
    const fence = [...crypto.getRandomValues(new Uint8Array(16))]
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const attempt: AttemptJSON = {
      id: crypto.randomUUID(),
      executorId: body.executorId,
      fence,
      leaseUntil: now + LEASE_SECONDS,
      inputRevision: body.inputRevision,
      ...(typeof body.model === "string" ? { model: body.model } : {}),
      maxSteps,
      deadline: now + maxActiveSeconds,
      status: "active",
      steps: [],
    };
    // The newest claim holds the task: a request asked in any other attempt is
    // superseded (`runningAttemptSync`).
    // The attempt, the current-attempt pointer and the claim's event go in one transaction. Written apart, a failed append
    // left a current attempt with no claim event, which `claimOrder` (workers.ts) sorts as the oldest, so the job's newest
    // attempt read as an older one and Retry and Skip answered `moved` while the unlogged attempt stayed current.
    this.ctx.storage.transactionSync(() => {
      const kv = this.ctx.storage.kv;
      kv.put(`attempt:${attempt.id}`, attempt);
      kv.put("current-attempt", attempt.id);
      kv.put("writeStamps", stamps);
      // The press this claim is for now started, in the same write: forgetting it is refused from here on.
      if (pressRecord) kv.put(`next:${String(press)}`, { ...pressRecord, claimed: attempt.id });
      this.appendEventsSync(kv, doc, [{ kind: "updated", via: `attempt:claim:${attempt.id}` }]);
    });
    return Response.json(attempt);
  }

  /// Heartbeats, step claims, and finishes for one attempt. Every mutation
  /// re-checks the same three things: the attempt is still active, the fence
  /// matches its holder, and neither the lease nor the deadline lapsed.
  /// Anything else answers 409, and a stale executor learns nothing except
  /// that it no longer owns the attempt.
  ///
  /// The owner then learns whether the task is still live. Once it is
  /// completed or cancelled, heartbeats and steps answer 409 task_settled:
  /// the lease cannot be extended and no more work is recorded against a task
  /// the user stopped. Finish stays open on purpose. It records the outcome
  /// and closes the attempt without changing the task, so an executor that
  /// learns of a cancellation, or one that PUT the task to completed before
  /// finishing, can still close cleanly instead of leaving the attempt
  /// stranded as active.
  private async mutateAttempt(request: Request, attemptId: string, action: string): Promise<Response> {
    const doc = await this.load();
    if (!doc) return Response.json({ error: "not_found" }, { status: 404 });
    const refused = this.foreignForWrite(doc, request);
    if (refused) return refused;
    let body: { fence?: unknown; step?: unknown; outcome?: unknown };
    const mutated = await readJsonBody<typeof body>(request, MAX_BODY_BYTES);
    if (!mutated.ok) return Response.json({ error: mutated.error }, { status: mutated.status });
    body = mutated.value;
    const attempt = await this.ctx.storage.get<AttemptJSON>(`attempt:${attemptId}`);
    if (!attempt) return Response.json({ error: "not_found" }, { status: 404 });
    const now = Date.now() / 1000;
    if (attempt.status !== "active") {
      return Response.json({ error: "stale_attempt" }, { status: 409 });
    }
    if (typeof attempt.fence !== "string" || body.fence !== attempt.fence) {
      return Response.json({ error: "fence_mismatch" }, { status: 409 });
    }
    if (attempt.leaseUntil <= now || attempt.deadline <= now) {
      return Response.json({ error: "lease_expired" }, { status: 409 });
    }
    if (action !== "finish" && isSettled(doc)) {
      return Response.json({ error: "task_settled" }, { status: 409 });
    }
    if (action === "heartbeat") {
      const extended: AttemptJSON = { ...attempt, leaseUntil: now + LEASE_SECONDS };
      await this.ctx.storage.put(`attempt:${attempt.id}`, extended);
      return Response.json(extended);
    }
    const stamps = await this.takeWriteStamp();
    if (stamps === null) {
      return Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } });
    }
    if (action === "finish") {
      if (body.outcome !== "done" && body.outcome !== "failed") {
        return Response.json({ error: "invalid_request" }, { status: 400 });
      }
      const finished: AttemptJSON = { ...attempt, status: "done", outcome: body.outcome, finishedAt: now };
      await this.ctx.storage.put({
        [`attempt:${attempt.id}`]: finished,
        writeStamps: stamps,
      });
      await this.appendEvent(doc, {
        kind: "updated",
        to: doc.state,
        rev: doc.rev,
        via: `attempt:finish:${attempt.id}`,
      });
      return Response.json(finished);
    }
    // Steps: deterministic ids make replay safe — claiming a known step
    // returns it unchanged instead of duplicating work or spend.
    const step = body.step as { id?: unknown; name?: unknown; status?: unknown; outputRef?: unknown } | undefined;
    if (
      !step ||
      typeof step.id !== "string" ||
      !step.id ||
      step.id.length > 128 ||
      typeof step.name !== "string" ||
      step.name.length > 256 ||
      (step.status !== "done" && step.status !== "failed") ||
      (step.outputRef !== undefined &&
        (typeof step.outputRef !== "string" || step.outputRef.length > 512))
    ) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const known = attempt.steps.find((entry) => entry.id === step.id);
    if (known) return Response.json({ attempt, step: known, replayed: true });
    if (attempt.steps.length >= attempt.maxSteps) {
      return Response.json({ error: "budget_exhausted" }, { status: 409 });
    }
    const recorded: StepJSON = {
      id: step.id,
      name: step.name,
      status: step.status,
      ...(typeof step.outputRef === "string" ? { outputRef: step.outputRef } : {}),
    };
    const advanced: AttemptJSON = { ...attempt, steps: [...attempt.steps, recorded] };
    await this.ctx.storage.put({
      [`attempt:${attempt.id}`]: advanced,
      writeStamps: stamps,
    });
    await this.appendEvent(doc, {
      kind: "updated",
      to: doc.state,
      rev: doc.rev,
      via: `attempt:step:${attempt.id}`,
    });
    return Response.json({ attempt: advanced, step: recorded });
  }

  /// Request-bound idempotency: the same key with the same canonical payload
  /// replays the original outcome; the same key with a different payload is a
  /// client bug answered 409. Prototype-era mappings keyed by id alone replay
  /// current state, preserving old retry behavior for in-flight keys.
  private async checkIdem(key: string | null, hash: string): Promise<Response | null> {
    if (!key) return null;
    const entry = await this.ctx.storage.get<string | IdemEntry>(`idem:${key}`);
    if (typeof entry === "string" || entry === null || entry === undefined) {
      if (entry) {
        const stored = await this.load();
        if (stored) return Response.json(stored);
      }
      return null;
    }
    if (entry.hash !== hash) {
      return Response.json({ error: "idempotency_conflict" }, { status: 409 });
    }
    return new Response(JSON.stringify(entry.body), {
      status: entry.status,
      headers: { "content-type": "application/json" },
    });
  }

  private async storeIdem(
    key: string | null,
    hash: string,
    status: number,
    body: TaskDocJSON,
  ): Promise<void> {
    if (!key) return;
    const keys = (await this.ctx.storage.get<string[]>("idemKeys")) ?? [];
    if (!keys.includes(key)) {
      keys.push(key);
      // Bounded: the oldest mapping goes when the list is full, so retries stay
      // cheap and the store cannot grow without bound.
      while (keys.length > MAX_IDEMPOTENCY_KEYS) {
        const oldest = keys.shift();
        if (oldest) await this.ctx.storage.delete(`idem:${oldest}`);
      }
      await this.ctx.storage.put("idemKeys", keys);
    }
    await this.ctx.storage.put(`idem:${key}`, { hash, status, body } satisfies IdemEntry);
  }

  /// Appends to the task log outside a document revision: attempt activity is
  /// execution metadata, not a state change, so the task rev stays put while
  /// the sequence still orders every event.
  private async appendEvent(
    doc: TaskDocJSON,
    event: { kind: "updated"; to: string; rev: number; via: string },
  ): Promise<void> {
    const prior = (await this.ctx.storage.get<TaskEventJSON[]>("events")) ?? [];
    const floor = (await this.ctx.storage.get<number>("eventFloor")) ?? 0;
    const last = prior.length > 0 ? prior[prior.length - 1] : undefined;
    const entry: TaskEventJSON = {
      seq: (last?.seq ?? floor) + 1,
      kind: event.kind,
      at: new Date().toISOString(),
      from: doc.state,
      to: event.to,
      rev: event.rev,
      via: event.via,
    };
    const grown = [...prior, entry];
    const dropped = grown.length - MAX_EVENTS;
    const events = dropped > 0 ? grown.slice(dropped) : grown;
    const first = events[0];
    await this.ctx.storage.put({
      events,
      eventFloor: dropped > 0 && first ? first.seq - 1 : floor,
    });
  }

  /// Ordered replay of a task's event log. A cursor at or past the tip returns
  /// an empty list; a cursor below the compaction floor cannot be honored, so
  /// the client resyncs from the task snapshot instead of reading a partial
  /// history it would mistake for complete.
  private async replay(request: Request, url: URL): Promise<Response> {
    const raw = url.searchParams.get("after") ?? "0";
    const after = Number(raw);
    const limitRaw = url.searchParams.get("limit") ?? "200";
    const limit = Number(limitRaw);
    if (!Number.isInteger(after) || after < 0) {
      return Response.json({ error: "invalid_cursor" }, { status: 400 });
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_REPLAY_LIMIT) {
      return Response.json({ error: "invalid_limit" }, { status: 400 });
    }
    const doc = await this.load();
    if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
    const events = (await this.ctx.storage.get<TaskEventJSON[]>("events")) ?? [];
    const floor = (await this.ctx.storage.get<number>("eventFloor")) ?? 0;
    const last = events.length > 0 ? events[events.length - 1] : undefined;
    const tip = last?.seq ?? floor;
    if (after < floor) {
      return Response.json({ error: "resync_required", floor, tip }, { status: 410 });
    }
    return Response.json({
      events: events.filter((event) => event.seq > after).slice(0, limit),
      floor,
      tip,
    });
  }

  /// Cross-tenant reads answer as if the task never existed: no contents
  /// disclosed, no existence oracle. An empty tenant header (the operator
  /// path) and records without a tenant (prototype era) pass through. A
  /// worker-asserted company membership (`x-company-member`, set only after
  /// the worker verifies it against the company authority) opens reads on
  /// tasks of that company to fellow members — tenant isolation alone would
  /// hide a member's tasks from the rest of the company.
  private foreign(doc: TaskDocJSON, request: Request): boolean {
    const tenant = request.headers.get("x-tenant");
    if (doc.companyId) {
      const asserted = request.headers.get("x-company-member") ?? "";
      if (asserted && asserted === doc.companyId) return false;
    }
    return !!doc.tenantId && !!tenant && doc.tenantId !== tenant;
  }

  /// Read membership never authorizes a mutation. The worker stamps this
  /// separate assertion only after checking the caller's live write grants.
  /// Check before replay, lease extension, or any durable write.
  private foreignForWrite(doc: TaskDocJSON, request: Request): Response | null {
    if (this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
    if (doc.companyId && request.headers.get("x-tenant") && request.headers.get("x-company-writer") !== doc.companyId) {
      return Response.json({ error: "grant_required" }, { status: 403 });
    }
    return null;
  }

  private foreignAction(action: ActionProposalJSON, request: Request): boolean {
    const tenant = request.headers.get("x-tenant");
    if (action.companyId) {
      const asserted = request.headers.get("x-company-member") ?? "";
      if (asserted && asserted === action.companyId) return false;
    }
    return !!action.tenant && !!tenant && action.tenant !== tenant;
  }

  private async loadAction(request: Request, id: string): Promise<ActionProposalJSON | Response> {
    const action = await this.ctx.storage.get<ActionProposalJSON>(`action:${id}`);
    if (!action || this.foreignAction(action, request)) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    return action;
  }

  private async proposeAction(request: Request): Promise<Response> {
    const doc = await this.load();
    if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
    const proposed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
    if (!proposed.ok) return Response.json({ error: proposed.error }, { status: proposed.status });
    // A `null`, array or scalar body is refused before it is split, as `proposalFields` refuses it.
    if (proposed.value === null || typeof proposed.value !== "object" || Array.isArray(proposed.value)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    // A claim comes only from the routine runner, which marks its call `x-routines` (the Worker never passes a client's
    // headers on), and only on a reply. Anything else naming one is refused rather than stored without it, so a claim
    // never looks as if it were taken.
    const { claim: claimed, ...fieldsBody } = proposed.value;
    let claim: ReplyClaim | null = null;
    if (claimed !== undefined) {
      claim = request.headers.get("x-routines") === "1" ? replyClaimOf(claimed) : null;
      if (!claim) return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const checked = await proposalFields(fieldsBody);
    if (!checked.ok) return Response.json({ error: checked.error }, { status: 400 });
    const made = newProposal(
      crypto.randomUUID(),
      this.ownerOf(doc, request),
      doc.companyId,
      checked.fields,
      new Date().toISOString(),
    );
    if (claim && !isReply(made)) return Response.json({ error: "invalid_request" }, { status: 400 });
    const proposal: ActionProposalJSON = claim ? { ...made, claim } : made;
    if (isReply(proposal)) return this.storeReply(request, doc, proposal);
    await this.ctx.storage.put(`action:${proposal.id}`, proposal);
    await this.appendEvent(doc, {
      kind: "updated",
      to: doc.state,
      rev: doc.rev,
      via: `action:propose:${proposal.id}`,
    });
    return Response.json(proposal);
  }

  /// Stores a reply with its approval-core request (`replyRequest`), opened in the same storage transaction, so no
  /// reply ever waits without the request that alone decides it, whichever route proposed it: the pilot's reply flow
  /// or a session's propose route. The request's entry goes into the shop's approval lookup first
  /// (`openingInLookup`), as a worker's ask's does.
  private async storeReply(request: Request, proposed: TaskDocJSON, proposal: ActionProposalJSON): Promise<Response> {
    const opening = await this.openingInLookup(request, proposed, proposal.id);
    if (opening instanceof Response) return opening;
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = kv.get<TaskDocJSON>("task");
      if (!doc || this.foreign(doc, request)) return { status: 404, body: { error: "not_found" } };
      const refused = opening.refusal(doc);
      if (refused) return refused;
      const reply: ActionProposalJSON = { ...proposal, requestId: proposal.id };
      const opened = openReply(kv.get<ApprovalRecord>(`request:${reply.id}`), reply);
      if (!opened.result.ok || !opened.next) return { status: 400, body: { error: "invalid_request" } };
      kv.put(`action:${reply.id}`, reply);
      kv.put(`request:${reply.id}`, opened.next);
      this.appendEventsSync(kv, doc, [{ kind: "updated", via: `action:propose:${reply.id}` }]);
      return { status: 200, body: reply };
    }));
  }

  private async readAction(request: Request, id: string): Promise<Response> {
    const action = await this.loadAction(request, id);
    if (action instanceof Response) return action;
    // Orphaned dispatches resolve on read, not only on re-begin: a
    // `dispatching` action older than five minutes cannot be a live run (the
    // provider call times out at 15 s and settle follows immediately), so a
    // poller whose worker vanished still terminates — at `unknown`, never by
    // blind retry. Same bound and write shape as the begin-path rule.
    if (action.state === "dispatching") {
      const at = Date.parse(action.dispatch?.at ?? "");
      if (Number.isFinite(at) && Date.now() - at > 5 * 60 * 1000) {
        const unknown: ActionProposalJSON = { ...action, state: "unknown" };
        await this.ctx.storage.put(`action:${id}`, unknown);
        return Response.json(unknown);
      }
    }
    return Response.json(action);
  }

  /// Records a human decision on the immutable proposal. One decision only:
  /// a second call finds no proposal awaiting judgment. Approving binds the
  /// exact hashed content. Dispatch begin re-hashes the stored record and
  /// refuses a mismatch, alongside its freshness, grant, and task-state
  /// checks; the broker checks the connection after that.
  private async decideAction(request: Request, id: string): Promise<Response> {
    const action = await this.loadAction(request, id);
    if (action instanceof Response) return action;
    // An action a worker asked for is decided only through its approval-core
    // request (`/requests/:id/decision`), which checks who may decide and that
    // the attempt that asked still runs. This route checks neither, so it
    // refuses before touching the action, expiry included. A reply is decided
    // through its request here too (`decideReplyByAction`): approval-core lets
    // any role decide a reply, and a reply is never asked in an attempt, so
    // nothing approval-core checks depends on what this route does not know.
    const reply = isReply(action);
    if (action.requestId !== undefined && !reply) {
      return Response.json({ error: "decide_by_request" }, { status: 409 });
    }
    if (action.state !== "proposed") {
      return Response.json({ error: "already_decided" }, { status: 409 });
    }
    if (Date.parse(action.expiresAt) <= Date.now()) {
      await this.ctx.storage.put(`action:${id}`, { ...action, state: "expired" });
      return Response.json({ error: "action_expired" }, { status: 409 });
    }
    let body: { approve?: unknown; by?: unknown };
    const decidedBody = await readJsonBody<typeof body>(request, MAX_BODY_BYTES);
    if (!decidedBody.ok) return Response.json({ error: decidedBody.error }, { status: decidedBody.status });
    body = decidedBody.value;
    if (typeof body.approve !== "boolean" || typeof body.by !== "string" || !body.by || body.by.length > 128) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const doc = await this.load();
    if (!doc) return Response.json({ error: "not_found" }, { status: 404 });
    // Approval identity comes from the verified session header, never from
    // the client body: a self-attested "by" would let any device approve as
    // anyone. The operator path (empty header) keeps the supplied value.
    const approver = request.headers.get("x-tenant") || body.by;
    if (reply) return this.reportTallies(this.decideReplyByAction(request, id, body.approve, approver));
    const decided: ActionProposalJSON = body.approve
      ? { ...action, state: "approved", approval: { by: approver, at: new Date().toISOString() } }
      : { ...action, state: "rejected" };
    await this.ctx.storage.put(`action:${id}`, decided);
    await this.appendEvent(doc, {
      kind: "updated",
      to: doc.state,
      rev: doc.rev,
      via: `action:decision:${id}`,
    });
    return Response.json(decided);
  }

  /// This route's `{ approve, by }` on a reply, settled through the reply's approval-core request (`settleSync`), so
  /// this route never moves a reply's action on its own. It carries no role, so it claims no more than it knows: a
  /// call stamped with the reply's own tenant is the shop deciding, which is its owner; any other caller is at most a
  /// helper, whom approval-core lets decide a reply and nothing owner-only. The answers stay this route's own.
  private decideReplyByAction(request: Request, id: string, approve: boolean, approver: string): Response {
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const doc = kv.get<TaskDocJSON>("task");
      const action = kv.get<ActionProposalJSON>(`action:${id}`);
      if (!doc || !action || this.foreignAction(action, request)) return { status: 404, body: { error: "not_found" } };
      const tenant = request.headers.get("x-tenant") ?? "";
      const role: Role = tenant !== "" && tenant === action.tenant ? "owner" : "helper";
      const settled = this.settleSync(kv, doc, action, { requestId: id, optionId: approve ? "approve" : "decline",
        seenRevision: REPLY_REVISION, decidedBy: approver, role }, Date.now());
      // No request decides the reply any more (its record is gone), or its action moved on without one: nothing this
      // route may settle.
      if (!settled.asked) {
        return settled.status === 404 ? { status: 404, body: { error: "not_found" } }
          : { status: 409, body: { error: "already_decided" } };
      }
      const { result } = settled;
      if (result.ok) return { status: 200, body: settled.action };
      if (result.refused === "already_decided") return { status: 409, body: { error: "already_decided" } };
      if (result.refused === "expired") {
        // As this route has always marked a proposal it found past its expiry. The request needs no write: its
        // expiry is the reply's, so approval-core already reads it as expired.
        kv.put(`action:${id}`, { ...action, state: "expired" } satisfies ActionProposalJSON);
        return { status: 409, body: { error: "action_expired" } };
      }
      return { status: 409, body: { error: result.refused === "superseded" ? result.reason : result.refused } };
    }));
  }

  /// Atomically moves an approved proposal to dispatching and hands the
  /// broker its immutable copy. At most one dispatch owns an action: a
  /// second begin finds it already moving, and a dispatch orphaned by a
  /// crash past five minutes is marked unknown rather than retried blindly.
  /// The copy handed over is only ever the content the human approved:
  /// begin recomputes payloadHash and answers payload_changed otherwise.
  ///
  /// A browser write (browser-writes.ts) is begun here too, and only by the control plane (`x-control`) as its step is
  /// handed to an outpost, with the step's `{ revision, attemptId }`: no session's dispatch, no broker and no read begins
  /// one. In the same step as the move it must still be approved at the revision the step names, and the step's attempt
  /// must still hold the task, as a decision on its request would need.
  private async beginDispatch(request: Request, id: string): Promise<Response> {
    const action = await this.loadAction(request, id);
    if (action instanceof Response) return action;
    const browserWrite = action.operationType === BROWSER_SUBMIT;
    if (browserWrite && request.headers.get("x-control") !== "1") {
      return Response.json({ error: "begin_by_step" }, { status: 409 });
    }
    if (action.state === "dispatching") {
      const at = Date.parse(action.dispatch?.at ?? "");
      if (Number.isFinite(at) && Date.now() - at > 5 * 60 * 1000) {
        const unknown: ActionProposalJSON = { ...action, state: "unknown" };
        await this.ctx.storage.put(`action:${id}`, unknown);
        return Response.json({ error: "action_unknown" }, { status: 409 });
      }
      return Response.json({ error: "dispatch_in_flight" }, { status: 409 });
    }
    if (action.state !== "approved") {
      return Response.json({ error: notBeginReason(action.state) }, { status: 409 });
    }
    if (Date.parse(action.expiresAt) <= Date.now()) {
      await this.ctx.storage.put(`action:${id}`, { ...action, state: "expired" });
      return Response.json({ error: "action_expired" }, { status: 409 });
    }
    // The approval covers the hashed content, not whatever the record holds
    // now. A mismatch means the stored proposal changed after a human looked
    // at it, whether through corruption or a future edit path, so dispatch is
    // refused and nothing is written: the action stays approved and never
    // reaches the provider.
    if ((await payloadHash(actionHashable(action))) !== action.payloadHash) {
      return Response.json({ error: "payload_changed" }, { status: 409 });
    }
    let body: { grantRevision?: unknown; revision?: unknown; attemptId?: unknown };
    const begun = await readJsonBody<typeof body>(request, MAX_BODY_BYTES);
    if (!begun.ok) return Response.json({ error: begun.error }, { status: begun.status });
    body = begun.value;
    if (body.grantRevision !== action.grantRevision) {
      return Response.json({ error: "grant_changed", current: action.grantRevision }, { status: 409 });
    }
    if (browserWrite && (typeof body.revision !== "number" || !Number.isSafeInteger(body.revision) ||
        body.revision < 1 || typeof body.attemptId !== "string" || !body.attemptId)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const doc = await this.load();
    if (!doc || this.foreign(doc, request)) return Response.json({ error: "not_found" }, { status: 404 });
    if (isSettled(doc)) return Response.json({ error: "task_settled" }, { status: 409 });
    // Hashing and reading the body above let other requests in, so a second begin may have moved the action meanwhile.
    // It is read again and moved in one transaction: of any number of begins at once, one moves it and the others hear
    // that it is already moving.
    const step = browserWrite ? { revision: body.revision as number, attemptId: body.attemptId as string } : null;
    return this.respond(this.ctx.storage.transactionSync((): SyncAnswer => {
      const kv = this.ctx.storage.kv;
      const current = kv.get<ActionProposalJSON>(`action:${id}`);
      const now = kv.get<TaskDocJSON>("task");
      if (!current || !now) return { status: 404, body: { error: "not_found" } };
      if (current.state === "dispatching") return { status: 409, body: { error: "dispatch_in_flight" } };
      if (current.state !== "approved") return { status: 409, body: { error: notBeginReason(current.state) } };
      if (current.payloadHash !== action.payloadHash) return { status: 409, body: { error: "payload_changed" } };
      if (isSettled(now)) return { status: 409, body: { error: "task_settled" } };
      if (step) {
        const refused = this.writeStepRefusalSync(kv, id, step, Date.now() / 1000);
        if (refused) return { status: 409, body: { error: refused } };
      }
      const moving: ActionProposalJSON = { ...current, state: "dispatching", dispatch: { at: new Date().toISOString() } };
      kv.put(`action:${id}`, moving);
      this.appendEventsSync(kv, now, [{ kind: "updated", via: `action:dispatch:${id}` }]);
      return { status: 200, body: moving };
    }));
  }

  /// Why a browser write's step may not begin it now, or null: its request is no longer approved at the revision the
  /// step was bound to (`request_changed`; approval-core never revises a decided request, so this guards against a
  /// change from anywhere else), or the step's attempt no longer runs or no longer holds the task (`attempt_ended`).
  private writeStepRefusalSync(kv: SyncKvStorage, id: string, step: { revision: number; attemptId: string },
    nowS: number): string | null {
    const record = kv.get<ApprovalRecord>(`request:${id}`);
    if (record?.status !== "decided" ||
        record.request.options.find((option) => option.id === record.decision.optionId)?.effect !== "approve") {
      return "not_approved";
    }
    if (record.request.revision !== step.revision || record.decision.seenRevision !== step.revision) {
      return "request_changed";
    }
    const attempt = kv.get<AttemptJSON>(`attempt:${step.attemptId}`);
    if (!attempt || attempt.status !== "active" || attempt.leaseUntil <= nowS || attempt.deadline <= nowS ||
        this.runningAttemptSync(kv, nowS) !== step.attemptId) {
      return "attempt_ended";
    }
    return null;
  }

  /// Settles a dispatching action. Confirmed carries the provider's
  /// operation id and receipt; failed carries finality; unknown carries
  /// deliberate ambiguity — and stays unknown until a human re-proposes.
  ///
  /// A browser write is settled only by the control plane (`x-control`), from its step's report (browser-writes.ts).
  private async settleDispatch(request: Request, id: string): Promise<Response> {
    const action = await this.loadAction(request, id);
    if (action instanceof Response) return action;
    if (action.operationType === BROWSER_SUBMIT && request.headers.get("x-control") !== "1") {
      return Response.json({ error: "settle_by_report" }, { status: 409 });
    }
    if (action.state !== "dispatching") {
      return Response.json({ error: "not_dispatching" }, { status: 409 });
    }
    let body: { outcome?: unknown; providerOperationId?: unknown; receipt?: unknown };
    const settledBody = await readJsonBody<typeof body>(request, MAX_BODY_BYTES);
    if (!settledBody.ok) return Response.json({ error: settledBody.error }, { status: settledBody.status });
    body = settledBody.value;
    if (body.outcome !== "confirmed" && body.outcome !== "failed" && body.outcome !== "unknown") {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (
      body.outcome === "confirmed" &&
      (typeof body.providerOperationId !== "string" || !body.providerOperationId)
    ) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const doc = await this.load();
    if (!doc) return Response.json({ error: "not_found" }, { status: 404 });
    const settled: ActionProposalJSON = {
      ...action,
      state: body.outcome,
      dispatch: {
        at: action.dispatch?.at ?? new Date().toISOString(),
        ...(typeof body.providerOperationId === "string" ? { providerOperationId: body.providerOperationId } : {}),
        ...(body.receipt !== undefined ? { receipt: body.receipt } : {}),
      },
    };
    await this.ctx.storage.put(`action:${id}`, settled);
    await this.appendEvent(doc, {
      kind: "updated",
      to: doc.state,
      rev: doc.rev,
      via: `action:settle:${id}`,
    });
    return Response.json(settled);
  }



  /// The versioned document, migrating a prototype-era record on first touch.
  /// Migration preserves the record's id and fields, seeds the log with a
  /// genesis entry, and leaves the legacy key in place so an older build
  /// reading it directly still sees the last migrated state.
  /// Deletes retention-expired records: finished attempts with a known finish
  /// time and dead (rejected/expired) action proposals past the ops-metadata
  /// window. Everything else stays. Storage keys are listed, not scanned by
  /// prefix, because the store holds no other per-record keys by construction.
  /// The retention sweep's part in one task. `lookup` names the shop whose approval lookup lists this task's requests:
  /// the requests that go are reported gone to it, so their entries go too, rather than staying until a read happens to
  /// reach them. `lookupPending` is how many this prune could not report; they stay noted, and the next prune sends them.
  private async pruneExpired(nowMs: number, lookup: { tenant: string; taskId: string } | null):
    Promise<{ attemptsPruned: number; actionsPruned: number; lookupPending: number }> {
    const listed = await this.ctx.storage.list({ prefix: "attempt:" });
    let attemptsPruned = 0;
    for (const [key, value] of listed) {
      if (isPrunableAttempt(value as AttemptJSON, nowMs)) {
        await this.ctx.storage.delete(key);
        attemptsPruned++;
      }
    }
    const actions = await this.ctx.storage.list({ prefix: "action:" });
    let actionsPruned = 0;
    const doomed: string[][] = [];
    const gone: string[] = [];
    for (const [key, value] of actions) {
      const action = value as ActionProposalJSON;
      if (!isPrunableAction(action, nowMs)) continue;
      // An action a worker asked for goes with its approval request, which
      // means nothing without it.
      doomed.push(action.requestId ? [key, `request:${action.requestId}`] : [key]);
      if (isReportableRequestId(action.requestId)) gone.push(action.requestId);
      actionsPruned++;
    }
    // Noted before they go, so a report that fails below, or an object that stops before it, leaves the ids for the next
    // prune: no read may ever come back for an old settled entry. A request is dead and final before it is pruned, so
    // telling the lookup it is gone a second time changes nothing.
    if (gone.length > 0) {
      const merged = [...new Set([...(await this.lookupGone()), ...gone])];
      await this.ctx.storage.put(LOOKUP_GONE, merged.slice(-MAX_LOOKUP_GONE));
    }
    for (const keys of doomed) await this.ctx.storage.delete(keys);
    return { attemptsPruned, actionsPruned, lookupPending: await this.tellLookupGone(lookup) };
  }

  /// The ids `pruneExpired` noted that the shop's lookup has not yet taken.
  private async lookupGone(): Promise<string[]> {
    const noted = await this.ctx.storage.get(LOOKUP_GONE);
    return Array.isArray(noted) ? noted.filter(isReportableRequestId) : [];
  }

  /// Reports the noted ids to the shop's lookup (approval-index.ts, `reportGone`), and takes off the note what it took.
  /// Answers how many this call could not report: 0 once the lookup took them all.
  private async tellLookupGone(lookup: { tenant: string; taskId: string } | null): Promise<number> {
    const noted = await this.lookupGone();
    if (noted.length === 0 || lookup === null) return noted.length;
    if (!(await reportGone(this.tenantEnv, lookup.tenant, lookup.taskId, noted))) return noted.length;
    // Read again before writing: a prune that ran while the report was on its way may have noted more, and those stay
    // for that prune to report.
    const told = new Set(noted);
    const left = (await this.lookupGone()).filter((id) => !told.has(id));
    if (left.length > 0) await this.ctx.storage.put(LOOKUP_GONE, left);
    else await this.ctx.storage.delete(LOOKUP_GONE);
    return 0;
  }

  private async load(): Promise<TaskDocJSON | null> {
    const doc = await this.ctx.storage.get<TaskDocJSON>("task");
    if (doc) return doc;
    const legacy = await this.ctx.storage.get<TaskRecordJSON>("record");
    if (!legacy) return null;
    const migrated: TaskDocJSON = { ...legacy, schema: 1, rev: 1 };
    const genesis: TaskEventJSON = {
      seq: 1,
      kind: "migrated",
      at: new Date().toISOString(),
      to: legacy.state,
      rev: 1,
    };
    await this.ctx.storage.put({ task: migrated, events: [genesis], eventFloor: 0 });
    return migrated;
  }

  /// Persists a validated write atomically: the legacy record (for rollback
  /// readers), the versioned document, the appended event log, the compaction
  /// floor, and the consumed rate-limit stamp go in one put, so a crash
  /// cannot leave state advanced without its event or vice versa.
  private async commit(
    stored: TaskDocJSON | null,
    body: TaskRecordJSON,
    stamps: number[],
    via: string,
  ): Promise<TaskDocJSON> {
    const rev = (stored?.rev ?? 0) + 1;
    const doc: TaskDocJSON = { ...body, schema: 1, rev };
    const prior = (await this.ctx.storage.get<TaskEventJSON[]>("events")) ?? [];
    const floor = (await this.ctx.storage.get<number>("eventFloor")) ?? 0;
    const kind = !stored ? "created" : body.state !== stored.state ? "state" : "updated";
    const last = prior.length > 0 ? prior[prior.length - 1] : undefined;
    const event: TaskEventJSON = {
      seq: (last?.seq ?? floor) + 1,
      kind,
      at: new Date().toISOString(),
      rev,
      ...(stored ? { from: stored.state } : {}),
      to: body.state,
      via,
    };
    const grown = [...prior, event];
    const dropped = grown.length - MAX_EVENTS;
    const events = dropped > 0 ? grown.slice(dropped) : grown;
    const first = events[0];
    const nextFloor = dropped > 0 && first ? first.seq - 1 : floor;
    const record: TaskRecordJSON = {
      id: body.id,
      title: body.title,
      objective: body.objective,
      state: body.state,
      location: body.location,
      funding: body.funding,
      criteria: body.criteria,
      updatedAt: body.updatedAt,
      ...(body.tenantId ? { tenantId: body.tenantId } : {}),
      ...(body.companyId ? { companyId: body.companyId } : {}),
    };
    await this.ctx.storage.put({
      record,
      task: doc,
      events,
      eventFloor: nextFloor,
      writeStamps: stamps,
    });
    return doc;
  }

  /// Consumes one write stamp, returning the updated list, or null when the
  /// per-record budget is spent. Pure against loaded state; the caller
  /// persists the list with the commit it guards.
  private async takeWriteStamp(): Promise<number[] | null> {
    const now = Date.now();
    const recent = ((await this.ctx.storage.get<number[]>("writeStamps")) ?? []).filter(
      (t) => t > now - 60_000,
    );
    if (recent.length >= MAX_WRITES_PER_MINUTE) return null;
    recent.push(now);
    return recent;
  }
}
