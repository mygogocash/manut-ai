// Where the keyboard goes when the Settings window closes, in the light and the dark theme, by each way out the window has
// (README.md, "The Settings window"). The window's own code says every way out gives a keyboard that is nowhere to the
// person's name in the sidebar (apps/desktop/src/settings/window/SettingsWindow.tsx:42-50); the desktop's own browser spec
// checks Esc in the default theme only (apps/desktop/e2e/settings-window.spec.ts). This checks the rest, and that closing
// keeps the theme the window opened in.
import { createRequire } from "node:module";

// The desktop's own copy of Playwright, the one its runner loads: a second copy would refuse to register these tests.
const require = createRequire(new URL("../../../../../apps/desktop/package.json", import.meta.url));
const { expect, test } = require("@playwright/test");

const THEMES = ["light", "dark"];
/** What holds the keyboard: its test id, else its tag, so a failure says where the keyboard went instead of only that it left. */
const focused = (page) => page.evaluate(() => {
  const el = document.activeElement;
  return el?.getAttribute("data-testid") ?? el?.tagName ?? "nothing";
});
const onMac = (page) => page.evaluate(() => /Mac/.test(navigator.platform));
const WAYS_OUT = {
  Esc: (page) => page.keyboard.press("Escape"),
  "the close button": (page) => page.getByTestId("settings-close").click(),
  // the dimmed back, at a corner the centred window never covers
  "a press outside": (page) => page.getByTestId("settings-scrim").click({ position: { x: 8, y: 8 } }),
  "⌘,": async (page) => page.keyboard.press((await onMac(page)) ? "Meta+Comma" : "Control+Comma"),
};

test.describe("the Settings window gives the keyboard back to the person's name", () => {
  for (const theme of THEMES) {
    for (const [way, leave] of Object.entries(WAYS_OUT)) {
      test(`${theme} theme, closed by ${way}`, async ({ page }) => {
        await page.addInitScript((chosen) => localStorage.setItem("manut.theme", chosen), theme);
        await page.goto("/");
        // the start is done when the menu marks the open chat (e2e/start.ts, chatOpen)
        await expect(page.locator('[data-testid^="menu-member-"][aria-current="page"], [data-testid="menu-team"][aria-current="page"], [data-testid="menu-manut"][aria-current="page"]')).toHaveCount(1);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        // the person's name opens the account menu, whose first item is Settings (e2e/start.ts, settingsFromMenu)
        await page.getByTestId("nav-settings").click();
        await page.getByTestId("acct-settings").click();
        const win = page.getByTestId("settings-window");
        await expect(win).toBeVisible();
        await expect(win.locator(".st-nav")).toBeVisible();
        await expect(page.getByRole("tab", { selected: true })).toBeFocused();
        await leave(page);
        await expect(win).toHaveCount(0);
        // the theme first, so it is measured on every way out, even one that loses the keyboard
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect.poll(() => focused(page)).toBe("nav-settings");
      });
    }
  }
});
