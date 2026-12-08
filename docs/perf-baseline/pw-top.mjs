// Usage: node pw-top.mjs <dir> <prefixToStrip> -> slowest spec files (sum of attempts) and slowest single tests from Playwright JSON reports.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const files = {}, tests = [];
// Opens each report with O_NOFOLLOW and checks fstatSync(fd).isFile() before reading from the open descriptor so a path
// swap cannot redirect a read through a symlink. Directory traversal still reads local trusted report trees where an
// entry can change between readdirSync and openSync; symlinks are refused explicitly instead of silently omitted.
function readReportJson(p) {
  const fd = openSync(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`Expected regular file in Playwright report directory: ${p}`);
    return JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}
function walk(d) {
  for (const entry of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Refusing symlink in Playwright report directory: ${p}`);
    if (entry.isDirectory()) walk(p);
    else if (entry.isFile() && p.endsWith(".json") && !p.endsWith("timings.json")) {
      walkSuite(readReportJson(p).suites, p);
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
