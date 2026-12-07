// The bottom terminal panel's state, kept apart from the panel's UI so the app's shortcut and the thread view can
// reach it without loading xterm: whether it shows, its tabs (each a layout of up to four panes, one login shell
// each; layout.ts), which tab is in front, and the folder a new tab starts in.
//
// `setTerminalCwd(path | null)` is the hook the thread view calls with the open thread's folder (null: none, the
// shell starts at home). It changes where the NEXT tab starts; a running shell keeps its own folder.
//
// The tabs (each one's folder) are kept on this computer (`manut.termpanel.tabs`) and come back after manut restarts,
// hidden: the next time the panel shows, each starts a fresh login shell in its folder, with what it showed before
// written back first (term/history.ts, key `panel-<n>`).
import type { ScriptLaunch, ScriptMode } from "./scriptTypes";
import { useSyncExternalStore } from "react";
import { windowWatched } from "../lib/notify";
import { isDaemonId } from "../sessions/term/daemon";
import { MAX_PANES, equalize, neighbor, panesOf, removePane, setRatioAt, splitLayout, stepPane, swapPanes, type FocusDir, type Layout } from "./layout";

/** One pane of a tab: one login shell. */
export interface TermPane {
  /** the panel's own key for the pane (not the shell's session id) */
  id: number;
  /** the folder asked for when the pane opened (null: home) */
  want: string | null;
  /** the folder the shell started in, once it has */
  cwd: string | null;
  /** the folder its shell last reported (OSC 7): only names the pane, never kept or used to start a shell */
  said?: string;
  /** the CLI in the shell's foreground (`session-fg`), null for the shell itself */
  fg?: string | null;
  /** put back after manut restarted: what it showed before is written into it first */
  restored?: boolean;
  /** runs gh's own sign-in (`gh auth login`, `--hostname <host>` when set) instead of a shell: Settings › Accounts ›
   *  GitHub. Never kept across a restart. */
  gh?: { host: string | null };
  /** One-shot launch, never persisted or replayed on shell retry. */
  script?: ScriptLaunch;
  /** Shown in the second window (item 163k): the pane's slot stays where it was in its tab's layout and draws a placeholder, while its
   *  shell keeps running here and its terminal is kept for the page's life. Set and cleared by `setPaneAway` and never kept across a
   *  restart, since no second window is restored. */
  away?: boolean;
  /** The app-local name (`local-...`) of this pane's shell for page-reload adoption (item 214b). Never a helper name. */
  daemon?: string;
  /** Restored from a reload with a kept local shell that this page has not begun adopting yet. */
  pendingAdopt?: boolean;
}

export interface TermTab {
  /** the panel's own key for the tab (not the shell's session id) */
  key: number;
  /** the focused pane's folder asked for (the tab's name and the Tasks page read the tab's) */
  want: string | null;
  /** the focused pane's folder, once its shell started */
  cwd: string | null;
  /** the folder the focused pane's shell last reported (OSC 7), for its name only */
  said?: string;
  /** the focused pane's foreground CLI */
  fg?: string | null;
  /** how the tab's panes are laid out (one pane: `{ pane }`) */
  layout: Layout;
  panes: TermPane[];
  /** the pane that has (or gets) the keyboard */
  focus: number;
  /** a shell in it rang (bell, OSC 9 message, OSC 777 notify) while the tab was not in front; no text is kept */
  rang?: boolean;
  /** the focused pane fills the tab (⌘⇧↩); the others keep running behind it */
  zoom?: boolean;
}

export interface TermPanelState {
  /** shown; a hidden panel keeps its shells running and their scrollback */
  open: boolean;
  /** opened at least once this page load (the panel's code loads then) */
  mounted: boolean;
  tabs: TermTab[];
  active: number | null;
  /** where a new tab starts (setTerminalCwd); null: home */
  cwd: string | null;
  /** bumped each time the panel opens or a tab or pane is picked: the focused pane in front takes the keyboard */
  focus: number;
}

export const TABS_KEY = "manut.termpanel.tabs";
const MAX_TABS = 20;

