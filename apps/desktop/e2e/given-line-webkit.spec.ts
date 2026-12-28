// WebKit is the macOS window's engine: it ends lines by rules of its own around a face in a line of text, and a control hidden by CSS gives up
// the keyboard at another moment. The line where a request was given to a member of the team (item 383c3a) has to work as well there.
// given-line.spec.ts walks the same in Chromium.
import { existsSync } from "node:fs";
import { expect, test, webkit } from "@playwright/test";
import { badLines, memberAndBack, openGiven, watchAndBack } from "./given-line";
import { PRACTICE } from "./home-news";

test.use({ browserName: "webkit", storageState: PRACTICE });
// Only the macOS window is WebKit (Windows' is WebView2, Chromium). CI's macOS job installs WebKit for this spec;
// a local run on a Mac without it (`pnpm exec playwright install webkit`) skips it.
test.skip(
  process.platform !== "darwin" || (!process.env.CI && !existsSync(webkit.executablePath())),
  "WebKit is the macOS webview only; install it with `pnpm exec playwright install webkit` to run this locally",
);

test("in WebKit: Watch opens the job beside the chat, and closing it gives the keyboard back to Watch", async ({ page }) => {
  await openGiven(page);
  await watchAndBack(page);
});

test("in WebKit: the name opens the member's page, and the way back from it comes to the line in this chat", async ({ page }) => {
  await memberAndBack(page, await openGiven(page));
});

test("in WebKit: no width and no language parts a face from its name, or lays one part of the line over another", async ({ page }) => {
  await openGiven(page);
  expect(await badLines(page)).toEqual([]);
});
