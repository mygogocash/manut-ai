// Pure operation reconciliation and delivery-stage tracking (item #1153, UX B02):
// - Separates accepted vs delivered vs read vs failed vs unknown (never conflates provider acceptance with delivery or read).
// - Reconciles an existing operationId after lost acknowledgment or reopen without auto-retry or duplicate settlement.
// - Retains every known outcome in a mixed batch while keeping unknown operations unresolved until reconciled.
// - Keeps a bounded, draftGen-scoped ledger persisted in sessionStorage so reload preserves uncertain operation IDs safely.
import { draftGen, onDraftGen } from "../../app/draftScope";

export type DeliveryStage = "accepted" | "delivered" | "read" | "failed" | "unknown";

export interface OperationRecord {
  readonly operationId: string;
  readonly requestId: string;
  readonly revision: number;
  readonly bot: string;
  readonly shopId?: string;
  readonly stage: DeliveryStage;
  readonly providerReceiptId?: string;
  readonly decidedAt?: number;
  readonly reconciledAt?: number;
  readonly note?: string;
}

export interface FetchedOperationStatus {
  readonly operationId: string;
  readonly stage: DeliveryStage;
  readonly providerReceiptId?: string;
  readonly decidedAt?: number;
  readonly note?: string;
}

export interface BatchStageCounts {
  readonly accepted: number;
  readonly delivered: number;
  readonly read: number;
  readonly failed: number;
  readonly unknown: number;
}

export interface BatchReconcileResult {
  readonly records: readonly OperationRecord[];
  readonly counts: BatchStageCounts;
}

/** Maps API action state or desktop delivery status into an explicit stage without inflating accepted -> delivered or delivered -> read. */
export function deriveDeliveryStage(input: {
  readonly actionState?: string | null;
  readonly delivery?: "sent" | "failed" | "unknown" | null;
  readonly providerDelivered?: boolean;
  readonly providerRead?: boolean;
}): DeliveryStage {
  if (input.actionState === "failed" || input.delivery === "failed") return "failed";
  if (input.actionState === "unknown" || input.delivery === "unknown") return "unknown";
  if (input.actionState === "approved" || input.actionState === "dispatching") return "accepted";
  if (input.actionState === "confirmed" || input.delivery === "sent") {
    if (input.providerRead === true) return "read";
    if (input.providerDelivered === false) return "accepted";
    return "delivered";
  }
  return "unknown";
}

/** True when a read-only status check can still reconcile this operation without resending. */
export function canReconcileOperation(stage: DeliveryStage): boolean {
  return stage === "unknown" || stage === "accepted";
}

/** Whether transitioning from `from` to `to` is allowed:
 *  - Non-terminal stages (`accepted`, `unknown`) may transition between each other (e.g. dispatching -> provider timeout `unknown`)
 *    and forward to any terminal stage (`delivered`, `read`, `failed`).
 *  - Terminal stages never regress to `unknown`/`accepted` and never flip between `delivered`/`read` and `failed`. */
function isAllowedStageTransition(from: DeliveryStage, to: DeliveryStage): boolean {
  if (from === to) return true;
  if (from === "unknown" || from === "accepted") return true;
  if (from === "delivered") return to === "read";
  // `read` and `failed` are final terminal stages.
  return false;
}