/** The saved tabs: `{tabs: [{key, cwd}], active}`, checked; nothing when it is missing or malformed. `key` is the id
 *  of the pane that had the keyboard (its history is `panel-<key>`); a tab comes back as that one pane, under the same
 *  id, and the split layout is not kept. */
export function parseSavedTabs(raw: string | null): { tabs: TermTab[]; active: number | null } {
  let v: unknown;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as { tabs?: unknown; active?: unknown }) : {};
  const tabs: TermTab[] = [];
  for (const t of Array.isArray(o.tabs) ? o.tabs : []) {
    const key = (t as { key?: unknown })?.key;
    const cwd = (t as { cwd?: unknown })?.cwd;
    if (typeof key !== "number" || !Number.isInteger(key) || key < 1 || key > 999_999_999 || tabs.some((x) => x.key === key)) continue;
    const want = typeof cwd === "string" && cwd.startsWith("/") && cwd.length <= 4096 ? cwd : typeof cwd === "string" && /^[A-Za-z]:[\\/]/.test(cwd) && cwd.length <= 4096 ? cwd : null;
    const rawDaemon = (t as { daemon?: unknown })?.daemon;
    const daemon = typeof rawDaemon === "string" && rawDaemon.startsWith("local-") && isDaemonId(rawDaemon) ? rawDaemon : undefined;
    tabs.push({ key, want, cwd: null, layout: { pane: key }, panes: [{ id: key, want, cwd: null, restored: true, ...(daemon ? { daemon, pendingAdopt: true } : {}) }], focus: key });
    if (tabs.length >= MAX_TABS) break;
  }
  const active = typeof o.active === "number" && tabs.some((t) => t.key === o.active) ? o.active : (tabs[0]?.key ?? null);
  return { tabs, active };
}

function readSaved(): { tabs: TermTab[]; active: number | null } {
  try {
    return parseSavedTabs(typeof localStorage !== "undefined" ? localStorage.getItem(TABS_KEY) : null);
  } catch {
    return { tabs: [], active: null };
  }
}

function save(): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (!state.tabs.length) localStorage.removeItem(TABS_KEY);
    else {
      const front = state.tabs.find((t) => t.key === state.active)?.focus ?? null;
      // a gh sign-in tab is not a shell to bring back
      const kept = state.tabs.filter((t) => !t.panes.some((p) => p.gh));
      localStorage.setItem(
        TABS_KEY,
        JSON.stringify({
          tabs: kept.map((t) => {
            const focused = t.panes.find((p) => p.id === t.focus) ?? t.panes[0];
            // Only the focused pane is restored per tab, so only its app-local keep name is saved; any split sibling ends on reload.
            const daemon = focused && !focused.gh && !focused.script && focused.daemon?.startsWith("local-") ? focused.daemon : undefined;
            return { key: t.focus, cwd: t.cwd ?? t.want, ...(daemon ? { daemon } : {}) };
          }),
          active: kept.some((t) => t.focus === front) ? front : (kept[0]?.focus ?? null),
        }),
      );
    }
  } catch {
    /* no storage */
  }
}

const saved0 = readSaved();
let state: TermPanelState = { open: false, mounted: false, tabs: saved0.tabs, active: saved0.active, cwd: null, focus: 0 };
let nextKey = saved0.tabs.reduce((m, t) => Math.max(m, t.key), 0);
let nextPane = nextKey;
const listeners = new Set<() => void>();

/** Where the keyboard was when the panel last opened: it goes back there when the panel hides (Panel.tsx). */
let focusBefore: HTMLElement | null = null;
export const focusBeforePanel = (): HTMLElement | null => focusBefore;

function set(patch: Partial<TermPanelState>): void {
  const before = state.tabs;
  const was = state.active;
  if (patch.open && !state.open && typeof document !== "undefined") {
    const a = document.activeElement;
    focusBefore = a instanceof HTMLElement && a !== document.body && !a.closest('[data-testid="termpanel"]') ? a : null;
  }
  state = { ...state, ...patch };
  if (state.tabs !== before || state.active !== was) save();
  for (const fn of listeners) fn();
}

