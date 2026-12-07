import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems, percent, setTextScale, TEXT_SCALES } from "./layout";

// The live More and Settings controls of the owner's web app in the mobile shell (item 344a), with its switch on (`?shell=1`, read
// only by the dev server these specs run), against the web's own fake API (practice mode: no backend). The practice person owns
// Northlight Studio and helps at Noi Photography, so the one sign-in covers both roles. On every phone project, in light and dark:
// Scheduled and Customize hold at every text size and reach no further than 360 or 375 points; a routine pauses, the night reply
// allowance asks with its sentence before it turns on, and Remove asks first; a fact is remembered and forgotten in three steps; the
// budget shows in satang; and a helper's workspace has none of it, not even greyed. `MANUT_CONTROLS_SHOTS=<folder>` saves a picture
// of each place, for a person to look at.

const EMAIL = "noi@khaosoi.example";
const CODE = "123456";
const shots = process.env.MANUT_CONTROLS_SHOTS;

async function scaleText(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => document.documentElement.style.setProperty("--ui-scale", String(f)), factor);
  await setTextScale(page, factor);
}

/// The shell laid out at its full height, as one long page, for the measuring only (as e2e/more.spec.ts does).
async function unroll(page: Page): Promise<void> {
  await page.addStyleTag({
    content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
  });
}

/// What `findProblems` finds, less the kit's switch being drawn 28 tall: its press area is made 44 by the kit's own `::after`
/// (packages/ui-kit/controls.css), a pseudo-element with no box for the measuring, as e2e/settings.spec.ts also allows.
async function problems(page: Page, screen: number): Promise<string[]> {
  return (await findProblems(page, screen)).filter((line) => !/^<button\.k-switch> ".*" is 28px tall/.test(line));
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/app/?shell=1");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Send code", exact: true }).tap();
  await page.getByLabel("6-digit code").fill(CODE);
  await page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Fon$/ }).waitFor();
  await page.getByTestId("shell-tab-more").tap();
  await page.getByTestId("more-grid").waitFor();
}

const slug = (info: { project: { name: string } }, ...parts: string[]) => `${shots}/${[info.project.name, ...parts].join("-").replace(/[^\w%-]+/g, "_")}.png`;

