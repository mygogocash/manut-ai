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

const STAGE_RANK: Readonly<Record<DeliveryStage, number>> = {
  unknown: 0,
  accepted: 1,
  delivered: 2,
  read: 3,
  failed: 2,
};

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
  const existingRank = STAGE_RANK[existing.stage];
  const fetchedRank = STAGE_RANK[fetched.stage];
  // Never regress a confirmed receipt (delivered/read) or terminal refusal back to unknown or accepted on a lagging read.
  if (fetchedRank < existingRank) {
    return {
      ...existing,
      ...(existing.providerReceiptId === undefined && fetched.providerReceiptId
        ? { providerReceiptId: fetched.providerReceiptId }
        : {}),
      reconciledAt: nowMs,
    };
  }
  // Never flip a confirmed delivery to failed, or a terminal refusal to delivered, unless the existing record was non-terminal.
  if (
    (existing.stage === "delivered" || existing.stage === "read") &&
    fetched.stage === "failed"
  ) {
    return existing;
  }
  if (existing.stage === "failed" && (fetched.stage === "delivered" || fetched.stage === "read")) {
    return existing;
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
let hydratedGen: number | null = null;
let ledgerVersion = 0;
const listeners = new Set<() => void>();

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

function persist(): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    const entries = [...ledger.entries()];
    if (entries.length === 0) {
      sessionStorage.removeItem(storageKey(draftGen()));
    } else {
      sessionStorage.setItem(storageKey(draftGen()), JSON.stringify(entries));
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
  if (typeof sessionStorage === "undefined") return;
  try {
    const raw = sessionStorage.getItem(storageKey(gen));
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
      }
    }
  } catch {
    /* ignore malformed storage */
  }
}

export function ledgerKey(bot: string, requestId: string, shopId?: string): string {
  return `${shopId ?? ""}\0${bot}\0${requestId}`;
}

/** Records an operation (especially an uncertain / lost-ack approval) with oldest-first eviction at MAX_OPERATIONS. */
export function recordOperation(record: OperationRecord): OperationRecord {
  ensureHydrated();
  const key = ledgerKey(record.bot, record.requestId, record.shopId);
  const prev = ledger.get(key);
  const merged = prev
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
  while (ledger.size > MAX_OPERATIONS) {
    const oldest = ledger.keys().next().value;
    if (oldest === undefined) break;
    ledger.delete(oldest);
  }
  persist();
  notify();
  return merged;
}

export function getOperationRecord(bot: string, requestId: string, shopId?: string): OperationRecord | null {
  ensureHydrated();
  return ledger.get(ledgerKey(bot, requestId, shopId)) ?? null;
}

export function hasUncertainOperation(bot: string, requestId: string, shopId?: string): boolean {
  const rec = getOperationRecord(bot, requestId, shopId);
  return rec !== null && rec.stage === "unknown";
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
  hydratedGen = null;
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(storageKey(prevGen));
      sessionStorage.removeItem(storageKey(draftGen()));
    } catch {
      /* ignore */
    }
  }
  notify();
}

onDraftGen(() => {
  clearOperationLedger();
});
