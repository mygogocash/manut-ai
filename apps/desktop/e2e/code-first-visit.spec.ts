// Item 167j: the first Code visit stays on that page, and Skip all is kept on this Mac across a reload.
// Item 251a: its fourth card asks what the person wants to see of Kit's work, and the same choice is the row "Show the code" in Settings.
// Other specs start as returning people (playwright.config.ts); only this spec clears the Code visit's record.
// MANUT_SHOTS=<folder> also takes the pictures of the fourth card and of Settings' Code page, dark and light.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openCode, openSettings, settingsFromMenu } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

/** A first visit: the visit's record and the view's are removed once, before the page reads either, as a person new to Code has none. */
async function newToCode(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    for (const key of ["manut.code.visit", "manut.code.view", "manut.sessions.recent", "manut.kit.projects", "manut.code.preferences"]) localStorage.removeItem(key);
  });
  await page.reload();
}

test("the project card comes first; Skip all ends the visit for good, also after reload", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "project");
  await expect(visit.getByRole("heading", { name: "A project", exact: true })).toBeVisible();
  await expect(visit.getByTestId("code-visit-folder")).toBeVisible();
  await expect(visit.getByTestId("code-visit-new")).toBeVisible();
  await expect(visit).toContainText("You can change this later in Settings");
  await expect(page.getByTestId("next-step")).toHaveCount(0);

  await visit.getByTestId("code-visit-skip-all").click();
  await expect(visit).toHaveCount(0);
  await expect(page.getByTestId("next-step")).toBeVisible();
  expect(await stored(page, "manut.code.visit")).toBe("done");
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("code-first-visit")).toHaveCount(0);
  await expect(page.getByTestId("next-step")).toBeVisible();

  // Settings keeps the first three as cards and the fourth as its row, never as a card too
  await openSettings(page, "code");
  for (const step of ["project", "agent", "dial"]) await expect(page.getByTestId(`code-choice-${step}`)).toBeVisible();
  await expect(page.getByTestId("code-choice-view")).toHaveCount(0);
  await expect(page.getByTestId("code-view-row")).toBeVisible();
  await expect(page.getByTestId("code-view-row")).toContainText("Show the code");
});

test("Skip advances through agent, dial and view in place, without starting a coding session", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await visit.getByTestId("code-visit-skip").click();
  await expect(visit).toHaveAttribute("data-step", "agent");
  await expect(visit.getByRole("heading", { name: "The agent", exact: true })).toBeFocused();
  await expect(visit.getByTestId("code-visit-agent-pi")).toHaveCount(0);
  await expect(visit.getByTestId("code-visit-agent-omo")).toHaveCount(0);
  await visit.getByTestId("code-visit-skip").click();
  await expect(visit).toHaveAttribute("data-step", "dial");
  await expect(visit.getByTestId("code-visit-level-asks_every_time")).toHaveAttribute("aria-pressed", "true");
  await expect(visit).toContainText("Going live always asks, at every level.");
  // the dial is no longer the last card: its Next goes on to the fourth, and only that one says Done
  await expect(visit.getByTestId("code-visit-next")).toHaveText("Next");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveAttribute("data-step", "view");
  await expect(visit.getByTestId("code-visit-next")).toHaveText("Done");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as { __manutSessionCalls?: { op: string }[] }).__manutSessionCalls ?? []);
  expect(calls.filter((c) => ["chat.start", "start", "project.new"].includes(c.op))).toEqual([]);
});

test("the fourth card asks what to see of Kit's work: the owner's view is pressed for a new person, and a press is kept and shown in Settings", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  // the first card has already decided the view, before anything is chosen on it or the cards after it
  expect(await stored(page, "manut.code.view")).toBe("owner");
  await visit.getByTestId("code-visit-skip").click();
  await visit.getByTestId("code-visit-skip").click();
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveAttribute("data-step", "view");
  await expect(visit.getByRole("heading", { name: "What do you want to see of Kit's work?", exact: true })).toBeFocused();
  await expect(visit).toContainText("Kit asks before anything public, costly or irreversible, whichever you choose.");
  await expect(visit).toContainText("You can change this later in Settings");
  await expect(visit.getByTestId("code-visit-view-owner")).toHaveText("Kit's note and its one button");
  await expect(visit.getByTestId("code-visit-view-owner")).toHaveAttribute("aria-pressed", "true");
  await expect(visit.getByTestId("code-visit-view-developer")).toHaveText("The code too");
  await expect(visit.getByTestId("code-visit-view-developer")).toHaveAttribute("aria-pressed", "false");

  await visit.getByTestId("code-visit-view-developer").click();
  await expect(visit.getByTestId("code-visit-view-developer")).toHaveAttribute("aria-pressed", "true");
  await expect(visit.getByTestId("code-visit-view-owner")).toHaveAttribute("aria-pressed", "false");
  expect(await stored(page, "manut.code.view")).toBe("developer");
  // a press is a choice and not an advance: the card is still there until Done
  await expect(visit).toHaveAttribute("data-step", "view");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveCount(0);

  // the same choice, drawn as a switch in Settings, after a reload
  await page.reload();
  await openSettings(page, "code");
  const show = page.getByTestId("code-view-toggle");
  await expect(show).toHaveAttribute("aria-checked", "true");
  await show.click();
  await expect(show).toHaveAttribute("aria-checked", "false");
  expect(await stored(page, "manut.code.view")).toBe("owner");
  await page.reload();
  await openSettings(page, "code");
  await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "false");
});