/** The history keys of the panes put back at load (`panel-<n>`): their kept text survives the startup prune. */
export const savedPanelKeys = (): string[] => state.tabs.flatMap((t) => t.panes.filter((p) => p.restored).map((p) => `panel-${p.id}`));

/** The app-local names (`local-...`) of bottom panel shells restored on load, so `session_close_all` detaches instead of ending them (item 214b). */
export const savedPanelDaemons = (): string[] =>
  state.tabs.flatMap((t) => t.panes.filter((p) => p.pendingAdopt && p.daemon?.startsWith("local-")).map((p) => p.daemon!));

let pendingPanelClose: ((daemon: string) => void) | null = null;
/** Register who stops a restored panel shell when its tab or pane is closed before adoption runs (installed by `getSessions`). */
export function onPendingPanelClose(handler: (daemon: string) => void): () => void {
  pendingPanelClose = handler;
  return () => {
    if (pendingPanelClose === handler) pendingPanelClose = null;
  };
}

let panelReadyWaiter: (() => Promise<unknown>) | null = null;
/** Register the page-load reset promise that panel adoption waits on before calling `daemon_adopt` (installed by `getSessions`). */
export function onPanelReady(waiter: () => Promise<unknown>): () => void {
  panelReadyWaiter = waiter;
  return () => {
    if (panelReadyWaiter === waiter) panelReadyWaiter = null;
  };
}

/** Wait until the page-load reset (`session_close_all`) has detached kept terminals, or resolve immediately when no sessions store is attached. */
export function waitPanelReady(): Promise<unknown> {
  return panelReadyWaiter ? panelReadyWaiter() : Promise.resolve();
}

/** Claim pane `id`'s restored app-local keep name once when adoption starts, keeping `pane.daemon` saved in case another reload happens first. */
export function claimPaneAdopt(id: number): string | undefined {
  const tab = tabOfPane(id);
  const pane = tab?.panes.find((p) => p.id === id);
  if (!tab || !pane?.pendingAdopt || !pane.daemon) return undefined;
  const daemon = pane.daemon;
  putTab({ ...tab, panes: tab.panes.map((p) => (p.id === id ? { ...p, pendingAdopt: false } : p)) });
  return daemon;
}

/** Restore pane `id`'s retryable adoption marker after a non-`gone` refusal so Return retries adoption rather than starting a second shell. */
export function restorePaneAdopt(id: number, daemon: string): void {
  const tab = tabOfPane(id);
  const pane = tab?.panes.find((p) => p.id === id);
  if (!tab || !pane) return;
  if (!daemon.startsWith("local-") || !isDaemonId(daemon)) return;
  putTab({ ...tab, panes: tab.panes.map((p) => (p.id === id ? { ...p, daemon, pendingAdopt: true } : p)) });
}

/** Whether pane `id` still holds a pending app-local shell adoption (so Return should retry adoption rather than clearing `daemon`). */
export function hasPanePendingAdopt(id: number): boolean {
  const tab = tabOfPane(id);
  const pane = tab?.panes.find((p) => p.id === id);
  return Boolean(pane?.pendingAdopt && pane.daemon?.startsWith("local-"));
}

/** Record or clear pane `id`'s app-local keep name (`local-...`) so the next page load takes up its running shell. */
export function setPaneDaemon(id: number, daemon: string | undefined): void {
  const tab = tabOfPane(id);
  const pane = tab?.panes.find((p) => p.id === id);
  if (!tab || !pane) return;
  const clean = daemon && daemon.startsWith("local-") && isDaemonId(daemon) ? daemon : undefined;
  if (pane.daemon === clean && !pane.pendingAdopt) return;
  putTab({
    ...tab,
    panes: tab.panes.map((p) => {
      if (p.id !== id) return p;
      const { daemon: _old, pendingAdopt: _pending, ...rest } = p;
      return clean ? { ...rest, daemon: clean } : rest;
    }),
  });
}

export const getTermPanel = (): TermPanelState => state;

