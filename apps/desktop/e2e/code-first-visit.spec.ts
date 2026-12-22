// Item 167j: the first Code visit stays on that page, and Skip all is kept on this Mac across a reload.
// Item 251a: its last card asks what the person wants to see of Kit's work, and the same choice is the row "Show the code" in Settings.
// Item ux-1114 (UX G06): the first card offers Make a page or Open a repository with destination project, machine, progressive Ask
// explanation and unavailable-location recovery before detailed setup, and Simple view replaces internal scratch labels.
// Other specs start as returning people (playwright.config.ts); only this spec clears the Code visit's record.
// MANUT_SHOTS=<folder> also takes full-window pictures of the start card, Simple room, view card and Settings, dark and light.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openCode, openSettings, settingsFromMenu } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const sessionCalls = (page: Page) => page.evaluate(() => (window as unknown as { __manutSessionCalls?: { op: string }[] }).__manutSessionCalls ?? []);

/** A first visit: the visit's record and the view's are removed once, before the page reads either, as a person new to Code has none. */
async function newToCode(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    for (const key of ["manut.code.visit", "manut.code.view", "manut.sessions.recent", "manut.kit.projects", "manut.code.preferences", "manut.term.folders"]) localStorage.removeItem(key);
  });
  await page.reload();
}

test("the start card comes first with Make a page and Open a repository; Skip all ends the visit for good, also after reload", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "start");
  await expect(visit.getByRole("heading", { name: "How do you want to start?", exact: true })).toBeVisible();
  await expect(visit.getByTestId("code-visit-entry-page")).toHaveAttribute("aria-checked", "true");
  await expect(visit.getByTestId("code-visit-entry-repo")).toHaveAttribute("aria-checked", "false");
  await expect(visit.getByTestId("code-visit-destination")).toBeVisible();
  await expect(visit.getByTestId("code-visit-machine")).toHaveText("This Mac");
  await expect(visit.getByTestId("code-visit-dest-project")).toContainText("Manut workspace folder");
  await expect(visit).not.toContainText(/scratch/i);
  await expect(visit).toContainText("You can change this later in Settings");
  await expect(page.getByTestId("next-step")).toHaveCount(0);

  await visit.getByTestId("code-visit-skip-all").click();
  await expect(visit).toHaveCount(0);
  await expect(page.getByTestId("next-step")).toBeVisible();
  // Simple view replaces internal scratch labels with a plain workspace label, machine and location details.
  await expect(page.getByTestId("next-folder")).toContainText("Manut workspace folder");
  await expect(page.getByTestId("next-folder")).not.toContainText(/scratch/i);
  await expect(page.getByTestId("next-machine")).toHaveText("This Mac");
  await expect(page.getByTestId("next-location-details")).toContainText("Manut workspace folder");
  expect(await stored(page, "manut.code.visit")).toBe("done");
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("code-first-visit")).toHaveCount(0);
  await expect(page.getByTestId("next-step")).toBeVisible();

  // Settings keeps the three preference cards and the fourth as its row, never the start card or view card too
  await openSettings(page, "code");
  for (const step of ["project", "agent", "dial"]) await expect(page.getByTestId(`code-choice-${step}`)).toBeVisible();
  await expect(page.getByTestId("code-choice-start")).toHaveCount(0);
  await expect(page.getByTestId("code-choice-view")).toHaveCount(0);
  await expect(page.getByTestId("code-view-row")).toBeVisible();
  await expect(page.getByTestId("code-view-row")).toContainText("Show the code");
});

