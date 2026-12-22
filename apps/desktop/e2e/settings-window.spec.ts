// Settings as one window (item 326): a centred dialog over the app, with the place it was opened from still drawn behind it, that
// takes the keyboard, closes on Esc, on its ✕ and on a press outside it, and gives the keyboard back to the person's name.
// SETTINGS_SHOTS=<dir> keeps a picture of each page of the window, in light and dark, and of a helper's shorter one.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, settingsFromMenu } from "./start";

const SHOTS = process.env.SETTINGS_SHOTS;

async function open(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // the window and its page arrive with a short Rise: a picture taken before it ends shows them half drawn
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

test("opens over the chat, which stays drawn behind it, and closes on Esc with the keyboard on the person's name", async ({ page }) => {
  await open(page);
  // the person's name opens the account menu, whose first item is Settings (item 323)
  await settingsFromMenu(page);
  const win = page.getByTestId("settings-window");
  await expect(win).toBeVisible();
  await expect(win).toHaveAttribute("role", "dialog");
  await expect(win).toHaveAttribute("aria-modal", "true");
  // the chat is not replaced: its header and its messages are still there, behind the veil
  await expect(page.getByTestId("who").locator(".head-title")).toHaveText("Kami");
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
  // the keyboard is inside the window, on the page that is open
  const tab = page.getByRole("tab", { selected: true });
  await expect(tab).toBeFocused();
  await shot(page, "window-chat-behind");
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(page.getByTestId("nav-settings")).toBeFocused();
});

/** The "Saved" place of the row a control stands in. */
const savedBy = (control: Locator) => control.locator("xpath=ancestor::div[contains(@class,'st-row')][1]").getByTestId("row-save");

test("a change made in a row is saved at once and the row says Saved, then goes quiet; the theme chosen is said aloud", async ({ page }) => {
  await open(page);
  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-appearance").click();
  const size = page.getByTestId("text-seg");
  const saved = savedBy(size);
  // the place is in the row before anything is changed, empty and polite, so a screen reader that is on the row hears it appear
  await expect(saved).toHaveAttribute("role", "status");
  await expect(saved).toHaveText("");
  await size.getByRole("radio", { name: "Large", exact: true }).click();
  await expect(saved).toHaveText("Saved");
  await shot(page, "row-saved");
  // two seconds, and it is quiet again; the choice is already in force
  await expect(saved).toHaveText("", { timeout: 4_000 });
  await expect(page.locator("html")).toHaveAttribute("data-text", "large");
  // the theme chosen is shown at once behind the window and said once to a screen reader
  const theme = page.getByTestId("theme-seg");
  await expect(theme.getByRole("radio")).toHaveText(["System", "Light", "Dark"]);
  await expect(page.getByTestId("theme-said")).toHaveText("");
  await theme.getByRole("radio", { name: "Light" }).click();
  await expect(page.getByTestId("theme-said")).toHaveText("Light theme");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await theme.getByRole("radio", { name: "Dark" }).click();
  await expect(page.getByTestId("theme-said")).toHaveText("Dark theme");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("a select says Saved too, and so do Voice's choices (the Mac's listening stood in for)", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __manutVoiceMock: boolean }).__manutVoiceMock = true;
  });
  await open(page);
  await settingsFromMenu(page);
  // the chime's tone is a select
  const tone = page.getByTestId("sound-tone");
  await tone.scrollIntoViewIfNeeded();
  await tone.selectOption({ index: 1 });
  await expect(savedBy(tone)).toHaveText("Saved");
  // Voice is drawn on a Mac, or with its stand-in
  await page.getByTestId("settings-nav-voice").click();
  const where = page.getByTestId("voice-where");
  await where.getByRole("radio", { name: "Apple when needed" }).click();
  await expect(where.getByRole("radio", { name: "Apple when needed" })).toHaveAttribute("aria-checked", "true");
  await expect(savedBy(where)).toHaveText("Saved");
  await shot(page, "voice-saved");
});

test("a switch on General saves from the keyboard too, and says Saved by its own row and no other", async ({ page }) => {
  await open(page);
  await settingsFromMenu(page);
  const hide = page.getByTestId("set-hide-details");
  const saved = savedBy(hide);
  const before = await hide.getAttribute("aria-checked");
  await hide.focus();
  await page.keyboard.press("Space");
  await expect(hide).not.toHaveAttribute("aria-checked", before ?? "");
  await expect(saved).toHaveText("Saved");
  // no other row of the page says it
  await expect(page.getByTestId("settings-page-general").getByTestId("row-save").filter({ hasText: "Saved" })).toHaveCount(1);
  await expect(saved).toHaveText("", { timeout: 4_000 });
});

/** The row a control stands in. */
const rowOf = (control: Locator) => control.locator("xpath=ancestor::div[contains(@class,'st-row')][1]");
/** What a row is filled with, as the browser draws it now. */
const fillOf = (row: Locator) => row.evaluate((el) => getComputedStyle(el).backgroundColor);
/** The ring an element shows now, as the browser draws it. */
const ringOf = (el: Locator) => el.evaluate((node) => ({ style: getComputedStyle(node).outlineStyle, width: getComputedStyle(node).outlineWidth }));

test("the drawing's row hover and focus: a row with a control takes a fill under the pointer, a row with a value to read does not, and the keyboard's ring is on the control", async ({
  page,
}) => {
  await open(page);
  await settingsFromMenu(page);
  const general = page.getByTestId("settings-page-general");
  // Hide details is a switch, so its row can be pressed and the pointer over it fills it
  const hide = page.getByTestId("set-hide-details");
  const pressable = rowOf(hide);
  await pressable.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  const rest = await fillOf(pressable);
  await pressable.hover();
  await expect.poll(() => fillOf(pressable)).not.toBe(rest);
  // "Works with" names the agent and has nothing to press, so the pointer over it changes nothing
  const reading = general.locator(".st-row", { hasText: "Works with" }).first();
  await reading.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  const still = await fillOf(reading);
  await reading.hover();
  await expect.poll(() => fillOf(reading)).toBe(still);
  // the keyboard: Tab on from the list to the switch, and the app's ring (2px, in the focus colour) is on the switch and not on its row
  await page.mouse.move(0, 0);
  await page.getByRole("tab", { selected: true }).focus();
  for (let stops = 0; stops < 60; stops++) {
    await page.keyboard.press("Tab");
    if (await hide.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(hide).toBeFocused();
  expect(await ringOf(hide)).toEqual({ style: "solid", width: "2px" });
  expect((await ringOf(pressable)).style).toBe("none");
  await shot(page, "row-hover-focus");
});
