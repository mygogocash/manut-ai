import { describe, expect, it } from "vitest";
import type { RunNode } from "../lib/runs";
import { breathe, dag, lay, node, sharesOnlyAtTwoToARow } from "./boxViewKit";

// The generator of an independent check, 80 runs in four tests, in a file of its own (item rf2): the longest of the
// seeded checks, and the last test reads what the four before it counted, so they stay together in one file.
describe("the layout", () => {
  // the generator of the check that found two lines on one place in 54-60-node runs at 428px and 460px (its runs
  // 11, 13, 27 and 47): one column of boxes at the comfortable width left the lines too little room beside them.
  // Seeded: 10 to 60 nodes, some with many roots, some with one node that waits on most of the others. Its 80 runs
  // are laid out in four tests of 20 (it took 73 s in one on windows-latest), with a breath between runs
  const checkRuns = (() => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const states: RunNode["state"][] = ["done", "running", "failed", "waiting", "done", "cancelled", "parked", "blocked"];
    return Array.from({ length: 80 }, () => {
      const n = 10 + Math.floor(rnd() * 51);
      const p = 0.05 + rnd() * 0.25;
      const roots = rnd() < 0.4 ? 2 + Math.floor(rnd() * 14) : 1;
      const hub = rnd() < 0.4;
      const nodes: RunNode[] = [];
      for (let i = 0; i < n; i++) {
        let deps = i < roots ? [] : Array.from({ length: i }, (_, j) => `n${j}`).filter(() => rnd() < p);
        if (hub && i === n - 1) deps = Array.from({ length: i }, (_, j) => `n${j}`).filter(() => rnd() < 0.6);
        nodes.push(
          node(`n${i}`, deps, {
            label: `Task ${i} ${rnd() < 0.3 ? "with a fairly long title for wrapping here" : ""}`,
            state: states[Math.floor(rnd() * states.length)],
            model: rnd() < 0.5 ? "claude-opus-5-5" : undefined,
            effort: rnd() < 0.5 ? "high" : undefined,
            route: rnd() < 0.5 ? "visual-engineering" : "unspecified-high",
            executor: rnd() < 0.2 ? "codex" : undefined,
            started: 0,
          }),
        );
      }
      return { n, hub, nodes };
    });
  })();
  let checkShared = 0; // the panel layouts of this generator in which lines share a place
  for (let part = 0; part < 4; part++)
    it(`gives every passing line a place of its own in runs up to 60 nodes at the panel's widths (an independent check's generator, runs ${part * 20}-${part * 20 + 19})`, async () => {
      for (let k = part * 20; k < part * 20 + 20; k++) {
        await breathe();
        const { n, hub, nodes } = checkRuns[k];
        // the two panel widths for every run; the full view for every fourth
        for (const [width, stretch] of [
          [428, 1],
          [460, 1],
          ...(k % 4 ? [] : [[1136, 1.25]]),
        ]) {
          const l = lay(dag(nodes), width, { stretch });
          const what = `run ${k} (${n} nodes${hub ? ", one waits on most" : ""}) at ${width}px`;
          expect(l.crowded - l.shared, what).toBe(l.heads.filter((h) => l.tight.includes(h.to)).length); // what is crowded besides is the lines into a tight child
          if (width > 600) expect(l.shared, what).toBe(0);
          sharesOnlyAtTwoToARow(l, what);
          checkShared += l.shared ? 1 : 0;
        }
      }
    }, 120_000);
  it("shares a place in few of that generator's panel layouts: its densest runs, 48 nodes and up at two boxes to a row", () => {
    // of its 160 panel layouts (the four tests above ran first: vitest runs a file's tests in order)
    expect(checkShared).toBeLessThanOrEqual(18);
  });
});
