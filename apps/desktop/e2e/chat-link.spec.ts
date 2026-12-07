// A chat link opened from outside the app (item 331b, src/chat/chatLinkOpen.ts), on the mock host: the shell would hand the page
// `manut://chat/<workspace>/<chat>` (src-tauri/src/chat_link.rs); in the browser build `window.__manutOpenChatLink(url)` stands in
// for the OS. Practice is signed in to no workspace, so a well-formed link says plainly that the chat isn't in this app, opens
// nothing and changes no page; a malformed one does nothing at all.
// Shots: MANUT_SHOTS=<dir> -> chat-link-not-here.png
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { startDone } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";
const LINK = "manut://chat/pilot:2b0c6f1e-7d3a-4c55-9e0f-1a2b3c4d5e6f/cht-mq3k9x2ab-7fd-1a2b3c4d";

const openFromOutside = (page: Page, url: string) =>
  page.evaluate((u) => (window as unknown as { __manutOpenChatLink: (url: string) => Promise<boolean> }).__manutOpenChatLink(u), url);

test("a chat link to a workspace this Mac is not signed in to says the chat isn't in this app, and opens nothing", async ({ page }) => {
  await page.goto("/");
  await startDone(page);
  const before = page.url();
  for (const url of ["manut://chat/shop", "manut://chat/shop/cht-mq3k9x2ab-7fd-1a2b3c4d?x=1", "manut://terminal/abcdefgh23"]) {
    expect(await openFromOutside(page, url)).toBe(false);
  }
  await expect(page.getByTestId("toasts").locator(".k-toast")).toHaveCount(0);
  expect(await openFromOutside(page, LINK)).toBe(false);
  const note = page.getByTestId("toasts").locator(".k-toast");
  await expect(note).toHaveCount(1);
  await expect(note).toContainText("This chat isn't in this app.");
  expect(page.url()).toBe(before);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, "chat-link-not-here.png"), animations: "disabled" });
  }
});
