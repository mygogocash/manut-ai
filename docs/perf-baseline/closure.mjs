// Usage: node closure.mjs <distDir> <entryHtml> -> static-import closure of the page's first load (raw and gzip), and dynamic chunks.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, dirname, basename } from "node:path";

const dir = process.argv[2];
const html = readFileSync(join(dir, process.argv[3]), "utf8");
const start = [...html.matchAll(/(?:src|href)="\/?([^"]+\.js)"/g)].map((m) => m[1].replace(/^\//, ""));
const seen = new Set();
function visit(rel) {
  if (seen.has(rel)) return;
  seen.add(rel);
  const src = readFileSync(join(dir, rel), "utf8");
  // Static imports and re-exports only; `import("...")` is lazy and is left out.
  for (const m of src.matchAll(/(?:^|[;}\n])\s*(?:import|export)\s*(?:[^"'()]*?from\s*)?["']\.\/([^"']+\.js)["']/g)) {
    visit(join(dirname(rel), m[1]));
  }
}
start.forEach(visit);
let raw = 0, gz = 0;
console.log("first-load closure:");
for (const f of seen) {
  const b = readFileSync(join(dir, f));
  raw += b.length;
  gz += gzipSync(b).length;
  console.log(`| ${f} | ${(b.length / 1024).toFixed(1)} | ${(gzipSync(b).length / 1024).toFixed(1)} |`);
}
console.log(`TOTAL first load JS: raw ${(raw / 1024).toFixed(1)} KiB, gzip ${(gz / 1024).toFixed(1)} KiB, ${seen.size} files`);
