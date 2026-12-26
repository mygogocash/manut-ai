// UX B03 (#1154): Accept promotional copy without publishing it, and gate any public post behind a separate
// owner-only `public_post` review with `#1152` accessible confirmation (`TwoStepConfirm`), draft-edit invalidation,
// decline preserving private draft, and single-heading `made-canvas` guardrail.
import { expect, test, type Page } from "@playwright/test";
import { openMenuPage } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_DIR = process.env.MANUT_SHOT_DIR || "";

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

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function openPromoPost(page: Page) {
  await page.goto("/");
  await openMenuPage(page, "artifacts");
  await expect(page.getByTestId("made-list")).toBeVisible();
  const postRow = page.locator('[data-testid="made-item"][data-kind="post"]').first();
  await expect(postRow).toBeVisible();
  await postRow.click();
  await expect(page.getByTestId("made-canvas")).toBeVisible();
  await expect(page.getByTestId("promo-private-panel")).toBeVisible();
}

test("accepting promotional copy keeps it private with zero dispatch; separate public_post review disarms on edit and publishes once", async ({ page }) => {
  const api: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) api.push(`${r.method()} ${r.url()}`);
  });

  await openPromoPost(page);

  // Guardrail: made-canvas keeps strictly 1 heading.
  await expect(page.getByTestId("made-canvas").getByRole("heading")).toHaveCount(1);

  // 1. Accepting private copy sends 0 dispatches and opens no publish review.
  await page.getByTestId("promo-accept-private").click();
  await expect(page.getByTestId("promo-status-tag")).toHaveText("Accepted privately");
  await expect(page.getByTestId("promo-publish-review")).toHaveCount(0);
  await expect(page.getByTestId("promo-private-panel")).toHaveAttribute("data-dispatch-count", "0");

  // 2. Open separate named public_post review showing channel, audience, image version, and exact text.
  await page.getByTestId("promo-open-publish").click();
  const review = page.getByTestId("promo-publish-review");
  await expect(review).toBeVisible();
  await expect(review).toHaveAttribute("data-kind", "public_post");
  await expect(page.getByTestId("promo-review-channel")).toHaveText("Instagram Feed");
  await expect(page.getByTestId("promo-review-audience")).toHaveText("Public page followers");
  await expect(page.getByTestId("promo-review-image")).toHaveText("Image v1");
  await expect(page.getByTestId("promo-review-text")).toContainText("The spring portfolio is almost here.");

  if (SHOT_DIR) {
    await review.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await page.screenshot({ path: `${SHOT_DIR}/ux-1154-promo-publish-light.png` });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.waitForTimeout(100);
    await page.screenshot({ path: `${SHOT_DIR}/ux-1154-promo-publish-dark.png` });
    await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  }

  // 3. Arm Step 1, then edit the private copy: Step 1 synchronously disarms and revision bumps to #2.
  await page.getByTestId("promo-confirm-step1").click();
  await expect(page.getByTestId("promo-confirm-step2")).toBeVisible();

  await page.getByTestId("promo-edit-toggle").click();
  await page.getByTestId("promo-edit-text").fill("Spring studio preview opens Friday. Reserve a slot today.");
  await page.getByTestId("promo-edit-image").selectOption("promo-img-v2");
  await page.getByTestId("promo-edit-save").click();

  await expect(page.getByTestId("promo-confirm-step2")).toHaveCount(0);
  await expect(page.getByTestId("promo-review-invalidated")).toBeVisible();
  await expect(review).toHaveAttribute("data-revision", "2");
  await expect(page.getByTestId("promo-review-image")).toHaveText("Image v2");
  await expect(page.getByTestId("promo-private-panel")).toHaveAttribute("data-dispatch-count", "0");

  // 4. Decline keeps private draft intact with zero dispatch.
  await page.getByTestId("promo-review-decline").click();
  await expect(page.getByTestId("promo-publish-review")).toHaveCount(0);
  await expect(page.getByTestId("promo-private-panel")).toHaveAttribute("data-dispatch-count", "0");
  await expect(page.getByTestId("made-canvas")).toContainText("Spring studio preview opens Friday.");

  // 5. Re-open publish review and complete accessible 2-step confirmation: simulated publish happens once.
  await page.getByTestId("promo-open-publish").click();
  await page.getByTestId("promo-confirm-step1").click();
  await page.getByTestId("promo-confirm-step2").click();
  await expect(page.getByTestId("promo-status-tag")).toHaveText("Published (simulated)");
  await expect(page.getByTestId("promo-private-panel")).toHaveAttribute("data-dispatch-count", "1");
  expect(api).toEqual([]);
});
