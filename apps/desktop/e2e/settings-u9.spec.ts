// U9 Settings screens: Plan and usage, Your data (with typed-workspace-name Delete all chats gate),
// Under the hood reassurance banner, and light/dark + narrow visual captures.
import { expect, test } from "@playwright/test";
import { chatOpen, openHood, settingsFromMenu } from "./start";

test("Plan and usage shows current mode with zero prices and navigates to Manut's AI", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  await settingsFromMenu(page);

  await page.getByTestId("settings-nav-plan").click();
  await expect(page.getByTestId("plan-page")).toBeVisible();
  await expect(page.getByTestId("settings-title")).toHaveText("Plan and usage");
  await expect(page.getByTestId("plan-no-charge-banner")).toContainText("Paid plans are not on sale yet");
  const text = await page.getByTestId("plan-page").innerText();
  expect(text).not.toMatch(/฿|\$|USD|THB|\/\s*mo|per month/i);

  await page.getByTestId("plan-open-ai").click();
  await expect(page.getByTestId("settings-page-ai")).toBeVisible();
});

test("Your data shows encryption banner and enforces typed workspace-name gate on Delete all chats", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("manut.shop", JSON.stringify({ person: "Fon", shop: "Northlight Studio", sells: "", places: [], main: null }));
  });
  await page.goto("/");
  await chatOpen(page);
  await settingsFromMenu(page);

  await page.getByTestId("settings-nav-data").click();
  await expect(page.getByTestId("data-page")).toBeVisible();
  await expect(page.getByTestId("data-encryption-banner")).toContainText("Encrypted on this computer");

  const opener = page.getByTestId("data-delete-chats-open");
  await opener.click();
  const dialog = page.getByTestId("delete-all-dialog");
  await expect(dialog).toBeVisible();
  const input = page.getByTestId("delete-all-input");
  await expect(input).toBeFocused();

  await input.fill("Wrong Workspace");
  await page.getByTestId("delete-all-confirm").click();
  await expect(page.getByTestId("delete-all-error")).toBeVisible();
  await expect(input).toHaveAttribute("aria-invalid", "true");

  await input.fill("Northlight Studio");
  await page.getByTestId("delete-all-confirm").click();
  await expect(page.getByTestId("delete-all-status")).toContainText("Workspace name confirmed.");

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("Under the hood pages show the quiet reassurance banner and hide it during search", async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  await settingsFromMenu(page);
  await openHood(page);

  await page.getByTestId("settings-nav-terminal").click();
  await expect(page.getByTestId("settings-page-terminal")).toBeVisible();
  await expect(page.getByTestId("settings-hood-banner")).toBeVisible();

  await page.getByTestId("settings-search").fill("font");
  await expect(page.getByTestId("settings-hood-banner")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`visual captures: settings U9 in ${theme} (desktop and narrow)`, async ({ page }, testInfo) => {
    await page.addInitScript((th) => {
      localStorage.setItem("manut.theme", th);
      localStorage.setItem("manut.lang", "th");
      localStorage.setItem("manut.shop", JSON.stringify({ person: "ฝน", shop: "บ้านกาแฟ", sells: "", places: [], main: null }));
    }, theme);

    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await chatOpen(page);
    await settingsFromMenu(page);
    await expect(page.getByTestId("settings-window")).toBeVisible();
    await page.waitForTimeout(350);
    await page.screenshot({ path: testInfo.outputPath(`u9-general-1280-${theme}.png`) });

    await page.getByTestId("settings-nav-plan").click();
    await expect(page.getByTestId("plan-page")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath(`u9-plan-1280-${theme}.png`) });

    await page.getByTestId("settings-nav-data").click();
    await expect(page.getByTestId("data-page")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath(`u9-data-1280-${theme}.png`) });

    await page.getByTestId("data-delete-chats-open").click();
    await expect(page.getByTestId("delete-all-dialog")).toBeVisible();
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath(`u9-delete-all-1280-${theme}.png`) });
    await page.keyboard.press("Escape");

    // Narrow / mobile viewport check (zero horizontal overflow).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`u9-data-390-${theme}.png`) });
  });
}
