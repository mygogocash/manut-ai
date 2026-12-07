import { createRequire } from "node:module";
const require = createRequire(new URL("../../apps/desktop/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const b = await chromium.launch(); const p = await b.newPage();
const seen = [];
p.on("response", async (r) => { const u = new URL(r.url()).pathname; if (/\.(js|css)$/.test(u)) seen.push([u, (await r.body()).length]); });
await p.goto(process.argv[2], { waitUntil: "networkidle" });
seen.sort((a, c) => c[1] - a[1]); let t = 0; for (const [u, n] of seen) { t += n; console.log(`| ${u.replace("/assets/", "")} | ${(n / 1024).toFixed(1)} |`); }
console.log("total", (t / 1024).toFixed(0), "KiB in", seen.length);
await b.close();
