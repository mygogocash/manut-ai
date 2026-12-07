// Usage: node first-render.mjs <url> [runs] -> first paint, first contentful paint, DOMContentLoaded, load, time until the
// root has real content, and the JS/CSS/font bytes the page pulled, over `runs` cold loads (a new browser context each).
import { createRequire } from "node:module";
const require = createRequire(new URL("../../apps/desktop/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const url = process.argv[2];
const runs = Number(process.argv[3] ?? 7);
const browser = await chromium.launch();
const rows = [];
for (let i = 0; i < runs; i++) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await ctx.newPage();
  const bytes = { js: 0, css: 0, font: 0, audio: 0, other: 0, n: 0 };
  page.on("response", async (r) => {
    const t = r.request().resourceType();
    const len = Number((await r.headers())["content-length"] ?? 0) || (await r.body().catch(() => Buffer.alloc(0))).length;
    const k = t === "script" ? "js" : t === "stylesheet" ? "css" : t === "font" ? "font" : t === "media" ? "audio" : "other";
    bytes[k] += len;
    bytes.n++;
  });
  await page.goto(url, { waitUntil: "load" });
  // The first moment #root holds more than a bare shell: at least ten elements.
  const settled = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const t0 = performance.now();
        const check = () => {
          const n = document.querySelectorAll("#root *").length;
          if (n >= 10) resolve(performance.now());
          else if (performance.now() - t0 > 15000) resolve(-1);
          else requestAnimationFrame(check);
        };
        check();
      }),
  );
  const t = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const paint = Object.fromEntries(performance.getEntriesByType("paint").map((p) => [p.name, p.startTime]));
    return { dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, fp: paint["first-paint"], fcp: paint["first-contentful-paint"] };
  });
  rows.push({ ...t, settled, ...bytes });
  await ctx.close();
}
await browser.close();
const med = (k) => rows.map((r) => r[k]).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
console.log(JSON.stringify(rows.map((r) => ({ fcp: Math.round(r.fcp), settled: Math.round(r.settled), load: Math.round(r.load) }))));
for (const k of ["fp", "fcp", "dcl", "load", "settled"]) console.log(`${k}: median ${med(k).toFixed(0)} ms`);
console.log(`bytes (median): js ${(med("js") / 1024).toFixed(0)} KiB, css ${(med("css") / 1024).toFixed(0)} KiB, font ${(med("font") / 1024).toFixed(0)} KiB, other ${(med("other") / 1024).toFixed(0)} KiB, requests ${med("n")}`);
