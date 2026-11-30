// BOTS | TERMINALS in auto mode (no divider share saved), sized from what the two lists hold (tidy, 2026-11-16):
// - both fit the room the sidebar has for them: each is as tall as its rows, the rest goes under them (above the footer)
// - else each region ends on a whole row: its list is cut just under a row (plus the chevron's band), never on an
//   expanded folder header or a bot whose threads are open with none of them showing. The smaller region is shown
//   whole when it needs at most AUTO_WHOLE of the room; else the two heights leave as little room unused as they can,
//   near an even split. A plain flex layout split evenly and left a blank band where edgeFade hid a cut row.

/** A region as the planner sees it: its height with every row shown, and the heights at which its list ends on a
 *  whole row (each below `need`). */
export interface Region {
  need: number;
  stops: number[];
}

/** The smaller region is shown whole when it needs at most this share of the room. */
const AUTO_WHOLE = 0.6;
/** Neither region is made shorter than this (or its need, when that is less). */
const AUTO_MIN = 96;

/** BOTS' and TERMINALS' heights for `room` px. */
export function planSplit(room: number, b: Region, t: Region, min = AUTO_MIN): [number, number] {
  if (room <= 0) return [b.need, t.need];
  if (b.need + t.need <= room) return [b.need, t.need];
  const minB = Math.min(b.need, min);
  const minT = Math.min(t.need, min);
  // where an even split would put BOTS; the smaller one whole when it is small enough
  let aim = Math.min(b.need, Math.max(room / 2, room - t.need));
  if (t.need <= b.need && t.need <= room * AUTO_WHOLE) aim = room - t.need;
  else if (b.need < t.need && b.need <= room * AUTO_WHOLE) aim = b.need;
  const hs = (r: Region) => [...new Set([...r.stops.filter((s) => s < r.need), r.need])].sort((x, y) => x - y);
  // the smaller one fits in AUTO_WHOLE of the room: it is shown whole, the other ends on its last whole row above it
  const small = t.need <= b.need ? "t" : "b";
  const sr = small === "t" ? t : b;
  const big = small === "t" ? b : t;
  if (sr.need <= room * AUTO_WHOLE) {
    const fit = hs(big).filter((h) => h <= room - sr.need && h >= Math.min(big.need, min));
    if (fit.length) {
      const h = fit[fit.length - 1]!;
      return small === "t" ? [h, t.need] : [b.need, h];
    }
  }
  let best: { hb: number; ht: number; score: number } | null = null;
  for (const hb of hs(b)) {
    if (hb < minB || hb > room - minT) continue;
    // TERMINALS: the tallest of its heights that fits under what BOTS leaves
    let ht = -1;
    for (const h of hs(t)) if (h <= room - hb && h > ht) ht = h;
    if (ht < minT) continue;
    const score = room - hb - ht + 0.25 * Math.abs(hb - aim);
    if (!best || score < best.score - 0.01) best = { hb, ht, score };
  }
  if (best) return [best.hb, best.ht];
  const hb = Math.max(minB, Math.min(room - minT, aim));
  return [hb, room - hb];
}

// only the height is inline; `data-auto` turns the flex sizing off in CSS (sessions.css), so the divider's own inline
// flex (React's) is never touched here
