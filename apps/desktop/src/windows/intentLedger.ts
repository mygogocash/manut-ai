import { LIMITS, byteLength, decodeIntent, decodeReceipt, generationRefusal, startRefusal, type Intent, type Receipt, type Refusal, type Result, type SnapshotIdentity } from "./protocol";

interface Entry {
  readonly intent: Intent;
  readonly body: string;
  readonly bytes: number;
  receipt: Receipt;
  stage: "queued" | "started" | "finished";
}

// This is a transport reservation table, not an approval store. Keep one instance for the entire
// assignment generation, including reconnects. Only a new shell assignment can retire its high-water mark.
export class IntentLedger {
  readonly #assigned: SnapshotIdentity;
  readonly #entries = new Map<number, Entry>();
  readonly #queue: Entry[] = [];
  #active: Entry | null = null;
  #highWater = 0;
  #bytes = 0;
  #queuedBytes = 0;

  constructor(assigned: SnapshotIdentity) {
    this.#assigned = Object.freeze({ ...assigned, target: Object.freeze({ ...assigned.target }) });
  }
  get highWater(): number { return this.#highWater; }
  get retained(): number { return this.#entries.size; }
  get retainedBytes(): number { return this.#bytes; }
  get queued(): number { return this.#queue.length; }
  get queuedBytes(): number { return this.#queuedBytes; }

  #receipt(intent: Intent, identity: SnapshotIdentity, result: Pick<Receipt, "state" | "reason">): Receipt {
    return Object.freeze({ kind: "receipt", operationId: intent.operationId, identity: Object.freeze({ ...identity, target: Object.freeze({ ...identity.target }) }), ...result }) as Receipt;
  }
  #room(bytes: number): boolean {
    for (const [id, entry] of this.#entries) {
      if (this.#entries.size < LIMITS.retainedReceipts && this.#bytes + bytes <= LIMITS.retainedBytes) break;
      if (entry.stage !== "finished") continue;
      this.#entries.delete(id);
      this.#bytes -= entry.bytes;
    }
    return this.#entries.size < LIMITS.retainedReceipts && this.#bytes + bytes <= LIMITS.retainedBytes;
  }

  enqueue(input: unknown, current: SnapshotIdentity, now: number): Result<Receipt> {
    const decoded = decodeIntent(input);
    if (!decoded.ok) return decoded;
    const intent = decoded.value;
    const wrongGeneration = generationRefusal(intent.seen, this.#assigned) ?? generationRefusal(current, this.#assigned);
    if (wrongGeneration) return { ok: false, reason: wrongGeneration };
    const body = JSON.stringify(intent);
    const existing = this.#entries.get(intent.operationId);
    if (existing) {
      return { ok: true, value: existing.body === body ? existing.receipt : this.#receipt(intent, current, { state: "refused", reason: "operation_conflict" }) };
    }
    // This survives receipt eviction. An old id must never become a new execution reservation.
    if (intent.operationId <= this.#highWater) {
      return { ok: true, value: this.#receipt(intent, current, { state: "unknown", reason: "evicted" }) };
    }
    const bodyBytes = byteLength(body);
    const bytes = bodyBytes + LIMITS.receiptBytes;
    const full = this.#queue.length >= LIMITS.queuedIntents || this.#queuedBytes + bodyBytes > LIMITS.queuedBytes || !this.#room(bytes);
    const reason = startRefusal(intent, current, now) ?? (full ? "queue_full" : null);
    const receipt = this.#receipt(intent, current, reason ? { state: "refused", reason } : { state: "pending", reason: "queued" });
    this.#highWater = intent.operationId;
    // If all retained entries are pending, the high-water mark still refuses this id on retry.
    if (!this.#room(bytes)) return { ok: true, value: receipt };
    const entry: Entry = { intent, body, bytes, receipt, stage: reason ? "finished" : "queued" };
    this.#entries.set(intent.operationId, entry);
    this.#bytes += bytes;
    if (!reason) { this.#queue.push(entry); this.#queuedBytes += bodyBytes; }
    return { ok: true, value: receipt };
  }

  // Reserving before returning the intent makes even a synchronous competing drain observe started.
  // The owner must use its existing domain checks and sole settlement path after this transport check.
  startNext(current: SnapshotIdentity, now: number): { readonly intent: Intent; readonly receipt: Receipt } | null {
    if (this.#active) return null;
    while (this.#queue.length) {
      const entry = this.#queue.shift()!;
      this.#queuedBytes -= byteLength(entry.body);
      const reason = generationRefusal(current, this.#assigned) ?? startRefusal(entry.intent, current, now);
      if (reason) {
        entry.receipt = this.#receipt(entry.intent, entry.intent.seen, { state: "refused", reason });
        entry.stage = "finished";
        continue;
      }
      entry.stage = "started";
      entry.receipt = this.#receipt(entry.intent, current, { state: "pending", reason: "started" });
      this.#active = entry;
      return { intent: entry.intent, receipt: entry.receipt };
    }
    return null;
  }

  /** The receipt of an operation as the secondary reads it (windows.rs `receipt`): the one the ledger holds, unknown for an id it has let
   *  go of, and nothing for one it has not seen. */
  receipt(operationId: number, seen: SnapshotIdentity): Result<Receipt> {
    const wrong = generationRefusal(seen, this.#assigned);
    if (wrong) return { ok: false, reason: wrong };
    const entry = this.#entries.get(operationId);
    if (entry) return { ok: true, value: entry.receipt };
    if (operationId > this.#highWater) return { ok: false, reason: "not_available" };
    return { ok: true, value: Object.freeze({ kind: "receipt", operationId, identity: Object.freeze({ ...seen, target: Object.freeze({ ...seen.target }) }), state: "unknown", reason: "evicted" }) as Receipt };
  }

  timeout(): Receipt | null {
    if (!this.#active) return null;
    this.#active.receipt = this.#receipt(this.#active.intent, this.#active.receipt.identity, { state: "unknown", reason: "owner_timeout" });
    // A timeout is not cancellation. Hold serialization until the owner reconciles this operation.
    return this.#active.receipt;
  }

  complete(input: unknown): Result<Receipt> {
    const decoded = decodeReceipt(input);
    if (!decoded.ok) return decoded;
    const receipt = decoded.value;
    const entry = this.#active;
    if (!entry || entry.intent.operationId !== receipt.operationId || receipt.state === "pending" || (receipt.state === "unknown" && receipt.reason === "evicted")) {
      return { ok: false, reason: "not_available" };
    }
    const reason: Refusal | null = generationRefusal(receipt.identity, this.#assigned);
    if (reason) return { ok: false, reason };
    if (receipt.identity.sequence < entry.receipt.identity.sequence) return { ok: false, reason: "stale_sequence" };
    entry.receipt = receipt;
    if (receipt.state !== "unknown") { entry.stage = "finished"; this.#active = null; }
    return decoded;
  }
}
