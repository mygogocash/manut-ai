import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { decodeReceipt, decodeSnapshot, PROTOCOL_VERSION, type Generation, type Intent, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity, type Target } from "./protocol";

export interface Registration {
  readonly label: "main" | "secondary";
  readonly role: "main" | "secondary";
  readonly target: Target | null;
  readonly lifecycle: "ready";
  readonly ownerEpoch: number;
  readonly scopeGeneration: number;
  readonly displayGeneration: number;
}
export interface Delivery {
  readonly sender: "secondary";
  readonly target: Target;
  readonly intent: Intent;
  readonly receipt: Receipt;
}
export interface WindowBridge {
  bootstrap(): Promise<Registration>;
  snapshot(seen: SnapshotIdentity): Promise<Result<Snapshot>>;
  enqueue(input: Intent): Promise<Result<Receipt>>;
  receipt(seen: SnapshotIdentity, operationId: number): Promise<Result<Receipt>>;
  publish(input: Snapshot): Promise<Result<void>>;
  drain(): Promise<Result<Delivery | null>>;
  complete(input: Receipt): Promise<Result<Receipt>>;
  forget(seen: SnapshotIdentity, through: number): Promise<Result<void>>;
  listen(wake: () => void): Promise<() => void>;
  hint(label: "main" | "secondary"): Promise<void>;
}

export function assignment(r: Registration): Generation {
  if (!r.target) throw new Error("window_target_required");
  return { version: PROTOCOL_VERSION, ownerEpoch: r.ownerEpoch, scopeGeneration: r.scopeGeneration, displayGeneration: r.displayGeneration, target: r.target };
}

// Use a protocol decoder to check shell registration fields without importing an application module.
export function registration(input: unknown): Registration {
  const r = input as Registration | null;
  if (!r || r.lifecycle !== "ready" || r.label !== r.role || !["main", "secondary"].includes(r.role) || (r.role === "main" ? r.target !== null : !r.target)) throw new Error("window_registration_invalid");
  const checked = decodeSnapshot({ kind: "snapshot", identity: { version: PROTOCOL_VERSION, ownerEpoch: r.ownerEpoch, scopeGeneration: r.scopeGeneration, displayGeneration: r.displayGeneration, target: r.target ?? { kind: "lane", laneId: "main" }, sequence: 1 }, view: r.target && r.target.kind !== "lane" ? { kind: "terminal", offset: 0, totalBytes: 0, data: "", columns: 1, rows: 1 } : { kind: "lane", title: "", draft: "", offset: 0, hasMore: false, items: [] } });
  if (!checked.ok) throw new Error("window_registration_invalid");
  return Object.freeze({ label: r.label, role: r.role, lifecycle: "ready", target: r.target ? checked.value.identity.target : null, ownerEpoch: r.ownerEpoch, scopeGeneration: r.scopeGeneration, displayGeneration: r.displayGeneration });
}

// Rejection text can contain runtime details. Only a closed protocol reason crosses into the view.
async function command<T>(name: string, args?: Record<string, unknown>): Promise<Result<T>> {
  try { return { ok: true, value: await invoke<T>(name, args) }; }
  catch (error) {
    const probe = decodeReceipt({ kind: "receipt", operationId: 1, identity: { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, target: { kind: "lane", laneId: "error" }, displayGeneration: 1, sequence: 1 }, state: "refused", reason: error });
    return { ok: false, reason: probe.ok ? probe.value.reason as Refusal : "not_available" };
  }
}

export const shellBridge: WindowBridge = {
  bootstrap: async () => registration(await invoke<unknown>("windows_bootstrap")),
  snapshot: (seen) => command("windows_snapshot", { seen }),
  enqueue: (input) => command("windows_enqueue", { input }),
  receipt: (seen, operationId) => command("windows_receipt", { seen, operationId }),
  publish: (input) => command("windows_publish", { input }),
  drain: () => command("windows_drain"),
  complete: (input) => command("windows_complete", { input }),
  forget: (seen, through) => command("windows_forget", { seen, through }),
  listen: (wake) => listen("windows-changed", () => wake()),
  // Hints contain no data or authority. Polling and focus resync recover even if one is lost.
  hint: async (label) => { try { await emitTo(label, "windows-changed"); } catch { /* Polling recovers a lost hint. */ } },
};
