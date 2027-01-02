// What a task asks a person to approve: how an action's proposal is checked, hashed and stored (`proposalFields`,
// `newProposal`), the approval-core request each operation opens (`REQUEST_KINDS`, `replyRequest`, `openReply`), and the
// checks on what travels with a decision (a reply's claim, a standing allowance, a role). They are apart from
// `task-object.ts` so the rules for what is proposed and how its request is opened read in one file, away from the
// routes that call them (rfc7a: moved out of it unchanged; `task-object.ts` still exports each name it exported before).
import {
  openTransition,
  ROLES,
  type ApprovalKind,
  type ApprovalOption,
  type ApprovalRecord,
  type NewApprovalRequest,
  type Role,
  type StandingAllowance,
} from "@manut/approval-core";
import { BOOKS_KIND, SHEETS_APPEND } from "./books-detail";
import { isValidLinePushProposal, LINE_PUSH_OPERATION, lineReplyText } from "./connectors/line";
import { actionHashable, payloadHash } from "./task-hash";
import { ALLOWANCE_ID } from "./task-limits";
import type { ActionProposalJSON, HashedActionFields, ProposalFields, ReplyClaim } from "./task-types";

/// External operations the pilot may perform after exact approval. Anything
/// else is rejected at propose time; adding a type is a deliberate,
/// separately reviewed change. `line.message.push` is the Manut AI pilot's
/// owner-approved LINE reply (docs/pilot-api.md).
const ACTION_ALLOWLIST = new Set(["linear.issue.create", LINE_PUSH_OPERATION]);

/// Maximum number of replies that may share one `batchId` on a task (item 383d).
export const MAX_REPLY_BATCH_SIZE = 3;
const REPLY_BATCH_ID = /^[A-Za-z0-9_-]{1,64}$/;
/// Canonical lowercase hex SHA-256 digest used for immutable action `payloadHash` binding (item 383g).
export const SHA256_HEX = /^[0-9a-f]{64}$/;

/// Validates a grouped-reply `batchId` (item 383d), or returns null for anything else.
export function replyBatchIdOf(value: unknown): string | null {
  return typeof value === "string" && REPLY_BATCH_ID.test(value) ? value : null;
}

/// A claim as the runner sends it, or null for anything else: exactly its four fields, each of its type.
export function replyClaimOf(value: unknown): ReplyClaim | null {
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

/// A standing allowance as the routine's own record holds it (routine-store.ts, `GET /routines/allowance`), or null when
/// it is not one. Checked for shape only: what it covers is approval-core's to decide (`allowanceCovers`).
export function standingAllowanceOf(value: unknown): StandingAllowance | null {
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

/// Checks an exact-action proposal as written by its proposer, and hashes what a human will approve. Shared by the
/// propose route and a worker's ask (job-flow.ts), so an action is held to the same rules whichever way it comes.
export async function proposalFields(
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
      !isValidLinePushProposal({ payload, recipients: recipients, targetResourceId })) {
    return { ok: false, error: "invalid_request" };
  }
  const expiresAt = Date.parse(body.expiresAt);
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
    ...(recipients.length > 0 ? { recipients: recipients } : {}),
    ...(attachmentHashes.length > 0 ? { attachmentHashes: attachmentHashes } : {}),
    ...(expectedTargetRevision ? { expectedTargetRevision } : {}),
    grantRevision: body.grantRevision as number,
    expiresAt: body.expiresAt,
  };
  return { ok: true, fields: { ...fields, payloadHash: await payloadHash(actionHashable(fields)) } };
}