for (const scheme of ["light", "dark"] as const) {
  test.describe(`Scheduled, Customize and Budget, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("Scheduled holds at every text size, and a routine pauses, asks before the night allowance and before Remove", async ({ page }, info) => {
      await signIn(page);
      await page.getByTestId("more-tile-scheduled").tap();
      await expect(page.getByTestId("phone-title")).toHaveText("Scheduled");
      await expect(page.getByTestId("routine")).toHaveCount(3);
      const screen = page.viewportSize()?.width ?? 0;
      expect(screen).toBeGreaterThan(0);
      if (shots) await page.screenshot({ path: slug(info, "scheduled", scheme, "100%") });

      // Pause, then Resume.
      const brief = page.locator('[data-routine="practice-rt-brief"]');
      await brief.getByTestId("routine-pause").tap();
      await expect(brief.getByTestId("routine-state")).toHaveText("Paused");
      await brief.getByTestId("routine-pause").tap();
      await expect(brief.getByTestId("routine-state")).toContainText("Next:");

      // The night allowance shows its sentence first, and Cancel turns nothing on.
      const night = page.locator('[data-routine="practice-rt-night"]');
      await night.getByTestId("routine-night").tap();
      await expect(night.getByTestId("night-ask")).toContainText("From 21:00 to 08:00");
      await night.getByTestId("night-cancel").tap();
      await expect(night.getByTestId("routine-night")).toHaveAttribute("aria-checked", "false");
      await night.getByTestId("routine-night").tap();
      await night.getByTestId("night-yes").tap();
      await expect(night.getByTestId("routine-night")).toHaveAttribute("aria-checked", "true");
      // Only a reply routine on a night window has the switch.
      await expect(brief.getByTestId("routine-night")).toHaveCount(0);
      await night.getByTestId("routine-night").tap();
      await expect(night.getByTestId("routine-night")).toHaveAttribute("aria-checked", "false");

      // Remove asks once; Keep it leaves the routine, Remove it takes it.
      const books = page.locator('[data-routine="practice-rt-books"]');
      await books.getByTestId("routine-remove").tap();
      await expect(books.getByTestId("remove-ask")).toBeVisible();
      await books.getByTestId("remove-keep").tap();
      await expect(page.getByTestId("routine")).toHaveCount(3);
      await books.getByTestId("routine-remove").tap();
      await books.getByTestId("remove-yes").tap();
      await expect(page.getByTestId("routine")).toHaveCount(2);

      await unroll(page);
      for (const scale of TEXT_SCALES) {
        await scaleText(page, scale);
        expect.soft(await problems(page, screen), `Scheduled at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
        if (shots && scale === 1.5) await page.screenshot({ path: slug(info, "scheduled", scheme, "150%") });
      }
    });

    test("Customize holds at every text size, and a fact is remembered and forgotten in three steps", async ({ page }, info) => {
      await signIn(page);
      await page.getByTestId("more-tile-customize").tap();
      await expect(page.getByTestId("phone-title")).toHaveText("Customize");
      await expect(page.getByTestId("fact")).toHaveCount(3);
      const screen = page.viewportSize()?.width ?? 0;
      expect(screen).toBeGreaterThan(0);
      if (shots) await page.screenshot({ path: slug(info, "customize", scheme, "100%") });

      await page.getByTestId("remember-field").fill("We deliver on Sundays.");
      await page.getByTestId("remember").tap();
      await expect(page.getByTestId("fact")).toHaveCount(4);

      // Forget asks with the exact words; Keep it leaves the fact; Forget it removes it.
      const closed = page.locator('[data-fact="f1"]');
      await closed.getByTestId("fact-forget").tap();
      await expect(closed.getByTestId("forget-ask")).toContainText("We close on the first Monday of every month.");
      if (shots) await page.screenshot({ path: slug(info, "customize-forget", scheme, "100%") });
      await closed.getByTestId("forget-keep").tap();
      await expect(closed.getByTestId("forget-ask")).toHaveCount(0);
      await expect(page.getByTestId("fact")).toHaveCount(4);
      await closed.getByTestId("fact-forget").tap();
      await closed.getByTestId("forget-yes").tap();
      await expect(page.getByTestId("fact")).toHaveCount(3);
      await expect(page.getByTestId("customize-said")).toHaveText("Forgotten.");

      await unroll(page);
      for (const scale of TEXT_SCALES) {
        await scaleText(page, scale);
        expect.soft(await problems(page, screen), `Customize at ${percent(scale)} text on a ${screen}px screen`).toEqual([]);
        if (shots && scale === 1.5) await page.screenshot({ path: slug(info, "customize", scheme, "150%") });
      }
    });

    test("Settings shows the budget in satang, and a helper's workspace has no Scheduled, Customize or budget", async ({ page }) => {
      await signIn(page);
      await expect(page.getByTestId("more-tile-scheduled")).toBeVisible();
      await page.getByTestId("more-settings").tap();
      await expect(page.getByTestId("settings-budget-used")).toContainText("฿187.25");
      await expect(page.getByTestId("settings-budget-limit")).toContainText("฿500");
      await page.getByTestId("settings-workspaces").getByText("Noi Photography").tap();
      await expect(page.getByTestId("settings-budget-used")).toHaveCount(0);
      await expect(page.getByTestId("settings-workspace")).toContainText("Noi Photography");
      await page.getByTestId("settings-close").tap();
      await expect(page.getByTestId("more-tile-scheduled")).toHaveCount(0);
      await expect(page.getByTestId("more-tile-customize")).toHaveCount(0);
      // the owner's page, opened by its address in the helper's workspace, goes back to More
      await page.evaluate(() => {
        window.location.hash = "scheduled";
      });
      await expect(page.getByTestId("phone-title")).toHaveText("More");
    });
  });
}
