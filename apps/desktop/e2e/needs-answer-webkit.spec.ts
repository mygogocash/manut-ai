// WebKit is the macOS webview's engine, and it leaves a button the mouse pressed without the focus. Answering on Needs you (item 380d) has to
// hand the focus on, and to answer one ask a press, there too. needs-answer.spec.ts walks the same in Chromium.
import { existsSync } from "node:fs";
import { test, webkit } from "@playwright/test";
import { aPressAnswersOneAsk, theFocusGoesOn } from "./needs-answer";
import { resetMock } from "./resetMock";

test.use({ browserName: "webkit" });
// Only the macOS window is WebKit (Windows' is WebView2, Chromium). CI's macOS job installs WebKit for this spec;
// a local run on a Mac without it (`pnpm exec playwright install webkit`) skips it.
test.skip(
  process.platform !== "darwin" || (!process.env.CI && !existsSync(webkit.executablePath())),
  "WebKit is the macOS webview only; install it with `pnpm exec playwright install webkit` to run this locally",
);

test.beforeEach(resetMock);
test.afterAll(resetMock);

test("in WebKit: a press answers one ask, and the card that comes up under the pointer waits for a press of its own", async ({ page }) => {
  await aPressAnswersOneAsk(page);
});

test("in WebKit: the focus goes on to the next card as each ask is answered with the mouse, and from the last to its own line", async ({ page }) => {
  await theFocusGoesOn(page);
});
