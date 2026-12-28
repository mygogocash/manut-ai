// WebKit is the macOS window's engine: it ends lines by rules of its own around a face in a line of text, and leaves what the mouse pressed
// without the focus. Home's sentence (item 382a) has to read as well there. home-news.spec.ts walks the same in Chromium.
import { existsSync } from "node:fs";
import { expect, test, webkit } from "@playwright/test";
import { ask, badBreaks, eachPartOpens, openHome, PRACTICE, theBoxStays } from "./home-news";

test.use({ browserName: "webkit", storageState: PRACTICE });
// Only the macOS window is WebKit (Windows' is WebView2, Chromium). CI's macOS job installs WebKit for this spec;
// a local run on a Mac without it (`pnpm exec playwright install webkit`) skips it.
test.skip(
  process.platform !== "darwin" || (!process.env.CI && !existsSync(webkit.executablePath())),
  "WebKit is the macOS webview only; install it with `pnpm exec playwright install webkit` to run this locally",
);

test("in WebKit: each part of the sentence opens its own place and gives the keyboard back", async ({ page }) => {
  await openHome(page);
  await eachPartOpens(page);
});

test("in WebKit: no line of it parts a face from its name or starts with a stop, whatever the width and the language", async ({ page }) => {
  await openHome(page);
  await ask(page, "kit");
  await expect(page.getByTestId("news-needs")).toBeVisible();
  expect(await badBreaks(page)).toEqual([]);
});

test("in WebKit: the box keeps its place, its words and the focus while the news changes", async ({ page }) => {
  await openHome(page);
  await theBoxStays(page);
});