/** Reconciles an existing operation against a fresh read-only status lookup. Never invents a new operation ID or regresses terminal receipts. */
export function reconcileOperation(
  existing: OperationRecord,
  fetched: FetchedOperationStatus | null,
  nowMs = Date.now(),
): OperationRecord {
  if (!fetched || fetched.operationId !== existing.operationId) {
    // Offline or unreadable status check preserves exact current state (never fabricates failed or delivered).
    return existing;
  }
  if (!isAllowedStageTransition(existing.stage, fetched.stage)) {
    return {
      ...existing,
      ...(existing.providerReceiptId === undefined && fetched.providerReceiptId
        ? { providerReceiptId: fetched.providerReceiptId }
        : {}),
      reconciledAt: nowMs,
    };
  }
  return {
    ...existing,
    stage: fetched.stage,
    ...(fetched.providerReceiptId
      ? { providerReceiptId: fetched.providerReceiptId }
      : existing.providerReceiptId
        ? { providerReceiptId: existing.providerReceiptId }
        : {}),
    ...(fetched.decidedAt !== undefined
      ? { decidedAt: fetched.decidedAt }
      : existing.decidedAt !== undefined
        ? { decidedAt: existing.decidedAt }
        : {}),
    ...(fetched.note !== undefined ? { note: fetched.note } : existing.note !== undefined ? { note: existing.note } : {}),
    reconciledAt: nowMs,
  };
}

/** Reconciles a mixed batch of operations: retains every known outcome and keeps unknown items unresolved. */
export function reconcileBatch(
  records: readonly OperationRecord[],
  updates: ReadonlyMap<string, FetchedOperationStatus>,
  nowMs = Date.now(),
): BatchReconcileResult {
  const next = records.map((rec) => reconcileOperation(rec, updates.get(rec.operationId) ?? null, nowMs));
  let accepted = 0;
  let delivered = 0;
  let read = 0;
  let failed = 0;
  let unknown = 0;
  for (const rec of next) {
    if (rec.stage === "accepted") accepted += 1;
    else if (rec.stage === "delivered") delivered += 1;
    else if (rec.stage === "read") read += 1;
    else if (rec.stage === "failed") failed += 1;
    else unknown += 1;
  }
  return {
    records: next,
    counts: { accepted, delivered, read, failed, unknown },
  };
}

// ---- Bounded, draftGen-scoped operation ledger (persisted in sessionStorage for reload recovery) ----------------------

const STORAGE_PREFIX = "manut.approvalOps.v1:";
export const MAX_OPERATIONS = 128;

const ledger = new Map<string, OperationRecord>();
const recordOwners = new Map<string, number | null>();
const ownerIds = new WeakMap<object, number>();
let nextOwnerId = 1;
let hydratedGen: number | null = null;
let ledgerVersion = 0;
const listeners = new Set<() => void>();

function ownerIdOf(owner: object): number {
  let id = ownerIds.get(owner);
  if (id === undefined) {
    id = nextOwnerId;
    nextOwnerId += 1;
    ownerIds.set(owner, id);
  }
  return id;
}

function storageKey(gen: number): string {
  return `${STORAGE_PREFIX}${gen}`;
}

function notify(): void {
  ledgerVersion += 1;
  for (const l of listeners) l();
}

/** Monotonic snapshot version for React `useSyncExternalStore` subscribers. */
export function operationLedgerVersion(): number {
  return ledgerVersion;
}

/** Reads the browser page's `window.sessionStorage` when present; returns null in pure Node tests or restricted webviews
 *  so Node's process-global `sessionStorage` never leaks across `vi.resetModules()` test pages. */
function pageSessionStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function persist(): void {
  const storage = pageSessionStorage();
  if (!storage) return;
  try {
    const entries = [...ledger.entries()];
    if (entries.length === 0) {
      storage.removeItem(storageKey(draftGen()));
    } else {
      storage.setItem(storageKey(draftGen()), JSON.stringify(entries));
    }
  } catch {
    /* quota or private mode: memory ledger stays authoritative for this session */
  }
}

function ensureHydrated(): void {
  const gen = draftGen();
  if (hydratedGen === gen) return;
  hydratedGen = gen;
  ledger.clear();
  recordOwners.clear();
  const storage = pageSessionStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(storageKey(gen));
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const pair of parsed) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const [key, val] = pair as [unknown, unknown];
      if (typeof key !== "string" || typeof val !== "object" || val === null) continue;
      const rec = val as Partial<OperationRecord>;
      if (
        typeof rec.operationId === "string" &&
        typeof rec.requestId === "string" &&
        typeof rec.revision === "number" &&
        typeof rec.bot === "string" &&
        (rec.stage === "accepted" ||
          rec.stage === "delivered" ||
          rec.stage === "read" ||
          rec.stage === "failed" ||
          rec.stage === "unknown")
      ) {
        ledger.set(key, rec as OperationRecord);
        recordOwners.set(key, null);
      }
    }
  } catch {
    /* ignore malformed storage */
  }
}

