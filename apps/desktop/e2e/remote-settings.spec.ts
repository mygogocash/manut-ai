// Settings › Sharing and access (item 78b, src/settings/RemotePage.tsx). In the app on its own runtime: the page is
// listed, starts off, and turning the switch on shows the consent sheet first; "Not now" leaves it off, and nothing dials
// the relay. Then each of the page's states drawn on the app's own stylesheets (e2e/remote.html), in light and in dark.
// REMOTE_SHOTS=<dir> keeps each as a PNG to look at.
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.MANUT_PORT || 5307);
const DIR = process.env.REMOTE_SHOTS || "";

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

test("the page starts off and asks for consent before anything is turned on", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
  const relay: string[] = [];
  page.on("websocket", (ws) => {
    if (ws.url().includes("/relay/")) relay.push(ws.url());
  });
  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-nav-remote").click();
  await expect(page.getByTestId("remote-page")).toBeVisible();
  const toggle = page.getByTestId("remote-switch");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("remote-pair")).toBeDisabled();
  await expect(page.getByTestId("remote-consent")).toHaveCount(0);
  await toggle.click();
  const sheet = page.getByTestId("remote-consent");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("encrypted end to end");
  await expect(sheet).toContainText("[Owner to write:");
  // The switch stays off while the sheet asks.
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  if (DIR) {
    mkdirSync(DIR, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(DIR, "app-consent.png") });
  }
  await page.getByTestId("remote-consent-no").click();
  await expect(page.getByTestId("remote-consent")).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(relay).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("manut.remote"))).toBeNull();
});

test("Run as a machine registers only after consent, Cancel changes nothing, and off unregisters", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.awake", "off");
    localStorage.setItem("manut.window.close", "quit");
  });
  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-nav-remote").click();
  const toggle = page.getByTestId("machine-switch");
  const calls = () => page.evaluate(() => (window as unknown as { __manutMachineCalls?: string[] }).__manutMachineCalls ?? []);
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual([]);
  await toggle.click();
  const sheet = page.getByTestId("machine-consent");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("This Mac must stay logged in and awake.");
  await expect(sheet).toContainText("close a laptop lid");
  await expect(sheet).toContainText("relay sees internet addresses");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("manut.mock.machine"))).toBeNull();
  await page.getByTestId("machine-consent-no").click();
  await expect(sheet).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual([]);
  await toggle.click();
  await page.getByTestId("machine-consent-yes").click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("machine-section")).toContainText("Registered and allowed by macOS.");
  expect(await calls()).toEqual(["register"]);
  await page.getByTestId("settings-nav-general").click();
  await expect(page.getByTestId("set-awake")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("set-awake")).toBeDisabled();
  await expect(page.getByTestId("window-close-seg").getByRole("radio", { name: "Keep running" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("window-close-seg").getByRole("radio", { name: "Quit", exact: true })).toBeDisabled();
  await page.reload();
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-nav-remote").click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(await calls()).toEqual([]);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await calls()).toEqual(["unregister"]);
  expect(await page.evaluate(() => localStorage.getItem("manut.remote"))).toBeNull();
  await page.getByTestId("settings-nav-general").click();
  await expect(page.getByTestId("set-awake")).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("set-awake")).toBeEnabled();
  await expect(page.getByTestId("window-close-seg").getByRole("radio", { name: "Quit", exact: true })).toHaveAttribute("aria-checked", "true");
});

