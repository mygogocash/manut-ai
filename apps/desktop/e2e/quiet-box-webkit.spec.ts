// WebKit is the macOS window's engine: it leaves what the mouse pressed without the focus and tells the page of a removed button in its own way,
// so the quiet message box (item 382d) has to keep the keyboard there as it does in Chromium. quiet-box.spec.ts walks the same in Chromium.
import { existsSync } from "node:fs";
import { expect, test, webkit } from "@playwright/test";
import { openHome, PRACTICE } from "./home-news";
import { keyboardStays, menuLeadsToSettings, noLine, painted } from "./quiet-box";
import { openChat } from "./start";

test.use({ browserName: "webkit", storageState: PRACTICE });
// Only the macOS window is WebKit (Windows' is WebView2, Chromium). CI's macOS job installs WebKit for this spec;
// a local run on a Mac without it (`pnpm exec playwright install webkit`) skips it.
test.skip(
  process.platform !== "darwin" || (!process.env.CI && !existsSync(webkit.executablePath())),
  "WebKit is the macOS webview only; install it with `pnpm exec playwright install webkit` to run this locally",
);

test("in WebKit: nothing stands over the box while all is well, and asking first is no warning", async ({ page }) => {
  await openHome(page);
  await noLine(page);
  expect(await painted(page.getByTestId("box-approval"), "", "--muted")).toEqual({ ground: true, ink: true });
  await openChat(page, "buddy", "Manut");
  await noLine(page);
});

test("in WebKit: the menu beside Send is whole in the smallest window and leads to the setting", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await openHome(page);
  await menuLeadsToSettings(page);
  await openChat(page, "buddy", "Manut");
  await menuLeadsToSettings(page);
});

test("in WebKit: a line that goes from under the keyboard leaves it in the words, and one that comes and goes takes it from nowhere", async ({ page }) => {
  await openHome(page);
  await keyboardStays(page);
});
