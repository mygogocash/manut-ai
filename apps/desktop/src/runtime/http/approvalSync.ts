// Cross-device approval consistency and single-entry desktop history reconciliation (UX X03, #1127).
//
// Keeps one approval consistent from phone review to desktop Needs you, originating task status, and Activity history:
// - Workspace-scoped keys (`encodeURIComponent(shopId)/requestId@revision`) isolate every shop cleanly.
// - Strict channel separation guarantees cloud workspace approvals and paired-Mac capabilities never cross.
// - Pre-answer verification uses `@manut/approval-core` (`mayDecide`, `isUnknown`) and `./approvals` (`answerable`)
//   to fail closed without queueing on offline, removed access, wrong workspace, revision drift, or prior settlement.
// - Monotonic `sessionSeq` and per-shop `readSeq` drop stale out-of-order snapshots and prevent resurrecting settled asks.
// - Phone-to-desktop reconciliation projects each settled `(shopId, requestId, revision)` into Needs you removal,
//   originating task closing/stage, and desktop Activity history strictly once with zero duplicate actions.
// - All maps are strictly bounded (`MAX_SYNC_SHOPS`, `MAX_SYNC_RECORDS_PER_SHOP`, `MAX_HISTORY_LEDGER_PER_SHOP`) and
//   the default shared book wipes cleanly on deliberate sign-out (`onDraftGen`).
import { isUnknown, mayDecide, type ApprovalKind } from "@manut/approval-core";
import { maskSecrets } from "@manut/mask-secrets";
import { onDraftGen } from "../../app/draftScope";
import { t } from "../../i18n";
import { OWNER, type ActivityEvent, type ActivityKind, type JobStage } from "../mission";
import type { Closing } from "./answer";
import { answerable, detailOf, isAsk, parseShopAskId, shopAskId, type ShopApproval } from "./approvals";
import { closingFor, type DecidedContext } from "./decided";

/** Upper bound on distinct workspaces tracked concurrently in memory. */
export const MAX_SYNC_SHOPS = 24;
/** Upper bound on open or settled revision records retained per workspace. */
export const MAX_SYNC_RECORDS_PER_SHOP = 250;
/** Upper bound on Activity history deduplication entries retained per workspace. */
export const MAX_HISTORY_LEDGER_PER_SHOP = 250;

/** Strict channel classification separating cloud workspace approvals from paired-Mac remote capabilities. */
export type ApprovalChannel = "cloud_workspace" | "paired_mac";

/** Role permitted to evaluate approval decisions through `@manut/approval-core`. */
export type ApprovalRole = Parameters<typeof mayDecide>[0];

/** Where a settled approval decision originated, for honest desktop card and history labels. */
export type DecidedSurface = "phone" | "link" | "desktop";

/** Action execution state reported alongside a settled cloud approval decision. */
export type SyncActionState = "approved" | "rejected" | "dispatching" | "confirmed" | "failed" | "unknown" | "proposed" | "expired";

/** Canonical workspace-scoped key for one approval revision (`encodeURIComponent(shopId)/requestId@revision`). */
export function scopedApprovalKey(shopId: string, requestId: string, revision: number): string {
  return `${encodeURIComponent(shopId)}/${requestId}@${revision}`;
}

/** Workspace-scoped key for a request across revisions (`encodeURIComponent(shopId)/requestId`). */
export function scopedRequestKey(shopId: string, requestId: string): string {
  return `${encodeURIComponent(shopId)}/${requestId}`;
}

/** Mobile-UI compatible scoped key (`${shopId}/${requestId}@${revision}`) matching `useCloudNeeds.scopedAskKey`. */
export function mobileScopedKey(shopId: string, requestId: string, revision: number): string {
  return `${shopId}/${requestId}@${revision}`;
}

