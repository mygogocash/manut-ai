import type { Delivery, WindowBridge } from "./bridge";
import { projectLane, type LanePresentation } from "./laneProjection";
import { decodeIntent, decodeReceipt, generationRefusal, sameTarget, startRefusal, type Generation, type LaneTarget, type Receipt, type Result, type Snapshot } from "./protocol";

export interface LaneAccess {
  scope(): string;
  read(target: LaneTarget): LanePresentation | null;
  subscribe(wake: () => void): () => void;
  draft(target: LaneTarget, text: string): void;
  send(target: LaneTarget, text: string): Promise<boolean>;
  interrupt(target: LaneTarget): Promise<void>;
}

/** Bind only a native assignment, once the later factory has registered it. No window is made here. */
export async function bindLaneOwner(assigned: Generation, bridge: WindowBridge, access: LaneAccess) {
  if (assigned.target.kind !== "lane") throw new Error("lane_required");
  const target = assigned.target;
  const scope = access.scope();
  let stopped = false;
  let current: Snapshot | null = null;
  let body = "";
  let busy: Promise<void> | null = null;
  let dirty = false;
  let completion: Receipt | null = null;
  const finished: number[] = [];
  let releaseThrough: number | null = null;

  async function publish(): Promise<Result<void>> {
    if (access.scope() !== scope) return { ok: false, reason: "stale_scope" };
    const lane = access.read(target);
    if (!lane) return { ok: false, reason: "not_available" };
    const projected = projectLane({ ...assigned, sequence: (current?.identity.sequence ?? 0) + 1 }, lane);
    if (!projected.ok) return projected;
    const next = JSON.stringify(projected.value.view);
    if (next === body) return { ok: true, value: undefined };
    const result = await bridge.publish(projected.value);
    if (!result.ok) return result;
    current = projected.value;
    body = next;
    await bridge.hint("secondary");
    return result;
  }
  async function execute(delivery: Delivery): Promise<Receipt> {
    const decoded = decodeIntent(delivery.intent);
    const started = decodeReceipt(delivery.receipt);
    const identity = current!.identity;
    const base = { kind: "receipt" as const, operationId: delivery.intent.operationId, identity };
    const refused = (reason: "malformed" | "wrong_target" | "stale_scope" | "not_available") => ({ ...base, state: "refused" as const, reason });
    if (!decoded.ok || !started.ok) return refused("malformed");
    const intent = decoded.value;
    if (delivery.sender !== "secondary" || !sameTarget(delivery.target, target)) return refused("wrong_target");
    const reason = generationRefusal(intent.seen, assigned) ?? startRefusal(intent, identity, Date.now());
    if (reason) return { ...base, state: "refused", reason };
    if (started.value.operationId !== intent.operationId || started.value.state !== "pending" || started.value.reason !== "started" || generationRefusal(started.value.identity, assigned)) return refused("malformed");
    // Recheck the canonical lane and scope immediately before the effect, with no selected-chat fallback.
    if (access.scope() !== scope) return refused("stale_scope");
    if (!access.read(target)) return refused("not_available");
    try {
      switch (intent.action.kind) {
        case "draft": access.draft(target, intent.action.text); break;
        case "send": if (!await access.send(target, intent.action.text)) return { ...base, state: "unknown", reason: "outcome_unknown" }; break;
        case "interrupt": await access.interrupt(target); break;
        // Approval, pane, terminal and display transfer paths arrive in their later plan items.
        default: return refused("not_available");
      }
      return { ...base, state: "accepted", reason: "completed" };
    } catch {
      // The existing path may have started an effect before failing. Never infer cancellation or retry it.
      return { ...base, state: "unknown", reason: "outcome_unknown" };
    }
  }
  async function tick() {
    try {
      if (completion) {
        const result = await bridge.complete(completion);
        if (!result.ok || completion.state === "unknown") return;
        finished.push(completion.operationId);
        completion = null;
        // Keep four final receipts; older replays remain unknown under the shell's high-water mark.
        if (finished.length > 4) releaseThrough = finished.shift()!;
        await bridge.hint("secondary");
      }
      if (releaseThrough !== null && current) {
        const released = await bridge.forget(current.identity, releaseThrough);
        if (!released.ok) return;
        releaseThrough = null;
      }
      const published = await publish();
      if (!published.ok || stopped) return;
      const next = await bridge.drain();
      if (!next.ok || !next.value || stopped) return;
      completion = await execute(next.value);
      // Completion is retained before any await and retried as a receipt only, never as another effect.
      dirty = true;
    } catch {
      // Leave any completion in place. The next poll reconciles transport without rerunning an effect.
    }
  }
  function resync(): Promise<void> {
    if (stopped) return Promise.resolve();
    dirty = true;
    return busy ??= (async () => {
      try { do { dirty = false; await tick(); } while (dirty && !stopped); }
      finally { busy = null; }
    })();
  }
  const wake = () => { void resync(); };
  const offHint = await bridge.listen(wake);
  const offState = access.subscribe(wake);
  const timer = setInterval(wake, 1000);
  await resync();
  return {
    resync,
    stop() { stopped = true; offHint(); offState(); clearInterval(timer); },
  };
}
