import type { WindowBridge } from "./bridge";
import { decodeIntent, decodeReceipt, decodeSnapshot, generationRefusal, sameTarget, startRefusal, type Generation, type Receipt, type Refusal, type Result, type Snapshot } from "./protocol";

export interface ViewState {
  readonly snapshot: Snapshot | null;
  readonly ready: boolean;
  readonly reason: Refusal | null;
}

// The refusals that say the view cannot go on: the shell did not answer, or this window is no longer the one the shell assigned. An older
// owner's refusal (`stale_owner`) is not one by itself: the view is read again, and `rebase` decides (item 221).
const UNSETTLING: ReadonlySet<Refusal> = new Set<Refusal>(["not_available", "stale_scope", "wrong_target", "stale_display", "unsupported_version"]);

/** A subscription cache, with no reducer, host, runtime, persistence or retry of an effect. */
export function createViewClient(first: Generation, bridge: WindowBridge) {
  // What the shell assigned this window. It changes only when a page of main that started again kept a lane's window for the page after
  // it (item 221): the shell then holds the same window, target and display under a new owner epoch, and the window's old identity is
  // refused as the old owner's (`stale_owner`). `rebase` reads the registration again and takes the new epoch only for that same window.
  let assigned = first;
  let state: ViewState = Object.freeze({ snapshot: null, ready: false, reason: "snapshot_required" });
  const listeners = new Set<() => void>();
  let stopped = false;
  let refreshing: Promise<void> | null = null;
  let dirty = false;
  let connected: Promise<void> | null = null;
  let off: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const update = (next: ViewState) => {
    if (state.snapshot === next.snapshot && state.ready === next.ready && state.reason === next.reason) return;
    state = Object.freeze(next);
    for (const fn of [...listeners]) fn();
  };
  const unavailable = (reason: Refusal) => update({ ...state, ready: false, reason });
  /** Item 221: this window was refused as an older owner's. When the shell now holds this same window (its target, scope and display) under
   *  a newer owner epoch, that epoch is taken, and the view waits for the new owner's first snapshot while it still shows the words it had,
   *  marked as waiting (`secondaryModel.ts`). Anything else (no registration, another window, an older or the same epoch) leaves the
   *  refusal as it was, so a window whose owner is gone for good still says so. Nothing the old owner was asked is sent again. */
  async function rebase(): Promise<boolean> {
    try {
      const next = await bridge.bootstrap();
      if (stopped || next.role !== "secondary" || !next.target || !sameTarget(next.target, assigned.target)) return false;
      if (next.displayGeneration !== assigned.displayGeneration || next.scopeGeneration !== assigned.scopeGeneration || next.ownerEpoch <= assigned.ownerEpoch) return false;
      assigned = Object.freeze({ ...assigned, ownerEpoch: next.ownerEpoch });
      update({ ...state, ready: false, reason: "snapshot_required" });
      return true;
    } catch {
      return false;
    }
  }
  /** A refusal of this window's assignment: an older owner's is read once more against the shell's registration (`rebase`), and read
   *  again when it was this window's under a newer owner. */
  async function refused(reason: Refusal) {
    if (reason === "stale_owner" && (await rebase())) dirty = true;
    else unavailable(reason);
  }
  async function read() {
    try {
      // The words in hand were published by this owner only when their epoch is the one assigned now: a new owner counts its snapshots
      // from the start again, so an older owner's sequence is neither sent as seen nor compared with.
      const held = state.snapshot && state.snapshot.identity.ownerEpoch === assigned.ownerEpoch ? state.snapshot : null;
      const result = await bridge.snapshot({ ...assigned, sequence: held?.identity.sequence ?? 1 });
      if (stopped) return;
      if (!result.ok) { await refused(result.reason); return; }
      const decoded = decodeSnapshot(result.value);
      if (!decoded.ok) { unavailable(decoded.reason); return; }
      const snapshot = decoded.value;
      const reason = generationRefusal(snapshot.identity, assigned);
      if (reason) { await refused(reason); return; }
      const previous = held;
      if (previous && snapshot.identity.sequence < previous.identity.sequence) { unavailable("stale_sequence"); return; }
      if (previous && snapshot.identity.sequence === previous.identity.sequence) {
        if (JSON.stringify(snapshot) !== JSON.stringify(previous)) { unavailable("stale_sequence"); return; }
        update({ snapshot: previous, ready: true, reason: null });
      } else {
        // Every read is a full shell snapshot, so a gap is resynchronized before actions become ready.
        update({ snapshot, ready: true, reason: null });
      }
    } catch { if (!stopped) unavailable("not_available"); }
  }
  function resync(): Promise<void> {
    if (stopped) return Promise.resolve();
    dirty = true;
    return refreshing ??= (async () => {
      try { do { dirty = false; await read(); } while (dirty && !stopped); }
      finally { refreshing = null; }
    })();
  }
  const wake = () => { void resync(); };
  const stop = () => {
    stopped = true;
    off?.();
    clearInterval(timer);
    if (typeof window !== "undefined") { window.removeEventListener("focus", wake); window.removeEventListener("online", wake); }
    unavailable("not_available");
  };
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    connect(): Promise<void> {
      return connected ??= (async () => {
        // Install first, then read. A hint during that read schedules another authoritative read. A listener that could not be
        // installed costs only time: focus, reconnect and the timer below read all the same.
        const unlisten = await bridge.listen(wake).catch(() => () => {});
        if (stopped) { unlisten(); return; }
        off = unlisten;
        if (typeof window !== "undefined") { window.addEventListener("focus", wake); window.addEventListener("online", wake); }
        timer = setInterval(wake, 1000);
        await resync();
      })();
    },
    resync,
    stop,
    async send(input: unknown): Promise<Result<Receipt>> {
      const decoded = decodeIntent(input);
      if (!decoded.ok) return decoded;
      if (!state.ready || !state.snapshot) return { ok: false, reason: "snapshot_required" };
      const reason = startRefusal(decoded.value, state.snapshot.identity, Date.now());
      if (reason) return { ok: false, reason };
      try {
        const result = await bridge.enqueue(decoded.value);
        if (!result.ok) {
          // Only the shell not answering, or this window's own assignment being over, takes the view away. An intent's own refusal (the
          // sequence it saw was older, the queue is full, its deadline passed) leaves the view as it is, since a person is typing in it:
          // the view is read again so the next intent carries what it saw, and the caller decides whether anything is tried again.
          // An older owner's refusal is read again against the shell's registration (item 221), which keeps the view while it does.
          if (UNSETTLING.has(result.reason)) unavailable(result.reason);
          else void resync();
          return result;
        }
        const receipt = decodeReceipt(result.value);
        if (!receipt.ok) return receipt;
        if (receipt.value.operationId !== decoded.value.operationId || generationRefusal(receipt.value.identity, assigned)) return { ok: false, reason: "malformed" };
        await bridge.hint("main");
        return receipt;
      } catch {
        unavailable("not_available");
        // No automatic resend: the command might already have reserved or executed the operation.
        return { ok: true, value: { kind: "receipt", operationId: decoded.value.operationId, identity: decoded.value.seen, state: "unknown", reason: "outcome_unknown" } };
      }
    },
  };
}
