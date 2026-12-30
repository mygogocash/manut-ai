// Member page plain-sentence powers and strict controls (item 386a) in Practice mode:
// - Every power is rendered as a plain sentence.
// - Read powers have zero controls (no button, radio, select, checkbox or switch).
// - Send, post, pay and delete writes offer ONLY Asks first and Never (never Allowed / Auto),
//   persist across reloads, and work identically on the Work and What they can do tabs.
import { expect, test, type Page } from "@playwright/test";

const PORT = Number(process.env.MANUT_PORT || 5307);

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

async function openNam(page: Page) {
  await page.goto("/");
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await page.getByTestId("team-nam").click();
  await expect(page.getByTestId("member-page")).toHaveAttribute("data-member", "nam");
  await expect(page.getByTestId("member-powers")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

test("shows plain sentences, zero controls on reads, and ONLY Asks first / Never on writes with persistence", async ({ page }) => {
  await openNam(page);

  // Read powers have plain sentences and NO controls.
  const readOrders = page.getByTestId("member-power-read_orders");
  await expect(readOrders).toContainText("Nam can read orders.");
  await expect(readOrders.locator('button, select, input, [role="radio"], [role="radiogroup"], [role="switch"]')).toHaveCount(0);

  const orderStatus = page.getByTestId("member-power-order_status");
  await expect(orderStatus).toContainText("Nam can check order status.");
  await expect(orderStatus.locator('button, select, input, [role="radio"], [role="radiogroup"], [role="switch"]')).toHaveCount(0);

  // Write powers offer ONLY Asks first and Never (no Allowed, no Can do directly, no Auto).
  for (const id of ["reply_customers", "place_orders", "change_orders"]) {
    const group = page.getByTestId(`member-power-${id}-control`);
    await expect(group).toHaveAttribute("role", "radiogroup");
    const radios = group.locator('[role="radio"]');
    await expect(radios).toHaveCount(2);
    await expect(radios.nth(0)).toHaveText("Asks first");
    await expect(radios.nth(1)).toHaveText("Never");
    await expect(group).not.toContainText("Allowed");
    await expect(group).not.toContainText("Auto");
  }

  // Switch reply_customers to Never and verify plain sentence + persistence across reload.
  await expect(page.getByTestId("member-power-reply_customers-sentence")).toHaveText(
    "Nam asks you first before replying to customers.",
  );
  await page.getByTestId("member-power-reply_customers-never").click();
  await expect(page.getByTestId("member-power-reply_customers-never")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("member-power-reply_customers-sentence")).toHaveText(
    "Nam never replies to customers.",
  );

  // Check What they can do tab shows the same live state, zero read controls, and safety band.
  await page.getByTestId("member-tab-powers").click();
  await expect(page.getByTestId("member-panel-powers")).toBeVisible();
  await expect(page.getByTestId("member-powers-safety")).toBeVisible();
  await expect(page.getByTestId("member-power-reply_customers-never")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("member-power-read_orders").locator('button, select, input, [role="radio"]')).toHaveCount(0);

  // Reload and confirm Never persisted.
  await page.reload();
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-nam").click();
  await expect(page.getByTestId("member-power-reply_customers-never")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("member-power-reply_customers-sentence")).toHaveText(
    "Nam never replies to customers.",
  );

  // Switch back to Asks first via keyboard ArrowLeft.
  await page.getByTestId("member-power-reply_customers-never").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("member-power-reply_customers-ask")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("member-power-reply_customers-sentence")).toHaveText(
    "Nam asks you first before replying to customers.",
  );
});

test("fits 390px phone viewport with zero horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openNam(page);
  const hide = page.getByTestId("menu-hide");
  if (await hide.isVisible().catch(() => false)) await hide.click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
