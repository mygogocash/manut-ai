// What RunGraph.tsx and its parts share and that has no screen of its own: the drawing's sizes and type, the text
// measurer and the positions a person dragged boxes to (kept per run). Moved out of RunGraph.tsx as it was.
import { estimate, type Measure } from "./boxView";

export type GraphMode = "panel" | "full";
export interface BotModel {
  model: string;
  provider: string;
}

/** The drawing's type, in the app's own font: a title in var(--fs-13) medium, every other line in var(--fs-12), matching
 *  runs.css `.bx-title` and `.bv` so layout measurements stay in step with `--type-fit` and `--ui-scale`. */
const FONT = { title: "500 var(--fs-13) var(--font)", text: "400 var(--fs-12) var(--font)" };
/** The panel shows this many rows of a long frontier before "Show all". */
export const PANEL_CAP_ROWS = 8;
/** The Dependencies list shows this many rows (one per node that waits) before "Show all". */
export const DEPS_CAP = 12;
export const STAGGER = 60;
export const MAX_ENTRANCE = 900;
export const DRAG_PX = 4;
export const DRAWER_W = 392;
export const MIN_FIT = 0.4;
/** Full view: the room around the drawing. */
export const MARGIN = 28;
export const MAX_FIT = 1; // the type is never drawn larger than its own size
/** Full view: a frontier up to a quarter too long for the window stays on one row, and the view shows the drawing
 *  that much smaller (never under four fifths of its size for this). */
export const FULL_STRETCH = 1.25;

const widths = new Map<string, number>();
let probe: HTMLSpanElement | null = null;
/** A text's width in the drawing's font, measured where it is drawn (estimated without a DOM). */
export const measureText: Measure = (text, font) => {
  if (typeof document === "undefined" || !document.body) return estimate(text, font);
  const d = document.documentElement.dataset;
  const key = `${d.font ?? ""}|${d.text ?? ""}|${font}\n${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (!probe?.isConnected) {
      probe = document.createElement("span");
      probe.setAttribute("aria-hidden", "true");
      document.body.appendChild(probe);
    }
    probe.style.cssText = `position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre;font:${FONT[font]}`;
    probe.textContent = text;
    w = probe.getBoundingClientRect().width;
    if (text.length > 0 && (!Number.isFinite(w) || w <= 0)) return estimate(text, font);
    if (widths.size > 5000) widths.clear();
    widths.set(key, w);
  }
  return w;
};

/** Positions saved for one run in the full view: { nodeId: {x, y} } in drawing coordinates. */
const keyOf = (runId: string) => `manut.plans.pos.${runId}`;
export type Pos = Record<string, { x: number; y: number }>;
export function loadPos(runId: string): Pos {
  try {
    const v = JSON.parse(localStorage.getItem(keyOf(runId)) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
export function savePos(runId: string, pos: Pos) {
  try {
    if (Object.keys(pos).length) localStorage.setItem(keyOf(runId), JSON.stringify(pos));
    else localStorage.removeItem(keyOf(runId));
  } catch {
    /* no storage */
  }
}
