import type { Delivery, WindowBridge } from "./bridge";
import { projectLane, type LanePresentation } from "./laneProjection";
import { decodeIntent, decodeReceipt, generationRefusal, sameTarget, startRefusal, type Generation, type Intent, type LaneTarget, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity } from "./protocol";

/** What main lends the view of one lane. Every method takes the lane it is for: none falls back to the chat in view or to the
 *  selected bot, which is what the code that serves the main window does. */
export interface LaneAccess {
  /** Names the runtime and shop the lane is read under; a change of it ends this binding's right to publish or act. */
  scope(): string;
  read(target: LaneTarget): LanePresentation | null;
  subscribe(wake: () => void): () => void;
  draft(target: LaneTarget, text: string): void;
  /** False when the existing send path says nothing was sent, which it also says when the call failed after it began. */
  send(target: LaneTarget, text: string): Promise<boolean>;
  /** False when there was nothing to stop, so nothing was attempted; a throw means it was attempted and its end is not known. */
  interrupt(target: LaneTarget): Promise<boolean>;
}

/** A change of the lane's own words reaches the shell at most this often. A streaming answer changes them many times a second,
 *  and each publish is a projection and a command. A hint, the timer and a secondary's action are never held back by it. */
export const PUBLISH_MS = 100;
/** The lane is read again this often whatever was heard, so a change nobody announced still reaches the view. */
export const POLL_MS = 1000;
/** Finished receipts kept for the view to read. Older ones are released to the shell, which keeps its high-water mark, so the
 *  replay of a released id is refused as unknown and never runs again. */
export const KEEP_RECEIPTS = 4;

const same = (a: LanePresentation, b: LanePresentation) => a.items === b.items && a.title === b.title && a.draft === b.draft && a.shop === b.shop;

/** Publishes one lane to its secondary and carries out what the secondary asks of that lane, through `access`. Only a native
 *  assignment is bound, once the later window factory has registered it: no window is made here. The binding never decides an ask,
 *  and no sequence number is ever taken from the shell: a new owner epoch, not this binding, is what restarts them (163m). */
