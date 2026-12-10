// A stand-in for the shell's window registry (src-tauri/src/windows.rs) for the tests of the two page halves: it applies the same
// rules at the points these tests reach (main alone publishes, drains and completes; the secondary alone reads and enqueues; a
// sequence only grows; one operation is active at a time and an unknown outcome keeps it), over the TypeScript reference ledger.
// It is not a second implementation to ship: nothing but tests imports it.
import type { Delivery, WindowBridge } from "./bridge";
import { IntentLedger } from "./intentLedger";
import { decodeReceipt, decodeSnapshot, generationRefusal, PROTOCOL_VERSION, type Generation, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity, type Target } from "./protocol";

export const lane = (laneId = "lane-1"): Target => ({ kind: "lane", laneId });
export const assignedTo = (target: Target = lane(), over: Partial<Generation> = {}): Generation => ({ version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target, ...over });

export class FakeShell {
  snapshot: Snapshot | null = null;
  readonly ledger: IntentLedger;
  /** The final or unknown receipt main completed each operation with. */
  readonly completed = new Map<number, Receipt>();
  readonly forgotten: number[] = [];
  readonly hints: ("main" | "secondary")[] = [];
  readonly published: Snapshot[] = [];
  /** A hint that a window never hears, as when the event is lost. */
  dropHints = false;
  /** The window is gone and the shell's registry revoked it (windows.rs `revoke_secondary`): main's publishes are refused, nothing is
   *  handed to main, and the window reads and sends nothing. */
  revoked = false;
  /** Main's page has begun loading another (item 221f, `Registry::main_page_loading`): the window's reads and intents are refused
   *  `not_available`, and nothing it asks is recorded. */
  mainLoading = false;
  /** The next calls of these commands fail at the transport, as an IPC that did not answer. */
  failNext = new Map<string, number>();
  private readonly heard: Record<"main" | "secondary", Set<() => void>> = { main: new Set(), secondary: new Set() };

  constructor(readonly assigned: Generation = assignedTo()) {
    this.ledger = new IntentLedger({ ...assigned, sequence: 1 });
  }

  private fails(name: string): boolean {
    const n = this.failNext.get(name) ?? 0;
    if (n > 0) this.failNext.set(name, n - 1);
    return n > 0;
  }
  private refuse<T>(reason: Refusal): Result<T> {
    return { ok: false, reason };
  }

  /** What a window's own commands see: the caller's role is fixed here, as the shell fixes it from the webview. */
  bridgeFor(role: "main" | "secondary"): WindowBridge {
    const owner = role === "main";
    return {
      bootstrap: async () => {
        throw new Error("the stand-in answers no bootstrap: a test passes the registration it wants");
      },
      snapshot: async (seen: SnapshotIdentity) => {
        if (owner || this.revoked || this.mainLoading || this.fails("snapshot")) return this.refuse("not_available");
        const wrong = generationRefusal(seen, this.assigned);
        if (wrong) return this.refuse(wrong);
        return this.snapshot ? { ok: true, value: this.snapshot } : this.refuse("snapshot_required");
      },
      enqueue: async (input) => {
        if (owner || this.revoked || this.mainLoading || this.fails("enqueue")) return this.refuse("not_available");
        if (!this.snapshot) return this.refuse("snapshot_required");
        return this.ledger.enqueue(input, this.snapshot.identity, Date.now());
      },
      receipt: async (seen, operationId) => (owner || this.fails("receipt") ? this.refuse("not_available") : this.ledger.receipt(operationId, seen)),
      publish: async (input) => {
        if (!owner || this.revoked || this.fails("publish")) return this.refuse("not_available");
        const decoded = decodeSnapshot(input);
        if (!decoded.ok) return decoded;
        const wrong = generationRefusal(decoded.value.identity, this.assigned);
        if (wrong) return this.refuse(wrong);
        if (this.snapshot && decoded.value.identity.sequence <= this.snapshot.identity.sequence) return this.refuse("stale_sequence");
        this.snapshot = decoded.value;
        this.published.push(decoded.value);
        return { ok: true, value: undefined };
      },
      drain: async () => {
        if (!owner || this.fails("drain")) return this.refuse("not_available");
        if (this.revoked) return { ok: true, value: null };
        if (!this.snapshot) return this.refuse("snapshot_required");
        const started = this.ledger.startNext(this.snapshot.identity, Date.now());
        const delivery: Delivery | null = started ? { sender: "secondary", target: this.assigned.target, intent: started.intent, receipt: started.receipt } : null;
        return { ok: true, value: delivery };
      },
      complete: async (input) => {
        if (!owner || this.fails("complete")) return this.refuse("not_available");
        const done = this.ledger.complete(input);
        if (done.ok) this.completed.set(done.value.operationId, done.value);
        return done;
      },
      forget: async (_seen, through) => {
        if (!owner || this.fails("forget")) return this.refuse("not_available");
        this.forgotten.push(through);
        return { ok: true, value: undefined };
      },
      listen: async (wake) => {
        this.heard[role].add(wake);
        return () => {
          this.heard[role].delete(wake);
        };
      },
      hint: async (label) => {
        this.hints.push(label);
        if (this.dropHints) return;
        for (const wake of [...this.heard[label]]) wake();
      },
    };
  }

  /** The receipt of a completion, read back as the secondary would, decoded. */
  receiptOf(operationId: number): Receipt | undefined {
    const r = this.completed.get(operationId);
    return r && decodeReceipt(r).ok ? r : undefined;
  }
}
