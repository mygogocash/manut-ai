// Usage: node sme-sum.mjs <sme.json> -> top packages and top files of one chunk.
import { readFileSync } from "node:fs";
const j = JSON.parse(readFileSync(process.argv[2], "utf8"));
const f = j.results[0].files;
const e = Object.entries(f)
  .filter(([k]) => !k.startsWith("["))
  .sort((a, b) => b[1].size - a[1].size);
console.log("total bytes", j.results[0].totalBytes);
const g = {};
for (const [k, v] of e) {
  const m = k.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/);
  const key = m
    ? m[1]
    : k.includes("packages/")
      ? "workspace:" + k.split("packages/")[1].split("/")[0]
      : "app:" + k.replace(/^(\.\.\/)+/, "").split("/").slice(0, 3).join("/");
  g[key] = (g[key] || 0) + v.size;
}
console.log("BY GROUP");
Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 14).forEach(([k, v]) => console.log(`| ${k} | ${(v / 1024).toFixed(1)} |`));
console.log("TOP FILES");
e.slice(0, 14).forEach(([k, v]) => console.log(`| ${k.replace(/^(\.\.\/)+/, "").replace(/.*node_modules\//, "nm/")} | ${(v.size / 1024).toFixed(1)} |`));
