// Pause everyone on Settings > Security (item 359; docs/design/redesign/flows/team.md, "Pause everyone" lists Settings > Security among its
// ways in, and "Security" ends with the team's big switch) in Practice, the one runtime with people, so Security is listed. What a string
// render cannot do is here: Settings closing as the button is pressed, My team opening with its own question and the safe answer holding
// the keyboard, nothing paused until Pause is pressed there, the keyboard coming back to My team's Pause when the question is kept, and
// the row saying so once everyone is paused. Shots: MANUT_SHOTS=<dir> (security-pause-<what>.png).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { leaveSettings, settingsFromMenu } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          // quiet hours would hold notifications back by the hour the suite runs at
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

/** 24 November 2026, 17:30 in Bangkok: a fixed day, so "paused since" is today's time and a run just after local midnight does not make it
 *  yesterday's. No timezone has its midnight at 10:30 UTC. */
const NOW = new Date("2026-11-24T10:30:00Z");

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  // Practice is the app's own runtime, so the page asks for it (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts)
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function shot(page: Page, what: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(1270, 810);
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(SHOTS, `security-pause-${what}.png`), animations: "disabled", caret: "initial" });
}

async function openSecurity(page: Page): Promise<void> {
  await page.goto("/");
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-security").click();
  await expect(page.getByTestId("security")).toBeVisible();
}

test("Pause everyone on Security opens My team with its own question, and pauses nothing until Pause is pressed there (item 359)", async ({ page }) => {
  await openSecurity(page);
  const row = page.getByTestId("security-pause");
  await expect(row).toBeVisible();
  await expect(page.getByTestId("security-pause-words")).toHaveText("One button stops the whole team at the next safe point. Use it when something looks wrong and you want to look first.");
  await expect(page.getByTestId("security-pause-open")).toBeEnabled();
  // the flow's order: the people's devices, then the big switch last
  const order = await page.getByTestId("security").evaluate((el) => [...el.querySelectorAll('[data-testid="security-helper"], [data-testid="security-pause"]')].map((e) => e.getAttribute("data-testid")));
  expect(order.at(-1)).toBe("security-pause");
  await row.scrollIntoViewIfNeeded();
  await shot(page, "row");

  await page.getByTestId("security-pause-open").click();
  // Settings is gone and My team is shown with the question open, and nothing is paused yet: no banner over the page
  await expect(page.getByTestId("settings-window")).toHaveCount(0);
  await expect(page.getByTestId("menu-team")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("pause-dialog")).toBeVisible();
  await expect(page.getByTestId("pause-banner")).toHaveCount(0);
  // the safe answer holds the keyboard, as it does for My team's own Pause
  await expect(page.getByTestId("pause-keep")).toBeFocused();
  await shot(page, "question");

  // keeping the team working closes the question and gives the keyboard to My team's Pause, the button that asks
  await page.getByTestId("pause-keep").click();
  await expect(page.getByTestId("pause-dialog")).toHaveCount(0);
  await expect(page.getByTestId("pause-open")).toBeFocused();
  await expect(page.getByTestId("pause-banner")).toHaveCount(0);

  // and nothing opens it again on its own, however long the page is left open
  await page.waitForTimeout(400);
  await expect(page.getByTestId("pause-dialog")).toHaveCount(0);

  // Security still offers the pause, since nothing was paused
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("acct-settings").click();
  await page.getByTestId("settings-nav-security").click();
  await expect(page.getByTestId("security-pause-open")).toBeVisible();

  // pressed again, and this time answered: only Pause on My team's own question pauses the team
  await page.getByTestId("security-pause-open").click();
  await expect(page.getByTestId("pause-dialog")).toBeVisible();
  await page.getByTestId("pause-confirm").click();
  await expect(page.getByTestId("pause-banner")).toBeVisible();

  // Security says so in the banner's words, offers nothing more to press, and Resume stays the banner's and My team's
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("acct-settings").click();
  await page.getByTestId("settings-nav-security").click();
  await expect(page.getByTestId("security-pause-words")).toHaveText(/^Everyone is paused since \d{2}:\d{2}\. Nothing is drafted, sent, posted or paid\.$/);
  await expect(page.getByTestId("security-pause-open")).toHaveCount(0);
  await page.getByTestId("security-pause").scrollIntoViewIfNeeded();
  await shot(page, "paused");
  await leaveSettings(page);
});

test("the keyboard alone presses it, and Esc on the question keeps the team working and gives the keyboard back to My team's Pause (item 359)", async ({ page }) => {
  await openSecurity(page);
  await page.getByTestId("security-pause-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("pause-dialog")).toBeVisible();
  await expect(page.getByTestId("pause-keep")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pause-dialog")).toHaveCount(0);
  await expect(page.getByTestId("pause-open")).toBeFocused();
  await expect(page.getByTestId("pause-banner")).toHaveCount(0);
});

test("My team's own Pause is the same question, so there is one way to pause whoever asks (item 359)", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("menu-team").click();
  await page.getByTestId("pause-open").click();
  const own = await page.getByTestId("pause-dialog").innerText();
  await page.getByTestId("pause-keep").click();
  await expect(page.getByTestId("pause-dialog")).toHaveCount(0);
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-security").click();
  await page.getByTestId("security-pause-open").click();
  await expect(page.getByTestId("pause-dialog")).toBeVisible();
  expect(await page.getByTestId("pause-dialog").innerText()).toBe(own);
});
