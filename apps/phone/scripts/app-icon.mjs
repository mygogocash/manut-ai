// Draws the iPhone and iPad app's icons: the brand mark filling the square, with no see-through pixel and no alpha
// channel at all, since iOS cuts its own shape from the icon and App Store Connect refuses an icon that has one. The
// drawing is the web app's (apps/web/scripts/app-icons.mjs, the maskable and Apple touch icons), so the phone's icon is
// the mark people already have on their Home Screen.
//
// It writes two things:
// - `src-tauri/app-icon.png`, the 1024 by 1024 source. `pnpm tauri icon src-tauri/app-icon.png` makes the sizes
//   tauri.conf.json's `bundle.icon` names from it (run that first: it also rewrites the Xcode icon set).
// - every image the Xcode project's icon set names (gen/apple/Assets.xcassets/AppIcon.appiconset/Contents.json), drawn
//   again at its own pixel size. `tauri icon` writes that set with an alpha channel, which the App Store refuses for the
//   large icon, so this runs after it and replaces each file with an opaque one.
//
// Rendered by the Chromium Playwright installs for apps/desktop's tests, as the web app's icons are: nothing new is
// installed. Run: `node apps/phone/scripts/app-icon.mjs`.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../desktop/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const SOURCE = new URL("../src-tauri/app-icon.png", import.meta.url);
const ICON_SET = new URL("../src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/", import.meta.url);
// The mark's colours and paths, as apps/web/scripts/app-icons.mjs draws them at 512.
const GROUND = "#E3E1DB";
const INK = "#1F2022";
const PERSON = "M186 168 C180 196 176 208 170 226 C162 244 146 256 138 270 C134 278 142 284 160 286 C164 292 158 298 158 304 " +
  "C158 310 168 310 168 314 C168 320 158 322 160 330 C162 338 170 338 170 346 C172 366 178 386 204 392 C222 396 240 392 252 " +
  "388 C258 410 256 430 246 444 C216 456 150 468 122 512 L512 512 L512 372 C470 366 428 356 404 330 C438 334 462 306 446 280 " +
  "C478 268 482 222 452 208 C476 184 462 140 428 138 C432 104 392 76 362 92 C342 64 296 62 280 86 C252 70 212 84 208 116 " +
  "C188 124 180 148 186 168 Z";
const EAR = "M288 236 C314 224 336 248 326 274 C318 296 288 298 282 278 C278 264 292 254 302 262";
const TICK = "M192 232 L206 246 L232 216";

/** The mark as an SVG `size` pixels square, drawn on its ground so every pixel is opaque. */
function markSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">` +
    `<rect width="512" height="512" fill="${GROUND}"/><path fill="${INK}" d="${PERSON}"/>` +
    `<path fill="none" stroke="${GROUND}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round" d="${EAR}"/>` +
    `<path fill="none" stroke="${GROUND}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round" d="${TICK}"/></svg>`;
}

/** Each image the Xcode icon set names, with its size in pixels: points times scale ("83.5x83.5" at "2x" is 167). */
function iconSetImages() {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(new URL("Contents.json", ICON_SET), "utf8"));
  } catch {
    // Before `tauri ios init` there is no Xcode project, so only the source is drawn.
    return [];
  }
  return manifest.images
    .filter((image) => image.filename)
    .map((image) => ({
      file: new URL(image.filename, ICON_SET),
      pixels: Math.round(Number.parseFloat(image.size) * Number.parseFloat(image.scale)),
    }));
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1024, height: 1024 } });
  for (const { file, pixels } of [{ file: SOURCE, pixels: 1024 }, ...iconSetImages()]) {
    await page.setViewportSize({ width: pixels, height: pixels });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:${GROUND}">${markSvg(pixels)}</body></html>`);
    // Opaque: the ground colour is behind every pixel, and Chromium writes such a screenshot without an alpha channel.
    await page.screenshot({ path: file.pathname, omitBackground: false, clip: { x: 0, y: 0, width: pixels, height: pixels } });
    console.log(`${pixels}px`, file.pathname);
  }
} finally {
  await browser.close();
}
