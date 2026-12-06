// The browser page's editor (item 278j) in the phone engines: the real CodeMirror, typed into and saved with Mod-S, the
// desktop's conflict banner and Look again, at phone sizes. What the client does with each press is tested in
// packages/machine-client and apps/web/test/files.test.tsx; this spec is for what only a browser shows.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { Probe } from "./machine-files";

const probe = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __files: Probe }).__files;
  return { saves: p.saves, discards: p.discards };
});
// CodeMirror's Mod is Meta where the engine looks like a Mac or an iPhone (WebKit's phone emulation does, on any host) and Control elsewhere.
const mod = (page: Page) => page.evaluate(() => (/Mac|iPhone|iPad/.test(navigator.platform) || /iPhone|iPad/.test(navigator.userAgent) ? "Meta" : "Control"));
async function targets(page: Page) {
  for (const button of await page.getByRole("button").all()) {
    const box = await button.boundingBox(); expect(box?.height).toBeGreaterThanOrEqual(44); expect(box?.width).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function open(page: Page, state = "") {
  await page.goto(`/e2e/machine-files.html?state=${state}`);
  await page.getByRole("button", { name: "Show files", exact: true }).click();
  await page.getByRole("button", { name: "src/cart.ts", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "File source" });
  await expect(editor).toBeVisible();
  return editor;
}

test("types into the editor, sees Save and Not saved, and Mod-S saves once against the opened hash", async ({ page }) => {
  const editor = await open(page);
  await expect(page.getByTestId("machine-file-save")).toBeDisabled();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("// more");
  await expect(page.getByTestId("machine-file-unsaved")).toHaveText("Not saved on Practice Mini");
  await expect(page.getByTestId("machine-file-save")).toBeEnabled();
  await targets(page);
  await page.keyboard.press(`${await mod(page)}+s`);
  await expect(page.getByTestId("machine-file-unsaved")).toHaveCount(0);
  const { saves } = await probe(page);
  expect(saves).toHaveLength(1);
  expect(saves[0]!.base).toBe("a".repeat(64));
  expect(saves[0]!.text).toContain("// more");
});

test("shows the desktop's banner when the file changed, holds typing still, and Overwrite saves only by the press", async ({ page }) => {
  const editor = await open(page, "conflict");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("x");
  await page.getByTestId("machine-file-save").click();
  const banner = page.getByTestId("machine-file-conflict");
  await expect(banner).toContainText("This file changed on Practice Mini since you opened it.");
  await expect(page.getByRole("button", { name: "Keep editing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load from Practice Mini" })).toBeVisible();
  await targets(page);
  // Typing is held until the person chooses.
  await editor.click();
  await page.keyboard.type("zzz");
  await expect(editor).not.toContainText("zzz");
  expect((await probe(page)).saves).toHaveLength(1);
  await page.getByRole("button", { name: "Overwrite" }).click();
  await expect(banner).toHaveCount(0);
  const { saves } = await probe(page);
  expect(saves).toHaveLength(2);
  expect(saves[1]!.base).toBe("b".repeat(64));
});

test("a save the link cut offers Look again and is never sent again by itself", async ({ page }) => {
  const editor = await open(page);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("y");
  await page.evaluate(() => (window as unknown as { __files: Probe }).__files.drop());
  await expect(page.getByTestId("machine-draft-unknown")).toContainText("Not known whether this was saved on Practice Mini.");
  await targets(page);
  await page.getByTestId("machine-file-look").click();
  await expect(page.getByTestId("machine-draft-found")).toHaveText("Your edits are not on Practice Mini.");
  expect((await probe(page)).saves).toHaveLength(0);
});
