// Stateful latch hook for grouped reply cards (item 383d), shared by chat Timeline and Needs you.
// Keeping this hook in its own module leaves replyGroup.ts pure and React-free, and lets NeedsView stay a plain function.
import { useState } from "react";
import { planReplyGroups, type KeptBatches, type ReplyCandidate, type ReplyGroupPlan } from "./replyGroup";

interface LatchState {
  readonly scope: string;
  readonly kept: KeptBatches;
}

const sameKept = (a: KeptBatches, b: KeptBatches): boolean => {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    const other = b.get(k);
    if (!other || other.length !== v.length || !v.every((id, i) => id === other[i])) return false;
  }
  return true;
};

/** Plans grouped reply slots and latches active batch membership within `scope` (chat + workspace). */
export function useReplyGroups<E>(
  scope: string,
  entries: readonly E[],
  extract: (entry: E) => ReplyCandidate | null,
): ReplyGroupPlan<E> {
  const [latch, setLatch] = useState<LatchState>(() => ({ scope, kept: new Map() }));
  const current = latch.scope === scope ? latch.kept : new Map();
  const plan = planReplyGroups(entries, extract, current);
  if (latch.scope !== scope || !sameKept(current, plan.nextKept)) {
    setLatch({ scope, kept: plan.nextKept });
  }
  return plan;
}
