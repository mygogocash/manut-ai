// The line where a request in a chat was given to a member of the team (item 383c3a), in Practice. What is walked, and why it needs a browser,
// is in given-line.ts; given-line-webkit.spec.ts walks it in the macOS window's engine.
import { expect, test } from "@playwright/test";
import { badLines, memberAndBack, openGiven, stopFromAfar, watchAndBack } from "./given-line";
import { PRACTICE } from "./home-news";

test.use({ storageState: PRACTICE });

test("Watch opens the job beside the chat, and closing it gives the keyboard back to Watch", async ({ page }) => {
  await openGiven(page);
  await watchAndBack(page);
});

test("the name opens the member's page, and the way back from it comes to the line in this chat", async ({ page }) => {
  await memberAndBack(page, await openGiven(page));
});

test("a Stop pressed with no connection is sent once it is back, though the person has left the chat", async ({ page }) => {
  await stopFromAfar(page, await openGiven(page));
});

test("no width and no language parts a face from its name, or lays one part of the line over another", async ({ page }) => {
  await openGiven(page);
  expect(await badLines(page)).toEqual([]);
});
