import { describe, expect, it } from "vitest";
import type { RunNode } from "../lib/runs";
import { breathe, dag, edgesOf, faults, lay, node, sharesOnlyAtTwoToARow } from "./boxViewKit";

// The seeded layout checks that take seconds each, in a file of their own: vitest runs files on separate workers, so
// they no longer hold the quick cases of `boxView.test.ts` behind them (item rf2).
describe("the layout", () => {
  it("gives a dense run fewer boxes to a row rather than two lines one place: no fault at any panel width", async () => {
    // seeded, so the same runs every time: 12 to 50 nodes, each waiting on some of the nodes before it
    let seed = 1;
    let shared = 0; // the layouts in which lines share a place
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let k = 0; k < 36; k++) {
      await breathe();
      const n = 12 + Math.floor(rnd() * 39);
      const p = 0.05 + rnd() * 0.2;
      const nodes = Array.from({ length: n }, (_, i) => node(`n${i}`, Array.from({ length: i }, (_, j) => `n${j}`).filter(() => rnd() < p), { label: `Node ${i} of run ${k}` }));
      for (const width of [428, 460, 528]) {
        const l = lay(dag(nodes), width);
        const what = `run ${k} (${n} nodes) at ${width}px`;
        expect(l.boxes.length, what).toBe(n);
        expect(l.crowded - l.shared, what).toBe(l.heads.filter((h) => l.tight.includes(h.to)).length); // what is crowded besides is the lines into a tight child
        expect([...l.drawn].sort(), what).toEqual(edgesOf(l));
        sharesOnlyAtTwoToARow(l, what);
        shared += l.shared ? 1 : 0;
      }
    }
    expect(shared).toBe(0);
  }, 120_000);

  it("keeps a line into a child clear of the lines that leave the row above it, however many there are", async () => {
    // seeded runs with many start nodes, where every fifth node waits on half of the nodes before it: its top
    // edge takes many lines, right under the stubs of the row above (found by an independent check: a point that
    // stayed on another net's stub once the first six places beside it were taken)
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const states: RunNode["state"][] = ["done", "running", "failed", "waiting", "done", "cancelled", "parked"];
    for (let k = 0; k < 30; k++) {
      await breathe();
      const roots = 2 + Math.floor(rnd() * 14);
      const n = roots + 3 + Math.floor(rnd() * 30);
      const nodes: RunNode[] = [];
      for (let i = 0; i < n; i++) {
        const deps = i < roots ? [] : Array.from({ length: i }, (_, j) => `n${j}`).filter(() => rnd() < (i % 5 === 0 ? 0.5 : 0.12));
        nodes.push(node(`n${i}`, deps, { label: `Task ${i} with a fairly long title for wrapping`, state: states[Math.floor(rnd() * states.length)] }));
      }
      for (const capRows of [undefined, 8])
        for (const [width, stretch] of [
          [428, 1],
          [528, 1],
          [1136, 1.25],
        ]) {
          const l = lay(dag(nodes), width, { capRows, stretch });
          const what = `run ${k} (${n} nodes) at ${width}px${capRows ? ", capped" : ""}`;
          expect(l.shared, what).toBe(0);
        expect(l.crowded, what).toBe(l.heads.filter((h) => l.tight.includes(h.to)).length); // what is crowded besides is the lines into a tight child
          expect(faults(l), what).toEqual([]);
        }
    }
    // As long as its neighbours above: about 6 seconds on an idle Mac, and five times that while other work loads it, which
    // timed it out in the gate more than once at 30 seconds without anything being wrong.
  }, 120_000);
});
