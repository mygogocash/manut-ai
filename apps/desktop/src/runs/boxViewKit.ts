import { expect } from "vitest";
// What the box view's tests share: the measure that needs no font, the builders of a run, and the checks that read a
// finished drawing (`faults`, `kinks`). Kept in one module so the slow seeded checks can live in files of their own,
// where vitest runs them on other workers than the quick ones (item rf2).
import { type AgentRun, type RunNode } from "../lib/runs";
import { GEOMETRY, layoutBoxes, type BoxLayout, type LayoutOpts, type Measure } from "./boxView";

/** Hand the event loop back for a moment. The seeded layout checks below run for seconds at a time; without a
 *  pause between their runs the worker never answers vitest's own messages on a slow CI runner, and vitest fails
 *  the job with "Timeout calling onTaskUpdate" although every test passed. */
export const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export const G = GEOMETRY;
export const node = (id: string, deps: string[] = [], extra: Partial<RunNode> = {}): RunNode => ({ id, label: id, deps, layer: 0, state: "done", attempts: [], ...extra });
export const dag = (nodes: RunNode[]): Pick<AgentRun, "kind" | "nodes"> => ({ kind: "dag", nodes });
/** A measure that needs no font: 7px a character in a line of text, 8px in a title (twice that for a CJK one). */
export const M: Measure = (text, font) => [...text].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1), 0) * (font === "title" ? 8 : 7);
export const lay = (run: Parameters<typeof layoutBoxes>[0], width: number, o: Partial<LayoutOpts> = {}) => layoutBoxes(run, { width, measure: M, ...o });
// ---- the drawing as straight pieces: what the tests below measure ----

