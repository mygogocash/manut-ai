// How wide the canvas beside the chat is (item 325). The divider between them drags, and neither side gets narrower than
// 320px (docs/design/redesign/flows/team.md, "Desktop and phone"). The width the person dragged is kept on this computer;
// with none, the stylesheet's half and half. A room too narrow for both at 320px shows the canvas over the chat, full
// width, as a phone shows it, and the close button takes the person back.

export const CANVAS_MIN = 320;
/** The chat (or the page) beside the canvas never gets narrower than this. */
export const BESIDE_MIN = 320;
const KEY = "manut.canvasWidth";

/** The width a drag or a key asks for, held between the two minimums of a room `roomW` wide. */
export function clampCanvas(w: number, roomW: number): number {
  return Math.round(Math.max(CANVAS_MIN, Math.min(roomW - BESIDE_MIN, w)));
}

/** A room that cannot hold the chat and the canvas at their minimums shows the canvas alone, over the chat. */
export const canvasOver = (roomW: number): boolean => roomW < CANVAS_MIN + BESIDE_MIN;

export function readCanvasWidth(): number | null {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) && n >= CANVAS_MIN ? Math.round(n) : null;
  } catch {
    return null;
  }
}

/** Keeps the dragged width, or forgets it (null: back to half and half). */
export function saveCanvasWidth(w: number | null): number | null {
  try {
    if (typeof localStorage !== "undefined") {
      if (w === null) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, String(Math.round(w)));
    }
  } catch {
    /* no storage: the width lasts until the canvas closes */
  }
  return w === null ? null : Math.round(w);
}
