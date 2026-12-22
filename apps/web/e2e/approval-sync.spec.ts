import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { findProblems } from "./layout";

// Cross-device approval consistency and explicit unsupported-route browser checks (UX X03, #1127).
// Runs in real WebKit (iPhone) and Chromium (Android) viewports across light and dark themes:
// - Verifies deferred deep links (#1006, #1007, #1012) show an explicit calm notice with zero secret leakage,
//   no premature deep-link activation, zero layout overflow, and keyboard recovery to Home / Needs you.
// - Verifies owner vs helper permission boundaries and single-settle approval behavior in Needs you.

const EMAIL = "noi@khaosoi.example";
const CODE = "123456";
const SHOTS_DIR = process.env.MANUT_X03_SHOTS;

/** Matches e2e/shell.spec.ts so layout.ts measures the full shell cleanly without false fold clipping. */
async function unroll(page: Page): Promise<void> {
  await page.addStyleTag({
    content: ".pf.pf-shell, .pf-shell .pf-main, .pf-shell .ps-body, .pf-shell .pf-scroll { height: auto !important; max-height: none !important; overflow: visible !important; }",
  });
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`approval sync and unsupported routes (${scheme})`, () => {
    test.use({ colorScheme: scheme });

    test("explicitly handles deferred deep links without leaking tokens, supports keyboard recovery, and settles one approval once", async ({ page }, info) => {
      // Open a deferred deep-link hash carrying a sensitive token parameter before signing in.
      await page.goto("/app/?shell=1#approval/req-42?token=secret-demo-token");
      const notice = page.getByTestId("shell-unsupported-route");
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(/isn't supported here yet/i);
      // Secret token parameter must never appear anywhere in the rendered document.
      await expect(page.locator("body")).not.toContainText("secret-demo-token");

      const width = page.viewportSize()?.width ?? 0;
      expect(width).toBeGreaterThan(0);
      // Verify no horizontal overflow and that the recovery control meets the 44px touch target floor.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      const homeBtn = notice.getByRole("button", { name: "Home", exact: true });
      const box = await homeBtn.boundingBox();
      expect(box && box.height >= 44).toBe(true);

      if (SHOTS_DIR) {
        const tag = `${info.project.name}-${scheme}-unsupported-route`.replace(/[^\w-]+/g, "_");
        await page.screenshot({ path: `${SHOTS_DIR}/${tag}.png` });
      }

      // Keyboard recovery: focus Home button on the notice and activate with Enter to clear the unsupported hash.
      await homeBtn.focus();
      await page.keyboard.press("Enter");
      await expect(notice).toBeHidden();
      await expect(page).toHaveURL(/#today$/);

      // Sign in to practice workspace and open Needs you.
      await page.getByLabel("Email").fill(EMAIL);
      await page.getByRole("button", { name: "Send code", exact: true }).click();
      await page.getByLabel("6-digit code").fill(CODE);
      await page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Fon$/ }).waitFor();

      await page.getByTestId("phone-home-needs").click();
      await page.getByTestId("shell-back").waitFor();

      // Helper-restricted request shows owner-only permission notice with no approve button.
      await expect(
        page.getByText("Only the owner can approve changes to the workspace's own records. It waits for Lek.").filter({ visible: true }).first(),
      ).toBeVisible();

      // Approve the first visible owner-permitted request once: buttons disappear and Practice confirmation stays honest.
      const firstApprove = page.locator("[data-ask] button", { hasText: /^Approve$/ }).filter({ visible: true }).first();
      await expect(firstApprove).toBeVisible();
      const firstAskId = await firstApprove.locator("xpath=ancestor::article[@data-ask]").getAttribute("data-ask");
      expect(firstAskId).toBeTruthy();
      const settledCard = page.locator(`article[data-ask="${firstAskId}"]`).filter({ visible: true }).first();
      await firstApprove.click();
      await expect(settledCard.getByText("Approved. Practice sends nothing.")).toBeVisible();
      await expect(settledCard.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

      if (SHOTS_DIR) {
        const tag = `${info.project.name}-${scheme}-needs-settled`.replace(/[^\w-]+/g, "_");
        await page.screenshot({ path: `${SHOTS_DIR}/${tag}.png` });
      }

      // Trigger another deferred deep link while signed in, measure full shell layout, and recover to Needs you via keyboard.
      await page.evaluate(() => {
        window.location.hash = "#task/t-99?secret=should-never-show";
      });
      const signedInNotice = page.getByTestId("shell-unsupported-route");
      await expect(signedInNotice).toBeVisible();
      await expect(page.locator("body")).not.toContainText("should-never-show");

      if (SHOTS_DIR) {
        const tag = `${info.project.name}-${scheme}-signedin-unsupported`.replace(/[^\w-]+/g, "_");
        await page.screenshot({ path: `${SHOTS_DIR}/${tag}.png` });
      }

      const needsRecovery = signedInNotice.getByRole("button", { name: "Needs you", exact: true });
      await needsRecovery.focus();
      await page.keyboard.press("Enter");
      await expect(signedInNotice).toBeHidden();
      await expect(page).toHaveURL(/#needs$/);

      await unroll(page);
      expect(await findProblems(page, width)).toEqual([]);
    });
  });
}
