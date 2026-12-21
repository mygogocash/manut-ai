import type { WindowBridge } from "./bridge";
import { decodeReceipt, type Action, type Intent, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity } from "./protocol";
import type { ViewState } from "./viewClient";

// How a lane window asks main for one thing (items 163g and 163h): one action as one checked intent with an id of its own, run to its receipt.
// The lane's box and the pane beside it share one runner, so every id of the window counts up together and every intent goes in its turn,
// each made against the view held when its turn comes. An intent the shell or main refused before it began had no effect and may be made
// again against a view read again; an outcome nobody can know (the answer was lost, or main did not finish in time) is never tried again
// from here. This module imports nothing of the owner, so it is part of a secondary's page.

/** By when main must have begun an intent, or it refuses it with no effect. The shell allows 30 s at most (`startWindowMs`). */
export const DEADLINE_MS = 15_000;
/** How long the page waits for main to finish an intent it has begun. Past it the outcome is unknown, and nothing is sent again. */
export const SETTLE_MS = 20_000;
/** How often a refused-before-it-began intent is made again against a view read again. */
const ATTEMPTS = 3;

/** What became of one action. `done` is main's word that it carried it out; `refused` that it did nothing; `unknown` that it may or may not
 *  have; and `unavailable` that the view could not carry it at all, so nothing was asked. */
export type Outcome =
  | { readonly kind: "done" }
  | { readonly kind: "refused"; readonly reason: Refusal }
  | { readonly kind: "unknown" }
  | { readonly kind: "unavailable" };

// Refusals that mean the intent was not carried out and the view was simply older than main's: read it again and make the intent against
// what it holds. Every other refusal is passed on as it is. Main also refuses an answer to an ask that was revised after the window was shown
// it as `stale_sequence`, so the view read again can hold a different ask under the same id: an answer's `make` compares the presentation
// the person pressed on with the one the view holds and says nothing when they differ (item 265b, `laneActions.ts`), which ends the action
// as `not_available` with nothing sent, and never as a pick on words the person did not see.
const AGAIN: ReadonlySet<Refusal> = new Set<Refusal>(["stale_sequence", "sequence_gap", "snapshot_required", "expired"]);

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface IntentRunnerDeps {
  readonly client: {
    getSnapshot(): ViewState;
    send(input: unknown): Promise<Result<Receipt>>;
    resync(): Promise<void>;
  };
  /** For reading the receipt of an intent that was queued. */
  readonly bridge: Pick<WindowBridge, "receipt">;
  readonly now?: () => number;
}

export interface IntentRunner {
  /** One action as one operation. `make` builds it from the view held at the moment it is made, and says nothing when what it was about is
   *  gone, or is no longer what the person acted on: an answer is bound to the presentation of the ask that was pressed (item 265b), so an
   *  attempt made again against a newer view carries the same press on the same ask, or nothing. */
  run(make: (view: Snapshot) => Action | null): Promise<Outcome>;
  /** The page is done with this runner (item 163o): the poll for the receipt of an intent still pending stops at once, and nothing more is asked
   *  of the shell for it. What was in flight ends as an outcome nobody can know, as it does when the wait runs out, and is never made again. */
  dispose(): void;
}

export function createIntentRunner(deps: IntentRunnerDeps): IntentRunner {
  const { client, bridge } = deps;
  const now = deps.now ?? Date.now;
  // Operation ids only grow within a window's registration, and the shell refuses one it has already passed as unknown, never running it. A
  // page that is loaded again starts counting again, so the count starts from the clock (in microseconds, which stays under the safe
  // integers until the year 2255) and never from one: whatever the last page used is behind it.
  let operation = Math.floor(now() * 1000);
  const next = () => ++operation;
  let disposed = false;

  // Intents go one at a time from this page, each made against what the view holds when its turn comes: the shell hands main one at a
  // time anyway, and one made earlier would be refused for an older sequence as soon as the one before it changed the lane.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => {});
    return run;
  };

  /** Reads a queued intent's receipt until it is final, or until the wait is over, when it is unknown to this page. */
  async function finish(intent: Intent, first: Receipt): Promise<Receipt> {
    let receipt = first;
    const until = now() + SETTLE_MS;
    for (let wait = 40; receipt.state === "pending" && now() < until && !disposed; wait = Math.min(wait * 2, 400)) {
      await pause(wait);
      if (disposed) break;
      const read = await bridge.receipt(intent.seen, intent.operationId);
      if (!read.ok) continue;
      const decoded = decodeReceipt(read.value);
      if (decoded.ok && decoded.value.operationId === intent.operationId) receipt = decoded.value;
    }
    return receipt;
  }

  return {
    run(make) {
      return inTurn(async () => {
        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
          if (disposed) return { kind: "unavailable" };
          const view = client.getSnapshot();
          if (!view.ready || !view.snapshot) return { kind: "unavailable" };
          const action = make(view.snapshot);
          if (!action) return { kind: "refused", reason: "not_available" };
          const intent = { kind: "intent", operationId: next(), startDeadline: now() + DEADLINE_MS, seen: view.snapshot.identity, action } as Intent;
          const queued = await client.send(intent);
          let receipt: Receipt;
          if (queued.ok) receipt = queued.value.state === "pending" ? await finish(intent, queued.value) : queued.value;
          else receipt = { kind: "receipt", operationId: intent.operationId, identity: intent.seen as SnapshotIdentity, state: "refused", reason: queued.reason };
          if (receipt.state === "accepted") return { kind: "done" };
          if (receipt.state === "refused") {
            // nothing was carried out, so making the intent again against a view read again is safe, and a refusal that is not about an older
            // view ends the action
            if (AGAIN.has(receipt.reason) && attempt + 1 < ATTEMPTS) {
              await client.resync();
              continue;
            }
            return { kind: "refused", reason: receipt.reason };
          }
          // pending past the wait, or unknown: it may have been carried out, and it is not made again
          return { kind: "unknown" };
        }
        return { kind: "refused", reason: "stale_sequence" };
      });
    },
    dispose() {
      disposed = true;
    },
  };
}
