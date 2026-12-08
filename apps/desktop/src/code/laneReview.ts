// The press of the lane header's "Put up for review" button, held where the command palette can reach it (item 354).
//
// The button lives in `LaneTop` with the lane's `ReviewFlow`, which only that component builds. The palette must run the same flow
// and never a copy of it, so `LaneTop` registers its own press here while its button is offered and the step is closed, and takes it
// back when the button goes, the lane changes or the page unmounts. Whatever the press opens is the flow's own (`pressStep`): the
// draft, then its one ask, which settles through the approval path. Nothing here writes, pushes or opens a request.
import { useSyncExternalStore } from "react";

/** The review press of the lane in view. */
export interface LaneReview {
  /** The lane's own folder, so a late cleanup of an older lane never clears a newer lane's press. */
  lane: string;
  press(): void;
}

let current: LaneReview | null = null;
const listeners = new Set<() => void>();

/** Offers `r` as the lane in view's review press; returns the call that takes it back, which does nothing if another press replaced it. */
export function offerLaneReview(r: LaneReview): () => void {
  current = r;
  listeners.forEach((fn) => fn());
  return () => {
    if (current !== r) return;
    current = null;
    listeners.forEach((fn) => fn());
  };
}

export const getLaneReview = (): LaneReview | null => current;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** The press on offer now, drawn again when it comes or goes. */
export function useLaneReview(): LaneReview | null {
  return useSyncExternalStore(subscribe, getLaneReview, getLaneReview);
}
