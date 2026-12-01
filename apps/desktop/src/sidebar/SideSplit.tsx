// BOTS | TERMINALS: the line between the two regions is a handle (spacing, 2026-11-16). Auto (nothing saved) is the
// sidebar's own layout: each region takes what its rows need and they share the rest. Dragging sets BOTS' share of
// the two regions' height, kept on this computer (`manut.side.split`); each region keeps at least SPLIT_MIN px.
// Double-click goes back to auto. Arrow keys move it by SPLIT_STEP px.

export const SPLIT_MIN = 120;

/** BOTS' share of `total` px when it is to be `bots` px tall, each region at least `min` px (a total too small for
 *  both halves splits it evenly). */
export function clampSplit(total: number, bots: number, min = SPLIT_MIN): number {
  if (total <= 0) return 0.5;
  if (total < 2 * min) return 0.5;
  return Math.min(total - min, Math.max(min, bots)) / total;
}

/** The saved share, or null (auto) when none or not a number between 0 and 1. */
export function readSplit(raw: string | null): number | null {
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 && n < 1 ? n : null;
}
