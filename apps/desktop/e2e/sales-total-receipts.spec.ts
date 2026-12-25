// UX D03 (#1160): Explain the sales total from the underlying receipts.
// Verifies:
// - 12 distinct synthetic receipts sum to 414,000 satang and display as ฿4,140.00 in text summary, HTML table, and SVG chart
// - Summary and accessible HTML table appear strictly before the optional pure-SVG chart
// - Fractional baht (฿145.50, ฿365.25, ฿199.75, ฿312.50) and Asia/Bangkok midnight boundary (2026-12-21 00:05)
// - Channel filtering, keyboard source inspection, and Return to receipt preserve active filter and restore exact row focus
// - Narrow 390px phone viewport in dark theme, Japanese locale, and reduced motion renders cleanly with zero horizontal overflow
// - Zero /v1/ API calls or accounting writes occur
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { homeOpen, openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_LIGHT = process.env.MANUT_UX1160_SHOT_LIGHT || "";
const SHOT_DARK_NARROW = process.env.MANUT_UX1160_SHOT_DARK_NARROW || "";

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
      localStorage.setItem("manut.shop", JSON.stringify({ person: "มะลิ", shop: "Northlight Studio", kind: "food" }));
      if (theme) localStorage.setItem("manut.theme", theme);
      if (lang) localStorage.setItem("manut.lang", lang);
    },
    opts,
  );
  await page.goto("/");
  await homeOpen(page);
}

