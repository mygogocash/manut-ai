// Unsafe-transition guard for switching between Simple and Developer inside an open lane (UX G05, #1113).
// A view switch must never interrupt an in-flight review/merge action, a file save or unresolved save conflict,
// an open file rename/move/delete action, or a window detach/return handshake. Waiting approval cards and normal
// unsaved edits stay safe across switches and are NOT blocked.
import { useCallback, useSyncExternalStore } from "react";
import { t, type Key } from "../i18n";
import { changes } from "../lib/changes";
import { useDisplayState, type Phase } from "../windows/displayState";
import { dirBufferHold, subscribeDirBuffers, type DirBufferHold } from "./editBuffers";
import { showsCode, type CodeView } from "./viewChoice";

/** Cap stored per-lane hold flags so keys never grow without bound if a caller skips cleanup. */
export const MAX_LANE_HOLD_ENTRIES = 200;

export type LaneViewHoldKind = "window" | "review" | "file_saving" | "file_conflict" | "file_action";

const HOLD_KEY: Readonly<Record<LaneViewHoldKind, Key>> = {
  window: "lane.viewSwitch.holdWindow",
  review: "lane.viewSwitch.holdReview",
  file_saving: "lane.viewSwitch.holdFileSave",
  file_conflict: "lane.viewSwitch.holdFileConflict",
  file_action: "lane.viewSwitch.holdFileAction",
};

const reviewHolds = new Set<string>();
const fileActionHolds = new Set<string>();
const listeners = changes();

function setFlag(set: Set<string>, key: string, active: boolean): void {
  if (!key) return;
  if (active) {
    if (set.has(key)) return;
    set.add(key);
    if (set.size > MAX_LANE_HOLD_ENTRIES) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
    listeners.emit();
    return;
  }
  if (set.delete(key)) listeners.emit();
}

/** Marks whether lane `key` has a review/merge step currently busy in flight (opening or settling an ask). */
export const setLaneReviewHold = (key: string, active: boolean): void => setFlag(reviewHolds, key, active);

/** Marks whether lane folder `dir` has a file action dialog (new/rename/move/delete) open or in flight. */
export const setLaneFileActionHold = (dir: string, active: boolean): void => setFlag(fileActionHolds, dir, active);

export const hasLaneReviewHold = (key: string): boolean => reviewHolds.has(key);
export const hasLaneFileActionHold = (dir: string | null): boolean => !!dir && fileActionHolds.has(dir);

export interface LaneViewHoldInput {
  view: CodeView;
  windowPhase: Phase;
  windowLaneId: string | null;
  laneId: string;
  reviewBusy: boolean;
  bufferHold: DirBufferHold;
  fileActionActive: boolean;
}

/** Pure decision of whether switching the view for an open lane is currently unsafe, and why. */
export function laneViewHoldKind(i: LaneViewHoldInput): LaneViewHoldKind | null {
  if (i.windowLaneId === i.laneId && (i.windowPhase === "opening" || i.windowPhase === "returning")) return "window";
  if (i.reviewBusy) return "review";
  if (showsCode(i.view)) {
    if (i.bufferHold === "saving") return "file_saving";
    if (i.bufferHold === "conflict") return "file_conflict";
    if (i.fileActionActive) return "file_action";
  }
  return null;
}

/** Plain-language reason blocking a view switch for the lane, or undefined when switching is safe. */
export function laneViewHoldReason(i: LaneViewHoldInput): string | undefined {
  const kind = laneViewHoldKind(i);
  return kind ? t(HOLD_KEY[kind]) : undefined;
}

/** Live hook returning the plain-language reason a view switch in this lane is currently blocked, or undefined. */
export function useLaneViewHold(laneId: string, chatKey: string, laneDir: string | null, view: CodeView): string | undefined {
  const display = useDisplayState();
  const reviewBusy = useSyncExternalStore(
    listeners.subscribe,
    () => hasLaneReviewHold(chatKey),
    () => false,
  );
  const fileActionActive = useSyncExternalStore(
    listeners.subscribe,
    () => hasLaneFileActionHold(laneDir),
    () => false,
  );
  const subscribeBuffers = useCallback((wake: () => void) => subscribeDirBuffers(laneDir, wake), [laneDir]);
  const bufferHold = useSyncExternalStore(
    subscribeBuffers,
    () => dirBufferHold(laneDir),
    () => null,
  );
  return laneViewHoldReason({
    view,
    windowPhase: display.phase,
    windowLaneId: display.laneId,
    laneId,
    reviewBusy,
    bufferHold,
    fileActionActive,
  });
}

/** Clears all registered holds (tests). */
export function resetLaneViewHolds(): void {
  const had = reviewHolds.size > 0 || fileActionHolds.size > 0;
  reviewHolds.clear();
  fileActionHolds.clear();
  if (had) listeners.emit();
}