function subscribeTermPanel(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useTermPanel(): TermPanelState {
  return useSyncExternalStore(subscribeTermPanel, getTermPanel, getTermPanel);
}

/** The open thread's folder, for the next tab the panel opens (null: home). Only an absolute path counts here; the
 *  desktop shell checks again that it is an existing folder and starts at home otherwise. */
export function setTerminalCwd(path: string | null): void {
  const p = typeof path === "string" && path.trim() ? path.trim() : null;
  if (p === state.cwd) return;
  set({ cwd: p });
}

/** The tab with its name fields taken from its focused pane. */
function mirror(tab: TermTab): TermTab {
  const f = tab.panes.find((p) => p.id === tab.focus) ?? tab.panes[0];
  return f ? { ...tab, want: f.want, cwd: f.cwd, said: f.said, fg: f.fg } : tab;
}

const tabOfPane = (pane: number) => state.tabs.find((t) => t.panes.some((p) => p.id === pane));

/** Where a pane is, as the second window's target names it: the tab's key and the pane's id. */
export interface PaneAddress {
  tabId: number;
  paneId: number;
}

/** The pane `paneId` of tab `tabId`, or null unless that very tab holds it. A tab's key and a pane's id are counted apart (`nextKey`,
 *  `nextPane`) and overlap as numbers: a restored tab's one pane has the tab's key, and a split adds a pane that no tab shares the number
 *  of, so tab 3 and pane 3 can be two different things, and a number is only ever read together with the other (item 163k). */
export function paneIn(tabId: number, paneId: number): TermPane | null {
  return state.tabs.find((t) => t.key === tabId)?.panes.find((p) => p.id === paneId) ?? null;
}

/** True while the placeholder's button is being handled (`returnPane`): a pane that comes back during it was asked for by the person. */
let pressing = false;

/** Whether the keyboard is where a pane that has come back may take it from: on the page body (nothing has it, as when the pane's own
 *  terminal left the page with it) or in a panel terminal's own textarea, which is xterm's (`xterm-helper-textarea`). Anywhere else the person
 *  is typing in something, and a pane that came back by itself must not take it from them (item 163p): the chat box, a field, and also the
 *  panel's own fields, its find bar and a script's fields, which are inside the panel but are not a terminal (item 163n, the lead's review of
 *  163p: a search being typed there would have lost its keys to the shell). A page with no document has no one to take it from. */
function keyboardIsFree(): boolean {
  if (typeof document === "undefined") return true;
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  return !!active.matches?.("textarea.xterm-helper-textarea") && !!active.closest?.('[data-testid="termpanel"]');
}

/** The one pane shown in the second window, or none (item 163k). Its slot stays in its tab's layout, so it is the same place it comes back to
 *  and what is split, closed or moved around it moves the placeholder with it; `PaneBody` draws the placeholder in the slot and the
 *  pane's terminal and shell are left as they were. There is one second window, so naming a pane puts any other back. A pane that the
 *  tab named does not hold is no change. True when something changed.
 *
 *  A pane that comes back takes the keyboard only when the person asked for it (they pressed the placeholder's button) or when nothing else
 *  has it (`keyboardIsFree`), and it takes it the way a pick does, by moving the panel's `focus` counter, which `PaneBody` hands to the
 *  focused pane. A return nobody asked for (the program printed an inline picture, or the window stopped answering) moves nothing: the person
 *  may be typing in the chat box, and the rest of their words, Enter included, would run in the shell. Naming another pane is not a return:
 *  the window about to open takes the keyboard. */
export function setPaneAway(at: PaneAddress | null): boolean {
  if (at && !paneIn(at.tabId, at.paneId)) return false;
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    let touched = false;
    const panes = tab.panes.map((pane) => {
      const away = !!at && tab.key === at.tabId && pane.id === at.paneId;
      if (!!pane.away === away) return pane;
      touched = true;
      if (away) return { ...pane, away: true };
      const { away: _gone, ...rest } = pane;
      return rest;
    });
    if (!touched) return tab;
    changed = true;
    return { ...tab, panes };
  });
  if (!changed) return false;
  set({ tabs, ...(!at && (pressing || keyboardIsFree()) ? { focus: state.focus + 1 } : {}) });
  return true;
}