/// The stored proposal for checked fields, in one shape whichever route proposed it.
export function newProposal(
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
export const REQUEST_KINDS: Readonly<Record<string, ApprovalKind>> = {
  [LINE_PUSH_OPERATION]: "reply",
  "linear.issue.create": "command",
  // A month of Ton's books into the owner's own Google Sheet changes the shop's records, and is owner-only
  // (books-detail.ts).
  [SHEETS_APPEND]: BOOKS_KIND,
};

/// The operations a worker may ask for (job-flow.ts). A LINE reply is not one: it needs the reply record binding it
/// to the message it answers, which only the pilot's reply flow writes, so a worker's LINE reply would always fail at
/// dispatch.
export const WORKER_OPERATIONS: ReadonlySet<string> = new Set(["linear.issue.create"]);

/// Whether an action is a reply, which only its approval-core request decides, whichever route proposed it.
export function isReply(action: Pick<ActionProposalJSON, "operationType">): boolean {
  return REQUEST_KINDS[action.operationType] === "reply";
}

/// Replies are never revised: a changed reply is a new proposal with a link of its own. So the one revision anyone
/// deciding a reply can have seen is the first, and every decision on one names it. Were a revision ever added, the
/// older decisions would be refused as changed, never applied to something nobody saw.
export const REPLY_REVISION = 1;

/// Canonical approval-core `detail` object for a LINE reply proposal, shared by operator/routine replies
/// (`openReply`) and chat-started worker reply asks (`TaskObject.askReply`, item 383g) so every approval card
/// displays and hashes the exact same fields.
export function replyRequestDetail(action: ActionProposalJSON): Record<string, unknown> {
  return {
    actionId: action.id,
    operationType: action.operationType,
    targetResourceId: action.targetResourceId,
    recipient: action.recipients?.[0] ?? null,
    text: lineReplyText(action.payload),
    payloadHash: action.payloadHash,
    // Optional batch id for up to three replies prepared together by one member for different customers (item 383d).
    ...(action.batchId ? { batchId: action.batchId } : {}),
    // The runner's claim, when it made one, beside the exact text it is about (item 237j).
    ...action.claim,
  };
}

/// Verifies that the detail shown on an approval-core request still agrees with the stored action it decides
/// (item 383g). Fails closed whenever a stored reply's text, recipient, operation, or payloadHash diverges from
/// what the approval card presented.
export function requestDetailMatchesAction(record: ApprovalRecord, action: ActionProposalJSON): boolean {
  const raw = record.request.detail;
  const detail = raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
  if (detail && typeof detail.payloadHash === "string" && detail.payloadHash !== action.payloadHash) {
    return false;
  }
  if (isReply(action)) {
    if (!detail) return false;
    const text = lineReplyText(action.payload);
    if (
      text === null ||
      !Array.isArray(action.recipients) ||
      action.recipients.length !== 1 ||
      detail.actionId !== action.id ||
      detail.operationType !== LINE_PUSH_OPERATION ||
      detail.targetResourceId !== action.targetResourceId ||
      detail.text !== text ||
      detail.recipient !== action.recipients[0] ||
      detail.payloadHash !== action.payloadHash ||
      detail.batchId !== action.batchId
    ) {
      return false;
    }
    if (action.claim) {
      if (
        detail.routineId !== action.claim.routineId ||
        detail.topic !== action.claim.topic ||
        detail.orderId !== action.claim.orderId ||
        detail.orderFound !== action.claim.orderFound
      ) {
        return false;
      }
    } else if (
      detail.routineId !== undefined ||
      detail.topic !== undefined ||
      detail.orderId !== undefined ||
      detail.orderFound !== undefined
    ) {
      return false;
    }
  }
  return true;
}

/// What a reply's approval-core request asks: approve or decline that exact reply, its draft and the one customer it
/// goes to, until the reply's own expiry, which is its link's. It is built from the stored reply alone, so a reply
/// stored before replies carried requests reads as the very request it would have opened (`decidingRecordSync`).
function replyRequest(action: ActionProposalJSON): NewApprovalRequest {
  return {
    id: action.id,
    kind: "reply",
    options: JOB_REQUEST_OPTIONS,
    expiresAt: Date.parse(action.expiresAt),
    detail: replyRequestDetail(action),
  };
}

/// A reply's request as approval-core opens it: at revision 1, asked when the reply was proposed.
export function openReply(existing: ApprovalRecord | undefined, action: ActionProposalJSON) {
  return openTransition(existing, replyRequest(action), Date.parse(action.proposedAt));
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}