/** Parses a key produced by `scopedApprovalKey` back into its workspace, request id, and positive revision. */
export function parseScopedApprovalKey(key: string): { readonly shopId: string; readonly requestId: string; readonly revision: number } | null {
  const parsed = parseShopAskId(key);
  if (!parsed) return null;
  return { shopId: parsed.shop, requestId: parsed.id, revision: parsed.revision };
}

/** Enforces strict separation between cloud workspace approvals and paired-Mac capabilities. */
export function canChannelHandle(channel: ApprovalChannel, target: ApprovalChannel): boolean {
  return channel === target;
}

/** Inserts or updates `key` while keeping `map.size <= max` by evicting the oldest entry first. */
function setBounded<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

interface ShopSyncState {
  /** Null until the first snapshot binds this workspace's session generation; avoids wiping pre-snapshot settlements. */
  sessionSeq: number | null;
  lastReadSeq: number;
  /** Currently open approvals by requestId. */
  open: Map<string, ShopApproval>;
  /** Highest settled revision known per requestId so stale listings never resurrect a settled ask. */
  settledRevision: Map<string, number>;
  /** Scoped revision keys already projected into desktop Activity history (strictly once per key). */
  historyEmitted: Map<string, number>;
}

export interface SnapshotInput {
  readonly sessionSeq: number;
  readonly readSeq: number;
  readonly open: readonly ShopApproval[];
  readonly recent: readonly ShopApproval[];
}

export interface SnapshotResult {
  readonly applied: boolean;
  readonly open: readonly ShopApproval[];
  readonly settledIds: readonly string[];
}

/** Bounded, workspace-scoped, monotonic approval consistency ledger for desktop reconciliation. */
export interface ApprovalSyncBook {
  applySnapshot(shopId: string, input: SnapshotInput): SnapshotResult;
  isSettled(shopId: string, requestId: string, revision: number): boolean;
  recordSettled(shopId: string, requestId: string, revision: number): boolean;
  markHistoryOnce(shopId: string, requestId: string, revision: number, atMs: number): boolean;
  removeOpen(shopId: string, requestId: string, maxRevision?: number): number;
  clearShop(shopId: string): void;
  clearAll(): void;
  shopCount(): number;
  openCount(shopId: string): number;
  historyCount(shopId: string): number;
}