let bringBack: (() => void) | null = null;
/** Who brings the pane in the second window back (windows/owner.ts installs it with the mover). The placeholder's button asks through
 *  `returnPane`, so the panel imports nothing of the windows. Returns what takes the handler away again. */
export function onPaneReturn(handler: () => void): () => void {
  bringBack = handler;
  return () => {
    if (bringBack === handler) bringBack = null;
  };
}
/** The person pressed the placeholder's button. The mover answers by putting the pane back before `bringBack` returns (`goBack` moves to
 *  `returning` before its first await, and the placement follows it at once), so the press only has to be known to `setPaneAway` while the
 *  handler runs, and a press that brings nothing back leaves nothing behind for the next return to read. */
export function returnPane(): void {
  pressing = true;
  try {
    bringBack?.();
  } finally {
    pressing = false;
  }
}

function putTab(tab: TermTab, patch: Partial<TermPanelState> = {}): void {
  set({ tabs: state.tabs.map((t) => (t.key === tab.key ? mirror(tab) : t)), ...patch });
}

/** A new tab (a new login shell) in the folder setTerminalCwd last named, in front. */
export function addTerminalTab(): void {
  const pane: TermPane = { id: ++nextPane, want: state.cwd, cwd: null };
  const tab: TermTab = { key: ++nextKey, want: state.cwd, cwd: null, layout: { pane: pane.id }, panes: [pane], focus: pane.id };
  set({ tabs: [...state.tabs, tab], active: tab.key, open: true, mounted: true, focus: state.focus + 1 });
}

/** Create the whole script layout at once, without briefly mounting an ordinary shell in any pane. */
export function addScriptTab(folder: string, commands: string[], mode: ScriptMode): void {
  const panes: TermPane[] = Array.from({ length: mode === "split" ? commands.length : 1 }, (_, index) => ({ id: ++nextPane, want: folder, cwd: null, script: { commands: [...commands], mode, index } }));
  let layout: Layout = { pane: panes[0].id };
  for (let i = 1; i < panes.length; i++) layout = splitLayout(layout, panes[i - 1].id, "row", panes[i].id)!;
  layout = equalize(layout);
  const tab: TermTab = { key: ++nextKey, want: folder, cwd: null, layout, panes, focus: panes[0].id };
  set({ tabs: [...state.tabs, tab], active: tab.key, open: true, mounted: true, focus: state.focus + 1 });
}

/** Reveal an error or a script action without creating an unrelated shell. */
export function showTerminal(): void { set({ open: true, mounted: true }); }

/** A new tab running gh's own sign-in for one more GitHub account (`gh auth login`, or `--hostname <host>`), in
 *  front. The desktop shell builds that argv itself; nothing is typed into it. */
export function addGhLoginTab(host: string | null): void {
  const pane: TermPane = { id: ++nextPane, want: null, cwd: null, gh: { host: host || null } };
  const tab: TermTab = { key: ++nextKey, want: null, cwd: null, layout: { pane: pane.id }, panes: [pane], focus: pane.id };
  set({ tabs: [...state.tabs, tab], active: tab.key, open: true, mounted: true, focus: state.focus + 1 });
}

/** The page hears this when a gh sign-in tab's program ended (Settings › Accounts asks gh for its accounts again). */
export const GH_LOGIN_ENDED = "manut:gh-login-ended";

/** Close a tab: its shells are stopped. The last one closing hides the panel. */
export function closeTerminalTab(key: number): void {
  const at = state.tabs.findIndex((t) => t.key === key);
  if (at < 0) return;
  const closing = state.tabs[at];
  const tabs = state.tabs.filter((t) => t.key !== key);
  const active = state.active !== key ? state.active : (tabs[Math.min(at, tabs.length - 1)]?.key ?? null);
  set({ tabs: clearRing(tabs, active), active, open: tabs.length ? state.open : false, focus: state.focus + 1 });
  // Any pane whose kept shell was not adopted yet is stopped immediately rather than waiting for the next page load (item 214b).
  for (const pane of closing.panes) {
    if (pane.pendingAdopt && pane.daemon) pendingPanelClose?.(pane.daemon);
  }
}

