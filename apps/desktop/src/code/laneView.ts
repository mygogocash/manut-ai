import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

export const LANE_VIEW_KEY = "manut.lanes.view";
export type LaneView = "list" | "board";
const listeners = changes();
function read(): LaneView {
  try { return localStorage.getItem(LANE_VIEW_KEY) === "board" ? "board" : "list"; }
  catch { return "list"; }
}
let view = read();
export const laneView = (): LaneView => view;
export function setLaneView(next: LaneView): void {
  if (next === view) return;
  view = next;
  try { localStorage.setItem(LANE_VIEW_KEY, next); }
  catch { /* The choice still holds for this run when storage is unavailable. */ }
  listeners.emit();
}
/** Read again after a restart, including in the stand-in storage tests. */
export function reloadLaneView(): void { view = read(); listeners.emit(); }
export const useLaneView = (): LaneView => useSyncExternalStore(listeners.subscribe, laneView, laneView);