export function createApprovalSyncBook(): ApprovalSyncBook {
  const shops = new Map<string, ShopSyncState>();

  const ensureShop = (shopId: string, sessionSeq: number | null): ShopSyncState => {
    let state = shops.get(shopId);
    if (!state) {
      state = {
        sessionSeq,
        lastReadSeq: 0,
        open: new Map(),
        settledRevision: new Map(),
        historyEmitted: new Map(),
      };
      setBounded(shops, shopId, state, MAX_SYNC_SHOPS);
    } else {
      // Touch for LRU recency among active workspaces.
      shops.delete(shopId);
      shops.set(shopId, state);
    }
    return state;
  };

  return {
    applySnapshot(shopId, input) {
      const existing = shops.get(shopId);
      if (existing && existing.sessionSeq !== null) {
        // Drop snapshots from an older sign-in session or an out-of-order older read sequence.
        if (input.sessionSeq < existing.sessionSeq) {
          return { applied: false, open: [...existing.open.values()], settledIds: [...existing.settledRevision.keys()] };
        }
        if (input.sessionSeq === existing.sessionSeq && input.readSeq < existing.lastReadSeq) {
          return { applied: false, open: [...existing.open.values()], settledIds: [...existing.settledRevision.keys()] };
        }
      }

      const state = ensureShop(shopId, input.sessionSeq);
      if (state.sessionSeq === null) {
        // First snapshot after an earlier phone reconciliation binds the session without wiping recorded settlements.
        state.sessionSeq = input.sessionSeq;
      } else if (input.sessionSeq > state.sessionSeq) {
        // New sign-in session starts with clean per-workspace state so prior-account approvals never bleed across.
        state.sessionSeq = input.sessionSeq;
        state.lastReadSeq = 0;
        state.open.clear();
        state.settledRevision.clear();
        state.historyEmitted.clear();
      }
      state.lastReadSeq = input.readSeq;

      const settledNow: string[] = [];
      for (const entry of input.recent) {
        if (isAsk(entry)) continue;
        const reqId = entry.record.request.id;
        const rev = entry.record.request.revision;
        const prev = state.settledRevision.get(reqId) ?? 0;
        if (rev > prev) setBounded(state.settledRevision, reqId, rev, MAX_SYNC_RECORDS_PER_SHOP);
        settledNow.push(scopedRequestKey(shopId, reqId));
      }

      state.open.clear();
      for (const entry of input.open) {
        if (!isAsk(entry)) continue;
        const reqId = entry.record.request.id;
        const rev = entry.record.request.revision;
        const settledRev = state.settledRevision.get(reqId);
        // Never resurrect a revision that is already known to be settled.
        if (settledRev !== undefined && rev <= settledRev) continue;
        setBounded(state.open, reqId, entry, MAX_SYNC_RECORDS_PER_SHOP);
      }

      return { applied: true, open: [...state.open.values()], settledIds: settledNow };
    },

    isSettled(shopId, requestId, revision) {
      const settledRev = shops.get(shopId)?.settledRevision.get(requestId);
      return settledRev !== undefined && revision <= settledRev;
    },

    recordSettled(shopId, requestId, revision) {
      const state = ensureShop(shopId, null);
      const prev = state.settledRevision.get(requestId) ?? 0;
      const already = revision <= prev;
      if (!already) setBounded(state.settledRevision, requestId, revision, MAX_SYNC_RECORDS_PER_SHOP);
      const openItem = state.open.get(requestId);
      if (openItem && openItem.record.request.revision <= revision) {
        state.open.delete(requestId);
      }
      return !already;
    },

    markHistoryOnce(shopId, requestId, revision, atMs) {
      const state = ensureShop(shopId, null);
      const key = scopedApprovalKey(shopId, requestId, revision);
      if (state.historyEmitted.has(key)) return false;
      setBounded(state.historyEmitted, key, atMs, MAX_HISTORY_LEDGER_PER_SHOP);
      return true;
    },

    removeOpen(shopId, requestId, maxRevision) {
      const state = shops.get(shopId);
      if (!state) return 0;
      const openItem = state.open.get(requestId);
      // When maxRevision is given, preserve any newer open revision for the same request id.
      if (openItem && (maxRevision === undefined || openItem.record.request.revision <= maxRevision)) {
        state.open.delete(requestId);
      }
      return state.open.size;
    },

    clearShop(shopId) {
      shops.delete(shopId);
    },

    clearAll() {
      shops.clear();
    },

    shopCount() {
      return shops.size;
    },

    openCount(shopId) {
      return shops.get(shopId)?.open.size ?? 0;
    },

    historyCount(shopId) {
      return shops.get(shopId)?.historyEmitted.size ?? 0;
    },
  };
}

/** Shared default sync book for desktop runtime consumers, cleared automatically on deliberate sign-out. */
export const defaultApprovalSyncBook: ApprovalSyncBook = createApprovalSyncBook();

export function clearDefaultApprovalSyncBook(): void {
  defaultApprovalSyncBook.clearAll();
}

onDraftGen(clearDefaultApprovalSyncBook);

/** Verification result before submitting a desktop approval decision. Every refusal carries `queueable: false`. */
export type DesktopPreAnswerCheck =
  | { readonly ok: true; readonly key: string; readonly revision: number }
  | {
      readonly ok: false;
      readonly reason: "offline" | "removed_access" | "wrong_workspace" | "already_decided" | "not_permitted" | "outdated";
      readonly queueable: false;
    }
  | {
      readonly ok: false;
      readonly reason: "changed";
      readonly activeRevision: number;
      readonly queueable: false;
    };