/** The tab in front is seen: its ring goes. */
const clearRing = (tabs: TermTab[], key: number | null) => (tabs.some((t) => t.key === key && t.rang) ? tabs.map((t) => (t.key === key ? { ...t, rang: false } : t)) : tabs);

export function pickTerminalTab(key: number): void {
  if (!state.tabs.some((t) => t.key === key)) return;
  set({ tabs: clearRing(state.tabs, key), active: key, focus: state.focus + 1 });
}

/** Split the active tab's focused pane: a new login shell right of it or under it, in the focused pane's folder (where
 *  its shell started; the folder it asked for until then). False when there is no tab or it has MAX_PANES. */
export function splitPane(dir: "right" | "down"): boolean {
  const tab = state.tabs.find((t) => t.key === state.active);
  if (!tab || tab.panes.length >= MAX_PANES) return false;
  const from = tab.panes.find((p) => p.id === tab.focus) ?? tab.panes[0];
  const pane: TermPane = { id: nextPane + 1, want: from.cwd ?? from.want, cwd: null };
  const layout = splitLayout(tab.layout, from.id, dir === "right" ? "row" : "col", pane.id);
  if (!layout) return false;
  nextPane = pane.id;
  putTab({ ...tab, layout, panes: [...tab.panes, pane], focus: pane.id, zoom: false }, { open: true, focus: state.focus + 1 });
  return true;
}

/** Close pane `id` (its shell is stopped): the part beside it takes its room and the keyboard. The last pane of a tab
 *  closes the tab. */
export function closePane(id: number): void {
  const tab = tabOfPane(id);
  if (!tab) return;
  if (tab.panes.length === 1) return closeTerminalTab(tab.key);
  const closing = tab.panes.find((p) => p.id === id);
  const { layout, heir } = removePane(tab.layout, id);
  if (!layout) return closeTerminalTab(tab.key);
  const panes = tab.panes.filter((p) => p.id !== id);
  const focus = tab.focus === id ? (heir ?? panesOf(layout)[0]) : tab.focus;
  putTab({ ...tab, layout, panes, focus, zoom: panes.length > 1 && tab.zoom }, { focus: state.focus + 1 });
  if (closing?.pendingAdopt && closing.daemon) pendingPanelClose?.(closing.daemon);
}

/** Pane `id` has the keyboard (the person clicked in it). `take`: and give it the keyboard now (a focus key). */
export function focusPane(id: number, take = false): void {
  const tab = tabOfPane(id);
  if (!tab || (tab.focus === id && !take)) return;
  putTab({ ...tab, focus: id }, take ? { focus: state.focus + 1 } : {});
}

/** Move the keyboard to the pane beside the focused one (⌘⌥arrows). False at the edge. */
export function movePaneFocus(dir: FocusDir): boolean {
  const tab = state.tabs.find((t) => t.key === state.active);
  if (!tab) return false;
  const to = neighbor(tab.layout, tab.focus, dir);
  if (to === null) return false;
  if (tab.zoom) putTab({ ...tab, zoom: false });
  focusPane(to, true);
  return true;
}

/** The keyboard to the next (1) or previous (-1) pane of the tab in front, wrapping (⌘] / ⌘[). A zoomed tab shows
 *  all its panes again. False with one pane. */
export function stepPaneFocus(step: 1 | -1): boolean {
  const tab = state.tabs.find((t) => t.key === state.active);
  if (!tab) return false;
  const to = stepPane(tab.layout, tab.focus, step);
  if (to === null) return false;
  putTab({ ...tab, focus: to, zoom: false }, { focus: state.focus + 1 });
  return true;
}

/** The focused pane trades places with the one beside it (⌘⇧⌥arrows); it keeps the keyboard. False at the edge. */
export function movePane(dir: FocusDir): boolean {
  const tab = state.tabs.find((t) => t.key === state.active);
  if (!tab) return false;
  const to = neighbor(tab.layout, tab.focus, dir);
  if (to === null) return false;
  putTab({ ...tab, layout: swapPanes(tab.layout, tab.focus, to) }, { focus: state.focus + 1 });
  return true;
}

