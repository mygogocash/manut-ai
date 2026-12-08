// Three-step cloud chat removal through packages/approval-core (item 339b; docs/pilot-api.md, "Chat", "Removal approvals"):
// step 1 opens a server-held `command` approval naming the exact workspace, thread id and title; step 2 settles the owner's
// decision once (`remove` to approve, `keep` to decline); step 3 consumes that settled yes and removes the chat.
//
// Nothing here skips approval-core. Both the live cloud adapter (`cloudChatRemoval`) and the in-memory Practice adapter
// (`practiceChatRemoval`, backed by `InMemoryApprovalStore`) validate every decoded request and decision, enforce single-use
// consumption, and refuse an expired, mismatched or declined ask.
import {
  InMemoryApprovalStore,
  decodeDecision,
  decodeRequest,
  encodeDecision,
  encodeRequest,
  toKnownRequest,
  type ApprovalOption,
  type ApprovalRequest,
} from "@manut/approval-core";
import type { CloudAnswer, CloudClient } from "./client";
import { endsSession } from "./reads";

/** The longest thread id the removal endpoints accept (apps/api/src/chat.ts `bounded`). */
export const REMOVAL_ID_MAX_CHARS = 64;
/** The longest chat title the removal endpoints accept, measured in Unicode code points (apps/api/src/chat.ts). */
export const REMOVAL_TITLE_MAX_CHARS = 120;
/** How long a removal approval stays open before running out, matching apps/api/src/removal-approval.ts (10 minutes). */
export const REMOVAL_TTL_MS = 10 * 60 * 1000;

const PLAIN_ID = /^[a-zA-Z0-9._-]{1,64}$/;
const DISALLOWED_TITLE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/** The chat a removal request names. */
export interface RemovalChat {
  readonly id: string;
  readonly title: string;
}

/** A verified removal ask returned by step 1: its id, revision, exact title and expiry instant. */
export interface ChatRemovalAsk {
  readonly id: string;
  readonly revision: number;
  readonly title: string;
  readonly expiresAt: number;
}

/** What one step of the removal flow came to. `uncertain` is set when step 3 left the device and no reply came back. */
export type ChatRemovalDone<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string; readonly ended?: true; readonly offline?: true; readonly uncertain?: true };

