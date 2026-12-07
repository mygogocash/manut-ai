// Usage: node dups.mjs <distDir> -> packages that reach the bundle in more than one version, from the sourcemaps' `sources`,
// and modules (by source path) that were emitted into more than one chunk.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const vers = {};
const where = {};
function walk(d) {
  for (const n of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, n.name);
    if (n.isDirectory()) walk(p);
    else if (p.endsWith(".js.map")) {
      const m = JSON.parse(readFileSync(p, "utf8"));
      const content = m.sourcesContent ?? [];
      m.sources.forEach((s, i) => {
        const pm = s.match(/\.pnpm\/((?:@[^+/]+\+)?[^@/]+)@([^/_]+)[^/]*\/node_modules\//);
        if (pm) (vers[pm[1].replace("+", "/")] ??= new Set()).add(pm[2]);
        // Only count a source that contributed code, not an empty stub.
        if ((content[i] ?? "x").length > 0) (where[s] ??= new Set()).add(p.slice(dir.length + 1));
      });
    }
  }
}
walk(dir);
console.log("PACKAGES IN MORE THAN ONE VERSION:");
for (const [k, v] of Object.entries(vers)) if (v.size > 1) console.log(`  ${k}: ${[...v].join(", ")}`);
console.log("MODULES EMITTED IN MORE THAN ONE CHUNK:");
let n = 0;
for (const [k, v] of Object.entries(where)) if (v.size > 1) { n++; if (n <= 15) console.log(`  ${k.replace(/^(\.\.\/)+/, "")} -> ${[...v].join(", ")}`); }
console.log(`  total ${n}`);
console.log("distinct packages:", Object.keys(vers).length);