/** The focused pane fills the tab, or the tab shows all its panes again (⌘⇧↩). Nothing with one pane. */
export function zoomPane(): void {
  const tab = state.tabs.find((t) => t.key === state.active);
  if (!tab || tab.panes.length < 2) return;
  putTab({ ...tab, zoom: !tab.zoom }, { focus: state.focus + 1 });
}

/** The divider at `path` of tab `key` moved: its first part takes `ratio`. */
export function setPaneRatio(key: number, path: string, ratio: number): void {
  const tab = state.tabs.find((t) => t.key === key);
  if (!tab) return;
  putTab({ ...tab, layout: setRatioAt(tab.layout, path, ratio) });
}

/** Every pane of tab `key` the same size (a double click on a divider). */
export function equalizePanes(key: number): void {
  const tab = state.tabs.find((t) => t.key === key);
  if (!tab) return;
  putTab({ ...tab, layout: equalize(tab.layout) });
}

/** The CLI in pane `id`'s foreground (the shell's `session-fg` event), null when the shell itself is in front. */
export function setPaneFg(id: number, fg: string | null): void {
  const tab = tabOfPane(id);
  const pane = tab?.panes.find((p) => p.id === id);
  if (!tab || !pane || (pane.fg ?? null) === fg) return;
  putTab({ ...tab, panes: tab.panes.map((p) => (p.id === id ? { ...p, fg } : p)) });
}

/** The shell of pane `id` started in `cwd`. */
export function setPaneCwd(id: number, cwd: string): void {
  const tab = tabOfPane(id);
  if (!tab) return;
  putTab({ ...tab, panes: tab.panes.map((p) => (p.id === id ? { ...p, cwd } : p)) });
}

/** The folder pane `id`'s shell reports (OSC 7): it names the pane (and its tab), and nothing else. The tab is
 *  saved, a split starts and a restart starts again in the folder the shell started in (`cwd`). */
export function setPaneSaid(id: number, said: string): void {
  const tab = tabOfPane(id);
  if (!tab) return;
  putTab({ ...tab, panes: tab.panes.map((p) => (p.id === id ? { ...p, said } : p)) });
}

/** The shell in pane `id` rang. Its tab carries a dot until it is picked, unless the person is looking at it now (the
 *  window has focus, the panel shows, the tab is in front), as a TERMINALS row does. Nothing it printed is kept. */
export function ringPane(id: number): void {
  const tab = tabOfPane(id);
  if (!tab || tab.rang) return;
  if (windowWatched() && state.open && state.active === tab.key) return;
  set({ tabs: state.tabs.map((t) => (t.key === tab.key ? { ...t, rang: true } : t)) });
}

/** The tab in front is seen (the panel came back into view, the window got focus again). */
export function seenTerminalTab(): void {
  const tabs = clearRing(state.tabs, state.active);
  if (tabs !== state.tabs) set({ tabs });
}

/** Ctrl+`: show the panel (opening a first tab when there is none) and give it the keyboard, or hide it. Hiding stops
 *  nothing: the shells keep running and keep their scrollback. */
export function toggleTerminal(): void {
  if (state.open) {
    set({ open: false });
    return;
  }
  if (!state.tabs.length) addTerminalTab();
  else set({ open: true, mounted: true, tabs: clearRing(state.tabs, state.active), focus: state.focus + 1 });
}

/** The last part of a folder's path, for a tab's title ("~" for none yet). */
export function leafName(path: string | null): string {
  if (!path) return "~";
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** Tests: start from nothing, or from a saved `TABS_KEY` payload to test reload adoption without resetting modules. */
export function resetTermPanel(savedRaw?: string | null): void {
  const back = savedRaw === undefined ? { tabs: [], active: null } : parseSavedTabs(savedRaw);
  state = { open: false, mounted: false, tabs: back.tabs, active: back.active, cwd: null, focus: 0 };
  nextKey = back.tabs.reduce((m, t) => Math.max(m, t.key), 0);
  nextPane = nextKey;
  if (savedRaw === undefined) save();
  for (const fn of listeners) fn();
}