/** The three-step removal interface a sheet drives: live cloud or in-memory Practice mode. */
export interface ChatRemovalApi {
  /** Step 1: opens the approval naming this chat and its exact title. Opening removes nothing. */
  open(chat: RemovalChat): Promise<ChatRemovalDone<ChatRemovalAsk>>;
  /** Step 2: settles the owner's answer once (`true` only from the Remove button; Keep sends `false`). */
  decide(ask: ChatRemovalAsk, approve: boolean): Promise<ChatRemovalDone<null>>;
  /** Step 3: removes the chat, consuming the settled approval once. Refused without a settled yes for this chat. */
  remove(chat: RemovalChat, ask: ChatRemovalAsk): Promise<ChatRemovalDone<null>>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether `chat` satisfies the removal endpoints' id and title bounds before hitting the wire. */
export function removalInputValid(chat: RemovalChat): boolean {
  if (!PLAIN_ID.test(chat.id) || chat.id.length > REMOVAL_ID_MAX_CHARS) return false;
  const chars = [...chat.title].length;
  return chars >= 1 && chars <= REMOVAL_TITLE_MAX_CHARS && !DISALLOWED_TITLE.test(chat.title);
}

/** Reads the API's error code from a refusal body, or falls back to the HTTP status code. */
function errorCodeOf(body: unknown, status: number): string {
  return isObj(body) && typeof body.error === "string" && body.error.length > 0 ? body.error : `http_${status}`;
}

/** Refusal codes that mean the approval itself can no longer be used and must be discarded. */
const TERMINAL_ASK_CODES = new Set([
  "approval_expired",
  "approval_required",
  "approval_consumed",
  "approval_not_found",
  "approval_mismatch",
  "approval_owner_mismatch",
  "approval_declined",
  "already_decided",
  "changed",
  "thread_not_found",
  "thread_changed",
]);

/** Whether a step refusal means the held approval is dead and cannot be retried. */
export const isTerminalRemovalCode = (code: string): boolean => TERMINAL_ASK_CODES.has(code);

/** Upper bound on locally held removal asks per adapter instance so long-lived sessions never leak memory. */
const MAX_HELD_ASKS = 64;

interface HeldAsk {
  readonly request: ApprovalRequest;
  readonly chatId: string;
  decision: null | "remove" | "keep";
  deciding: boolean;
  removing: boolean;
  spent: boolean;
}

/** Reads the HTTP/session failure if the step ended the owner's workspace session, exempting owner-mismatch approval refusals. */
function endedResult(value: CloudAnswer): ChatRemovalDone<never> | null {
  const refusal = errorCodeOf(value.body, value.status);
  if (endsSession(value) && !(value.status === 403 && isTerminalRemovalCode(refusal))) {
    return { ok: false, code: refusal, ended: true };
  }
  return null;
}

/** Validates raw id/revision and decoded step-1 request against workspace, chat id, exact title, options and optional expiry clock. */
function verifyRemovalRequest(raw: unknown, workspace: string, chat: RemovalChat, minExpiry?: number): ApprovalRequest | null {
  try {
    if (!isObj(raw) || typeof raw.id !== "string" || !PLAIN_ID.test(raw.id)) return null;
    if (typeof raw.revision !== "number" || !Number.isSafeInteger(raw.revision) || raw.revision < 1) return null;
    const request = toKnownRequest(decodeRequest(raw));
    if (!request || request.kind !== "command" || request.expiresAt === undefined) return null;
    if (minExpiry !== undefined && request.expiresAt <= minExpiry) return null;
    const detail = isObj(request.detail) ? request.detail : null;
    if (!detail || detail.action !== "chat.thread.remove" || detail.threadId !== chat.id || detail.title !== chat.title || detail.tenant !== workspace) {
      return null;
    }
    const hasApprove = request.options.some((o) => o.id === "remove" && o.effect === "approve");
    const hasDecline = request.options.some((o) => o.id === "keep" && o.effect === "decline");
    return hasApprove && hasDecline ? request : null;
  } catch {
    return null;
  }
}

/** Validates a decoded step-2 decision against the held ask, owner role and chosen option. */
function verifyRemovalDecision(raw: unknown, ask: ChatRemovalAsk, approve: boolean): boolean {
  try {
    const decision = decodeDecision(raw);
    return (
      decision.requestId === ask.id &&
      decision.seenRevision === ask.revision &&
      decision.role === "owner" &&
      Boolean(decision.decidedBy) &&
      decision.optionId === (approve ? "remove" : "keep")
    );
  } catch {
    return false;
  }
}

/** Live cloud removal over the shared `CloudClient`, scoped to one owned workspace. */
export function cloudChatRemoval(client: CloudClient, workspace: string, _now: () => number = Date.now): ChatRemovalApi {
  // Keeps recent removal approvals for this workspace so step 2 and step 3 check them locally before touching the wire.
  const held = new Map<string, HeldAsk>();
  const remember = (id: string, entry: HeldAsk) => {
    held.delete(id);
    while (held.size >= MAX_HELD_ASKS) {
      const oldest = held.keys().next().value;
      if (oldest === undefined) break;
      held.delete(oldest);
    }
    held.set(id, entry);
  };

  return {
    async open(chat) {
      if (!removalInputValid(chat)) return { ok: false, code: "invalid_request" };
      const res = await client.openChatRemoval(workspace, chat.id, chat.title);
      if (!res.ok) {
        return res.refusal.kind === "offline" ? { ok: false, code: "offline", offline: true } : { ok: false, code: "failed" };
      }
      const ended = endedResult(res.value);
      if (ended) return ended;
      if (res.value.status !== 200 || !isObj(res.value.body)) {
        return { ok: false, code: errorCodeOf(res.value.body, res.value.status) };
      }
      const request = verifyRemovalRequest(res.value.body.request, workspace, chat);
      if (!request || request.expiresAt === undefined) return { ok: false, code: "bad_response" };
      remember(request.id, { request, chatId: chat.id, decision: null, deciding: false, removing: false, spent: false });
      return { ok: true, value: { id: request.id, revision: request.revision, title: chat.title, expiresAt: request.expiresAt } };
    },

    async decide(ask, approve) {
      const mine = held.get(ask.id);
      if (!mine || mine.request.revision !== ask.revision) return { ok: false, code: "approval_required" };
      if (mine.spent) return { ok: false, code: "approval_consumed" };
      // Settle-once guard: once this ask has a settled decision or an in-flight decision call, refuse locally without hitting the wire.
      if (mine.decision !== null) return { ok: false, code: "already_decided" };
      if (mine.deciding) return { ok: false, code: "in_flight" };
      mine.deciding = true;
      try {
        const res = await client.decideChatRemoval(workspace, ask.id, ask.revision, approve);
        if (!res.ok) {
          // A dropped step-2 reply may have already settled on the server; mark spent so no repeat decision POST is offered.
          mine.spent = true;
          return res.refusal.kind === "offline"
            ? { ok: false, code: "offline", offline: true, uncertain: true }
            : { ok: false, code: "failed", uncertain: true };
        }
        const ended = endedResult(res.value);
        if (ended) return ended;
        if (res.value.status !== 200 || !isObj(res.value.body)) {
          const code = errorCodeOf(res.value.body, res.value.status);
          if (
            code === "already_decided" &&
            isObj(res.value.body) &&
            "decision" in res.value.body &&
            verifyRemovalDecision(res.value.body.decision, ask, approve)
          ) {
            mine.decision = approve ? "remove" : "keep";
            return { ok: true, value: null };
          }
          if (res.value.status >= 500) {
            mine.spent = true;
            return { ok: false, code, uncertain: true };
          }
          if (isTerminalRemovalCode(code)) mine.spent = true;
          return { ok: false, code };
        }
        if (!verifyRemovalDecision(res.value.body.decision, ask, approve)) {
          mine.spent = true;
          return { ok: false, code: "bad_response", uncertain: true };
        }
        mine.decision = approve ? "remove" : "keep";
        return { ok: true, value: null };
      } catch {
        mine.spent = true;
        return { ok: false, code: "failed", uncertain: true };
      } finally {
        mine.deciding = false;
      }
    },

    async remove(chat, ask) {
      const mine = held.get(ask.id);
      if (!mine || mine.chatId !== chat.id) return { ok: false, code: "approval_required" };
      if (mine.spent) return { ok: false, code: "approval_consumed" };
      if (mine.removing) return { ok: false, code: "in_flight" };
      if (mine.decision === "keep") return { ok: false, code: "approval_declined" };
      if (mine.decision !== "remove") return { ok: false, code: "approval_required" };
      mine.removing = true;
      try {
        const res = await client.removeChat(workspace, chat.id, ask.id);
        if (!res.ok) {
          // The delete request left the device with no reply: mark spent and uncertain so no blind retry claims nothing changed.
          mine.spent = true;
          return res.refusal.kind === "offline"
            ? { ok: false, code: "offline", offline: true, uncertain: true }
            : { ok: false, code: "failed", uncertain: true };
        }
        const ended = endedResult(res.value);
        if (ended) return ended;
        if (res.value.status !== 200) {
          const code = errorCodeOf(res.value.body, res.value.status);
          if (isTerminalRemovalCode(code) || res.value.status >= 500) mine.spent = true;
          return { ok: false, code, ...(res.value.status >= 500 ? { uncertain: true as const } : {}) };
        }
        // An unusable HTTP 200 body means the server may already have removed the chat: mark spent and uncertain.
        if (!isObj(res.value.body) || res.value.body.id !== chat.id) {
          mine.spent = true;
          return { ok: false, code: "bad_response", uncertain: true };
        }
        mine.spent = true;
        return { ok: true, value: null };
      } catch {
        mine.spent = true;
        return { ok: false, code: "failed", uncertain: true };
      } finally {
        mine.removing = false;
      }
    },
  };
}

const PRACTICE_OPTIONS: readonly ApprovalOption[] = [
  { id: "remove", label: "Remove conversation", effect: "approve" },
  { id: "keep", label: "Cancel", effect: "decline" },
];

export interface PracticeRemovalOptions {
  readonly workspace?: string;
  readonly role?: "owner" | "helper";
  readonly actor?: string;
  readonly now?: () => number;
  /** Returns the current live chats in the practice list. */
  readonly chats: () => readonly RemovalChat[];
  /** Called only when step 3 consumes a valid owner approval. */
  readonly onRemove: (id: string) => void | Promise<void>;
}

/** Practice-mode chat removal backed by `@manut/approval-core`'s `InMemoryApprovalStore`. Nothing leaves the device, and
 *  every transition (open, owner-only decide, expiry, single-use consume) matches the real API. */
export function practiceChatRemoval(options: PracticeRemovalOptions): ChatRemovalApi {
  const workspace = options.workspace ?? "practice";
  const role = options.role ?? "owner";
  const actor = options.actor ?? "practice-owner";
  const now = options.now ?? Date.now;
  // Each held ask owns its own InMemoryApprovalStore so reclaiming expired or spent asks frees both entries together.
  const held = new Map<string, { store: InMemoryApprovalStore; chatId: string; expiresAt: number; spent: boolean }>();
  let seq = 0;

  return {
    async open(chat) {
      if (role !== "owner") return { ok: false, code: "owner_only" };
      if (!removalInputValid(chat)) return { ok: false, code: "invalid_request" };
      const at = now();
      for (const [id, entry] of held) {
        if (entry.spent || entry.expiresAt <= at) held.delete(id);
      }
      if (held.size >= MAX_HELD_ASKS) return { ok: false, code: "rate_limited" };
      const live = options.chats().find((c) => c.id === chat.id);
      if (!live) return { ok: false, code: "thread_not_found" };
      if (live.title !== chat.title) return { ok: false, code: "thread_changed" };
      const liveId = live.id;
      const liveTitle = live.title;
      const id = `practice-chat-removal-${++seq}`;
      const store = new InMemoryApprovalStore({ now });
      const opened = await store.open({
        id,
        kind: "command",
        options: PRACTICE_OPTIONS,
        expiresAt: at + REMOVAL_TTL_MS,
        detail: { action: "chat.thread.remove", tenant: workspace, shopName: workspace, threadId: liveId, title: liveTitle },
      });
      if (!opened.ok) return { ok: false, code: "approval_mismatch" };
      // Round-trip through encode/decode just as the live HTTP boundary does so wire invariants are exercised in Practice too.
      const request = verifyRemovalRequest(encodeRequest(opened.request), workspace, { id: liveId, title: liveTitle }, now());
      if (!request || request.expiresAt === undefined) return { ok: false, code: "bad_response" };
      held.set(request.id, { store, chatId: liveId, expiresAt: request.expiresAt, spent: false });
      return { ok: true, value: { id: request.id, revision: request.revision, title: liveTitle, expiresAt: request.expiresAt } };
    },

    async decide(ask, approve) {
      if (role !== "owner") return { ok: false, code: "owner_only" };
      const entry = held.get(ask.id);
      if (!entry) return { ok: false, code: "approval_not_found" };
      const result = await entry.store.decide(
        {
          requestId: ask.id,
          optionId: approve ? "remove" : "keep",
          seenRevision: ask.revision,
          decidedBy: actor,
          role,
        },
        { running: {} },
      );
      if (!result.ok) {
        const code =
          result.refused === "expired"
            ? "approval_expired"
            : result.refused === "not_found"
              ? "approval_not_found"
              : result.refused === "not_permitted"
                ? "owner_only"
                : result.refused;
        return { ok: false, code };
      }
      if (!verifyRemovalDecision(encodeDecision(result.decision), ask, approve)) return { ok: false, code: "bad_response" };
      if (!approve) entry.spent = true;
      return { ok: true, value: null };
    },

    async remove(chat, ask) {
      if (role !== "owner") return { ok: false, code: "owner_only" };
      const entry = held.get(ask.id);
      if (!entry) return { ok: false, code: "approval_not_found" };
      if (entry.chatId !== chat.id) return { ok: false, code: "approval_mismatch" };
      const record = await entry.store.get(ask.id);
      if (!record) return { ok: false, code: "approval_not_found" };
      if (record.request.expiresAt !== undefined && record.request.expiresAt <= now()) return { ok: false, code: "approval_expired" };
      if (record.status !== "decided") return { ok: false, code: "approval_required" };
      if (record.decision.optionId !== "remove") return { ok: false, code: "approval_declined" };
      if (entry.spent) return { ok: false, code: "approval_consumed" };
      const live = options.chats().find((c) => c.id === entry.chatId);
      if (!live) return { ok: false, code: "thread_not_found" };
      // Recheck the live chat's title against the title approved in step 1 so a renamed chat cannot be deleted under a stale ask.
      const approvedTitle = isObj(record.request.detail) && typeof record.request.detail.title === "string" ? record.request.detail.title : null;
      if (approvedTitle === null || live.title !== approvedTitle) return { ok: false, code: "thread_changed" };
      entry.spent = true;
      try {
        await options.onRemove(entry.chatId);
        return { ok: true, value: null };
      } catch {
        return { ok: false, code: "failed", uncertain: true };
      }
    },
  };
}
