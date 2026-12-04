// Settings as one window (item 326): a centred dialog over the app, with the place it was opened from still drawn behind it, that
// takes the keyboard, closes on Esc, on its ✕ and on a press outside it, and gives the keyboard back to the person's name.
// SETTINGS_SHOTS=<dir> keeps a picture of each page of the window, in light and dark, and of a helper's shorter one.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen } from "./start";

const SHOTS = process.env.SETTINGS_SHOTS;

async function open(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // the window and its page arrive with a short Rise: a picture taken before it ends shows them half drawn
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

test("opens over the chat, which stays drawn behind it, and closes on Esc with the keyboard on the person's name", async ({ page }) => {
  await open(page);
  await page.getByTestId("nav-settings").click();
  const win = page.getByTestId("settings-window");
  await expect(win).toBeVisible();
  await expect(win).toHaveAttribute("role", "dialog");
  await expect(win).toHaveAttribute("aria-modal", "true");
  // the chat is not replaced: its header and its messages are still there, behind the veil
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Kami");
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
  // the keyboard is inside the window, on the page that is open
  const tab = page.getByRole("tab", { selected: true });
  await expect(tab).toBeFocused();
  await shot(page, "window-chat-behind");
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(page.getByTestId("nav-settings")).toBeFocused();
});
