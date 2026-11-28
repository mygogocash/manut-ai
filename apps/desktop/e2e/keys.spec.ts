// Item 99: the person sets an app-wide shortcut in Settings › General › Keyboard. Change waits for the new keys, and nothing
// else takes them meanwhile (the palette does not open); keys another action has are refused with why; the new keys work at
// once and after a reload (kept on this Mac); Reset all puts every default back.
import { expect, test } from "@playwright/test";
import { usePlatform } from "./term-find-helpers";
import { chatOpen } from "./start";

test("a shortcut set in Settings: refused when taken, works at once and after a reload, and Reset all puts it back", async ({ page }) => {
  await usePlatform(page);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("__keys")) {
      sessionStorage.setItem("__keys", "1");
      localStorage.removeItem("manut.keys");
    }
  });
  await page.goto("/");
  await chatOpen(page);
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const mod = mac ? "Meta" : "Control";
  const shown = (k: string) => (mac ? `⌘${k}` : `Ctrl+${k}`);

  await page.keyboard.press(`${mod}+,`);
  await expect(page.getByTestId("settings-view")).toBeVisible();
  await expect(page.getByTestId("keys-nav-back").getByTestId("keys-now")).toHaveText(shown("["));
  await expect(page.getByTestId("keys-nav-forward").getByTestId("keys-now")).toHaveText(shown("]"));
  const row = page.getByTestId("keys-details");
  await expect(row.getByTestId("keys-now")).toHaveText(shown("."));

  // Change, then the palette's keys: refused, and the palette did not open behind
  await row.getByTestId("keys-change").click();
  await expect(row.getByTestId("keys-wait")).toBeVisible();
  await page.keyboard.press(`${mod}+k`);
  await expect(page.getByTestId("keys-refused")).toHaveText(`${shown("K")} is already used for Command palette: go anywhere, do anything.`);
  await expect(page.getByTestId("palette")).toHaveCount(0);
  // then free keys: set
  await page.keyboard.press(`${mod}+b`);
  await expect(row.getByTestId("keys-now")).toHaveText(shown("B"));
  await expect(row.getByTestId("keys-reset")).toBeVisible();

  // they work at once: Details opens from the chat, and the button that opens it names the new key, not the one it came with
  await page.keyboard.press(`${mod}+,`);
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
  await expect(page.getByTestId("who")).toHaveAttribute("title", `Details (${shown("B")})`);
  const details = page.getByTestId("details");
  await page.keyboard.press(`${mod}+b`);
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBe(300);
  await page.keyboard.press(`${mod}+b`);
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBeLessThan(2);

  // and after a reload, from this Mac's storage
  await page.reload();
  await chatOpen(page);
  await page.keyboard.press(`${mod}+b`);
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBe(300);

  // Reset all: the default is back, in the list and in the button's tooltip
  await page.keyboard.press(`${mod}+,`);
  await page.getByTestId("keys-reset-all").click();
  await expect(page.getByTestId("keys-details").getByTestId("keys-now")).toHaveText(shown("."));
  await expect(page.getByTestId("keys-reset-all")).toHaveCount(0);
  await page.keyboard.press(`${mod}+,`);
  await expect(page.getByTestId("who")).toHaveAttribute("title", `Details (${shown(".")})`);
  await page.keyboard.press(`${mod}+,`);

  // the key sheet's own key is on the list like the others (item 167d): ⌘/ to begin with, settable, and its button opens the sheet
  await expect(page.getByTestId("keys-key-sheet").getByTestId("keys-now")).toHaveText(shown("/"));
  await page.getByTestId("keys-sheet-open").click();
  await expect(page.getByTestId("keysheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("keysheet")).toHaveCount(0);
  await page.getByTestId("keys-key-sheet").getByTestId("keys-change").click();
  await page.keyboard.press(`${mod}+u`);
  await expect(page.getByTestId("keys-key-sheet").getByTestId("keys-now")).toHaveText(shown("U"));
  await page.keyboard.press(`${mod}+/`);
  await expect(page.getByTestId("keysheet")).toHaveCount(0);
  await page.keyboard.press(`${mod}+u`);
  await expect(page.getByTestId("keysheet")).toBeVisible();
});

test("back and forward can be changed, shown in the sheet, kept after reload, and reset", async ({ page }) => {
  await usePlatform(page);
  await page.goto("/");
  await chatOpen(page);
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const mod = mac ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+,`);
  for (const [action, key] of [["nav-back", "u"], ["nav-forward", "y"]]) {
    await page.getByTestId(`keys-${action}`).getByTestId("keys-change").click();
    await page.keyboard.press(`${mod}+Shift+${key}`);
    await expect(page.getByTestId(`keys-${action}`).getByTestId("keys-now")).toHaveText(mac ? `⇧⌘${key.toUpperCase()}` : `Ctrl+Shift+${key.toUpperCase()}`);
  }
  await page.getByTestId("menu-home").click();
  await page.getByTestId("menu-code").click();
  await page.keyboard.press(`${mod}+Shift+u`);
  await expect(page.getByTestId("page-home")).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+y`);
  await expect(page.getByTestId("page-code")).toBeVisible();
  await page.keyboard.press(`${mod}+/`);
  await page.getByTestId("keysheet-input").fill("go");
  for (const [action, key] of [["nav-back", "U"], ["nav-forward", "Y"]]) {
    await expect(page.locator(`[data-row="key:${action}"]`).getByTestId("keysheet-keys")).toHaveText(mac ? `⇧⌘${key}` : `Ctrl+Shift+${key}`);
  }
  await page.keyboard.press("Escape");
  await page.reload();
  await chatOpen(page);
  await page.getByTestId("menu-home").click();
  await page.getByTestId("menu-code").click();
  await page.keyboard.press(`${mod}+Shift+u`);
  await expect(page.getByTestId("page-home")).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+y`);
  await expect(page.getByTestId("page-code")).toBeVisible();
  await page.keyboard.press(`${mod}+,`);
  await page.getByTestId("keys-reset-all").click();
  await expect(page.getByTestId("keys-nav-back").getByTestId("keys-now")).toHaveText(mac ? "⌘[" : "Ctrl+[");
  await expect(page.getByTestId("keys-nav-forward").getByTestId("keys-now")).toHaveText(mac ? "⌘]" : "Ctrl+]");
});
