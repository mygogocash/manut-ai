// The Developer view's sizes, kept per workspace and project (item 351, docs/design/351-dev-workspace.md): the lane pane's width,
// the terminal panel's height and the Code page's tab. A project where the terminals matter and one where the diff matters each keep
// their own, where before one Mac-wide value was shared by every project. The side menu's width is not here: it is the app's, shown
// in every room, and stays one width for the Mac (sidebar/sideState.ts).
//
// A project never sized starts from the Mac-wide value, which is still written on every set: a new project opens as the last one
// was left, and what read the old keys (`manut.lane.pane`'s width, `manut.termpanel.h`) still finds the last size there.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { pathKey } from "../sessions/folders";
import { paneState, setPaneWidth, clampPaneWidth } from "./paneState";

export const SIZES_KEY = "manut.code.workspace";
/** How many workspace and project pairs are kept; past it the least recently set is dropped (rule 6). */
export const SCOPES_MAX = 64;
/** The longest a stored value may be before it is read at all: a damaged or hostile store is not parsed whole. */
export const SIZES_RAW_MAX = 64 * 1024;

/** The terminal panel's height (terminal/Panel.tsx), whose Mac-wide value is kept under its old key. */
export const PANEL_H_KEY = "manut.termpanel.h";
export const PANEL_H_DEFAULT = 260;
export const PANEL_H_MIN = 120;
/** A fixed ceiling, so a damaged value is never a panel taller than any screen; the window's own height caps it below this. */
export const PANEL_H_MAX = 1600;
export const clampPanelHeight = (h: number) => Math.round(Math.min(PANEL_H_MAX, Math.max(PANEL_H_MIN, Number.isFinite(h) ? h : PANEL_H_DEFAULT)));

export const CODE_TABS = ["lanes", "terminals", "tasks", "phones", "plans"] as const;
export type CodeTab = (typeof CODE_TABS)[number];
export const CODE_TAB_DEFAULT: CodeTab = "lanes";

/** Whose sizes: the workspace (the shop's id, "" with none) and the project's root folder ("" outside a project). */
export interface SizeScope {
  readonly workspace: string;
  readonly project: string;
}
/** One scope's sizes. A pane width of null is the pane's own CSS basis, chosen by a reset; a missing one is the Mac-wide value. */
export interface ScopeSizes {
  readonly pane?: number | null;
  readonly panel?: number;
  readonly tab?: CodeTab;
}
type Entries = ReadonlyArray<readonly [string, ScopeSizes]>;

/** The key of a scope. A JSON pair, so no workspace id or folder can collide with another by containing a separator. */
export const scopeKey = (s: SizeScope): string => JSON.stringify([s.workspace, s.project ? pathKey(s.project) : ""]);

function readScope(v: unknown): ScopeSizes | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: { pane?: number | null; panel?: number; tab?: CodeTab } = {};
  if (o.pane === null) out.pane = null;
  else if (typeof o.pane === "number" && Number.isFinite(o.pane)) out.pane = clampPaneWidth(o.pane);
  if (typeof o.panel === "number" && Number.isFinite(o.panel)) out.panel = clampPanelHeight(o.panel);
  if (typeof o.tab === "string" && (CODE_TABS as readonly string[]).includes(o.tab)) out.tab = o.tab as CodeTab;
  return out;
}

/** The stored list, least recently set first. Anything that is not the shape written here is left out, and a store that is not JSON
 *  at all is an empty one: every scope then starts from the Mac-wide values. */
export function parseSizes(raw: string | null): Entries {
  if (!raw || raw.length > SIZES_RAW_MAX) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out = new Map<string, ScopeSizes>();
  for (const e of v) {
    if (!Array.isArray(e) || e.length !== 2 || typeof e[0] !== "string") continue;
    const sizes = readScope(e[1]);
    if (!sizes) continue;
    out.delete(e[0]);
    out.set(e[0], sizes);
  }
  return [...out].slice(-SCOPES_MAX);
}

let entries: Entries | null = null;
const listeners = changes();

function all(): Entries {
  if (entries) return entries;
  try {
    entries = parseSizes(localStorage.getItem(SIZES_KEY));
  } catch {
    entries = [];
  }
  return entries;
}

const find = (s: SizeScope): ScopeSizes | undefined => all().find(([k]) => k === scopeKey(s))?.[1];

/** Writes scope `s`'s sizes with `change` applied, moved to the newest place, and drops the oldest past `SCOPES_MAX`. */
function put(s: SizeScope, change: ScopeSizes): void {
  const key = scopeKey(s);
  const next = [...all().filter(([k]) => k !== key), [key, { ...find(s), ...change }] as const].slice(-SCOPES_MAX);
  entries = next;
  try {
    localStorage.setItem(SIZES_KEY, JSON.stringify(next));
  } catch {
    // Without storage the sizes still hold for this run.
  }
  listeners.emit();
}

/** The lane pane's width in scope `s`: its own, else the Mac-wide one (null: the pane's CSS basis). */
export function paneWidthIn(s: SizeScope): number | null {
  const own = find(s)?.pane;
  return own !== undefined ? own : paneState().width;
}
export function setPaneWidthIn(s: SizeScope, width: number | null): void {
  const w = width === null ? null : clampPaneWidth(width);
  put(s, { pane: w });
  setPaneWidth(w);
}

function macPanelHeight(): number {
  try {
    const v = Number(localStorage.getItem(PANEL_H_KEY));
    return v > 0 ? clampPanelHeight(v) : PANEL_H_DEFAULT;
  } catch {
    return PANEL_H_DEFAULT;
  }
}
/** The terminal panel's height in scope `s`: its own, else the Mac-wide one, else the default. */
export function panelHeightIn(s: SizeScope): number {
  return find(s)?.panel ?? macPanelHeight();
}
export function setPanelHeightIn(s: SizeScope, h: number): void {
  const c = clampPanelHeight(h);
  put(s, { panel: c });
  try {
    localStorage.setItem(PANEL_H_KEY, String(c));
  } catch {
    // Without storage the height still holds for this run.
  }
}

/** The Code page's tab in scope `s`. The page keeps it per workspace, with no project (`DevTabs`); a workspace never set opens on Lanes. */
export const codeTabIn = (s: SizeScope): CodeTab => find(s)?.tab ?? CODE_TAB_DEFAULT;
export const setCodeTabIn = (s: SizeScope, tab: CodeTab): void => put(s, { tab });

/** Draws again on any change here, or of the Mac-wide pane width these fall back to. */
export function useWorkspaceSizes(): number {
  return useSyncExternalStore(subscribe, version, version);
}
let ver = 0;
const version = () => ver;
const subscribe = (f: () => void) => listeners.subscribe(f);
listeners.subscribe(() => {
  ver += 1;
});

/** Tests: read the store again from local storage. */
export function forgetWorkspaceSizes(): void {
  entries = null;
  ver += 1;
  listeners.emit();
}
