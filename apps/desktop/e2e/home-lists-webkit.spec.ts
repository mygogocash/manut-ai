// WebKit is the macOS window's engine. It does not give a button the focus when the mouse presses it, and it says less of a focus that goes with
// the element that had it, so what Home's lists (item 382c) do with the keyboard has to hold there too. home-lists.spec.ts walks the same in
// Chromium.
import { existsSync } from "node:fs";
import { test, webkit } from "@playwright/test";
import { aYesIsGivenOnTheCard, theKeyboardGoesOn, watchOpensTheWork } from "./home-lists";
import { PRACTICE } from "./home-news";
import { resetMock } from "./resetMock";

test.use({ browserName: "webkit" });
// Only the macOS window is WebKit (Windows' is WebView2, Chromium). CI's macOS job installs WebKit for this spec;
// a local run on a Mac without it (`pnpm exec playwright install webkit`) skips it.
test.skip(
  process.platform !== "darwin" || (!process.env.CI && !existsSync(webkit.executablePath())),
  "WebKit is the macOS webview only; install it with `pnpm exec playwright install webkit` to run this locally",
);

test.describe("over the person's own connection", () => {
  test.beforeEach(resetMock);
  test.afterAll(resetMock);

  test("in WebKit: a long reply that waits is read on its card before the yes, and nothing on Home answers it", async ({ page }) => {
    await aYesIsGivenOnTheCard(page);
  });
});

test.describe("in Practice", () => {
  test.use({ storageState: PRACTICE });

  test("in WebKit: Watch opens the job beside Home, or the chat the turn runs in, and the keyboard comes back to the row", async ({ page }) => {
    await watchOpensTheWork(page);
  });

  test("in WebKit: the keyboard goes on to the next row when its own is over, and to the sentence after the last", async ({ page }) => {
    await theKeyboardGoesOn(page);
  });
});
