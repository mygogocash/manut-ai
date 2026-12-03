/** Side panel width the person dragged, per kind of tab: Details reads well narrow, the tool tabs and Plans want
 *  room, so one width for all would undo the others. Nothing saved: the stylesheet's width for that tab. */

export type PanelKind = "details" | "tools" | "runs";

export const PANEL_MIN = 260;
/** The chat column never gets narrower than this while the panel is dragged wider. */
export const CHAT_MIN = 360;
const KEY = "manut.panelWidth";

export function panelKind(tab: string | undefined): PanelKind {
  return tab === "details" ? "details" : tab === "runs" ? "runs" : "tools";
}

/** The widest the panel may be in a window this wide with a sidebar this wide. Under 1100px the panel slides over
 *  the chat instead of taking a column (app.css), so there it leaves 300px: the sidebar and a strip of chat. */
export function panelMax(windowW: number, sideW: number): number {
  const keep = windowW < OVERLAY_BELOW ? OVERLAY_GAP : sideW + CHAT_MIN;
  return Math.max(PANEL_MIN, windowW - keep);
}

/** app.css: `@media (max-width: 1099px)` turns the panel into an overlay. */
const OVERLAY_BELOW = 1100;
const OVERLAY_GAP = 300;

export function clampPanel(w: number, windowW: number, sideW: number): number {
  return Math.round(Math.min(panelMax(windowW, sideW), Math.max(PANEL_MIN, w)));
}

/** Maximised in place: every pixel right of the sidebar (the chat column folds to 0; under 1100px the overlay
 *  covers the chat the same way). */
export function maxedPanel(windowW: number, sideW: number): number {
  return Math.max(PANEL_MIN, Math.round(windowW - sideW));
}

/** The width the panel is drawn at, or null for the stylesheet's own. Maximising never saves a width, so restoring
 *  lands on exactly the width the tab had before (its saved one, fitted to the window, or the stylesheet's). */
export function shownPanelWidth(max: boolean, saved: number | undefined, windowW: number, sideW: number): number | null {
  if (max) return maxedPanel(windowW, sideW);
  return saved === undefined ? null : clampPanel(saved, windowW, sideW);
}

/** What letting go of the drag handle keeps. A press on the handle starts a drag at whatever width the panel is drawn at
 *  that moment, and while the panel slides (maximise, restore, open) that is only where the slide had got to: the handle
 *  rides the sliding edge, so a press can land on it. A drag keeps a width only when the pointer's own travel asked for
 *  one, or a click on the moving handle would save a width nobody chose and keep it for good (item 245: 586px for Plans'
 *  560).
 *
 *  `pressed` is the width drawn at the press, `asked` the width the pointer's travel since asked for, before the limits
 *  (`pressed` plus the horizontal travel; null: the pointer never moved), and `dragged` the width the drag drew (`asked`
 *  held to the limits; null: no drag). The limits are not the pointer's choice: a press mid-slide at 1244px, which a
 *  1440px window does not allow (884px), followed by a move straight down, asks for 1244px and draws 884px, and that
 *  keeps nothing. A drag that asked for more than the limit and ended on it is the person's, so `dragged` is never
 *  compared with the limits applied to `pressed`. */
export function widthToKeep(pressed: number, asked: number | null, dragged: number | null): number | null {
  if (dragged === null || asked === null || Math.round(asked) === Math.round(pressed)) return null;
  return dragged;
}

export function readPanelWidths(): Partial<Record<PanelKind, number>> {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!v || typeof v !== "object") return {};
    const out: Partial<Record<PanelKind, number>> = {};
    for (const k of ["details", "tools", "runs"] as const) {
      const n = (v as Record<string, unknown>)[k];
      if (typeof n === "number" && Number.isFinite(n) && n >= PANEL_MIN) out[k] = Math.round(n);
    }
    return out;
  } catch {
    return {};
  }
}

/** Save one kind's width, or forget it (null: back to the stylesheet's width). */
export function savePanelWidth(kind: PanelKind, w: number | null): Partial<Record<PanelKind, number>> {
  const all = readPanelWidths();
  if (w === null) delete all[kind];
  else all[kind] = Math.round(w);
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* no storage */
  }
  return all;
}
