// Usage: node sizes.mjs <distDir> [topN]  -> markdown table of emitted files, raw and gzip, JS/CSS first by size.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, extname } from "node:path";

const dir = process.argv[2];
const top = Number(process.argv[3] ?? 25);
const files = [];
function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (!p.endsWith(".map")) files.push(p);
  }
}
walk(dir);
const rows = files.map((p) => {
  const b = readFileSync(p);
  const ext = extname(p);
  const gz = [".js", ".css", ".html", ".svg", ".json"].includes(ext) ? gzipSync(b).length : null;
  return { p: p.slice(dir.length + 1), ext, raw: b.length, gz };
});
const kb = (n) => (n / 1024).toFixed(1);
const sum = (ext) => rows.filter((r) => r.ext === ext).reduce((a, r) => [a[0] + r.raw, a[1] + (r.gz ?? 0)], [0, 0]);
for (const e of [".js", ".css", ".woff2", ".woff", ".ttf", ".otf", ".png", ".svg", ".wav", ".m4a", ".mp3", ".json"]) {
  const matched = rows.filter((r) => r.ext === e);
  if (matched.length) {
    const gzipPart = matched.some((r) => r.gz !== null) ? `, gzip ${kb(sum(e)[1])} KiB` : "";
    console.log(`TOTAL ${e}: ${matched.length} files, raw ${kb(sum(e)[0])} KiB${gzipPart}`);
  }
}
console.log(`TOTAL all: ${rows.length} files, raw ${kb(rows.reduce((a, r) => a + r.raw, 0))} KiB`);
const js = rows.filter((r) => r.ext === ".js" || r.ext === ".css").sort((a, b) => b.raw - a.raw);
console.log("\n| file | raw KiB | gzip KiB |\n|---|---:|---:|");
for (const r of js.slice(0, top)) console.log(`| ${r.p} | ${kb(r.raw)} | ${kb(r.gz)} |`);
console.log("\nNon-JS/CSS, largest 12:");
for (const r of rows.filter((r) => r.ext !== ".js" && r.ext !== ".css").sort((a, b) => b.raw - a.raw).slice(0, 12))
  console.log(`| ${r.p} | ${kb(r.raw)} |`);
