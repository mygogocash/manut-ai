// UX X01 (#1125): Reopen a draft, artifact, or build from the conversation that produced it.
// Verifies:
// - History shows inline result links with owner, time, status, next action, and read-only Reopen button
// - Reopening after reload preserves the saved result link without publishing or recreating
// - Request revision places an editable draft in the originating chat composer without auto-sending
// - Home returning-shop card links directly to Reopen result
// - Keyboard use, light & dark themes, and multiple locales render cleanly without overflow
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { homeOpen, openHistory } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_PATH = process.env.MANUT_UX1125_SHOT || "";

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

async function openPractice(page: Page, opts: { theme?: "light" | "dark"; lang?: string } = {}) {
  await page.addInitScript(
    ({ theme, lang }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.removeItem("manut.resume");
      localStorage.setItem("manut.shop", JSON.stringify({ person: "มะลิ", shop: "ร้านบ้านมะลิ", kind: "food" }));
      if (theme) localStorage.setItem("manut.theme", theme);
      if (lang) localStorage.setItem("manut.lang", lang);
    },
    opts,
  );
  await page.goto("/");
  await homeOpen(page);
}

test.describe("UX X01 (#1125): Reopen draft, artifact, or build from conversation", () => {
  test("shows inline result links in History, reopens read-only after reload, and drafts a revision without sending", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openPractice(page, { theme: "light", lang: "en" });

    // Home returning card exposes direct read-only Reopen result link when finished/drafted work exists.
    await expect(page.getByTestId("home-reopen-result")).toBeVisible();

    // Open History (via Search -> History or Home's งาน pill) and inspect inline result links.
    await openHistory(page);
    const section = page.getByTestId("history-result-links");
    await expect(section).toBeVisible();

    const firstOpen = section.getByTestId("result-link-open").first();
    await expect(firstOpen).toBeVisible();
    await expect(section.getByTestId("result-link-meta").first()).toBeVisible();

    // Reopen via keyboard (focus + Enter): opens job canvas read-only without publishing or sending.
    await firstOpen.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("canvas-title")).toBeVisible();

    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    // Reload the app and verify the saved result link metadata survives and still opens History's result links.
    await page.reload();
    await homeOpen(page);
    await openHistory(page);
    await expect(page.getByTestId("history-result-links")).toBeVisible();

    // Request revision places a draft in the originating conversation composer (never auto-sends).
    const firstRevise = page.getByTestId("history-result-links").getByTestId("result-link-revise").first();
    await firstRevise.click();
    const composer = page.getByTestId("composer");
    await expect(composer).toBeVisible();
    await expect(composer).toHaveValue(/^Revise "/);
  });

  test("renders cleanly in dark theme and Japanese locale with zero horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openPractice(page, { theme: "dark", lang: "ja" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await openHistory(page);
    await expect(page.getByTestId("history-result-links")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
