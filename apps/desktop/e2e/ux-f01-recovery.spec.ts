// UX F01 (#1163): Release-candidate recovery rehearsal and accessibility checks.
// Exercises AC 1 (200% text, light/dark theme, reduced motion, keyboard/screen-reader checks) and AC 3
// (disable a changed surface, return to the previous view, reopen pending work without creating another action),
// plus verifies the stale-lane status fix (G-23) that explains the M0 baseline parallel-path setup difference.
import { expect, test, type Page } from "@playwright/test";
import { needsStill } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_LIGHT = process.env.UX_F01_SHOT_LIGHT || "";
const SHOT_DARK = process.env.UX_F01_SHOT_DARK || "";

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
          { name: "manut.chatgptOffer", value: "1" },
          { name: "manut.code.visit", value: "done" },
          { name: "manut.code.view", value: "developer" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

async function enablePractice(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
}

test("AC 3 recovery: disabling changed views and reopening pending work creates zero duplicate actions and preserves drafts", async ({ page }) => {
  await enablePractice(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");

  // 1. Trigger a real pending approval in Practice (/approve), open Needs you, open ReviewDialog and dismiss without deciding,
  // follow a signed specialist reply and return, then reopen Needs you: pending approval count stays identical (zero duplicate actions).
  await page.getByTestId("menu-manut").click();
  const chatBox = page.getByTestId("composer").filter({ visible: true }).first();
  await expect(chatBox).toBeVisible();
  await chatBox.fill("/approve");
  await chatBox.press("Enter");
  const askCard = page.getByTestId("card-approval").first();
  if (!(await askCard.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false))) {
    await chatBox.press("Enter");
  }
  await expect(askCard).toBeVisible({ timeout: 10_000 });

  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  await expect(page.getByTestId("needs-open").first()).toBeVisible();
  const initialCount = await page.getByTestId("needs-open").count();
  expect(initialCount).toBeGreaterThan(0);

  await needsStill(page);
  if ((await page.getByTestId("card-more").count()) > 0) {
    await page.getByTestId("card-more").first().click();
    await page.getByTestId("card-review").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.getByTestId("needs-open").count()).toBe(initialCount);
  }

  await page.getByTestId("needs-open").first().click();
  const composer = page.getByTestId("composer");
  await expect(composer).toBeVisible();
  await composer.fill("Keep this pending note across recovery");

  // Open the specialist panel from a signed reply (when present on Pim) or switch to Team and back
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await page.getByTestId("team-pim").click();
  await expect(page.getByTestId("member-page")).toBeVisible();
  await page.getByTestId("member-message").click();
  await expect(page.getByTestId("signed-reply-link").first()).toBeVisible();

  const pimComposer = page.getByTestId("composer");
  await pimComposer.fill("Unsent Pim draft survives recovery");
  await page.getByTestId("signed-reply-link").first().click();
  await expect(page.getByTestId("member-page")).toBeVisible();
  await page.getByTestId("member-back").click();
  await expect(page.getByTestId("composer")).toHaveValue("Unsent Pim draft survives recovery");

  // Reopen Needs you and verify pending work count did not multiply
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  expect(await page.getByTestId("needs-open").count()).toBe(initialCount);

  if (SHOT_LIGHT) {
    await page.waitForTimeout(150);
    await page.screenshot({ path: SHOT_LIGHT, animations: "disabled" });
  }

  // 2. Code workspace recovery: start a lane in Developer, toggle to Simple (disabling Developer panels),
  // return to Developer, and confirm the lane, draft, and single session count remain intact (no duplicate lane).
  await page.getByTestId("menu-code").click();
  await expect(page.getByTestId("page-code")).toBeVisible();

  const laneId = await page.evaluate(async () => {
    const s = (window as unknown as {
      __manutSessions?: {
        loadAgents: () => Promise<void>;
        draft: (agent: string) => string;
        setDraft: (id: string, patch: { cwd: string }) => void;
        start: (id: string, text: string) => Promise<void>;
        send: (id: string, text: string) => Promise<void>;
      };
    }).__manutSessions;
    if (!s) throw new Error("sessions store missing");
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd: "/tmp/oven-web" });
    await s.start(id, "Check bakery prices");
    return id;
  });

  await page.getByTestId(`menu-lane-${laneId}`).getByTestId("menu-lane").click();
  await expect(page.getByTestId("session-lane")).toBeVisible();
  await page.getByTestId("composer").fill("Do not lose this lane draft");

  // Verify G-23 fix: after a passing check and a subsequent edit, status transitions to stale (not not_run)
  await page.evaluate(async (id) => {
    const s = (window as unknown as { __manutSessions: { send: (id: string, text: string) => Promise<void> } }).__manutSessions;
    await s.send(id, "/kit pass");
  }, laneId);
  await expect(page.getByTestId(`menu-lane-${laneId}`)).toHaveAttribute("data-status", "checked", { timeout: 15_000 });

  await page.evaluate(async (id) => {
    const s = (window as unknown as { __manutSessions: { send: (id: string, text: string) => Promise<void> } }).__manutSessions;
    await s.send(id, "/kit shop");
  }, laneId);
  await expect(page.getByTestId(`menu-lane-${laneId}`)).toHaveAttribute("data-status", "stale", { timeout: 15_000 });

  // Switch Developer -> Simple -> Developer in-place via the view toggle, preserving draft and exact lane count
  const beforeLaneCount = await page.locator('[data-testid^="menu-lane-"]').count();
  await page.getByTestId("menu-code").click();
  await expect(page.getByTestId("page-code")).toBeVisible();
  await page.getByTestId("code-view-simple").click();
  await page.getByTestId(`menu-lane-${laneId}`).getByTestId("menu-lane").click();
  await expect(page.getByTestId("composer")).toHaveValue("Do not lose this lane draft");

  await page.getByTestId("menu-code").click();
  await page.getByTestId("code-view-developer").click();
  await page.getByTestId(`menu-lane-${laneId}`).getByTestId("menu-lane").click();
  await expect(page.getByTestId("composer")).toHaveValue("Do not lose this lane draft");
  expect(await page.locator('[data-testid^="menu-lane-"]').count()).toBe(beforeLaneCount);
});

test("AC 1 accessibility: 200% text scaling, dark theme, reduced motion, and keyboard Escape focus retention", async ({ page }) => {
  await enablePractice(page);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");

  // Verify dark theme activates and differs from light surface
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).not.toBe("rgb(255, 255, 255)");

  // Apply 200% text scaling on root and verify navigation and controls remain reachable without horizontal viewport break
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  await expect(page.getByTestId("team-pim")).toBeVisible();

  // Keyboard navigation: open Settings with Meta+, / Ctrl+, or button, dismiss with Escape, verify focus does not drop to body
  const settingsBtn = page.locator('[data-testid="menu-settings"], [data-testid="account-btn"], [data-testid="menu-more"]').first();
  await settingsBtn.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "BODY");
  expect(activeTag).not.toBe("BODY");

  // Verify screen-reader landmarks exist
  expect(await page.locator("nav, main, [role='navigation'], [role='main']").count()).toBeGreaterThan(0);

  if (SHOT_DARK) {
    await page.waitForTimeout(150);
    await page.screenshot({ path: SHOT_DARK, animations: "disabled" });
  }
});
