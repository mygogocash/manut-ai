// WebKit is the macOS window's engine, and leaves what the mouse pressed without the focus: who gets the words on Home (item 382b) has to be picked
// there as it is in Chromium, with the cursor back in the words. home-who.spec.ts walks the same in Chromium.
import { existsSync } from "node:fs";
import { expect, test, webkit } from "@playwright/test";
import { openHome, PRACTICE } from "./home-news";
import { chip, menu, notTaken, outOfPlace, whoByMouse, wordsThenWho } from "./home-who";

test.use({ browserName: "webkit", storageState: PRACTICE });
// Only the macOS window is WebKit (Windows' is WebView2, Chromium). CI's macOS job installs WebKit for this spec;
// a local run on a Mac without it (`pnpm exec playwright install webkit`) skips it.
test.skip(
  process.platform !== "darwin" || (!process.env.CI && !existsSync(webkit.executablePath())),
  "WebKit is the macOS webview only; install it with `pnpm exec playwright install webkit` to run this locally",
);

test("in WebKit: words typed first go to the one picked after, from the keyboard alone", async ({ page }) => {
  await openHome(page);
  await wordsThenWho(page);
});

test("in WebKit: and with the mouse", async ({ page }) => {
  await openHome(page);
  await whoByMouse(page);
});

test("in WebKit: words that were not taken are said to be so on Home, and are found where Open leads", async ({ page }) => {
  await openHome(page);
  await notTaken(page);
});

test("in WebKit: nothing of the bar stands over anything else in the smallest window, and the menu stays in it", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await openHome(page);
  expect(await outOfPlace(page)).toEqual([]);
  await chip(page).click();
  await expect(menu(page)).toBeVisible();
  await menu(page).evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
  expect(await outOfPlace(page)).toEqual([]);
});
