// Pictures of the Settings window (item 326), taken only with SETTINGS_SHOTS=<dir>: each page of it in light and dark, the developer
// pages' entry opened, and the shorter list a person gets at a shop they only help at. What the window does is held by
// settings-window.spec.ts and by each page's own spec; this file only looks, so a page that draws wrong is seen by a person opening
// the picture. Without SETTINGS_SHOTS every test here is skipped (a picture that is not kept is not a check).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, openHood } from "./start";

const SHOTS = process.env.SETTINGS_SHOTS;

/** The pages of the owner's window, as the list names them: the test id of an entry and of its page carries the id with a `:` made a `-`. */
const PAGES = ["general", "appearance", "shortcuts", "voice", "bots", "bot-kami", "people", "consent", "updates", "remote", "machines"] as const;

async function openWindow(page: Page, theme: "light" | "dark") {
  await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
  await page.goto("/");
  await chatOpen(page);
  await page.getByTestId("nav-settings").click();
  await expect(page.getByTestId("settings-window")).toBeVisible();
}

/** A picture of the whole screen with the window on it, after the window's and the page's short Rise has ended. */
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS!, { recursive: true });
  await page.mouse.move(2, 2);
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(SHOTS!, `${name}.png`) });
}

for (const theme of ["light", "dark"] as const) {
  test(`every page of the owner's window (${theme})`, async ({ page }) => {
    test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
    test.setTimeout(120_000);
    await openWindow(page, theme);
    for (const id of PAGES) {
      await page.getByTestId(`settings-nav-${id}`).click();
      await expect(page.getByTestId(`settings-page-${id}`)).toBeVisible();
      await shot(page, `${id}-${theme}`);
    }
    // the developer pages wait under one entry; a page of them is drawn in the same window
    await openHood(page);
    await page.getByTestId("settings-nav-terminal").click();
    await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
    await shot(page, `hood-terminal-${theme}`);
  });

  test(`the shorter window of a person who only helps at a shop (${theme})`, async ({ page }) => {
    test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
    await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
    await page.goto("/");
    await chatOpen(page);
    // the shop switch is in the side menu, behind the window: choose the shop the person only helps at, then open Settings
    await page.getByTestId("shop-switch").click();
    await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(1).click();
    await page.getByTestId("nav-settings").click();
    await expect(page.getByTestId("settings-window")).toBeVisible();
    // Permission is the owner's: it is not in this list, greyed or otherwise
    await expect(page.getByTestId("settings-nav-consent")).toHaveCount(0);
    await shot(page, `helper-${theme}`);
    await page.getByTestId("settings-nav-people").click();
    await expect(page.getByTestId("people-only")).toBeVisible();
    await shot(page, `helper-people-${theme}`);
  });
}

test("a narrow app: the list stacks above the page (light and dark)", async ({ page }) => {
  test.skip(!SHOTS, "SETTINGS_SHOTS=<dir> keeps the pictures");
  await page.setViewportSize({ width: 760, height: 800 });
  await openWindow(page, "light");
  await shot(page, "narrow-light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => localStorage.setItem("manut.theme", "dark"));
  await page.reload();
  await chatOpen(page);
  await page.getByTestId("nav-settings").click();
  await expect(page.getByTestId("settings-window")).toBeVisible();
  await shot(page, "narrow-dark");
});