export async function bindLaneOwner(assigned: Generation, bridge: WindowBridge, access: LaneAccess) {
  if (assigned.target.kind !== "lane") throw new Error("lane_required");
  const target = assigned.target;
  const scope = access.scope();
  let stopped = false;
  let current: Snapshot | null = null;
  // what the shell holds was projected from this, so a wake with the same words in it projects nothing
  let last: LanePresentation | null = null;
  let body = "";
  let busy: Promise<void> | null = null;
  let dirty = false;
  // The receipt of the operation main ran last, until the shell has it. An unknown one is told once and then kept: the shell holds
  // its one active slot until main settles it, and main does not guess an outcome.
  let completion: Receipt | null = null;
  let told = false;
  const finished: number[] = [];
  let releaseThrough: number | null = null;
  let soon: ReturnType<typeof setTimeout> | undefined;

  async function publish(): Promise<Result<void>> {
    if (access.scope() !== scope) return { ok: false, reason: "stale_scope" };
    const lane = access.read(target);
    if (!lane) return { ok: false, reason: "not_available" };
    if (last && current && same(last, lane)) return { ok: true, value: undefined };
    const projected = projectLane({ ...assigned, sequence: (current?.identity.sequence ?? 0) + 1 }, lane);
    if (!projected.ok) return projected;
    const next = JSON.stringify(projected.value.view);
    if (next !== body) {
      const result = await bridge.publish(projected.value);
      if (!result.ok) return result;
      current = projected.value;
      body = next;
      await bridge.hint("secondary");
    }
    last = lane;
    return { ok: true, value: undefined };
  }

  /** Everything that is checked before an effect. It only reads, so what it refuses is exact: nothing ran. */
  function check(delivery: Delivery, identity: SnapshotIdentity | undefined): Intent | Refusal {
    const decoded = decodeIntent(delivery.intent);
    const started = decodeReceipt(delivery.receipt);
    if (!identity) return "not_available";
    if (!decoded.ok || !started.ok) return "malformed";
    const intent = decoded.value;
    if (delivery.sender !== "secondary" || !sameTarget(delivery.target, target)) return "wrong_target";
    // The generation, the sequence the person saw and the start deadline are checked again here: the shell checked them when it
    // queued the intent, and time and the lane have moved on since.
    const reason = generationRefusal(intent.seen, assigned) ?? startRefusal(intent, identity, Date.now());
    if (reason) return reason;
    if (started.value.operationId !== intent.operationId || started.value.state !== "pending" || started.value.reason !== "started" || generationRefusal(started.value.identity, assigned)) return "malformed";
    // The lane and its scope are read again right before the effect, with no selected-chat fallback.
    if (access.scope() !== scope) return "stale_scope";
    if (!access.read(target)) return "not_available";
    return intent;
  }

  async function execute(delivery: Delivery): Promise<Receipt> {
    const identity = current?.identity;
    const base = { kind: "receipt" as const, operationId: delivery.intent.operationId };
    const refused = (reason: Refusal): Receipt => ({ ...base, identity: identity ?? delivery.receipt.identity, state: "refused", reason });
    let checked: Intent | Refusal;
    try {
      checked = check(delivery, identity);
    } catch {
      // a read that threw ran nothing, and the shell must still be told, or its one active slot would be held for good
      return refused("not_available");
    }
    if (typeof checked === "string") return refused(checked);
    const intent = checked;
    const unsure: Receipt = { ...base, identity: identity!, state: "unknown", reason: "outcome_unknown" };
    try {
      switch (intent.action.kind) {
        case "draft":
          access.draft(target, intent.action.text);
          break;
        case "send":
          if (!(await access.send(target, intent.action.text))) return unsure;
          break;
        case "interrupt":
          if (!(await access.interrupt(target))) return refused("not_available");
          break;
        // An answer to an ask, a pane, a file, a terminal, a focus and a return arrive in their own items (163e to 163l). Until then
        // each is refused here, with no effect, rather than reaching a path that was not built for a second window.
        default:
          return refused("not_available");
      }
      return { ...base, identity: identity!, state: "accepted", reason: "completed" };
    } catch {
      // The existing path may have started its effect before it failed. Never read that as cancelled, and never run it again.
      return unsure;
    }
  }

  async function tick() {
    try {
      if (completion && !told) {
        const result = await bridge.complete(completion);
        if (!result.ok) return;
        told = true;
        await bridge.hint("secondary");
        if (completion.state !== "unknown") {
          finished.push(completion.operationId);
          completion = null;
          told = false;
          if (finished.length > KEEP_RECEIPTS) releaseThrough = finished.shift()!;
        }
      }
      if (releaseThrough !== null && current) {
        const released = await bridge.forget(current.identity, releaseThrough);
        if (!released.ok) return;
        releaseThrough = null;
      }
      // The shell takes no request before there is a snapshot, so the first words go out first.
      if (!current) {
        const first = await publish();
        if (!first.ok || stopped) return;
      }
      // A request is taken before any newer words are published. The shell judges it against the snapshot it holds, which is what the
      // person saw; publishing first would make every request made while an answer streams look stale. The shell hands out one
      // operation at a time, so nothing is asked of it while an unknown outcome is held.
      if (!completion && !stopped) {
        const next = await bridge.drain();
        if (next.ok && next.value && !stopped) {
          // Kept before anything else is awaited, and retried as a receipt only, never as another effect.
          completion = await execute(next.value);
          told = false;
          dirty = true;
        }
      }
      if (!stopped) await publish();
    } catch {
      // Leave any receipt as it is: the next pass tells the shell again, and runs nothing again.
    }
  }

  function resync(): Promise<void> {
    if (stopped) return Promise.resolve();
    dirty = true;
    return (busy ??= (async () => {
      try {
        do {
          dirty = false;
          await tick();
        } while (dirty && !stopped);
      } finally {
        busy = null;
      }
    })());
  }

  const wake = () => {
    void resync();
  };
  // the lane's own changes are the ones that can come many times a second
  const wakeSoon = () => {
    if (stopped || soon !== undefined) return;
    soon = setTimeout(() => {
      soon = undefined;
      wake();
    }, PUBLISH_MS);
  };
  // A listener that could not be installed costs only time: the timer reads all the same.
  const unlisten = await bridge.listen(wake).catch(() => () => {});
  const unsubscribe = access.subscribe(wakeSoon);
  const timer = setInterval(wake, POLL_MS);
  await resync();
  return {
    resync,
    stop() {
      stopped = true;
      unlisten();
      unsubscribe();
      clearInterval(timer);
      if (soon !== undefined) clearTimeout(soon);
    },
  };
}