test("keyboard selection between Make a page and Open a repository expands Ask scope, writes nothing and starts directly into Code", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  const entryPage = visit.getByTestId("code-visit-entry-page");
  const entryRepo = visit.getByTestId("code-visit-entry-repo");

  // Keyboard radiogroup switches cleanly without writing folders, changing permissions or launching providers.
  await entryPage.focus();
  await page.keyboard.press("ArrowRight");
  await expect(entryRepo).toBeFocused();
  await expect(entryRepo).toHaveAttribute("aria-checked", "true");
  await expect(entryPage).toHaveAttribute("aria-checked", "false");
  await expect(visit.getByTestId("code-visit-dest-project")).toContainText("No repository chosen yet");
  await expect(visit.getByTestId("code-visit-new")).toBeVisible();

  await page.keyboard.press("ArrowLeft");
  await expect(entryPage).toBeFocused();
  await expect(entryPage).toHaveAttribute("aria-checked", "true");
  await expect(visit.getByTestId("code-visit-dest-project")).toContainText("Manut workspace folder");

  // Progressive scope and Ask disclosure toggles with keyboard and explains permissions in plain words.
  const scopeBtn = visit.getByTestId("code-visit-scope-toggle");
  await expect(scopeBtn).toHaveAttribute("aria-expanded", "false");
  await expect(visit.getByTestId("code-visit-scope-details")).toHaveCount(0);
  await scopeBtn.focus();
  await page.keyboard.press("Enter");
  await expect(scopeBtn).toHaveAttribute("aria-expanded", "true");
  await expect(visit.getByTestId("code-visit-scope-details")).toContainText("Asks every time");

  // Zero writes, launches or permission changes happened on selection alone.
  expect((await sessionCalls(page)).filter((c) => ["chat.start", "start", "project.new"].includes(c.op))).toEqual([]);
  expect(await stored(page, "manut.kit.projects")).toBeNull();
  expect(await stored(page, "manut.code.visit")).toBeNull();

  // Primary CTA finishes directly into the Code room without forcing detailed setup.
  await expect(visit.getByTestId("code-visit-next")).toHaveText("Start making a page");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveCount(0);
  await expect(page.getByTestId("next-step")).toBeVisible();
  expect(await stored(page, "manut.code.visit")).toBe("done");
  expect(await stored(page, "manut.code.view")).toBe("owner");
});

test("an unavailable location shows an error banner and recovers when the user chooses another folder", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "start");

  // Simulate a folder-picker failure first so the unavailable-location banner and recovery button appear.
  await page.evaluate(() => {
    const s = (window as unknown as { __manutSessions: { pickFolder: (p: string) => Promise<string | null> } }).__manutSessions;
    const orig = s.pickFolder.bind(s);
    (window as unknown as { __origPick?: typeof orig }).__origPick = orig;
    s.pickFolder = async () => {
      throw new Error("picker unavailable");
    };
  });
  await visit.getByTestId("code-visit-folder").click();
  await expect(visit.getByTestId("code-visit-location-unavailable")).toBeVisible();
  await expect(visit.getByTestId("code-visit-next")).toHaveAttribute("aria-disabled", "true");

  // Recover by picking a valid folder; the banner clears and the chosen project appears before starting.
  await page.evaluate(() => {
    const w = window as unknown as {
      __manutSessions: { pickFolder: (p: string) => Promise<string | null> };
      __origPick?: (p: string) => Promise<string | null>;
      __manutPickFolder?: string;
    };
    if (w.__origPick) w.__manutSessions.pickFolder = w.__origPick;
    w.__manutPickFolder = "/home/you/code/landing-page";
  });
  await visit.getByTestId("code-visit-change-location").click();
  await expect(visit.getByTestId("code-visit-location-unavailable")).toHaveCount(0);
  await expect(visit.getByTestId("code-visit-dest-project")).toContainText("landing-page");
  await expect(visit.getByTestId("code-visit-next")).not.toHaveAttribute("aria-disabled", "true");
  expect((await sessionCalls(page)).filter((c) => ["chat.start", "start", "project.new"].includes(c.op))).toEqual([]);
});

test("Advanced setup advances through project, agent, dial and view in place, without starting a coding session", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "start");
  await expect(visit.getByTestId("code-visit-skip")).toHaveText("Advanced setup");
  await visit.getByTestId("code-visit-skip").click();
  await expect(visit).toHaveAttribute("data-step", "project");
  await expect(visit.getByRole("heading", { name: "A project", exact: true })).toBeFocused();
  await expect(visit.getByTestId("code-visit-folder")).toBeVisible();
  await expect(visit.getByTestId("code-visit-new")).toBeVisible();
  await visit.getByTestId("code-visit-skip").click();
  await expect(visit).toHaveAttribute("data-step", "agent");
  await expect(visit.getByRole("heading", { name: "The agent", exact: true })).toBeFocused();
  await expect(visit.getByTestId("code-visit-agent-pi")).toHaveCount(0);
  await expect(visit.getByTestId("code-visit-agent-omo")).toHaveCount(0);
  await visit.getByTestId("code-visit-skip").click();
  await expect(visit).toHaveAttribute("data-step", "dial");
  await expect(visit.getByTestId("code-visit-level-asks_every_time")).toHaveAttribute("aria-pressed", "true");
  await expect(visit).toContainText("Going live always asks, at every level.");
  // the dial is not the last card: its Next goes on to the view card, and only that one says Done
  await expect(visit.getByTestId("code-visit-next")).toHaveText("Next");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveAttribute("data-step", "view");
  await expect(visit.getByTestId("code-visit-next")).toHaveText("Done");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveCount(0);
  expect((await sessionCalls(page)).filter((c) => ["chat.start", "start", "project.new"].includes(c.op))).toEqual([]);
});

