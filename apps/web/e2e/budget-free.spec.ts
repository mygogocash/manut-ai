import { expect, test } from "./fixtures";

// The Settings sheet's budget for a workspace spending within the free allowance (item 305c), on every phone project, in light
// and dark, in each language the phone has: the limit row is named as the free allowance, shows the cap `GET /v1/budget` gave
// in baht, and fits the screen; a counted-in workspace keeps "Monthly limit". The page is e2e/budget-sheet.tsx.
// `MANUT_BUDGET_SHOTS=<folder>` saves a picture of each, for a person to look at.

const shots = process.env.MANUT_BUDGET_SHOTS;
const FREE_LIMIT: Record<string, string> = {
  en: "Free allowance this month",
  ja: "今月の無料枠",
  ko: "이번 달 무료 한도",
  zh: "本月免费额度",
};

for (const scheme of ["light", "dark"] as const) {
  test.describe(`The free allowance in Settings, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    for (const [lang, label] of Object.entries(FREE_LIMIT)) {
      test(`names the free allowance and its cap in ${lang}, within the screen`, async ({ page }, info) => {
        await page.goto(`/e2e/budget-sheet.html?free=1&lang=${lang}`);
        const limit = page.getByTestId("settings-budget-limit");
        await expect(limit).toContainText(label);
        await expect(limit).toContainText("฿20");
        await expect(page.getByTestId("settings-budget-used")).toContainText("฿12.75");
        const screen = page.viewportSize()?.width ?? 0;
        expect(screen).toBeGreaterThan(0);
        const box = await limit.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(screen + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen + 1);
        if (shots) {
          await page.screenshot({ path: `${shots}/${[info.project.name, "free", lang, scheme].join("-").replace(/[^\w%-]+/g, "_")}.png` });
        }
      });
    }

    test("keeps Monthly limit for a counted-in workspace", async ({ page }) => {
      await page.goto("/e2e/budget-sheet.html");
      const limit = page.getByTestId("settings-budget-limit");
      await expect(limit).toContainText("Monthly limit");
      await expect(limit).toContainText("฿200");
      await expect(limit).not.toContainText("Free allowance");
    });
  });
}
