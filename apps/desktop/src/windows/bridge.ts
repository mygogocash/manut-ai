import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { decodeTarget, isRefusal, PROTOCOL_VERSION, type Generation, type Intent, type Receipt, type Result, type Snapshot, type SnapshotIdentity, type Target } from "./protocol";

// What `windows_bootstrap` says of the calling window (src-tauri/src/windows.rs `Registration`). Nothing in it comes from
// the page: the shell reads the caller from the webview that made the call.
export interface Registration {
  readonly label: "main" | "secondary";
  readonly role: "main" | "secondary";
  readonly target: Target | null;
  readonly lifecycle: "ready";
  readonly ownerEpoch: number;
  readonly scopeGeneration: number;
  readonly displayGeneration: number;
}
// What main's `windows_drain` hands over: the shell stamped the sender and the target, and the receipt says it started.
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

/** The generations a secondary's reads and intents must carry, from the registration the shell gave it. */
export function assignment(r: Registration): Generation {
  if (!r.target) throw new Error("window_target_required");
  return { version: PROTOCOL_VERSION, ownerEpoch: r.ownerEpoch, scopeGeneration: r.scopeGeneration, displayGeneration: r.displayGeneration, target: r.target };
}

const generation = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;

/** Checks what the shell answered before anything acts on it. Anything that is not a ready registration of exactly one of the
 *  two roles, with a target for a secondary and none for main, is an error, so a page that was told nothing starts nothing. */
export function registration(input: unknown): Registration {
  const bad = () => new Error("window_registration_invalid");
  if (!input || typeof input !== "object") throw bad();
  const r = input as Record<string, unknown>;
  const role = r.role;
  if ((role !== "main" && role !== "secondary") || r.label !== role || r.lifecycle !== "ready") throw bad();
  if (!generation(r.ownerEpoch) || !generation(r.scopeGeneration) || !generation(r.displayGeneration)) throw bad();
  let target: Target | null = null;
  if (role === "main") {
    if (r.target !== null) throw bad();
  } else {
    // the shell answers an object; the decoder would also read a string of JSON, which no shell sends
    if (!r.target || typeof r.target !== "object") throw bad();
    const decoded = decodeTarget(r.target);
    if (!decoded.ok) throw bad();
    target = decoded.value;
  }
  return Object.freeze({ label: role, role, target, lifecycle: "ready", ownerEpoch: r.ownerEpoch, scopeGeneration: r.scopeGeneration, displayGeneration: r.displayGeneration });
}

// A rejection's text can carry runtime details. Only one closed protocol reason crosses into a view; any other is "not_available".
async function command<T>(name: string, args?: Record<string, unknown>): Promise<Result<T>> {
  try {
    return { ok: true, value: await invoke<T>(name, args) };
  } catch (error) {
    return { ok: false, reason: isRefusal(error) ? error : "not_available" };
  }
}

/** Asks the shell to make the fixed second window for `target` (src-tauri/src/windows.rs `windows_open_secondary`), which only the main
 *  window may do and which takes a target and nothing else: no address, label, size or script of a page's choosing makes a window.
 *  It answers the window's registration, and rejects when the window could not be made (nothing then stays assigned to it). */
export async function openSecondary(target: Target): Promise<Registration> {
  return registration(await invoke<unknown>("windows_open_secondary", { target }));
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
  // A hint carries no data and no authority: an event does not say who sent it (docs/second-window.md). The windows read
  // their state through the commands above on a hint, on focus and on a slow timer, so a hint that is lost or that reaches
  // the wrong window costs only time.
  hint: async (label) => {
    try {
      await emitTo(label, "windows-changed");
    } catch {
      // the timer recovers a hint that did not go
    }
  },
};
