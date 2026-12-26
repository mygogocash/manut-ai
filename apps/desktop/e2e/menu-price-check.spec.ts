// UX D02 (#1159): Check five menu prices against the original source.
// Verifies:
// - Five synthetic menu rows load with integer-satang baht formatting (฿55.50, ฿60.50, ฿105.50) and exact totals
// - Explicit Unchanged, Changed, and Unresolved statuses with deterministic nonvisual DOM order (0..4)
// - Keyboard inspection opens source evidence and Return to row restores focus to the exact originating row
// - Unresolved row stays disabled and cannot be marked verified; zero live price mutation or publish API calls
// - Compact phone viewport (390px) in dark theme and Japanese locale renders cleanly with zero horizontal overflow
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { homeOpen, openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_PATH = process.env.MANUT_UX1159_SHOT || "";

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

test.describe("UX D02 (#1159): Check five menu prices against original source", () => {
  test("checks 5 menu prices with integer satang totals, keyboard source return to exact row, and zero live mutations", async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on("request", (req) => {
      if (/\/v1\//.test(req.url())) apiRequests.push(`${req.method()} ${req.url()}`);
    });

    await page.setViewportSize({ width: 1280, height: 860 });
    await openPractice(page, { theme: "light", lang: "en" });

    // Open Artifacts -> open the price list sheet -> open the 5-row Menu price check panel.
    await openMenuPage(page, "artifacts");
    await page.locator('[data-testid="made-item"][data-kind="sheet"]').first().click();
    await expect(page.getByTestId("made-mpr-toggle")).toBeVisible();
    await page.getByTestId("made-mpr-toggle").click();

    const panel = page.getByTestId("menu-price-review");
    await expect(panel).toBeVisible();

    // Verify all 5 rows, deterministic DOM order, fractional baht, and exact fixture totals.
    const rows = panel.getByTestId("mpr-row");
    await expect(rows).toHaveCount(5);
    const orders = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-order")));
    expect(orders).toEqual(["0", "1", "2", "3", "4"]);
    const statuses = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
    expect(statuses).toEqual(["unchanged", "changed", "changed", "unchanged", "unresolved"]);

    await expect(panel.getByTestId("mpr-totals")).toContainText("฿310.50");
    await expect(panel.getByTestId("mpr-totals")).toContainText("฿396");
    await expect(panel.getByTestId("mpr-totals")).toContainText("+฿15.50");
    await expect(panel.getByTestId("mpr-boundary")).toContainText("never changes live prices or publishes a menu");

    // Row 5 (unresolved) cannot be marked checked.
    await expect(rows.nth(4).getByTestId("mpr-verify-btn")).toBeDisabled();

    // Keyboard inspection on row 2 (Iced Thai Tea, ฿55.50 -> ฿60.50): Enter opens source drawer, Return restores focus to exact row.
    const row2Inspect = rows.nth(1).getByTestId("mpr-open-source");
    await row2Inspect.focus();
    await page.keyboard.press("Enter");
    const drawer = panel.getByTestId("mpr-source-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-row-id", "menu-2");
    await expect(drawer.getByTestId("mpr-source-value")).toContainText("฿55.50");

    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    await drawer.getByTestId("mpr-return-row").click();
    await expect(drawer).toHaveCount(0);
    await expect(row2Inspect).toBeFocused();

    // Marking changed row 2 checked works locally with zero publish/mutation requests.
    await rows.nth(1).getByTestId("mpr-verify-btn").click();
    await expect(rows.nth(1).getByTestId("mpr-verify-btn")).toHaveAttribute("aria-pressed", "true");
    expect(apiRequests).toEqual([]);
  });

  test("renders cleanly on compact phone width in dark theme and Japanese locale with zero horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openPractice(page, { theme: "dark", lang: "ja" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await openMenuPage(page, "artifacts");
    await page.locator('[data-testid="made-item"][data-kind="sheet"]').first().click();
    await page.getByTestId("made-mpr-toggle").click();
    await expect(page.getByTestId("menu-price-review")).toBeVisible();
    await expect(page.getByTestId("mpr-row")).toHaveCount(5);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
