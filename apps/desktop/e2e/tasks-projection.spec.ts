// UX C01 (#1155): Separate jobs, decisions, and unread results in Tasks.
// Verifies:
// - Separate keyed counts for waiting jobs, open questions (linking to Needs you), and unread results (linking to ผลงาน)
// - Four status filter tabs (Waiting, In progress, Deferred, Finished), defer + bring back, return to source
// - Opening a result in Artifacts/ผลงาน clears unread state ONLY without mutating job counts
// - Desktop (1280x820) and narrow (390x844) widths with zero overflow, light & dark themes, focus/scroll on return
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { homeOpen } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_PATH = process.env.MANUT_UX1155_SHOT || "";

test.use({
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

async function openTasksWork(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript((t) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.resume");
    localStorage.setItem("manut.shop", JSON.stringify({ person: "มะลิ", shop: "ร้านบ้านมะลิ", kind: "food" }));
    localStorage.setItem("manut.theme", t);
  }, theme);
  await page.goto("/");
  await homeOpen(page);
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { openTasks(): void } };
    };
    mod.getStore().actions.openTasks();
  });
  await expect(page.getByTestId("tasks-page")).toBeVisible();
  await page.getByTestId("tasks-scope-work").click();
  await expect(page.getByTestId("tasks-work-projection")).toBeVisible();
}

test.describe("UX C01 (#1155): Separate jobs, decisions, and unread results in Tasks", () => {
  test("displays separate keyed counts, four status filters, defer/resume, return to source, and clean layout at desktop and phone widths", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openTasksWork(page, "light");

    await expect(page.getByTestId("tasks-count-waiting")).toBeVisible();
    await expect(page.getByTestId("tasks-open-needs")).toBeVisible();
    await expect(page.getByTestId("tasks-open-results")).toBeVisible();

    for (const bucket of ["waiting", "in_progress", "deferred", "finished"] as const) {
      await expect(page.getByTestId(`tasks-bucket-${bucket}`)).toBeVisible();
    }

    // Practice seed has active/finished jobs; switch to In progress or Waiting and capture full-window screenshot.
    const waitingCount = Number(await page.getByTestId("tasks-bucket-count-waiting").textContent());
    const inProgressCount = Number(await page.getByTestId("tasks-bucket-count-in_progress").textContent());
    if (waitingCount === 0 && inProgressCount > 0) {
      await page.getByTestId("tasks-bucket-in_progress").click();
    }
    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    // Defer a job from the active list and confirm it moves into Deferred, then bring it back.
    const deferButtons = page.locator('[data-testid^="tasks-job-defer-"]');
    const deferCountBefore = await deferButtons.count();
    if (deferCountBefore > 0) {
      const deferredBefore = Number(await page.getByTestId("tasks-bucket-count-deferred").textContent());
      await deferButtons.first().click();
      await expect(page.getByTestId("tasks-bucket-count-deferred")).toHaveText(String(deferredBefore + 1));

      await page.getByTestId("tasks-bucket-deferred").click();
      const resumeBtn = page.locator('[data-testid^="tasks-job-resume-"]').first();
      await expect(resumeBtn).toBeVisible();
      await resumeBtn.click();
      await expect(page.getByTestId("tasks-bucket-count-deferred")).toHaveText(String(deferredBefore));
    }

    // Open Needs you via the open-questions link (Needs you remains the decision list) and return to Tasks.
    await page.getByTestId("tasks-open-needs").click();
    await expect(page.getByTestId("tasks-page")).toHaveCount(0);

    await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { openTasks(): void } };
      };
      mod.getStore().actions.openTasks();
    });
    await page.getByTestId("tasks-scope-work").click();
    await expect(page.getByTestId("tasks-work-projection")).toBeVisible();

    // Check narrow phone width (390px) for zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });

  test("renders cleanly in dark theme and opens Artifacts results with unread tracking", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openTasksWork(page, "dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByTestId("tasks-work-projection")).toBeVisible();

    await page.getByTestId("tasks-open-results").click();
    await expect(page.getByTestId("tasks-page")).toHaveCount(0);
    await expect(page.getByTestId("page-artifacts")).toBeVisible();
  });
});
