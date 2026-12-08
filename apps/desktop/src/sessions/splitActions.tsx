// The actions on TERMINALS splits and the small pieces the sidebar and the bottom panel draw (SplitView.tsx has the
// view itself, which is large and loads with the session page). They live apart so that the start path (the sidebar's
// rows, the menu's Close Window, the terminal's context menu) never imports the view: a dynamic import of
// SplitView.tsx split nothing while a static one sat in the sidebar (item rfb3, 7 Dec 2026). Nothing here changed.
import { useEffect, useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import { getStore } from "../state/store";
import { getSessions, useSessions, type SessionsStore } from "./sessions";
import { SHELL } from "./agents";
import { termActs } from "./termActivity";
import { MAX_PANES, panesOf, paneRects, type Layout, type PaneKey } from "../terminal/layout";
import { panelPaneKey } from "../terminal/panelKeys";
import { onTermSettings, readTermSettings } from "./term/settings";
import { isMacPlatform as isMac } from "../lib/platform";
import { composing } from "../lib/ime";
import { markPaneClosed } from "../app/paneClosed";
import { getSplit, groupOf, groupSessions, leaveIn, paneKeyIn, setSplit, splitIn, splitPaneOf, type SplitDirName } from "./splitState";

export const textareaOf = (id: string) => document.querySelector<HTMLElement>(`[data-testid="terminal"][data-session="${id}"] .xterm-helper-textarea`);

/** Give the keyboard to session `id`'s pane: its session opens (header, row, Plans follow) and its terminal is focused. */
export function focusSplitPane(id: string): void {
  if (getStore().getState().ui.session !== id) getStore().actions.openSession(id);
  requestAnimationFrame(() => textareaOf(id)?.focus({ preventScroll: true }));
}

/** Put `add` in a new pane on the `dir` side of `at`'s (moving it there when it is in that split already); it takes
 *  the keyboard. */
export function splitWith(at: string, add: string, dir: SplitDirName = "right"): void {
  if (at === add) return;
  const before = getSplit().groups;
  const groups = splitIn(before, at, dir, add);
  if (groups === before) return;
  setSplit({ groups });
  if (groupOf(groups, add) && groupOf(groups, at)) focusSplitPane(add);
}

/** A new Shell in a new pane of `at`'s split, in `at`'s folder (the one its shell last reported, else where it started),
 *  running the same shell as `at` when that is a Shell row (else the default shell). */
function splitNewShell(at: string, dir: SplitDirName): void {
  const rec = getSessions().getState().list.find((r) => r.id === at);
  if (!rec) return;
  const id = getSessions().startTerminal(SHELL, termActs.get(at).cwd ?? rec.cwd, rec.agent === SHELL ? rec.shell : undefined);
  if (id) splitWith(at, id, dir);
}

/** Take session `id`'s pane out of its split (its session keeps running in TERMINALS); the pane nearest takes the
 *  keyboard when it had it. */
export function leaveSplit(id: string): void {
  const r = leaveIn(getSplit().groups, id);
  setSplit({ groups: r.groups });
  if (getStore().getState().ui.session === id && r.heir) focusSplitPane(r.heir);
}

/** A pane key pressed in TERMINALS session `id`'s terminal. True when it was the split's (the program never sees it). */
export function onSplitKey(id: string, k: PaneKey): boolean {
  if (k.kind === "split") {
    const g = groupOf(getSplit().groups, id);
    if (!g || panesOf(g.layout).length < MAX_PANES) splitNewShell(id, k.dir);
    return true;
  }
  const before = getSplit().groups;
  const r = paneKeyIn(before, id, k);
  if (!r.took) return false;
  if (r.groups !== before) setSplit({ groups: r.groups });
  if (r.focus) focusSplitPane(r.focus);
  return true;
}

/** Close TERMINALS session `id` the way a terminal app closes a tab (⌘W or the menu's Close Window on a terminal that
 *  is not split): as its row's x does, a running one only when the close can be undone (the toast brings it back),
 *  an ended one at once. False when it was left alone (the undo window is Off and its program runs). */
export function closeLone(id: string, ss: Pick<SessionsStore, "getState" | "closeUndoable" | "close"> = getSessions()): boolean {
  const r = ss.getState().list.find((x) => x.id === id);
  if (!r) return false;
  const running = r.status === "running" || r.status === "starting";
  if (running && !ss.closeUndoable(id)) return false;
  ss.close(id);
  return true;
}

/** Pane keys in a TERMINALS terminal (taken before xterm): `wrap` is the terminal's box, `id` its session. */
export function useSplitKeys(wrap: RefObject<HTMLElement | null>, id: string, on: boolean): void {
  useEffect(() => {
    const el = wrap.current;
    if (!el || !on) return;
    const handle = (e: globalThis.KeyboardEvent) => {
      if (composing(e)) return;
      const k = panelPaneKey(e, isMac());
      if (!k) return;
      const inSplit = !!groupOf(getSplit().groups, id);
      // a held key repeats only the moves between panes; the others happen once per press
      if (e.repeat && k.kind !== "focus" && k.kind !== "step") {
        if (inSplit || k.kind === "split") {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      // a terminal on its own: Ctrl+Shift+W closes its session off macOS (on macOS ⌘W reaches the menu's Close
      // Window, which does the same: app/menuClose.ts)
      if (k.kind === "close" && !inSplit) {
        if (!isMac() && closeLone(id)) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      // the pane the key is in (splitState `splitPaneOf`, the menu's Close Window asks the same)
      if (!onSplitKey(splitPaneOf(e.target as Element | null, id) ?? id, k)) return;
      e.preventDefault();
      e.stopPropagation();
      // the menu's Close Window may hear the same ⌘W: it is not a second close
      if (k.kind === "close") markPaneClosed();
    };
    el.addEventListener("keydown", handle, true);
    return () => el.removeEventListener("keydown", handle, true);
  }, [wrap, id, on]);
}

/** How bright an unfocused pane stays (Settings › Terminal), as a style for the split. */
export function useDimStyle(): CSSProperties {
  const get = () => readTermSettings().dimUnfocused;
  const dim = useSyncExternalStore(onTermSettings, get, get);
  return { ["--pane-dim" as string]: String(dim) } as CSSProperties;
}

/** Keeps every split to sessions that are still listed (a closed session's pane goes; a split left alone ends). */
export function useSplitPrune(): void {
  const ss = useSessions();
  useEffect(() => {
    // the saved list is back before the first render (main.tsx: bootResume), so an empty list is really empty
    const alive = new Set(ss.list.map((r) => r.id));
    const groups = getSplit().groups;
    let next = groups;
    for (const id of groups.flatMap(groupSessions)) if (!alive.has(id)) next = leaveIn(next, id).groups;
    if (next !== groups) setSplit({ groups: next });
  }, [ss.list]);
}

/** A split's shape drawn small: each pane a box in the layout's proportions, `mine` filled (a TERMINALS row's glyph). */
export function SplitGlyph({ layout, mine, size = 12 }: { layout: Layout; mine: number; size?: number }) {
  const rects = paneRects(layout);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="ss-split-glyph">
      {[...rects].map(([n, r]) => (
        <rect key={n} x={r.x * size + 0.75} y={r.y * size + 0.75} width={Math.max(1, r.w * size - 1.5)} height={Math.max(1, r.h * size - 1.5)} rx={1.2} fill={n === mine ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1} />
      ))}
    </svg>
  );
}
