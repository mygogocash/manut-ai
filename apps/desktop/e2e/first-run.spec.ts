// The first run end to end (item 329; docs/design/redesign/flows/account.md, "Name your workspace"): Welcome, the one question,
// the two optional chip rows, then Home's hello with two starter cards. The app starts on Practice with no API, as a fresh
// install does, so Practice's button is the way in. Screenshots of each page and state are taken to look at, not compared.
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const origin = `http://127.0.0.1:${PORT}`;
const QUIET = { name: "manut.notify.quiet", value: "00:00-00:00" };
// Fresh installs never open a blocking ChatGPT modal on Home (UX G01, #1110), so no pre-seeded offer flag is needed.
const FRESH = { cookies: [], origins: [{ origin, localStorage: [{ name: "manut.lang", value: "en" }, QUIET] }] };

test.use({ storageState: FRESH });

const shot = (page: Page, name: string) => (process.env.FIRST_RUN_SHOTS ? page.screenshot({ path: `${process.env.FIRST_RUN_SHOTS}/${name}.png` }) : Promise.resolve(undefined));
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function toName(page: Page) {
  await page.goto("/");
  await page.getByTestId("frun-continue").click();
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "name");
}

test("asks one question, then the chips, then says hello with two cards drawn from the picks", async ({ page }) => {
  await toName(page);
  const next = page.getByTestId("frun-next");
  // the heading has the keyboard on a new page, and Continue waits for one character
  await expect(page.getByRole("heading", { name: "What's your workspace called?" })).toBeFocused();
  await expect(next).toBeDisabled();
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await expect(next).toBeEnabled();
  await expect(page.getByTestId("frun-preview")).toContainText("Northlight Studio");
  await shot(page, "name");
  // Enter continues, as in any form
  await page.getByTestId("frun-name").press("Enter");
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "about");
  // the chips are checkboxes
  const food = page.getByRole("checkbox", { name: "Food and drink" });
  await food.click();
  await expect(food).toHaveAttribute("aria-checked", "true");
  await page.getByRole("checkbox", { name: "Facebook" }).click();
  await page.getByRole("checkbox", { name: "LINE" }).click();
  await shot(page, "about");
  await page.getByTestId("frun-next").click();
  // Home, the first chat: Manut's hello and two starters
  await expect(page.getByTestId("nc-greeting")).toHaveText("Hi, I'm Manut. Where shall we start with Northlight Studio?");
  // which stands alone: the team's news comes with the usual greeting (item 382a)
  await expect(page.getByTestId("home-news")).toHaveCount(0);
  await expect(page.getByTestId("nc-starter")).toHaveCount(2);
  await expect(page.getByTestId("nc-starter").first()).toHaveText("Help me answer customers who write to me on LINE");
  await expect(page.getByTestId("nc-starter").nth(1)).toHaveText("Plan this week's menu post");
  await expect(page.getByTestId("nc-hello-asks")).toHaveCount(0);
  await shot(page, "hello");
  // a starter puts its words in the box, unsent
  await page.getByTestId("nc-starter").nth(1).click();
  await expect(page.getByTestId("composer")).toHaveValue("Plan this week's menu post");
  // the setup does not come back, and the usual greeting does after a restart
  await page.reload();
  await expect(page.getByTestId("first-run")).toHaveCount(0);
  await expect(page.getByTestId("nc-greeting")).not.toContainText("I'm Manut");
  await expect(page.getByTestId("home-news")).toContainText("Nothing needs your yes.");
});

