// Item 99: the person sets a shortcut in Settings › Shortcuts. Change waits for the new keys, and nothing else takes them
// meanwhile (the palette does not open); keys another action has are refused with why; the new keys work at once and after a
// reload (kept on this Mac); Reset all puts every default back. An action can have more keys (Add a key, a mark to remove one),
// a key another action has can be used here instead, and the team's nine, the scripts' nine and Stop are keys to set too.
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { usePlatform } from "./term-find-helpers";
import { chatOpen, openSettings, shortcutsPage } from "./start";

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
  await shortcutsPage(page);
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
  await shortcutsPage(page);
  await page.getByTestId("keys-reset-all").click();
  await expect(page.getByTestId("keys-details").getByTestId("keys-now")).toHaveText(shown("."));
  await expect(page.getByTestId("keys-reset-all")).toHaveCount(0);
  await page.keyboard.press(`${mod}+,`);
  await expect(page.getByTestId("who")).toHaveAttribute("title", `Details (${shown(".")})`);
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);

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
  await shortcutsPage(page);
  for (const [action, key] of [["nav-back", "u"], ["nav-forward", "y"]]) {
    await page.getByTestId(`keys-${action}`).getByTestId("keys-change").click();
    await page.keyboard.press(`${mod}+Shift+${key}`);
    await expect(page.getByTestId(`keys-${action}`).getByTestId("keys-now")).toHaveText(mac ? `⇧⌘${key.toUpperCase()}` : `Ctrl+Shift+${key.toUpperCase()}`);
  }
  // the side menu is behind the Settings window (item 326): the window is closed first
  await page.getByTestId("settings-close").click();
  await page.getByTestId("menu-new").click();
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
  await page.getByTestId("menu-new").click();
  await page.getByTestId("menu-code").click();
  await page.keyboard.press(`${mod}+Shift+u`);
  await expect(page.getByTestId("page-home")).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+y`);
  await expect(page.getByTestId("page-code")).toBeVisible();
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);
  await page.getByTestId("keys-reset-all").click();
  await expect(page.getByTestId("keys-nav-back").getByTestId("keys-now")).toHaveText(mac ? "⌘[" : "Ctrl+[");
  await expect(page.getByTestId("keys-nav-forward").getByTestId("keys-now")).toHaveText(mac ? "⌘]" : "Ctrl+]");
});

const fresh = async (page: import("@playwright/test").Page) => {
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
  return { mac, mod: mac ? "Meta" : "Control", shown: (k: string) => (mac ? `⌘${k}` : `Ctrl+${k}`) };
};

test("an action can have more keys, a key another action has can be used here instead, and Reset all puts it all back (item 99)", async ({ page }) => {
  const { mac, mod, shown } = await fresh(page);
  const command = mac ? "⇧⌘P" : "Ctrl+Shift+P";
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);
  const row = page.getByTestId("keys-details");
  const palette = page.getByTestId("keys-search");

  // Add a key: it waits for the extra key, and Details has both
  await row.getByTestId("keys-add").click();
  await expect(row.getByTestId("keys-wait")).toHaveText("Press the extra key. Esc cancels.");
  await page.keyboard.press(`${mod}+b`);
  await expect(row.getByTestId("keys-now")).toHaveText([shown("."), shown("B")]);
  await expect(row.getByTestId("keys-remove")).toHaveCount(2);

  // a mark takes one key off and leaves the other
  await row.getByTestId("keys-remove").first().click();
  await expect(row.getByTestId("keys-now")).toHaveText(shown("B"));
  await expect(row.getByTestId("keys-reset")).toBeVisible();

  // a key another action has is refused with why, and can be used here instead: the palette then has no key
  await row.getByTestId("keys-add").click();
  await page.keyboard.press(`${mod}+k`);
  await expect(page.getByTestId("keys-refused")).toHaveText(`${shown("K")} is already used for Command palette: go anywhere, do anything.`);
  await expect(page.getByTestId("palette")).toHaveCount(0);
  // the offer is pressed from the keyboard: Enter on the focused button is the button's, not a key to set
  await page.getByTestId("keys-take").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("keys-done")).toHaveText(`${shown("K")} is now for this, and no longer for Command palette: go anywhere, do anything.`);
  await expect(row.getByTestId("keys-now")).toHaveText([shown("B"), shown("K")]);
  // Search keeps ⇧⌘P (Ctrl+Shift+P), its second default, which nobody took (item 354)
  await expect(palette.getByTestId("keys-now")).toHaveText(command);

  // Reset on the palette's row is refused while Details has its key: the row says which, and the palette is left as it was
  await palette.getByTestId("keys-reset").click();
  await expect(page.getByTestId("keys-refused")).toHaveText(`${shown("K")} is already used for Show or hide Details.`);
  await expect(palette.getByTestId("keys-now")).toHaveText(command);

  // the new keys work at once, and the palette's old key opens Details now
  await page.keyboard.press(`${mod}+,`);
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
  const details = page.getByTestId("details");
  await page.keyboard.press(`${mod}+k`);
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBe(300);
  await expect(page.getByTestId("palette")).toHaveCount(0);
  await page.keyboard.press(`${mod}+b`);
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBeLessThan(2);

  // Reset all: every key is as it came
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);
  await page.getByTestId("keys-reset-all").click();
  await expect(page.getByTestId("keys-details").getByTestId("keys-now")).toHaveText(shown("."));
  await expect(page.getByTestId("keys-search").getByTestId("keys-now")).toHaveText([shown("K"), command]);
  await expect(page.getByTestId("keys-reset-all")).toHaveCount(0);
});

test("the team's nine take the modifiers the person chooses, and Stop takes another key beside Esc (item 99)", async ({ page }) => {
  const { mac, mod, shown } = await fresh(page);
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);

  // the team's nine: one row, its modifiers set and the numbers kept
  const team = page.getByTestId("keys-member");
  await expect(team.getByTestId("keys-now")).toHaveText(`${shown("1")} … ${shown("9")}`);
  await expect(team.getByTestId("keys-add")).toHaveCount(0);
  await team.getByTestId("keys-change").click();
  await page.keyboard.press("Alt+k");
  await expect(page.getByTestId("keys-refused")).toContainText("number from 1 to 9");
  // on a Mac ⌥ alone types a character (⌥3 is £), so it is refused with why and the row goes on waiting: ⌘ or ⌃ goes with it there (99c)
  if (mac) {
    await page.keyboard.press("Alt+5");
    await expect(page.getByTestId("keys-refused")).toHaveText("⌥5 types a character on a Mac. Hold ⌘ or ⌃ as well.");
    await expect(team.getByTestId("keys-wait")).toBeVisible();
    // ⇧⌘3 to ⇧⌘5 are macOS's screenshots, so ⇧⌘ never reaches members 3 to 5: refused with the key that is kept named
    await page.keyboard.press("Meta+Shift+7");
    await expect(page.getByTestId("keys-refused")).toHaveText("⇧⌘3 belongs to macOS or the window, and this action uses it too.");
    await expect(team.getByTestId("keys-wait")).toBeVisible();
  }
  const held = mac ? "Alt+Meta" : "Alt";
  await page.keyboard.press(`${held}+5`);
  await expect(team.getByTestId("keys-now")).toHaveText(mac ? "⌥⌘1 … ⌥⌘9" : "Alt+1 … Alt+9");
  await page.keyboard.press(`${mod}+,`);
  await expect(page.getByTestId("settings-view")).toHaveCount(0);
  await page.keyboard.press(`${held}+2`);
  await chatOpen(page, "friren");
  await page.keyboard.press(`${held}+1`);
  await chatOpen(page);
  // the old modifiers open nothing now
  await page.keyboard.press(`${mod}+2`);
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Kami");

  // Stop: Esc, and a second key beside it, and Esc comes back with Reset
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);
  const stop = page.getByTestId("keys-stop");
  await expect(stop.getByTestId("keys-now")).toHaveText("Esc");
  await stop.getByTestId("keys-add").click();
  await page.keyboard.press(`${mod}+Backslash`);
  await expect(stop.getByTestId("keys-now")).toHaveText(["Esc", shown("\\")]);
  await stop.getByTestId("keys-remove").first().click();
  await expect(stop.getByTestId("keys-now")).toHaveText(shown("\\"));
  await stop.getByTestId("keys-reset").click();
  await expect(stop.getByTestId("keys-now")).toHaveText("Esc");
  await page.getByTestId("keys-reset-all").click();
  await expect(team.getByTestId("keys-now")).toHaveText(`${shown("1")} … ${shown("9")}`);
});

test("the keys that stay fixed are listed with why, and have nothing to change (item 99)", async ({ page }) => {
  const { mod } = await fresh(page);
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);
  const card = page.getByTestId("fixed:key.cardKeys");
  await expect(card).toContainText("Deny · Approve · Allow for the rest of this chat (focused card)");
  await expect(card).toContainText("An approval's keys stay where its card says they are, so nothing is allowed by a key you did not mean.");
  await expect(card.getByTestId("keys-now")).toHaveText("1 · 2 · 3");
  await expect(card.locator(".st-tag")).toHaveText("Fixed");
  await expect(card.getByTestId("keys-change")).toHaveCount(0);
  await expect(page.getByTestId("fixed:key.termFont")).toContainText("Works inside a terminal, where programs read keys too");
  // General has no Keyboard list any more: its keys are all here
  await page.getByTestId("settings-nav-general").click();
  await expect(page.getByTestId("keyboard-head")).toHaveCount(0);
  await expect(page.getByTestId("keys-details")).toHaveCount(0);
});

// MANUT_SHOTS=<dir> keeps pictures of Settings › Shortcuts (its head, a key another action has offered here instead, the fixed keys)
// and of Settings › Source control › For one project, in dark and light, to look at beside the canvas (item 99).
const SHOTS = process.env.MANUT_SHOTS;
test.describe("shots", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  test.beforeAll(() => mkdirSync(SHOTS!, { recursive: true }));
  for (const theme of ["dark", "light"] as const) {
    test(`shortcuts-${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((th) => localStorage.setItem("manut.theme", th), theme);
      const { mod } = await fresh(page);
      await page.keyboard.press(`${mod}+,`);
      await shortcutsPage(page);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS!, `shortcuts-top-${theme}.png`) });
      // a key another action has: refused with why, and offered here instead
      const row = page.getByTestId("keys-details");
      await row.getByTestId("keys-add").click();
      await page.keyboard.press(`${mod}+k`);
      await row.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS!, `shortcuts-refused-${theme}.png`) });
      await page.keyboard.press("Escape");
      // the keys that stay fixed, with why
      await page.getByTestId("fixed:key.cardKeys").scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(SHOTS!, `shortcuts-fixed-${theme}.png`) });
    });

    test(`source-for-one-project-${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(
        ([th]) => {
          localStorage.setItem("manut.theme", th!);
          localStorage.setItem("manut.source.projects", JSON.stringify({ "/Users/you/code/shop": { autoPull: true, mergeMethod: "squash" } }));
        },
        [theme],
      );
      await page.goto("/");
      await chatOpen(page);
      await openSettings(page, "source");
      await page.getByTestId("src-project").scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS!, `source-project-${theme}.png`) });
    });
  }
});

test("a terminal split key cannot be a fixed pane key, and is refused with why (item 99)", async ({ page }) => {
  const { mac, mod } = await fresh(page);
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);
  const split = page.getByTestId("keys-terminal-split-right");
  await split.getByTestId("keys-change").click();
  // Zoom the pane is ⌘⇧↩ (Ctrl+Shift+Enter elsewhere), and stays Zoom's
  await page.keyboard.press(`${mod}+Shift+Enter`);
  await expect(page.getByTestId("keys-refused")).toHaveText(`${mac ? "⇧⌘↩" : "Ctrl+Shift+↩"} is a terminal pane key that stays as it is.`);
  await expect(page.getByTestId("keys-take")).toHaveCount(0);
  await expect(split.getByTestId("keys-wait")).toBeVisible();
  // a key no pane key has is set
  await page.keyboard.press("Alt+F9");
  await expect(split.getByTestId("keys-now")).toHaveText(mac ? "⌥F9" : "Alt+F9");
  await page.getByTestId("keys-reset-all").click();
});

test("on a Mac no action is put on ⌥ and a letter, which would stop é being typed: Details is refused with why and keeps its key (item 99d)", async ({ page }) => {
  const { mac, mod, shown } = await fresh(page);
  await page.keyboard.press(`${mod}+,`);
  await shortcutsPage(page);
  const details = page.getByTestId("keys-details");
  await details.getByTestId("keys-change").click();
  if (mac) {
    // ⌥E starts é: refused with why, the row goes on waiting, and Details keeps the key it has
    await page.keyboard.press("Alt+e");
    await expect(page.getByTestId("keys-refused")).toHaveText("⌥E types a character on a Mac. Hold ⌘ or ⌃ as well.");
    await expect(page.getByTestId("keys-take")).toHaveCount(0);
    await expect(details.getByTestId("keys-wait")).toBeVisible();
    // a press with nothing held is asked for ⌘ or ⌃, which are the two the page takes, and not for ⌥
    await page.keyboard.press("b");
    await expect(page.getByTestId("keys-refused")).toHaveText("Hold ⌘ or ⌃ with a key.");
    // an F key types nothing, so it is a key on ⌥ alone, as it was
    await page.keyboard.press("Alt+F9");
    await expect(details.getByTestId("keys-now")).toHaveText("⌥F9");
    // and ⌥ beside ⌘ is a key for a letter too
    await details.getByTestId("keys-change").click();
    await page.keyboard.press("Alt+Meta+e");
    await expect(details.getByTestId("keys-now")).toHaveText("⌥⌘E");
  } else {
    // off a Mac Alt and a letter types nothing (AltGr is its own rule), so it is a key
    await page.keyboard.press("Alt+e");
    await expect(details.getByTestId("keys-now")).toHaveText("Alt+E");
    await expect(details.getByTestId("keys-now")).not.toHaveText(shown("."));
  }
  await page.getByTestId("keys-reset-all").click();
  await expect(details.getByTestId("keys-now")).toHaveText(shown("."));
});
