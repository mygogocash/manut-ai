// Usage: node pw-top.mjs <dir> <prefixToStrip> -> slowest spec files (sum of attempts) and slowest single tests from Playwright JSON reports.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const files = {}, tests = [];
// Read directory entry kinds directly from readdirSync instead of statSync + readFileSync to avoid a TOCTOU race.
function walk(d) {
  for (const entry of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (entry.isFile() && p.endsWith(".json") && !p.endsWith("timings.json")) {
      walkSuite(JSON.parse(readFileSync(p, "utf8")).suites, p);
    }
  }
}
function walkSuite(suites, src) {
  for (const s of suites ?? []) {
    for (const spec of s.specs ?? []) for (const t of spec.tests ?? []) {
      const d = (t.results ?? []).reduce((a, r) => a + r.duration, 0);
      const f = spec.file; files[f] = (files[f] ?? 0) + d; tests.push([d / 1000, `${f} :: ${spec.title}`, t.results.length]);
    }
    walkSuite(s.suites, src);
  }
}
walk(process.argv[2]);
const e = Object.entries(files).sort((a, b) => b[1] - a[1]);
console.log("spec files:", e.length, "sum s:", (e.reduce((a, b) => a + b[1], 0) / 1000).toFixed(0), "tests:", tests.length);
console.log("SLOWEST FILES"); e.slice(0, 20).forEach(([k, v], i) => console.log(`| ${i + 1} | ${k} | ${(v / 1000).toFixed(1)} |`));
console.log("SLOWEST TESTS"); tests.sort((a, b) => b[0] - a[0]).slice(0, 8).forEach(([d, n, r]) => console.log(`| ${d.toFixed(1)} | ${n} | x${r} |`));