/** Re-checks online status, workspace match, non-removed access, active revision, `@manut/approval-core` role permission,
 *  and single-settle state before allowing a desktop answer to dispatch. Never queues an offline or refused click. */
export function verifyDesktopApprovalBeforeAnswer(input: {
  readonly approval: ShopApproval;
  readonly shopId: string;
  readonly activeShopId: string | null;
  readonly role: ApprovalRole;
  readonly seenRevision: number;
  readonly online: boolean;
  readonly accessRemoved?: boolean;
  readonly book?: ApprovalSyncBook;
}): DesktopPreAnswerCheck {
  if (!input.online) return { ok: false, reason: "offline", queueable: false };
  if (input.accessRemoved) return { ok: false, reason: "removed_access", queueable: false };
  if (!input.activeShopId || input.activeShopId !== input.shopId) {
    return { ok: false, reason: "wrong_workspace", queueable: false };
  }
  const request = input.approval.record.request;
  const activeRevision = request.revision;
  if (activeRevision !== input.seenRevision) {
    return { ok: false, reason: "changed", activeRevision, queueable: false };
  }
  const book = input.book ?? defaultApprovalSyncBook;
  if (book.isSettled(input.shopId, request.id, activeRevision)) {
    return { ok: false, reason: "already_decided", queueable: false };
  }
  if (input.approval.standing.state === "decided" || input.approval.record.status === "decided") {
    return { ok: false, reason: "already_decided", queueable: false };
  }
  if (isUnknown(request.kind)) {
    return { ok: false, reason: "outdated", queueable: false };
  }
  if (!mayDecide(input.role, request.kind)) {
    return { ok: false, reason: "not_permitted", queueable: false };
  }
  if (answerable(input.approval) === null) {
    return { ok: false, reason: "outdated", queueable: false };
  }
  return { ok: true, key: shopAskId(input.shopId, input.approval), revision: activeRevision };
}

function activityKindOf(kind: ApprovalKind | { unknown: true; raw: string }): ActivityKind {
  if (isUnknown(kind)) return "settings";
  switch (kind) {
    case "message":
    case "reply":
      return "msg";
    case "money":
    case "payment_confirmation":
      return "money";
    case "public_post":
      return "post";
    case "command":
      return "code";
  }
}

function stageForSettled(
  approved: boolean | null,
  closing: Closing,
  actionState?: SyncActionState | null,
): JobStage {
  if (closing.reason === "timeout" || closing.reason === "cancelled") return "cancelled";
  if (approved === false) return "cancelled";
  if (actionState === "confirmed") return "sent";
  if (actionState === "failed") return "failed";
  if (actionState === "unknown") return "unconfirmed";
  return "approved";
}

function activityStatusOf(stage: JobStage): ActivityEvent["status"] {
  switch (stage) {
    case "sent":
      return "sent";
    case "failed":
      return "failed";
    case "unconfirmed":
      return "unconfirmed";
    case "cancelled":
      return "checked";
    default:
      return "changed";
  }
}

export interface ReconcilePhoneToDesktopInput {
  readonly book?: ApprovalSyncBook;
  readonly shopId: string;
  readonly approval: ShopApproval;
  readonly seenRevision: number;
  readonly chatKey: string;
  readonly decidedVia: DecidedSurface;
  readonly ctx: DecidedContext;
  readonly memberName?: string;
  readonly actionState?: SyncActionState | null;
}

export interface ReconcilePhoneToDesktopResult {
  readonly applied: boolean;
  readonly duplicateBlocked: boolean;
  readonly needsUpdate: { readonly removeAskKey: string; readonly openRemaining: number } | null;
  readonly taskStatus: {
    readonly taskId: string;
    readonly chatKey: string;
    readonly closing: Closing;
    readonly stage: JobStage;
    readonly decidedVia: DecidedSurface;
  } | null;
  readonly historyEmitted: boolean;
  readonly activityEvent: ActivityEvent | null;
}

