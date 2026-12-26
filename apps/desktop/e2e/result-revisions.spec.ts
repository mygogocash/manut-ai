// UX D01 (#1158): Compare result revisions and reopen the accepted version across chat, task, and results.
// Verifies:
// - Requesting a change to v1 creates v2 and opens side-by-side comparison of v1 and v2
// - Accepting v2 marks v2 accepted while keeping v1 discoverable, with zero share/publish/routine API calls
// - After page.reload(), Artifacts and History both point at the exact same accepted version (v2 / rev-2)
// - Dark theme and Japanese locale render cleanly with zero horizontal overflow
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { homeOpen, openHistory, openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_PATH = process.env.MANUT_UX1158_SHOT || "";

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

test.describe("UX D01 (#1158): Compare result revisions and reopen accepted version", () => {
  test("requests change to v1, compares v1 vs v2, accepts v2 without publishing, and reopens v2 after reload across Artifacts and History", async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on("request", (req) => {
      if (/\/v1\//.test(req.url())) apiRequests.push(`${req.method()} ${req.url()}`);
    });

    await page.setViewportSize({ width: 1280, height: 860 });
    await openPractice(page, { theme: "light", lang: "en" });

    // Open Artifacts -> open the price list sheet ("Design packages", linked to job "price-list").
    await openMenuPage(page, "artifacts");
    await expect(page.getByTestId("made-list")).toBeVisible();
    const sheetRow = page.locator('[data-testid="made-item"][data-kind="sheet"]').first();
    await expect(sheetRow).toBeVisible();
    await sheetRow.click();
    await expect(page.getByTestId("made-canvas")).toBeVisible();
    await expect(page.getByTestId("made-revisions")).toBeVisible();

    // Request a change to v1 -> produces v2 and opens comparison of v1 and v2.
    await page.getByTestId("made-rev-request-btn").click();
    await page.getByTestId("made-rev-input").fill("Add 5-day turnaround note for Logo package");
    await page.getByTestId("made-rev-submit").click();

    await expect(page.getByTestId("made-rev-pill-1")).toBeVisible();
    await expect(page.getByTestId("made-rev-pill-2")).toBeVisible();
    await expect(page.getByTestId("made-rev-compare")).toBeVisible();
    await expect(page.getByTestId("made-rev-diff")).toBeVisible();

    // Accept v2 from the comparison panel.
    await page.getByTestId("made-rev-compare-accept").click();
    await expect(page.getByTestId("made-revisions")).toHaveAttribute("data-accepted-rev", "2");
    await expect(page.getByTestId("made-rev-notice")).toContainText("v2");
    await expect(page.getByTestId("made-rev-boundary")).toContainText("never shares, publishes, or turns on a routine");
    await expect(page.getByTestId("made-accepted-ver").first()).toContainText("v2");

    // Capture full-window screenshot showing Artifacts list with v2 Accepted tag + open compare panel.
    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    // Zero publish, share, or routine activation requests happened.
    expect(apiRequests).toEqual([]);

    // Reload the app and verify BOTH Artifacts and History still point at accepted version v2 / rev-2.
    await page.reload();
    await homeOpen(page);

    await openMenuPage(page, "artifacts");
    await expect(page.getByTestId("made-accepted-ver").first()).toContainText("v2");
    await page.locator('[data-testid="made-item"][data-kind="sheet"]').first().click();
    await expect(page.getByTestId("made-revisions")).toHaveAttribute("data-accepted-rev", "2");

    // Open History -> the matching "A price list" result link card points at rev-2!
    await openHistory(page);
    const links = page.getByTestId("history-result-links");
    await expect(links).toBeVisible();
    const priceListCard = links.getByRole("article", { name: /A price list/ });
    await expect(priceListCard).toBeVisible();
    await expect(priceListCard.getByTestId("result-link-open")).toContainText("rev-2");
    await expect(priceListCard.getByTestId("result-link-compare")).toContainText("2");
  });

  test("renders cleanly in dark theme and Japanese locale with zero horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openPractice(page, { theme: "dark", lang: "ja" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await openMenuPage(page, "artifacts");
    await page.locator('[data-testid="made-item"][data-kind="sheet"]').first().click();
    await expect(page.getByTestId("made-revisions")).toBeVisible();

    await page.getByTestId("made-rev-request-btn").click();
    await page.getByTestId("made-rev-input").fill("納期を追加");
    await page.getByTestId("made-rev-submit").click();
    await expect(page.getByTestId("made-rev-compare")).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
