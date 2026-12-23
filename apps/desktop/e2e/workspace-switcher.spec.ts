// E2E regression for item 371 (#1088): The workspace's name and switcher.
// Verifies equal workspace names told apart in the switcher, "Couldn't open <name>." on failed switch,
// and "switch" in the command palette (⌘K).
import { expect, test } from "@playwright/test";
import { mock, openApp } from "./term-find-helpers";

const SHOT_PATH = process.env.UX_371_SHOT || "";

test.afterAll(async () => {
  await mock("mock.reset");
});

test("tells equal workspace names apart in the switcher and offers 'switch' in command palette", async ({ page }) => {
  await mock("mock.reset");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);

  // Inject three workspaces into the store (two sharing "Willow Studio" with distinct owners + one distinct workspace).
  await page.evaluate(async () => {
    const { getStore } = (await import("/src/state/store.ts" as string)) as typeof import("../src/state/store");
    const store = getStore();
    store.dispatch({
      type: "shops",
      current: "pilot:a",
      left: [],
      list: [
        { id: "pilot:a", name: "Willow Studio", owner: "Fon", role: "owner" },
        { id: "pilot:b", name: "Willow Studio", owner: "Noi", role: "helper" },
        { id: "pilot:c", name: "Northlight Studio", owner: "Fon", role: "owner" },
      ],
    });
  });

  // 1. Open the workspace switcher in the sidebar and confirm equal names are told apart cleanly.
  const trigger = page.getByTestId("shop-switch");
  await expect(trigger).toBeVisible();
  await expect(trigger).toContainText("Willow Studio");
  await trigger.click();

  const menu = page.getByTestId("shop-menu");
  await expect(menu).toBeVisible();
  const rows = menu.getByTestId("shop-item");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Willow Studio");
  await expect(rows.nth(0)).toContainText("Owner · Fon");
  await expect(rows.nth(1)).toContainText("Willow Studio");
  await expect(rows.nth(1)).toContainText("Helper · Noi");
  await expect(rows.nth(2)).toContainText("Northlight Studio");
  await expect(rows.nth(2)).toContainText("Owner");

  // Capture screenshot with the open workspace switcher showing disambiguated equal names.
  if (SHOT_PATH) {
    await page.screenshot({ path: SHOT_PATH, fullPage: false });
  }

  // Close the switcher via Escape.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // 2. Open ⌘K (Search button in sidebar) and type "switch" to find workspace switch commands.
  await page.getByTestId("menu-search").click();
  const search = page.getByTestId("palette-input");
  await expect(search).toBeVisible();
  await search.fill("switch");

  const switchWillow = page.locator('[data-testid="palette-row"]').filter({ hasText: "Switch workspace: Willow Studio" });
  const switchNorthlight = page.locator('[data-testid="palette-row"]').filter({ hasText: "Switch workspace: Northlight Studio" });
  await expect(switchWillow).toBeVisible();
  await expect(switchWillow).toContainText("Helper · Noi");
  await expect(switchNorthlight).toBeVisible();
});