/** Projects a settled phone/cloud approval cleanly into desktop Needs you removal, originating task status, and a
 *  deduplicated desktop ActivityEvent. Repeating reconciliation for the same `(shopId, requestId, revision)` blocks
 *  duplicate history rows and side effects strictly once. */
export function reconcilePhoneToDesktopOutcome(input: ReconcilePhoneToDesktopInput): ReconcilePhoneToDesktopResult {
  const book = input.book ?? defaultApprovalSyncBook;
  const req = input.approval.record.request;
  const key = scopedApprovalKey(input.shopId, req.id, input.seenRevision);

  const rawClosing = closingFor([input.approval], { id: req.id, revision: input.seenRevision }, input.ctx);
  if (!rawClosing) {
    return {
      applied: false,
      duplicateBlocked: false,
      needsUpdate: null,
      taskStatus: null,
      historyEmitted: false,
      activityEvent: null,
    };
  }

  // Attach explicit phone/link provenance only for resolved decisions, never for expired or cancelled requests
  // (matching apps/desktop/src/chat/cards/respond.ts `expiredLabel`).
  const isResolved = rawClosing.reason === "resolved";
  const via = isResolved ? (rawClosing.via ?? (input.decidedVia === "desktop" ? undefined : input.decidedVia)) : undefined;
  const closing: Closing = via ? { ...rawClosing, via } : rawClosing;

  const newlySettled = book.recordSettled(input.shopId, req.id, input.seenRevision);
  const openRemaining = book.removeOpen(input.shopId, req.id, input.seenRevision);
  const historyEmitted = book.markHistoryOnce(input.shopId, req.id, input.seenRevision, input.ctx.now);

  if (!newlySettled && !historyEmitted) {
    return {
      applied: false,
      duplicateBlocked: true,
      needsUpdate: null,
      taskStatus: null,
      historyEmitted: false,
      activityEvent: null,
    };
  }

  const decision =
    input.approval.standing.state === "decided"
      ? input.approval.standing.decision
      : input.approval.record.status === "decided"
        ? input.approval.record.decision
        : null;
  const approved = decision
    ? req.options.some((opt) => opt.id === decision.optionId && opt.effect === "approve")
    : null;
  const stage = stageForSettled(approved, closing, input.actionState);
  const detail = detailOf(req);
  const safeBody = detail.text ? maskSecrets(detail.text) : null;
  const decidedAtMs = decision && decision.decidedAt > 0 ? decision.decidedAt : input.ctx.now;
  const approvalNote = !isResolved
    ? (closing.note ?? t("card.notAnswered"))
    : via === "phone"
      ? t("card.answeredOnPhone")
      : via === "link"
        ? t("card.answeredFromLink")
        : closing.note ?? t("card.answeredElsewhere");

  const activityEvent: ActivityEvent | null = historyEmitted
    ? {
        id: `sync:${key}`,
        at: Math.floor(decidedAtMs / 1000),
        who: input.memberName || OWNER,
        kind: activityKindOf(req.kind),
        title: maskSecrets(detail.operationType || req.id),
        item: maskSecrets(input.approval.taskId || req.id),
        job: input.approval.taskId || null,
        approval: approvalNote,
        status: activityStatusOf(stage),
        where: detail.operationType === "line.message.push" ? "LINE" : input.shopId,
        undo: "",
        note: closing.note ?? "",
        text: safeBody !== null ? { body: safeBody, private: req.kind !== "public_post" } : null,
      }
    : null;

  return {
    applied: true,
    duplicateBlocked: false,
    needsUpdate: { removeAskKey: key, openRemaining },
    taskStatus: {
      taskId: input.approval.taskId,
      chatKey: input.chatKey,
      closing,
      stage,
      decidedVia: via ?? input.decidedVia,
    },
    historyEmitted,
    activityEvent,
  };
}
