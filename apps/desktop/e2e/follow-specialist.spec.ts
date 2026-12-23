// Follow a specialist from a signed reply to the team (UX C03, #1157):
// verifies the connected path from a job-backed signed reply to the specialist panel, linked job, and source thread,
// plus exact draft and keyboard focus restoration on Back across desktop and phone viewports.
import { expect, test, type Page } from "@playwright/test";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT = process.env.FOLLOW_SPECIALIST_SHOT || "";

test.use({
  colorScheme: "light",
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
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function openPimSignedReply(page: Page) {
  await page.goto("/");
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-pim").click();
  await page.getByTestId("member-message").click();
  const link = page.getByTestId("signed-reply-link").first();
  await expect(link).toBeVisible();
  return link;
}

test("follows a signed reply to the specialist panel and linked job, and Back restores draft and focus on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  const link = await openPimSignedReply(page);
  await expect(link).toContainText("Signed by Pim");

  // Stage an unsent draft before leaving the thread
  const composer = page.getByTestId("composer");
  await composer.fill("Keep this unsent follow-up note");
  await expect(composer).toHaveValue("Keep this unsent follow-up note");

  // Follow the signed reply directly to the specialist's team panel
  await link.click();
  const panel = page.getByTestId("member-page");
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("data-member", "pim");
  await expect(page.getByTestId("member-role")).toBeVisible();
  await expect(page.getByTestId("member-current-work")).toBeVisible();
  await expect(page.getByTestId("member-last-update")).toBeVisible();
  await expect(page.getByTestId("member-lead-contact")).toBeVisible();
  await expect(page.getByTestId("member-connected-path")).toBeVisible();
  await expect(page.getByTestId("member-linked-job")).toBeVisible();
  await expect(page.getByTestId("member-back")).toBeFocused();

  if (SHOT) {
    await page.waitForTimeout(150);
    await page.screenshot({ path: SHOT, animations: "disabled" });
  }

  // Open the linked job directly from the specialist panel, then close it with Escape
  await page.getByTestId("member-linked-job").click();
  await expect(page.getByTestId("canvas")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("canvas")).toHaveCount(0);

  // Back restores the exact source thread, unsent draft, and keyboard focus on the signed-reply link
  await page.getByTestId("member-back").click();
  const returnedLink = page.getByTestId("signed-reply-link").first();
  await expect(returnedLink).toBeVisible();
  await expect(returnedLink).toBeFocused();
  await expect(page.getByTestId("composer")).toHaveValue("Keep this unsent follow-up note");
});

test("restores draft and focus when returning from a signed reply on a phone-width viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-pim").click();
  await page.getByTestId("member-message").click();

  const link = page.getByTestId("signed-reply-link").first();
  await expect(link).toBeVisible();
  const composer = page.getByTestId("composer");
  await composer.fill("Phone draft stays put");

  await link.click();
  await expect(page.getByTestId("member-page")).toBeVisible();
  await expect(page.getByTestId("member-back")).toBeFocused();

  await page.getByTestId("member-back").click();
  const returnedLink = page.getByTestId("signed-reply-link").first();
  await expect(returnedLink).toBeVisible();
  await expect(returnedLink).toBeFocused();
  await expect(page.getByTestId("composer")).toHaveValue("Phone draft stays put");
});
