// The owner's workspace and their own devices in Practice (item 237u; src/settings/WorkspaceRows.tsx, src/pages/OwnDevices.tsx),
// as a person reaches them: Settings › General's "This workspace" group renames the workspace on Enter, and its "Delete
// workspace…" row opens a page that offers a copy first and then the link, which Practice says it cannot mail, so nothing is
// ever said to be sent. Settings › Security lists the person's own devices with this one first and marked, asks before a
// sign-out, and signs out only the device asked about. Practice is the app's own runtime, so the page asks for it.
import { expect, test } from "@playwright/test";
import { settingsFromMenu } from "./start";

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

/** 9 December 2026, 17:00 in Bangkok, so the device lines never depend on the hour the suite runs at. */
const NOW = new Date("2026-12-09T10:00:00Z");

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    // The stand-in shell's save dialog answers as if the person saved (src/sessions/host.mock.ts, `saveJson`).
    (window as unknown as { __manutSaveCsv: string }).__manutSaveCsv = "saved";
  });
  await page.goto("/");
  await settingsFromMenu(page);
});

test("renames the workspace on Enter, and refuses a name over the limit with nothing saved", async ({ page }) => {
  const field = page.getByTestId("workspace-name");
  await expect(page.getByTestId("workspace-group")).toBeVisible();
  await field.fill("a".repeat(81));
  await expect(page.getByTestId("workspace-name-note")).toHaveText("That is 1 characters too long.");
  await field.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("Northlight Studio Lab");
  await field.press("Enter");
  await expect(page.getByTestId("workspace-name-note")).toHaveText("Saved");
  await expect(field).toHaveValue("Northlight Studio Lab");
});

test("the delete page offers the copy first, saves it, and never says a link was sent", async ({ page }) => {
  await page.getByTestId("workspace-delete-open").click();
  const pageEl = page.getByTestId("workspace-delete");
  await expect(pageEl).toBeVisible();
  await expect(page.getByTestId("settings-nav-general")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("workspace-delete-keep")).toBeFocused();
  // The copy's section comes before the ask's.
  const order = await pageEl.evaluate((el) =>
    [...el.querySelectorAll('[data-testid="workspace-copy"], [data-testid="workspace-send"]')].map((e) => e.getAttribute("data-testid")),
  );
  expect(order).toEqual(["workspace-copy", "workspace-send"]);
  await page.getByTestId("workspace-copy-save").click();
  await expect(page.getByTestId("workspace-copy-said")).toHaveText("The copy was saved.");
  const saves = await page.evaluate(() => ((window as unknown as { __manutSessionCalls?: { op: string; name?: string }[] }).__manutSessionCalls ?? []).filter((c) => c.op === "saveJson"));
  expect(saves.map((c) => c.name)).toEqual(["Your workspace.json"]);
  await page.getByTestId("workspace-send-link").click();
  await expect(page.getByTestId("workspace-send-said")).toHaveText("Practice has no email, so no link is sent. Signed in, the link is mailed to you.");
  await expect(page.getByTestId("workspace-send-said")).not.toContainText("We sent");
  await page.getByTestId("workspace-delete-keep").click();
  await expect(page.getByTestId("workspace-group")).toBeVisible();
});

test("Security lists this device first, asks before a sign-out, and signs out only the one asked about", async ({ page }) => {
  await page.getByTestId("settings-nav-security").click();
  const own = page.getByTestId("own-devices");
  await expect(own).toBeVisible();
  const devices = own.getByTestId("own-device");
  await expect(devices).toHaveCount(2);
  await expect(devices.nth(0)).toContainText("This device");
  await expect(devices.nth(0).getByTestId("own-sign-out")).toHaveCount(0);
  await expect(devices.nth(1)).toContainText("iPhone");

  await devices.nth(1).getByTestId("own-sign-out").click();
  await expect(page.getByTestId("own-question")).toContainText("Sign out on iPhone?");
  await expect(page.getByTestId("own-keep")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("own-question")).toHaveCount(0);
  await expect(page.getByTestId("settings-window")).toBeVisible();
  await expect(devices).toHaveCount(2);

  await devices.nth(1).getByTestId("own-sign-out").click();
  await page.getByTestId("own-yes").click();
  await expect(page.getByTestId("own-notice")).toHaveText("iPhone was signed out.");
  await expect(devices).toHaveCount(1);
  await expect(page.getByTestId("own-only")).toHaveText("Only this device is signed in.");
});
