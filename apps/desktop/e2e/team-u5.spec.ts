// U5 App Screens (Team, Member tabs, MemberLook 6-head + wear/plain picker, AddMember sentence match, People, Invite, PauseAll).
// Runs in Practice mode and writes light/dark desktop and phone PNGs to testInfo.outputPath for visual inspection.
import { expect, test, type Page, type TestInfo } from "@playwright/test";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  timezoneId: "Asia/Bangkok",
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "th" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

async function startPractice(page: Page, theme: "light" | "dark", lang: "th" | "en" = "th") {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.addInitScript(
    ({ th, lg }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.setItem("manut.theme", th);
      localStorage.setItem("manut.lang", lg);
    },
    { th: theme, lg: lang },
  );
}

async function saveShot(page: Page, testInfo: TestInfo, name: string) {
  await page.mouse.move(1, 1);
  await page.waitForTimeout(150);
  await page.screenshot({ path: testInfo.outputPath(name), animations: "disabled", caret: "initial" });
}

for (const theme of ["light", "dark"] as const) {
  test(`U5 Team, Member tabs, LookEditor (6 heads + wear/plain), People, and PauseAll (${theme})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await startPractice(page, theme, "th");
    await page.goto("/");
    await page.getByTestId("menu-team").click();
    await expect(page.getByTestId("page-team")).toBeVisible();
    await expect(page.getByTestId("team-summary")).toBeVisible();
    await expect(page.getByTestId("team-people")).toBeVisible();
    await saveShot(page, testInfo, `u5-team-${theme}-1440.png`);

    // PauseAll checklist card
    await page.getByTestId("pause-open").click();
    await expect(page.getByTestId("pause-dialog")).toBeVisible();
    await expect(page.getByTestId("pause-steps")).toBeVisible();
    await expect(page.getByTestId("pause-keep")).toBeFocused();
    await saveShot(page, testInfo, `u5-pause-${theme}-1440.png`);
    await page.getByTestId("pause-keep").click();
    await expect(page.getByTestId("pause-dialog")).toHaveCount(0);

    // Member profile: hero + 4 tabs (Work, Style, Powers, Cost) + Edit look
    await page.getByTestId("team-nam").click();
    await expect(page.getByTestId("member-page")).toBeVisible();
    await expect(page.getByTestId("member-hero")).toBeVisible();
    await expect(page.getByTestId("member-tabs")).toBeVisible();
    await saveShot(page, testInfo, `u5-member-work-${theme}-1440.png`);

    await page.getByTestId("member-tab-powers").click();
    await expect(page.getByTestId("member-panel-powers")).toBeVisible();
    await expect(page.getByTestId("member-powers-safety")).toBeVisible();
    await saveShot(page, testInfo, `u5-member-powers-${theme}-1440.png`);

    await page.getByTestId("member-tab-style").click();
    await expect(page.getByTestId("member-panel-style")).toBeVisible();
    await page.getByTestId("member-tab-cost").click();
    await expect(page.getByTestId("member-panel-cost")).toBeVisible();
    await page.getByTestId("member-tab-work").click();

    // Open LookEditor directly from Member hero -> pick head + toggle plain + save round-trip
    await page.getByTestId("member-edit-look").click();
    await expect(page.getByTestId("look-editor")).toBeVisible();
    await expect(page.getByTestId("look-heads")).toBeVisible();
    await expect(page.getByTestId("look-head-manut")).toHaveCount(0);
    await page.getByTestId("look-head-nok").click();
    await page.getByTestId("look-plain-toggle").click();
    await expect(page.getByTestId("look-plain-toggle")).toHaveAttribute("aria-checked", "false");
    await saveShot(page, testInfo, `u5-look-editor-${theme}-1440.png`);
    await page.getByTestId("look-save").click();
    await expect(page.getByTestId("look-editor")).toHaveCount(0);

    // Reopen LookEditor and confirm head + plain persisted (N4-1)
    await page.getByTestId("member-edit-look").click();
    await expect(page.getByTestId("look-head-nok")).toBeChecked();
    await expect(page.getByTestId("look-plain-toggle")).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("look-editor")).toHaveCount(0);

    // Back to Team -> Invite dialog
    await page.getByTestId("member-back").click();
    await expect(page.getByTestId("team-nam")).toBeFocused();
    await page.getByTestId("team-people-invite-open").click();
    await expect(page.getByTestId("team-people-invite-form")).toBeVisible();
    await saveShot(page, testInfo, `u5-invite-${theme}-1440.png`);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("team-people-invite-form")).toHaveCount(0);
  });
}

test("U5 responsive phone viewport (390px) has zero horizontal overflow", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startPractice(page, "light", "th");
  await page.goto("/");
  await page.getByTestId("menu-team").click();
  await expect(page.getByTestId("page-team")).toBeVisible();
  // Collapse the desktop sidebar so the 390px viewport reflects the narrow phone layout cleanly.
  const hide = page.getByTestId("menu-hide");
  if (await hide.isVisible().catch(() => false)) {
    await hide.click();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await saveShot(page, testInfo, "u5-team-light-390.png");

  await page.getByTestId("team-nam").click();
  await expect(page.getByTestId("member-page")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await saveShot(page, testInfo, "u5-member-light-390.png");
});