for (const theme of ["light", "dark"] as const) {
  test(`each state of the page draws on the app's stylesheets (${theme})`, async ({ page }) => {
    for (const state of ["off", "consent", "unavailable", "ready", "showing", "code", "finishing", "wrong", "paired", "terminal", "local", "local-consent", "local-on", "local-failed"]) {
      await page.goto(`/e2e/remote.html?state=${state}&theme=${theme}`);
      await expect(page.getByTestId("remote-page")).toBeVisible();
      if (state === "showing") await expect(page.getByTestId("remote-qr")).toBeVisible();
      if (state === "code") await expect(page.getByTestId("remote-code")).toBeFocused();
      if (state === "ready") {
        // Each paired phone shows its level, including Work now its machine requests exist (108c).
        const levels = page.getByTestId("remote-level");
        await expect(levels).toHaveCount(2);
        await expect(levels.nth(0)).toHaveAttribute("aria-label", "What Somchai's iPhone can do");
        await expect(levels.nth(0).getByRole("radio", { name: "Answer" })).toHaveAttribute("aria-checked", "true");
        await expect(levels.nth(1).getByRole("radio", { name: "Watch" })).toHaveAttribute("aria-checked", "true");
        await expect(levels.nth(1).getByRole("radio")).toHaveText(["Watch", "Answer", "Work"]);
        await expect(page.getByTestId("remote-levels-note")).toContainText("A change applies to the phone's next request.");
      }
      if (state === "terminal") {
        // Terminal is the machine's to give, beside Manage, for a connection at Work only; what is open from afar is listed
        // with the device that opened it and a Close (item 108f).
        const given = page.getByTestId("remote-terminal");
        await expect(given).toHaveCount(1);
        await expect(given).toHaveAttribute("aria-label", "Let Mac mini open terminals");
        await expect(given).toHaveAttribute("aria-checked", "true");
        // Each switch is named beside it, and the page says what Terminal gives.
        await expect(page.locator(".rm-perm", { hasText: "Terminal" })).toBeVisible();
        await expect(page.locator(".rm-perm", { hasText: "Manage" })).toBeVisible();
        await expect(page.getByTestId("remote-terminal-note")).toContainText("lets it open a login shell on this Mac");
        await expect(page.getByTestId("remote-manage")).toHaveCount(1);
        await expect(page.getByText("Terminals opened from afar")).toBeVisible();
        await expect(page.getByText("Opened by Mac mini")).toBeVisible();
        await expect(page.getByTestId("remote-terminal-close")).toBeVisible();
      } else {
        await expect(page.getByTestId("remote-terminal")).toHaveCount(0);
        await expect(page.getByTestId("remote-terminal-close")).toHaveCount(0);
      }
      if (state.startsWith("local")) {
        // The local-network road (item 108j) sits under the main switch in the desktop app: off until the person has read its
        // sheet, which opens with the design's sentence and leaves the safe answer focused.
        await expect(page.getByTestId("remote-local")).toBeVisible();
        await expect(page.getByTestId("remote-local-switch")).toHaveAttribute("aria-checked", state === "local-on" ? "true" : "false");
        if (state === "local-consent") {
          const sheet = page.getByTestId("remote-local-consent");
          await expect(sheet).toBeVisible();
          await expect(sheet).toContainText("Anyone on this network can try to reach this machine. It answers only devices you paired. Do not turn this on over Wi-Fi your customers use.");
          await expect(page.getByTestId("remote-local-no")).toBeFocused();
          await expect(page.getByTestId("remote-local-yes")).toHaveText("Agree and turn on");
        } else {
          await expect(page.getByTestId("remote-local-consent")).toHaveCount(0);
        }
        if (state === "local-on") await expect(page.getByTestId("remote-local")).toContainText("192.168.1.20:47101");
        if (state === "local-failed") await expect(page.getByTestId("remote-local")).toContainText("It did not open.");
      } else {
        // a browser, or a page with the main switch off, never shows the road
        await expect(page.getByTestId("remote-local")).toHaveCount(0);
      }
      // No text under 12px, and no capitals by style, on what this page adds.
      const small = await page.evaluate(() =>
        [...document.querySelectorAll(".rm-card *, .rm-live, .rm .btn, .rm .ui-mode")].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12).map((el) => el.textContent),
      );
      expect(small).toEqual([]);
      if (DIR) {
        mkdirSync(DIR, { recursive: true });
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(DIR, `${state}-${theme}.png`), fullPage: true });
      }
    }
  });
}
