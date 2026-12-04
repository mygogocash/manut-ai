// A line diff of two texts, for the editor's Compare (item 255): what the person's draft changes against the saved version, or against the
// file on disk. It is written here and is no package, because the algorithm is short and public (E. Myers, "An O(ND) Difference Algorithm
// and Its Variations", Algorithmica 1986; no code is lifted) and a dependency would only be one more thing to keep up. The answer is git's
// unified layout, which is what chat/activity/Work.tsx `DiffView` draws, so the Compare looks like the Diff beside it. Nothing here reads
// the page or the disk, and the words are never masked here: `DiffView` masks each line as it draws it, as it does every diff.

/** The most changed lines (removed plus added) the shortest edit is searched for. A text that differs by more is shown as the part that
 *  differs replaced whole: true to both texts, only not the shortest, and the time and the memory of one comparison stay bounded. */
export const MAX_EDITS = 1_000;
/** The most lines of the layout handed to the page; `more` says how many were left out, so a file rewritten whole is not 20,000 rows. */
export const MAX_ROWS = 2_000;
/** Lines of context around each change, as git's default has it. */
const CONTEXT = 3;

export interface TextDiff {
  /** git's unified layout: a `@@ -a,b +c,d @@` header opens each hunk, then each line starts with " ", "+" or "-". */
  lines: string[];
  added: number;
  removed: number;
  /** How many lines of the layout are left out because there are more than MAX_ROWS; 0 when none are. */
  more: number;
  /** Whether the line break that ends the file was added or removed, which no line shows: git draws it as "\ No newline at end of file"
   *  and DiffView would read that as a line of context, so it is told apart here. "same" when both end alike or either is empty. */
  ends: "same" | "added" | "removed";
}

const KEEP = 0;
const REMOVE = 1;
const ADD = 2;
type Op = typeof KEEP | typeof REMOVE | typeof ADD;

/** The lines of a text without the break that ends the last one: "a\nb\n" and "a\nb" are the lines a and b, "" has none. */
function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** The shortest script (Myers) that turns `a` into `b`, a line at a time, or null when it needs more than `limit` changed lines.
 *  Lines arrive as numbers (one for each distinct line), so the inner loop compares integers and not strings. */
function shortestEdit(a: Int32Array, b: Int32Array, limit: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, limit);
  const off = max + 1;
  // v[off + k] is the furthest x reached on diagonal k (x - y = k). Each round keeps a copy of the band it will be read back from.
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) return walkBack(trace, d, n, m);
    }
  }
  return null;
}

/** The script of the round `last` that reached the end, read back from the copies each round kept. */
function walkBack(trace: readonly Int32Array[], last: number, n: number, m: number): Op[] {
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = last; d > 0; d--) {
    const band = trace[d];
    const at = (k: number): number => band[k + d + 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push(KEEP);
      x--;
      y--;
    }
    // Down is a line of `b` that `a` lacks, right a line of `a` that `b` lacks.
    ops.push(down ? ADD : REMOVE);
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push(KEEP);
    x--;
    y--;
  }
  return ops.reverse();
}

/** The script for the lines that stay between the lines the two texts share at their start and at their end. */
function middle(a: readonly string[], b: readonly string[]): Op[] {
  if (!a.length) return b.map(() => ADD);
  if (!b.length) return a.map(() => REMOVE);
  const ids = new Map<string, number>();
  const id = (line: string): number => {
    let n = ids.get(line);
    if (n === undefined) {
      n = ids.size;
      ids.set(line, n);
    }
    return n;
  };
  const found = shortestEdit(Int32Array.from(a, id), Int32Array.from(b, id), MAX_EDITS);
  return found ?? [...a.map((): Op => REMOVE), ...b.map((): Op => ADD)];
}

function opsOf(a: readonly string[], b: readonly string[]): Op[] {
  // Most edits touch a few lines of a long file: the lines both texts share at the start and at the end are set aside first, which
  // leaves the search only the part that differs.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const ops: Op[] = Array.from({ length: head }, (): Op => KEEP);
  for (const op of middle(a.slice(head, a.length - tail), b.slice(head, b.length - tail))) ops.push(op);
  for (let i = 0; i < tail; i++) ops.push(KEEP);
  return ops;
}

/** How `after` differs from `before`, a line at a time. */
export function diffText(before: string, after: string): TextDiff {
  const a = linesOf(before);
  const b = linesOf(after);
  const ops = opsOf(a, b);
  // oldAt[i] and newAt[i]: how many lines of each text the first i steps of the script have passed.
  const oldAt = new Int32Array(ops.length + 1);
  const newAt = new Int32Array(ops.length + 1);
  let added = 0;
  let removed = 0;
  ops.forEach((op, i) => {
    oldAt[i + 1] = oldAt[i] + (op === ADD ? 0 : 1);
    newAt[i + 1] = newAt[i] + (op === REMOVE ? 0 : 1);
    if (op === ADD) added++;
    else if (op === REMOVE) removed++;
  });
  // A hunk is a change with its context, and hunks whose context meets are one.
  const spans: [number, number][] = [];
  ops.forEach((op, i) => {
    if (op === KEEP) return;
    const from = Math.max(0, i - CONTEXT);
    const to = Math.min(ops.length, i + CONTEXT + 1);
    const prev = spans[spans.length - 1];
    if (prev && from <= prev[1]) prev[1] = to;
    else spans.push([from, to]);
  });
  const total = spans.reduce((n, [from, to]) => n + 1 + to - from, 0);
  const lines: string[] = [];
  const range = (start: number, count: number): string => `${count ? start + 1 : start}${count === 1 ? "" : `,${count}`}`;
  for (const [from, to] of spans) {
    if (lines.length >= MAX_ROWS) break;
    lines.push(`@@ -${range(oldAt[from], oldAt[to] - oldAt[from])} +${range(newAt[from], newAt[to] - newAt[from])} @@`);
    let i = oldAt[from];
    let j = newAt[from];
    for (let s = from; s < to && lines.length < MAX_ROWS; s++) {
      const op = ops[s];
      lines.push(op === KEEP ? ` ${a[i]}` : op === REMOVE ? `-${a[i]}` : `+${b[j]}`);
      if (op !== ADD) i++;
      if (op !== REMOVE) j++;
    }
  }
  const ends = before !== "" && after !== "" && before.endsWith("\n") !== after.endsWith("\n") ? (after.endsWith("\n") ? "added" : "removed") : "same";
  return { lines, added, removed, more: total - lines.length, ends };
}
