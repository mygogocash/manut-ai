// A row that is pinned, settled or removed moves to its place calmly instead of jumping (item 85c, docs/motion.md). The
// driver in firstPaint.ts follows each `data-flip-list` container's `data-flip` children and slides the ones that moved
// from their old place to the new on Move (--move-move, --spring-move). This file is the pure part: which keys moved
// and by how much, including when a second change interrupts a slide already in flight. No dependency: the Web Animations
// API does the sliding.

/** Which keys moved, and by how far they must travel back to where they stood (their old top less their new one).
 *  When `inFlight` carries a key's visual offset from an interrupted slide (painted top less resting top before the
 *  slide was cancelled), the new slide starts from that painted position rather than snapping to the resting layout. */
export function moved(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
  inFlight?: ReadonlyMap<string, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, top] of after) {
    const was = before.get(k);
    if (was === undefined) continue;
    const dy = was + (inFlight?.get(k) ?? 0) - top;
    if (Math.abs(dy) >= 1) out.set(k, dy);
  }
  return out;
}
