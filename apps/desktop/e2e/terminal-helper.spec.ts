// The terminal helper's health on screen (item 153i; docs/terminal-daemon.md, rules S9 and S12). The page reads a status and
// takes one press, here through the page's stand-in for the shell (`manut.mock.helper` in local storage), which answers as the
// shell does and records each press. With the helper's switch off nothing of it shows; with it degraded and keeping terminals,
// a card on Settings > Terminal and on the Code page names the count on one button, and nothing ends until that press.
// HELPER_SHOTS=<dir> keeps a picture of each state to look at.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openCode, openSettings } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const DIR = process.env.HELPER_SHOTS || "";
async function shot(page: Page, name: string) {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(DIR, `${name}.png`) });
}

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          // the helper's card is drawn in the developer's view only (item 251e), and this spec's Code page is that one
          { name: "manut.code.view", value: "developer" },
        ],
      },
    ],
  },
});

const DEGRADED = { enabled: true, state: "running", version: "0.1.1", sessions: 3, health: "degraded" };

/** The helper as the stand-in reports it; null is a helper that is off. */
async function helper(page: Page, status: Record<string, unknown> | null) {
  await page.addInitScript((value) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    if (value) localStorage.setItem("manut.mock.helper", JSON.stringify(value));
  }, status);
}
const presses = (page: Page) => page.evaluate(() => (window as unknown as { __manutHelperCalls?: number[] }).__manutHelperCalls ?? []);
const mock = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("manut.mock.helper") ?? "null") as { sessions: number; state: string; health: string } | null);

test("with the helper's switch off nothing of it shows, and the consent reads as it always did", async ({ page }) => {
  await helper(page, null);
  await page.goto("/");
  await openSettings(page, "terminal");
  await expect(page.getByTestId("term-settings")).toBeVisible();
  await expect(page.getByTestId("helper-degraded")).toHaveCount(0);
  await openCode(page);
  await expect(page.getByTestId("helper-degraded")).toHaveCount(0);
  await openSettings(page, "remote");
  await expect(page.getByTestId("machine-helper")).toHaveCount(0);
  await page.getByTestId("machine-switch").click();
  const sheet = page.getByTestId("machine-consent");
  await expect(sheet).toBeVisible();
  await expect(sheet).not.toContainText("Terminals and agents keep running while Manut AI restarts or updates.");
  expect(await presses(page)).toEqual([]);
});

test("a degraded helper's card names the count, ends nothing until pressed, and then ends exactly those", async ({ page }) => {
  await helper(page, DEGRADED);
  await page.goto("/");
  await openSettings(page, "terminal");
  const card = page.getByTestId("helper-degraded");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Terminals started before cannot reach Apple's certificate service");
  await expect(card).toContainText("Nothing is ended unless you press Restart.");
  await expect(page.getByTestId("helper-restart")).toHaveText("Restart these 3 terminals");
  await shot(page, "settings-terminal-card");
  // Shown is not pressed: the helper still keeps all three, and nothing was asked of it.
  expect(await presses(page)).toEqual([]);
  expect((await mock(page))?.sessions).toBe(3);
  await page.getByTestId("helper-restart").click();
  await expect(page.getByTestId("helper-note")).toContainText("Ended 3. New terminals start in a fresh helper.");
  await expect(page.getByTestId("helper-restart")).toHaveCount(0);
  expect(await presses(page)).toEqual([3]);
  expect(await mock(page)).toMatchObject({ state: "not_running", sessions: 0 });
});

test("a card that named another number than the helper keeps ends nothing and is drawn again with the new number", async ({ page }) => {
  await helper(page, DEGRADED);
  await page.goto("/");
  await openSettings(page, "terminal");
  await expect(page.getByTestId("helper-restart")).toHaveText("Restart these 3 terminals");
  // A fourth terminal starts in the helper after the card was drawn.
  await page.evaluate(() => localStorage.setItem("manut.mock.helper", JSON.stringify({ enabled: true, state: "running", version: "0.1.1", sessions: 4, health: "degraded" })));
  await page.getByTestId("helper-restart").click();
  await expect(page.getByTestId("helper-note")).toContainText("The number changed to 4, so nothing was ended.");
  await expect(page.getByTestId("helper-restart")).toHaveText("Restart these 4 terminals");
  await shot(page, "settings-terminal-card-changed");
  expect(await presses(page)).toEqual([3]);
  expect((await mock(page))?.sessions).toBe(4);
  await page.getByTestId("helper-restart").click();
  await expect(page.getByTestId("helper-note")).toContainText("Ended 4.");
  expect(await presses(page)).toEqual([3, 4]);
});

test("the Code page carries the same card, and a healthy or empty helper carries none", async ({ page }) => {
  await helper(page, DEGRADED);
  await page.goto("/");
  await openCode(page);
  await expect(page.getByTestId("helper-degraded")).toBeVisible();
  await expect(page.getByTestId("helper-restart")).toHaveText("Restart these 3 terminals");
  await shot(page, "code-card");
  expect(await presses(page)).toEqual([]);
  for (const change of [{ health: "healthy" }, { sessions: 0 }]) {
    await page.evaluate((c) => localStorage.setItem("manut.mock.helper", JSON.stringify({ enabled: true, state: "running", version: "0.1.1", sessions: 3, health: "degraded", ...c })), change);
    // The page reads the status again when its window is looked at again.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByTestId("helper-degraded")).toHaveCount(0);
  }
});

test("the machine section says what a running helper keeps, and the consent gains its one line", async ({ page }) => {
  await helper(page, { ...DEGRADED, health: "healthy" });
  await page.goto("/");
  await openSettings(page, "remote");
  await expect(page.getByTestId("machine-helper")).toContainText("Running. Terminals it keeps: 3.");
  await page.getByTestId("machine-switch").click();
  const sheet = page.getByTestId("machine-consent");
  await expect(sheet).toContainText("Terminals and agents keep running while Manut AI restarts or updates.");
  await shot(page, "machine-consent");
  await page.getByTestId("machine-consent-no").click();
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("manut.mock.machine"))).toBeNull();
});
