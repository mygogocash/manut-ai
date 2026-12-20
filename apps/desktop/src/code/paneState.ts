// A pane's size and visibility belong to this Mac; its last chip belongs to the lane. Nothing here starts work.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import type { IconName } from "../ui/icons";
import type { Current, Scope } from "./paneReview";
import { OPEN_FILES, type DiffFolds } from "./viewedDiff";

export type PaneView = "diff" | "preview" | "tests" | "files";
/** The chips that show what the lane did, which the lane's row and the command palette open the pane on (item 249). Files is the editor's
 *  and keeps to the pane's own chip. */
export const LOOK_VIEWS = ["diff", "preview", "tests"] as const satisfies readonly PaneView[];
export type LookView = (typeof LOOK_VIEWS)[number];
/** The icon each look has in a menu and in the command palette, so one look is one picture wherever it is offered. */
export const LOOK_ICON: Record<LookView, IconName> = { diff: "diff", preview: "eye", tests: "check" };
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

/** Bounded in-memory per-lane pane state that outlives `LanePane` unmounts across Simple <-> Developer round trips (UX G05, #1113). */
export interface LanePaneMemory {
  readonly scope: Scope;
  readonly current: Current;
  readonly folds: DiffFolds;
  readonly outputOpen: boolean;
}

export const MAX_PANE_MEMORY = 200;
const DEFAULT_PANE_MEMORY: LanePaneMemory = Object.freeze({
  scope: "all",
  current: Object.freeze({ key: null, was: 0 }),
  folds: OPEN_FILES,
  outputOpen: false,
});
const paneMemory = new Map<string, LanePaneMemory>();

/** Reads the in-memory pane state kept for lane `chatKey`, or defaults if none was recorded yet. */
export const getLanePaneMemory = (chatKey: string): LanePaneMemory => paneMemory.get(chatKey) ?? DEFAULT_PANE_MEMORY;

/** Updates lane `chatKey`'s in-memory pane state, dropping the oldest entry past `MAX_PANE_MEMORY`. */
export function patchLanePaneMemory(chatKey: string, patch: Partial<LanePaneMemory>): void {
  if (!chatKey) return;
  const next: LanePaneMemory = { ...getLanePaneMemory(chatKey), ...patch };
  paneMemory.delete(chatKey);
  paneMemory.set(chatKey, next);
  if (paneMemory.size > MAX_PANE_MEMORY) {
    const oldest = paneMemory.keys().next().value;
    if (oldest !== undefined) paneMemory.delete(oldest);
  }
}

export function forgetLanePaneMemory(chatKey: string): void {
  paneMemory.delete(chatKey);
}

export function forgetPane(): void {
  state = null;
  paneMemory.clear();
  listeners.emit();
}
