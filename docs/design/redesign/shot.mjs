// Screenshots one section of a design page, so a helper can look at the drawing it is building.
// Usage: node docs/design/redesign/shot.mjs <page under docs/design/redesign> <section id, or - for the whole page> <out.png> [dark]
import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const [page, id = "-", out = "/tmp/design.png", scheme = "light"] = process.argv.slice(2);
if (!page) {
  console.error("usage: shot.mjs <page> <section id or -> <out.png> [dark]");
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1280, height: 1000 }, colorScheme: scheme === "dark" ? "dark" : "light" });
await tab.goto(pathToFileURL(path.join(here, page)).href);
await tab.waitForTimeout(800);
if (id === "-") {
  await tab.screenshot({ path: out, fullPage: true });
} else {
  const section = await tab.$(`#${id}`);
  if (!section) {
    console.error(`no section #${id} in ${page}`);
    await browser.close();
    process.exit(1);
  }
  await section.screenshot({ path: out });
}
await browser.close();
console.log(out);