export interface Seg {
  net: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
/** Every line of a layout as upright and level pieces. A rounded turn counts as its two legs. */
export function pieces(lines: { net: string; d: string }[]): Seg[] {
  const out: Seg[] = [];
  for (const l of lines) {
    let [x, y] = [0, 0];
    const to = (nx: number, ny: number) => {
      if (nx !== x || ny !== y) out.push({ net: l.net, x1: Math.min(x, nx), y1: Math.min(y, ny), x2: Math.max(x, nx), y2: Math.max(y, ny) });
      [x, y] = [nx, ny];
    };
    for (const m of l.d.matchAll(/([MVHQ])([^MVHQ]*)/g)) {
      const n = (m[2].match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      if (m[1] === "M") [x, y] = n;
      else if (m[1] === "V") to(x, n[0]);
      else if (m[1] === "H") to(n[0], y);
      else {
        to(n[0], n[1]);
        to(n[2], n[3]);
      }
    }
  }
  return out;
}
export const upright = (s: Seg) => s.x1 === s.x2;
/** Two pieces of one net meet: an end of one lies on the other, or they are the two sides of a gap a line leaves
 *  where it passes over another net's level stretch. */
export function meet(a: Seg, b: Seg): boolean {
  const on = (px: number, py: number, s: Seg) => px >= s.x1 - 0.6 && px <= s.x2 + 0.6 && py >= s.y1 - 0.6 && py <= s.y2 + 0.6;
  if (on(a.x1, a.y1, b) || on(a.x2, a.y2, b) || on(b.x1, b.y1, a) || on(b.x2, b.y2, a)) return true;
  if (!upright(a) || !upright(b) || Math.abs(a.x1 - b.x1) > 0.1) return false;
  const gap = Math.max(a.y1, b.y1) - Math.min(a.y2, b.y2);
  return gap > 0 && gap <= 2 * G.hop + 0.1;
}
/** What is wrong with a drawing, as sentences; [] when every edge is a connected line that keeps clear of every
 *  box, no two nets share a stretch, every crossing has its gap, and no two arrowheads stand on each other. */
/** The steps aside in a layout's lines that are too short to turn twice in: each reads as a kink. With `ends`,
 *  only a line's first step (out of its parent) and its last (into its child): between two rows a dense run can
 *  leave a line no other place. */
export function kinks(l: BoxLayout, ends = false): string[] {
  const out: string[] = [];
  for (const e of l.lines) {
    const turns = e.pts.filter((pt, i) => i === 0 || pt[0] !== e.pts[i - 1][0] || pt[1] !== e.pts[i - 1][1]); // a point said twice is one
    for (let i = 1; i < turns.length; i++) {
      if (turns[i][1] !== turns[i - 1][1] || Math.abs(turns[i][0] - turns[i - 1][0]) >= 2 * G.r) continue;
      if (!ends || i === 2 || i === turns.length - 2) out.push(`${e.from}>${e.to} steps ${Math.abs(turns[i][0] - turns[i - 1][0])}px aside at y=${turns[i][1]}`);
    }
  }
  return out;
}
/** A panel never stands its boxes in one column: a run so dense that lines still share a place at two boxes to a
 *  row keeps them so (a column of single boxes would be many screens long), and nothing else is wrong with it. */
export function sharesOnlyAtTwoToARow(l: BoxLayout, what: string) {
  if (l.shared) expect(l.perRow, what).toBe(2);
  expect(faults(l).filter((f) => !(l.shared && f.includes(" share an upright stretch"))), what).toEqual([]);
}
export function faults(l: BoxLayout): string[] {
  const out: string[] = [];
  // a path with a number that is not one (NaN, Infinity) passes every comparison below: say so first
  for (const e of l.lines) if (/NaN|Infinity|undefined/.test(e.d) || e.pts.some((pt) => !pt.every(Number.isFinite))) out.push(`${e.key}: a point of the line is not a number`);
  // the nets that end at one child come into it as one line: they share its arrowhead, and the level stretch and
  // the drop over that child (what two of them share lies below the row above it), nowhere else
  const channel = (id: string) => Math.max(0, ...l.boxes.filter((b) => b.row === l.at.get(id)!.row - 1).map((b) => b.y + b.h));
  // (worked out here from the nets and the rows, not read off the layout's heads: a net ends at a child when that
  // child is the only one in the net's last row)
  const lastRow = (n: { children: string[] }) => Math.max(...n.children.map((k) => l.at.get(k)!.row));
  const endOf = new Map(l.nets.map((n) => [n.key, n.children.filter((k) => l.at.get(k)!.row === lastRow(n))] as const).filter(([, last]) => last.length === 1).map(([key, last]) => [key, last[0]] as const));
  const joined = (a: Seg, b: Seg) => endOf.has(a.net) && endOf.get(a.net) === endOf.get(b.net) && (upright(a) ? Math.max(a.y1, b.y1) : a.y1) >= channel(endOf.get(a.net)!);
  for (const h of l.heads) if (h.nets.length > 1 && h.nets.some((key) => endOf.get(key) !== h.to)) out.push(`the arrowhead on ${h.to} joins a net that does not end there`);
  // the edges of a net lie on each other where they share a stretch: each piece once
  const all = [...new Map(pieces(l.lines).map((s) => [`${s.net} ${s.x1} ${s.y1} ${s.x2} ${s.y2}`, s])).values()];
  for (const net of l.nets) {
    const mine = all.filter((s) => s.net === net.key);
    // one tree: every piece reaches every other
    const group = mine.map((_, i) => i);
    const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])));
    mine.forEach((a, i) => mine.forEach((b, j) => i < j && meet(a, b) && (group[find(i)] = find(j))));
    if (new Set(mine.map((_, i) => find(i))).size !== 1) out.push(`${net.key}: its lines are not one connected tree`);
    for (const p of net.parents) {
      const b = l.at.get(p)!;
      // one way out of the parent's bottom: at its middle, or a step short of two turns beside it (over its lane)
      const leaves = new Set(mine.filter((s) => upright(s) && Math.abs(s.y1 - (b.y + b.h)) < 0.6 && s.x1 > b.x && s.x1 < b.x + b.w).map((s) => s.x1));
      if (leaves.size !== 1 || Math.abs([...leaves][0] - (b.x + b.w / 2)) >= 2 * G.r + 1) out.push(`${net.key}: the line does not leave the bottom of ${p} at one place, at its middle or right beside it (${[...leaves].join()})`);
      // one path an edge
      for (const c of net.children) if (l.lines.filter((e) => e.net === net.key && e.from === p && e.to === c).length !== 1) out.push(`${net.key}: ${p}>${c} is not one line`);
    }
    for (const c of net.children) {
      const b = l.at.get(c)!;
      const head = l.heads.find((h) => h.nets.includes(net.key) && h.to === c);
      if (!head || head.y !== b.y || head.x < b.x + G.portInset - 1 || head.x > b.x + b.w - G.portInset + 1) out.push(`${net.key}: no arrowhead on the top of ${c}, clear of its corners`);
      else if (!mine.some((s) => upright(s) && Math.abs(s.x1 - head.x) < 0.1 && Math.abs(s.y2 - (b.y - G.arrow)) < 0.6)) out.push(`${net.key}: no line ends in the arrowhead of ${c}`);
    }
  }
  for (const s of all) {
    for (const b of l.boxes) {
      if (s.x2 > b.x + 0.5 && s.x1 < b.x + b.w - 0.5 && s.y2 > b.y + 0.5 && s.y1 < b.y + b.h - 0.5) out.push(`${s.net}: a line runs through the box of ${b.id}`);
      // a line that passes a box keeps its distance: nearer than `keep` it reads as part of the outline, and a
      // space between two boxes of `pass` px or less has no room for that
      else if (upright(s) && Math.min(s.y2, b.y + b.h) - Math.max(s.y1, b.y) > 1 && Math.min(Math.abs(s.x1 - b.x), Math.abs(s.x1 - (b.x + b.w))) < G.keep - 0.6) out.push(`${s.net}: a line passes ${b.id} nearer than ${G.keep}px`);
    }
    if (s.x1 < 0 || s.x2 > l.w || s.y1 < 0 || s.y2 > l.h) out.push(`${s.net}: a line leaves the drawing`);
  }
  // two nets never share a stretch of line (the pieces at one x, or one y, among themselves)
  const ups = all.filter(upright);
  const levels = all.filter((s) => !upright(s)).sort((a, b) => a.y1 - b.y1);
  const shared = (pieces: Seg[], at: (s: Seg) => number, lo: (s: Seg) => number, hi: (s: Seg) => number, what: string) => {
    const by = new Map<number, Seg[]>();
    for (const s of pieces) for (const k of [Math.floor(at(s)), Math.floor(at(s)) + 1]) (by.get(k) ?? by.set(k, []).get(k)!).push(s);
    for (const group of by.values())
      group.forEach((a, i) =>
        group.forEach((b, j) => {
          if (i < j && a.net !== b.net && Math.abs(at(a) - at(b)) < 1 && Math.min(hi(a), hi(b)) - Math.max(lo(a), lo(b)) > 1 && !joined(a, b)) out.push(`${a.net} and ${b.net} share ${what}=${at(a)}`);
        }),
      );
  };
  shared(ups, (s) => s.x1, (s) => s.y1, (s) => s.y2, "an upright stretch at x");
  shared(levels, (s) => s.y1, (s) => s.x1, (s) => s.x2, "a level stretch at y");
  // where an upright line passes over another net's level stretch it leaves a gap: a crossing is not a join
  for (const v of ups) {
    let from = 0;
    for (let to = levels.length; from < to; ) {
      const mid = (from + to) >> 1;
      if (levels[mid].y1 <= v.y1 + 0.5) from = mid + 1;
      else to = mid;
    }
    for (let k = from; k < levels.length && levels[k].y1 < v.y2 - 0.5; k++) {
      const h = levels[k];
      if (h.net !== v.net && h.x1 < v.x1 - 0.5 && v.x1 < h.x2 - 0.5 && h.x2 - h.x1 > G.r) out.push(`${v.net} crosses the level stretch of ${h.net} at ${v.x1},${h.y1} without a gap`);
    }
  }
  // the arrowheads on one child stand apart: `portClear` for up to five of them (the narrowest box holds that
  // many, whatever comes down from the row above), and an arrowhead and two px however many there are. Only a
  // child the layout calls tight has them nearer, and it is called so only when its top edge cannot hold them:
  // each of its k lines an arrowhead apart, and 2 * lane more for every line the row above sends down over it
  for (const b of l.boxes) {
    const xs = l.heads.filter((h) => h.to === b.id).map((h) => h.x).sort((p, q) => p - q);
    const tight = l.tight.includes(b.id);
    const least = tight ? 0 : xs.length <= 5 ? G.portClear : G.arrowW + 2;
    for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] < least) out.push(`two of the ${xs.length} arrowheads on ${b.id} are ${xs[i] - xs[i - 1]}px apart`);
    if (!tight) continue;
    const above = l.boxes.filter((p) => p.row === b.row - 1 && l.lines.some((e) => e.from === p.id) && p.x + p.w / 2 > b.x + G.portInset - G.lane && p.x + p.w / 2 < b.x + b.w - G.portInset + G.lane).length;
    if ((xs.length - 1) * (G.arrowW + 2) + above * 2 * G.lane <= b.w - 2 * G.portInset - 1) out.push(`${b.id} is called tight, with room for its ${xs.length} lines`);
  }
  return [...new Set(out)];
}
export const edgesOf = (l: BoxLayout) => l.shape.edges.map((e) => `${e.from}>${e.to}`).sort();