test.describe("UX D03 (#1160): Explain the sales total from the underlying receipts", () => {
  test("verifies 12 receipts summing to ฿4,140.00 across summary, table, and chart with filter/focus return and zero writes", async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on("request", (req) => {
      if (/\/v1\//.test(req.url())) apiRequests.push(`${req.method()} ${req.url()}`);
    });

    await page.setViewportSize({ width: 1280, height: 860 });
    await openPractice(page, { theme: "light", lang: "en" });

    // Open Artifacts -> open Ton's daily summary file ("Yesterday's invoice summary").
    await openMenuPage(page, "artifacts");
    await expect(page.getByTestId("made-list")).toBeVisible();
    await page.locator('[data-testid="made-item"][data-kind="file"]').first().click();

    const report = page.getByTestId("sales-report");
    await expect(report).toBeVisible();
    await expect(report).toHaveAttribute("data-status", "complete");
    await expect(report).toHaveAttribute("data-timezone", "Asia/Bangkok");

    // Text summary, metadata, accessible HTML table footer, and chart total strictly agree on shop name and ฿4,140.00.
    await expect(report.getByTestId("sr-meta")).toContainText("Northlight Studio");
    await expect(report.getByTestId("sr-total")).toHaveText("฿4,140.00");
    await expect(report.getByTestId("sr-summary-text")).toContainText("Northlight Studio");
    await expect(report.getByTestId("sr-summary-text")).toContainText("฿4,140.00");
    await expect(report.getByTestId("sr-summary-text")).toContainText("12");
    await expect(report.getByTestId("sr-table-total")).toHaveText("฿4,140.00");
    await expect(report.getByTestId("sr-chart-total")).toContainText("฿4,140.00");
    await expect(report.getByTestId("sr-boundary")).toContainText("never writes to accounting books or starts a payment");

    // Verify 12 receipt rows, fractional baht, and Asia/Bangkok midnight boundary (00:05).
    const rows = report.getByTestId("sr-row");
    await expect(rows).toHaveCount(12);
    await expect(rows.nth(0)).toContainText("RCP-20261221-001");
    await expect(rows.nth(0)).toContainText("2026-12-21 00:05");
    await expect(rows.nth(1)).toContainText("฿145.50");
    await expect(rows.nth(3)).toContainText("฿365.25");
    await expect(rows.nth(4)).toContainText("฿199.75");
    await expect(rows.nth(6)).toContainText("฿312.50");

    // Verify DOM order: summary -> accessible HTML table -> optional chart, and strictly 1 heading inside made-canvas.
    const orderOk = await page.evaluate(() => {
      const summary = document.querySelector('[data-testid="sr-summary"]');
      const table = document.querySelector('[data-testid="sr-table"]');
      const chart = document.querySelector('[data-testid="sr-chart-section"]');
      if (!summary || !table || !chart) return false;
      const sBeforeT = Boolean(summary.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING);
      const tBeforeC = Boolean(table.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING);
      return sBeforeT && tBeforeC;
    });
    expect(orderOk).toBe(true);
    await expect(page.getByTestId("made-canvas").getByRole("heading")).toHaveCount(1);

    if (SHOT_LIGHT) {
      mkdirSync(dirname(SHOT_LIGHT), { recursive: true });
      await report.scrollIntoViewIfNeeded();
      await report.screenshot({ path: SHOT_LIGHT });
    }

    // Filter to LINE (4 receipts, ฿1,472.50), inspect source via keyboard Enter, then Return to receipt -> filter & focus restored.
    await report.getByTestId("sr-filter-line").click();
    await expect(rows).toHaveCount(4);
    await expect(report.getByTestId("sr-table-total")).toHaveText("฿1,472.50");

    const row2Inspect = rows.nth(1).getByTestId("sr-inspect-source");
    await row2Inspect.focus();
    await page.keyboard.press("Enter");
    const drawer = report.getByTestId("sr-source-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-receipt-id", "RCP-20261221-003");
    await expect(drawer.getByTestId("sr-drawer-amount")).toContainText("฿420.00");

    await drawer.getByTestId("sr-return-receipt").click();
    await expect(drawer).toHaveCount(0);
    await expect(report.getByTestId("sr-filter-line")).toHaveAttribute("aria-pressed", "true");
    await expect(rows).toHaveCount(4);
    await expect(row2Inspect).toBeFocused();

    // Hiding the optional chart keeps the complete table and total visible and usable.
    await report.getByTestId("sr-chart-toggle").click();
    await expect(report.getByTestId("sr-chart")).toHaveCount(0);
    await expect(report.getByTestId("sr-table")).toBeVisible();
    await expect(report.getByTestId("sr-total")).toHaveText("฿4,140.00");

    expect(apiRequests).toEqual([]);
  });

  test("keeps accessible table and total usable at 390px narrow width in dark theme, Japanese locale, and reduced motion", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await openPractice(page, { theme: "dark", lang: "ja" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await openMenuPage(page, "artifacts");
    await page.locator('[data-testid="made-item"][data-kind="file"]').first().click();

    // Collapse sidebar at 390px narrow phone width if open so the content column gets the full mobile width.
    const hideSidebar = page.getByTestId("sb-collapse");
    if (await hideSidebar.isVisible().catch(() => false)) {
      await hideSidebar.click();
    }

    const report = page.getByTestId("sales-report");
    await expect(report).toBeVisible();
    await expect(report).toHaveAttribute("data-reduced-motion", "1");
    await expect(report.getByTestId("sr-meta")).toContainText("Northlight Studio");
    await expect(report.getByTestId("sr-total")).toHaveText("฿4,140.00");
    await expect(report.getByTestId("sr-table-total")).toHaveText("฿4,140.00");
    await expect(report.getByTestId("sr-chart-total")).toContainText("฿4,140.00");

    // Screen-reader table landmarks remain intact at narrow width.
    const table = report.getByRole("table");
    await expect(table).toBeVisible();
    await expect(table.locator("caption")).toContainText("฿4,140.00");
    await expect(table.locator('thead th[scope="col"]')).toHaveCount(6);
    await expect(report.getByTestId("sr-row")).toHaveCount(12);

    if (SHOT_DARK_NARROW) {
      mkdirSync(dirname(SHOT_DARK_NARROW), { recursive: true });
      await report.scrollIntoViewIfNeeded();
      await report.screenshot({ path: SHOT_DARK_NARROW });
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