test("Skip lands on Home with the composer focused, suppresses the immediate repeated prompt, and keeps Settings access", async ({ page }) => {
  await toName(page);
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await page.getByTestId("frun-next").click();
  await page.getByRole("checkbox", { name: "Sell things" }).click();
  await page.getByTestId("frun-skip").click();

  // Lands directly on Home with the composer focused, no modal dialog, and no repeated setup prompt.
  await expect(page.getByTestId("nc-greeting")).toContainText("Where shall we start with Northlight Studio?");
  await expect(page.getByTestId("nc-hello-asks")).toHaveCount(0);
  await expect(page.getByTestId("first-run-ask")).toHaveCount(0);
  await expect(page.getByTestId("gpt-offer")).toHaveCount(0);
  await expect(page.getByTestId("nc-starter").first()).toHaveText("Set up my team to help with the daily work");
  const composer = page.getByTestId("composer");
  await expect(composer).toBeFocused();
  await page.keyboard.type("Help me plan my week");
  await expect(composer).toHaveValue("Help me plan my week");
  await shot(page, "hello-skipped");

  // Reloading never re-shows onboarding, skipped prompts, or a modal over Home.
  await page.reload();
  await expect(page.getByTestId("first-run")).toHaveCount(0);
  await expect(page.getByTestId("first-run-ask")).toHaveCount(0);
  await expect(page.getByTestId("nc-hello-asks")).toHaveCount(0);
  await expect(page.getByTestId("gpt-offer")).toHaveCount(0);

  // Optional setup stays reachable from Settings › General.
  await openSettings(page, "general");
  await expect(page.getByTestId("set-shop-setup")).toBeVisible();
});

test("counts down the last ten characters and holds the name to forty, on one line", async ({ page }) => {
  await toName(page);
  const name = page.getByTestId("frun-name");
  await name.fill("a".repeat(32));
  await expect(page.getByTestId("frun-name-help")).toHaveText("8 characters left");
  await name.fill("b".repeat(40) + "\nmore");
  await expect(name).toHaveValue("b".repeat(40));
  await expect(page.getByTestId("frun-name-help")).toHaveText("40 characters at most.");
  await shot(page, "name-long");
  // a name cleared after typing says what is missing, and Enter does not go on
  await name.fill("");
  await expect(page.getByTestId("frun-name-help")).toHaveText("Type a name for your workspace.");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.press("Enter");
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-screen", "name");
  await shot(page, "name-error");
});

test("says it could not create the workspace when this computer cannot keep it, keeps what was typed, and Back returns to the name", async ({ page }) => {
  await toName(page);
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await page.getByTestId("frun-next").click();
  await page.getByRole("checkbox", { name: "Make content" }).click();
  // a computer that drops every write, as a full one does
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {};
  });
  await page.getByTestId("frun-next").click();
  await expect(page.getByTestId("frun-make-err")).toHaveText("Couldn't create the workspace. Nothing was made.");
  await expect(page.getByRole("checkbox", { name: "Make content" })).toHaveAttribute("aria-checked", "true");
  await shot(page, "make-error");
  await page.getByTestId("frun-back").click();
  await expect(page.getByTestId("frun-name")).toHaveValue("Northlight Studio");
});

