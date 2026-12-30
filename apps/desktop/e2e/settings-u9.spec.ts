// U9 Settings screens: Plan and usage, Your data (accurate storage overview, honest unwired
// bulk-delete state, and Practice-safe delete account row), Under the hood reassurance banner,
// and light/dark + narrow visual captures.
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

test("Your data shows accurate storage banner and non-destructive states when local wipe and sign-in are absent", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("manut.shop", JSON.stringify({ person: "Fon", shop: "Northlight Studio", sells: "", places: [], main: null }));
  });
  await page.goto("/");
  await chatOpen(page);
  await settingsFromMenu(page);

  await page.getByTestId("settings-nav-data").click();
  await expect(page.getByTestId("data-page")).toBeVisible();
  await expect(page.getByTestId("data-encryption-banner")).toContainText("How your data is stored on this computer");
  await expect(page.getByTestId("data-encryption-banner")).toContainText("Connected offline cache is encrypted on macOS using your system keychain.");

  // Unwired local bulk chat cleanup shows quiet Coming soon instead of an active dead-end red button.
  await expect(page.getByTestId("data-delete-chats-soon")).toHaveText("Coming soon");
  await expect(page.getByTestId("data-delete-chats-open")).toHaveCount(0);

  // Practice / unconnected mode shows a non-destructive delete-account note and no red danger button.
  await expect(page.getByTestId("data-delete-account-open")).toHaveCount(0);
  await expect(page.getByTestId("data-delete-account-row")).toContainText("no account to delete");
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

    await openHood(page);
    await page.getByTestId("settings-nav-terminal").click();
    await expect(page.getByTestId("settings-hood-banner")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath(`u9-hood-1280-${theme}.png`) });

    // Narrow / mobile viewport check (zero horizontal overflow).
    await page.getByTestId("settings-nav-data").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`u9-data-390-${theme}.png`) });
  });
}
