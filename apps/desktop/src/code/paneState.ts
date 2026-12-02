// A pane's size and visibility belong to this Mac; its last chip belongs to the lane. Nothing here starts work.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

export type PaneView = "diff" | "preview" | "tests" | "files";
export interface PaneState {
  readonly width: number | null;
  readonly hidden: boolean;
  readonly views: Readonly<Record<string, PaneView>>;
}
const PANE_KEY = "manut.lane.pane";
export const PANE_MIN = 240;
export const PANE_MAX = 880;
export const clampPaneWidth = (w: number) => Math.round(Math.min(PANE_MAX, Math.max(PANE_MIN, Number.isFinite(w) ? w : PANE_MIN)));
export function parsePane(raw: string | null): PaneState {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === "object" && !Array.isArray(v)) o = v as Record<string, unknown>;
  } catch {
    // A damaged preference restores the default layout.
  }
  const views = Object.fromEntries(Object.entries(o.views && typeof o.views === "object" && !Array.isArray(o.views) ? o.views : {}).filter(([, v]) => v === "diff" || v === "preview" || v === "tests" || v === "files")) as Record<string, PaneView>;
  return { width: typeof o.width === "number" && Number.isFinite(o.width) ? clampPaneWidth(o.width) : null, hidden: o.hidden === true, views };
}
let state: PaneState | null = null;
const listeners = changes();
export function paneState(): PaneState {
  if (state) return state;
  try { state = parsePane(localStorage.getItem(PANE_KEY)); }
  catch { state = parsePane(null); }
  return state;
}
export const paneView = (id: string): PaneView => Object.hasOwn(paneState().views, id) ? paneState().views[id] : "diff";
function put(next: PaneState): void {
  state = next;
  try { localStorage.setItem(PANE_KEY, JSON.stringify(next)); }
  catch {
    // Without storage the choices still hold for this run.
  }
  listeners.emit();
}
export const setPaneWidth = (width: number | null) => put({ ...paneState(), width: width === null ? null : clampPaneWidth(width) });
export const togglePane = () => put({ ...paneState(), hidden: !paneState().hidden });
export const setPaneView = (id: string, view: PaneView) => put({ ...paneState(), hidden: false, views: { ...paneState().views, [id]: view } });
/** Sets lane `id`'s chip and nothing else: the pane is neither shown nor hidden by it. The chip of a lane whose pane is in the second window is set
 *  this way (windows/owner.ts, item 163p), so that main's pane is not opened for what the window opens. */
export const setPaneChip = (id: string, view: PaneView) => put({ ...paneState(), views: { ...paneState().views, [id]: view } });
export const usePane = () => useSyncExternalStore((l) => listeners.subscribe(l), paneState, paneState);
export function forgetPane(): void { state = null; listeners.emit(); }
