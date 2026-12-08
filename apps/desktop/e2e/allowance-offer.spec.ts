// The allowance offer on the Manut page (item 237p; src/pages/UpdatesPage.tsx, src/pages/offers.ts), in Practice: its night routine
// has had five replies approved as written, so the Manut page's Updates offers that routine's night replies. The card grants nothing:
// Allow opens the night-replies confirm in Customize for that routine (item 237j), and only its Turn on grants; Not now closes the
// offer and grants nothing. Practice is the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts):
// the suite's mock bridge has no routines. Screenshots go to MANUT_SHOTS when it is set, to be looked at.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS;

test.use({
  // the routine's hours are the workspace's own: Bangkok's
  timezoneId: "Asia/Bangkok",
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-24T03:00:00Z"));
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

/** The Manut page's Updates, as a person gets there: Manut in the side menu, then Updates in its header. */
async function openUpdates(page: Page): Promise<void> {
  await page.getByTestId("menu-manut").click();
  await page.getByTestId("head-updates").click();
  await expect(page.getByTestId("page-updates")).toBeVisible();
}

/** Whether Practice's night routine has night replies on, read from what Customize shows for it. */
const nightRow = (page: Page) => page.locator('[data-testid="routine"][data-routine="night-replies"]');

test("offers a routine's night replies, and Allow goes through the grant's own confirm", async ({ page }) => {
  await page.goto("/");
  await openUpdates(page);
  const card = page.getByTestId("upd-offer");
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("data-routine", "night-replies");
  await expect(page.getByTestId("upd-offer-ask")).toHaveText(
    "Your last 5 replies from “Answer order-status questions” were approved as written. Answer questions about where a customer's project stands between 21:00 and 08:00 without asking each time?",
  );
  await shot(page, "allowance-offer.png");
  await page.getByTestId("upd-offer-allow").click();
  // Customize, with the routine's night-replies confirm open and nothing turned on yet; the safe answer holds the focus, as when the
  // owner opens the confirm from the routine's own switch.
  await expect(nightRow(page).getByTestId("routine-night-confirm")).toBeVisible();
  await expect(nightRow(page).getByTestId("routine-night-on")).toHaveCount(0);
  await expect(page.getByTestId("routine-night-cancel")).toBeFocused();
  await shot(page, "allowance-offer-confirm.png");
  await page.getByTestId("routine-night-yes").click();
  await expect(nightRow(page).getByTestId("routine-night-on")).toBeVisible();
  // Granted, it is no longer offered.
  await openUpdates(page);
  await expect(page.getByTestId("upd-empty")).toBeVisible();
  await expect(page.getByTestId("upd-offer")).toHaveCount(0);
});

test("Cancel in the confirm turns nothing on, and the offer stays", async ({ page }) => {
  await page.goto("/");
  await openUpdates(page);
  await page.getByTestId("upd-offer-allow").click();
  await expect(nightRow(page).getByTestId("routine-night-confirm")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(nightRow(page).getByTestId("routine-night-confirm")).toHaveCount(0);
  await expect(nightRow(page).getByTestId("routine-night-on")).toHaveCount(0);
  await openUpdates(page);
  await expect(page.getByTestId("upd-offer")).toHaveCount(1);
});

test("Not now closes the offer and grants nothing", async ({ page }) => {
  await page.goto("/");
  await openUpdates(page);
  await page.getByTestId("upd-offer-notnow").click();
  await expect(page.getByTestId("upd-offer")).toHaveCount(0);
  await expect(page.getByTestId("updates")).toBeFocused();
  await openUpdates(page);
  await expect(page.getByTestId("upd-offer")).toHaveCount(0);
});
