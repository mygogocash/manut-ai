// Paradev's bucketWorkspaces and useSwitcherCycle (MIT, b0b0cdc6) informed these rules,
// written over this app's laneStatus and settable chords. The order freezes for one hold.
import type { LaneRow } from "./Lanes";
import { laneMarkOf } from "./laneMark";

export const LANE_BUCKETS = ["needs", "unseen", "working", "recent"] as const;
export type LaneBucket = (typeof LANE_BUCKETS)[number];
export interface LaneBucketGroup { bucket: LaneBucket; rows: LaneRow[] }

export function bucketLanes(rows: readonly LaneRow[]): LaneBucketGroup[] {
  const last = (r: LaneRow) => Math.max(r.lastAt ?? 0, r.finishedAt ?? 0, r.since ?? 0, r.startedAt ?? 0);
  const bucket = (r: LaneRow): LaneBucket => r.status === "needs_you" ? "needs" : laneMarkOf(r.status, r.notLooked).notLooked ? "unseen" : r.status === "working" ? "working" : "recent";
  const ordered = [...rows].sort((a, b) => last(b) - last(a));
  return LANE_BUCKETS.flatMap((b) => {
    const rows = ordered.filter((r) => bucket(r) === b);
    return rows.length ? [{ bucket: b, rows }] : [];
  });
}

export interface LaneCycle { ids: readonly string[]; selected: string }
export type CycleEvent = { kind: "step"; back: boolean } | { kind: "release" } | { kind: "cancel" };

/** From no lane, the first (last with Shift); otherwise the next, wrapping. */
export function startLaneCycle(ids: readonly string[], current: string | null, back = false): LaneCycle | null {
  if (!ids.length) return null;
  const at = current ? ids.indexOf(current) : -1;
  const next = at < 0 ? (back ? ids.length - 1 : 0) : (at + (back ? -1 : 1) + ids.length) % ids.length;
  return { ids: [...ids], selected: ids[next] };
}

/** A release returns only a destination. It has no access to messages or cards. */
export function moveLaneCycle(state: LaneCycle, event: CycleEvent): { state: LaneCycle | null; open: string | null } {
  if (event.kind === "cancel") return { state: null, open: null };
  if (event.kind === "release") return { state: null, open: state.selected };
  return { state: startLaneCycle(state.ids, state.selected, event.back), open: null };
}