test("the view card asks what to see of Kit's work: the owner's view is pressed for a new person, and a press is kept and shown in Settings", async ({ page }) => {
  await newToCode(page);
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  // the first card has already decided the view, before anything is chosen on it or the cards after it
  expect(await stored(page, "manut.code.view")).toBe("owner");
  await visit.getByTestId("code-visit-skip").click();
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

test("a returning engineer lands in the prior Developer view without repeating first visit", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("manut.code.visit", "done");
    localStorage.setItem("manut.code.view", "developer");
  });
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("code-first-visit")).toHaveCount(0);
  await expect(page.getByTestId("page-code").locator(".col")).toHaveAttribute("data-view", "developer");
  await expect(page.getByTestId("code-view-developer")).toHaveAttribute("aria-checked", "true");
});

test("the start card renders cleanly in all four supported locales (en, ja, ko, zh)", async ({ page }) => {
  const cases = [
    ["en", "How do you want to start?", "Make a page", "Open a repository"],
    ["ja", "どのように始めますか？", "ページを作る", "リポジトリを開く"],
    ["ko", "어떻게 시작할까요?", "페이지 만들기", "저장소 열기"],
    ["zh", "你想怎么开始？", "做一个页面", "打开代码仓库"],
  ] as const;
  await newToCode(page);
  for (const [lang, heading, pageLabel, repoLabel] of cases) {
    await page.evaluate((l) => localStorage.setItem("manut.lang", l), lang);
    await page.reload();
    await openCode(page);
    const visit = page.getByTestId("code-first-visit");
    await expect(visit.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await expect(visit.getByTestId("code-visit-entry-page")).toContainText(pageLabel);
    await expect(visit.getByTestId("code-visit-entry-repo")).toContainText(repoLabel);
    await expect(visit).not.toContainText("—");
  }
});

test("a visit left at the dial resumes there and goes on to the view card", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("manut.code.visit", "dial"));
  await page.reload();
  await openCode(page);
  const visit = page.getByTestId("code-first-visit");
  await expect(visit).toHaveAttribute("data-step", "dial");
  await visit.getByTestId("code-visit-next").click();
  await expect(visit).toHaveAttribute("data-step", "view");
  // left at the view card, it resumes there
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("code-first-visit")).toHaveAttribute("data-step", "view");
});

test("Skip all from the view card ends the visit and leaves the view as it was decided", async ({ page }) => {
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
    test(`code-start-${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => localStorage.setItem("manut.theme", t), theme);
      await newToCode(page);
      await openCode(page);
      const visit = page.getByTestId("code-first-visit");
      await expect(visit).toHaveAttribute("data-step", "start");
      await visit.getByTestId("code-visit-scope-toggle").click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `start-code-${theme}.png`), animations: "disabled" });
      await visit.getByTestId("code-visit-entry-repo").click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS, `start-code-repo-${theme}.png`), animations: "disabled" });
      await visit.getByTestId("code-visit-skip").click();
      await visit.getByTestId("code-visit-skip").click();
      await visit.getByTestId("code-visit-skip").click();
      await visit.getByTestId("code-visit-next").click();
      await expect(visit).toHaveAttribute("data-step", "view");
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `view-card-${theme}.png`), animations: "disabled" });
      await visit.getByTestId("code-visit-next").click();
      await expect(page.getByTestId("next-step")).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `simple-room-empty-${theme}.png`), animations: "disabled" });
    });
  }
});