test("a visit left at the dial resumes there and goes on to the fourth card", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("manut.code.visit", "dial"));
  await page.reload();
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "dial");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveAttribute("data-step", "view");
  // left at the fourth card, it resumes there
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("code-first-visit")).toHaveAttribute("data-step", "view");
});

test("Skip all from the fourth card ends the visit and leaves the view as it was decided", async ({ page }) => {
  await newToCode(page);
  await page.evaluate(() => localStorage.setItem("manut.code.visit", "view"));
  await page.reload();
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "view");
  await visit.getByTestId("code-visit-skip-all").click();
  await expect(visit).toHaveCount(0);
  expect(await stored(page, "manut.code.visit")).toBe("done");
  expect(await stored(page, "manut.code.view")).toBe("owner");
});

test("the view is decided once: an owner stays one when a session shows up after the first read, and a person who used Code before starts as a developer", async ({ page }) => {
  await newToCode(page);
  await openSettings(page, "code");
  await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "false");
  expect(await stored(page, "manut.code.view")).toBe("owner");
  // a session in the recents, as one started after that read would leave there
  await page.evaluate(() => localStorage.setItem("manut.sessions.recent", JSON.stringify([{ agent: "claude", cwd: "/work/shop", at: Date.now() }])));
  await page.reload();
  await openSettings(page, "code");
  await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "false");

  // the same session on a Mac that has no choice yet: the person used Code before, so nothing changes under them
  await page.evaluate(() => localStorage.removeItem("manut.code.view"));
  await page.reload();
  await openSettings(page, "code");
  await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "true");
  expect(await stored(page, "manut.code.view")).toBe("developer");
});

test("Settings' search finds the row by its words, shows it with them marked, and the switch there changes the view", async ({ page }) => {
  await newToCode(page);
  await settingsFromMenu(page);
  await expect(page.getByTestId("settings-view")).toBeVisible();
  await page.getByTestId("settings-search").fill("show the code");
  // the Code page is listed with its one result; another page may hold these words too, so it is opened by hand
  await expect(page.getByTestId("settings-nav-code").locator(".st-count")).toHaveText("1");
  await page.getByTestId("settings-nav-code").click();
  await expect(page.getByTestId("settings-page-code")).toBeVisible();
  const row = page.locator(".st-body [data-find-row]:visible");
  await expect(row).toHaveCount(1);
  await expect(row.locator(".st-k b mark.st-mark")).toHaveText("Show the code");
  // the page shows the row it found and not the three cards above it, which hold none
  for (const step of ["project", "agent", "dial"]) await expect(page.getByTestId(`code-choice-${step}`)).toBeHidden();
  await page.getByTestId("code-view-toggle").click();
  await expect(page.getByTestId("code-view-toggle")).toHaveAttribute("aria-checked", "true");
  expect(await stored(page, "manut.code.view")).toBe("developer");
});

test.describe("shots", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));
  for (const theme of ["dark", "light"] as const) {
    test(`code-view-${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
      await newToCode(page);
      await openCode(page);
      const visit = page.getByTestId("code-first-visit");
      await visit.getByTestId("code-visit-skip").click();
      await visit.getByTestId("code-visit-skip").click();
      await visit.getByTestId("code-visit-next").click();
      await expect(visit).toHaveAttribute("data-step", "view");
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `view-card-${theme}.png`) });
      await visit.getByTestId("code-visit-view-developer").click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS, `view-card-developer-${theme}.png`) });
      await visit.getByTestId("code-visit-next").click();
      await openSettings(page, "code");
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `settings-code-${theme}.png`) });
      // the row is below the three cards: the picture of it is taken scrolled to it
      await page.getByTestId("code-view-group").scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS, `settings-code-row-${theme}.png`) });
      await page.getByTestId("settings-search").fill("show the code");
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `settings-code-search-${theme}.png`) });
    });
  }
});