for (const [name, scheme, width] of [["light", "light", 1280], ["dark", "dark", 1280], ["narrow", "light", 390]] as const) {
  test(`draws the name and the chips ${name}, whole and inside the window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.emulateMedia({ colorScheme: scheme });
    await toName(page);
    await page.getByTestId("frun-name").fill("Northlight Studio");
    expect(await fits(page)).toBe(true);
    await page.getByTestId("frun-next").click();
    for (const id of ["frun-does-products", "frun-place-line", "frun-skip", "frun-next"]) await expect(page.getByTestId(id), id).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shot(page, `about-${name}`);
  });
}

test("speaks Korean: the question and the chips' page", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ko"));
  await toName(page);
  await expect(page.getByRole("heading", { name: "워크스페이스 이름이 뭐예요?" })).toBeVisible();
  await page.getByTestId("frun-name").fill("Northlight Studio");
  await page.getByTestId("frun-next").click();
  await expect(page.getByRole("checkbox", { name: "물건 팔기" })).toBeVisible();
});

// UX G01 (#1110): ChatGPT import never blocks the first composer, appears once inline after the first result,
// reads nothing before selection and consent, and stays reachable on explicit request in chat or Settings › General.
test.describe("the inline ChatGPT offer after the first result", () => {
  test.use({ storageState: FRESH });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    });
  });

  async function skipSetup(page: Page) {
    await toName(page);
    await page.getByTestId("frun-name").fill("Northlight Studio");
    await page.getByTestId("frun-name").press("Enter");
    await page.getByTestId("frun-skip").click();
  }

  for (const scheme of ["light", "dark"] as const) {
    test(`never blocks the first composer, appears once inline after the first result (${scheme}), and stays gone on reload and workspace switch`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.emulateMedia({ colorScheme: scheme });
      await skipSetup(page);

      // First composer is focused immediately with no blocking modal.
      await expect(page.getByTestId("gpt-offer")).toHaveCount(0);
      await expect(page.getByTestId("gpt-inline-offer")).toHaveCount(0);
      await expect(page.getByTestId("composer")).toBeFocused();
      expect(await fits(page)).toBe(true);
      await shot(page, `home-after-skip-${scheme}`);

      // Start the first conversation immediately from the focused composer.
      await page.keyboard.type("Help me plan my week");
      await page.keyboard.press("Enter");

      // After the first result finishes, the inline offer appears once without blocking the composer.
      const inline = page.getByTestId("gpt-inline-offer");
      await expect(inline).toBeVisible();
      await expect(inline).toHaveAttribute("data-trigger", "first-result");
      await expect(page.getByTestId("gpt-inline-promise")).toContainText("Nothing is read or uploaded until you choose your export file");
      await expect(page.getByTestId("gpt-import")).toHaveCount(0);
      await expect(page.getByTestId("composer")).toBeVisible();
      expect(await fits(page)).toBe(true);
      await shot(page, `chatgpt-inline-${scheme}`);

      // Not now dismisses the inline card, restores focus to the composer, and persists across reload and workspace switch.
      await page.getByTestId("gpt-inline-no").click();
      await expect(inline).toHaveCount(0);
      await expect(page.getByTestId("composer")).toBeFocused();
      expect(await page.evaluate(() => localStorage.getItem("manut.chatgptOffer"))).toBe("1");

      await page.reload();
      await expect(page.getByTestId("first-run")).toHaveCount(0);
      await expect(page.getByTestId("gpt-offer")).toHaveCount(0);
      await expect(inline).toHaveCount(0);

      // Switching workspaces and back never causes skipped or completed prompts to reappear.
      const switcher = page.getByTestId("shop-switch");
      await switcher.click();
      const radios = page.getByTestId("shop-menu").getByRole("menuitemradio");
      expect(await radios.count()).toBeGreaterThan(1);
      await radios.nth(1).click();
      await expect(page.getByTestId("first-run")).toHaveCount(0);
      await expect(page.getByTestId("first-run-ask")).toHaveCount(0);
      await expect(inline).toHaveCount(0);
      await switcher.click();
      await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(0).click();
      await expect(page.getByTestId("first-run")).toHaveCount(0);
      await expect(page.getByTestId("first-run-ask")).toHaveCount(0);
      await expect(inline).toHaveCount(0);
    });
  }

  test("Yes opens the import dialog without file access before selection, Escape restores composer focus, and explicit chat request works anytime", async ({ page }) => {
    await skipSetup(page);
    await expect(page.getByTestId("composer")).toBeFocused();
    await page.keyboard.type("Help me plan my week");
    await page.keyboard.press("Enter");

    const inline = page.getByTestId("gpt-inline-offer");
    await expect(inline).toBeVisible();
    await page.getByTestId("gpt-inline-yes").click();
    await expect(page.getByTestId("gpt-import")).toHaveAttribute("data-step", "start");
    await expect(inline).toHaveCount(0);

    // Closing the import dialog with Escape returns keyboard focus directly to the composer.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("gpt-import")).toHaveCount(0);
    await expect(page.getByTestId("composer")).toBeFocused();

    // Even after the one-time offer was used, an explicit request in chat surfaces the inline offer again.
    await page.keyboard.type("Import my ChatGPT chats");
    await page.keyboard.press("Enter");
    await expect(inline).toBeVisible();
    await expect(inline).toHaveAttribute("data-trigger", "explicit");
    await page.getByTestId("gpt-inline-yes").click();
    await expect(page.getByTestId("gpt-import")).toHaveAttribute("data-step", "start");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("gpt-import")).toHaveCount(0);
  });
});
