import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures";

// A chat link, end to end on every phone (item 331b, docs/decisions/331b-chat-link.md): the hand-off page offers the browser
// after two seconds, the browser asks a signed-out visitor to sign in, and after signing in the visitor is on the same chat.
// A chat the visitor may not see ends on the one card, whose words are the same as for a chat that is not there.
//
// Shots: MANUT_SHOTS=<dir> -> chat-link-{opening,chat,refused}.png, from the first phone project only.

const CHAT = "/open/chat/shop_northlight/cht-mq3k9x2ab-7fd-1a2b3c4d";
const HELPED = "/open/chat/pilot:practice-khao-soi-nimman/cht-mq3k9x2ab-8ce-5e6f7a8b";
const SHOTS = process.env.MANUT_SHOTS;

async function shot(page: import("@playwright/test").Page, name: string, project: string): Promise<void> {
  if (!SHOTS || project !== "iPhone 17 (WebKit)") return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `chat-link-${name}.png`), animations: "disabled" });
}

async function signIn(page: import("@playwright/test").Page): Promise<void> {
  await page.getByLabel("Email").fill("fon@northlight.example");
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill("123456");
}

test("a chat link: opening, the browser after two seconds, sign in, then the chat", async ({ page }, info) => {
  await page.goto(CHAT);
  await expect(page).toHaveTitle("Opening a chat in Manut AI");
  await expect(page.getByRole("heading", { name: "Opening Manut AI…" })).toBeVisible();
  // the browser is offered only after the app has had its two seconds
  await expect(page.getByRole("link", { name: "Use the browser instead" })).toHaveCount(0);
  const browser = page.getByRole("link", { name: "Use the browser instead" });
  await expect(browser).toBeVisible({ timeout: 5_000 });
  await shot(page, "opening", info.project.name);
  await browser.tap();
  await expect(page).toHaveURL(/\/app\/chat\/shop_northlight\/cht-mq3k9x2ab-7fd-1a2b3c4d$/);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Ideas for the Songkran weekend", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/chat\/shop_northlight\/cht-mq3k9x2ab-7fd-1a2b3c4d$/);
  await expect(page.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
  await shot(page, "chat", info.project.name);
  // Back goes to the app's own pages
  await page.getByRole("link", { name: "Back", exact: true }).tap();
  await expect(page).toHaveURL(/\/app\/$/);
});

test("a chat link to a chat the visitor may not see ends on the one card", async ({ page }, info) => {
  await page.goto(HELPED);
  await expect(page).toHaveTitle("Opening a chat in Manut AI");
  await page.getByRole("link", { name: "Use the browser instead" }).tap({ timeout: 5_000 });
  await signIn(page);
  await expect(page.getByText("This chat doesn't exist or you can't see it.")).toBeVisible();
  await expect(page.getByText("Khao Soi")).toHaveCount(0);
  await shot(page, "refused", info.project.name);
});