export function ledgerKey(bot: string, requestId: string, shopId?: string): string {
  return `${shopId ?? ""}\0${bot}\0${requestId}`;
}

/** Records an operation (especially an uncertain / lost-ack approval) with oldest-first eviction at MAX_OPERATIONS.
 *  When `owner` (e.g. `store.actions`) is supplied, separate in-process store instances never leak uncertain records into one another. */
export function recordOperation(record: OperationRecord, owner?: object): OperationRecord {
  ensureHydrated();
  const key = ledgerKey(record.bot, record.requestId, record.shopId);
  const incomingOwner = owner ? ownerIdOf(owner) : null;
  const prevOwner = recordOwners.get(key) ?? null;
  const prev = ledger.get(key);
  const sameOwner = incomingOwner === null || prevOwner === null || prevOwner === incomingOwner;
  const merged =
    prev && sameOwner && prev.revision === record.revision
      ? reconcileOperation(
          prev,
          {
            operationId: prev.operationId,
            stage: record.stage,
            ...(record.providerReceiptId ? { providerReceiptId: record.providerReceiptId } : {}),
            ...(record.decidedAt !== undefined ? { decidedAt: record.decidedAt } : {}),
            ...(record.note !== undefined ? { note: record.note } : {}),
          },
          Date.now(),
        )
      : record;
  ledger.delete(key);
  ledger.set(key, merged);
  recordOwners.set(key, incomingOwner);
  while (ledger.size > MAX_OPERATIONS) {
    const oldest = ledger.keys().next().value;
    if (oldest === undefined) break;
    ledger.delete(oldest);
    recordOwners.delete(oldest);
  }
  persist();
  notify();
  return merged;
}

export function getOperationRecord(bot: string, requestId: string, shopId?: string): OperationRecord | null {
  ensureHydrated();
  return ledger.get(ledgerKey(bot, requestId, shopId)) ?? null;
}

export function hasUncertainOperation(
  bot: string,
  requestId: string,
  shopId?: string,
  owner?: object,
  revision?: number,
): boolean {
  ensureHydrated();
  const key = ledgerKey(bot, requestId, shopId);
  const rec = ledger.get(key);
  if (!rec || rec.stage !== "unknown") return false;
  const recOwner = recordOwners.get(key) ?? null;
  if (owner !== undefined && recOwner !== null && recOwner !== ownerIdOf(owner)) return false;
  if (revision !== undefined && rec.revision !== revision) return false;
  return true;
}

export function reconcileLedgerOperation(
  bot: string,
  requestId: string,
  fetched: FetchedOperationStatus | null,
  shopId?: string,
  nowMs = Date.now(),
): OperationRecord | null {
  ensureHydrated();
  const key = ledgerKey(bot, requestId, shopId);
  const existing = ledger.get(key);
  if (!existing) return null;
  const next = reconcileOperation(existing, fetched, nowMs);
  ledger.set(key, next);
  persist();
  notify();
  return next;
}

export function listOperationRecords(): readonly OperationRecord[] {
  ensureHydrated();
  return [...ledger.values()];
}

export function subscribeOperationLedger(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearOperationLedger(): void {
  const prevGen = hydratedGen ?? draftGen();
  ledger.clear();
  recordOwners.clear();
  hydratedGen = null;
  const storage = pageSessionStorage();
  if (storage) {
    try {
      storage.removeItem(storageKey(prevGen));
      storage.removeItem(storageKey(draftGen()));
    } catch {
      /* ignore */
    }
  }
  notify();
}

onDraftGen(() => {
  clearOperationLedger();
});
