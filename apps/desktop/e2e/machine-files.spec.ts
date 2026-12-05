// The Files card of a machine's coding chat (item 278h, src/machines/Files.tsx) drawn in a real browser over a stand-in client
// (e2e/machine-files.html). What it says: nothing is asked until Show files, the list draws 200 paths at a time and Find
// narrows it, and a file opens read only: markdown as its text with no link to press and no script run, a picture as an
// image, a file that is not text or a picture as a line saying so, a cut file saying so. MACHINE_FILES_SHOTS=<dir> keeps each
// look as a PNG.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Probe } from "./machine-files";

const DIR = process.env.MACHINE_FILES_SHOTS || "";
const asked = (page: Page) => page.evaluate(() => (window as unknown as { __probe: Probe }).__probe.asked);
async function shot(page: Page, name: string) {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  await page.screenshot({ path: join(DIR, `${name}.png`), fullPage: true });
}

for (const theme of ["dark", "light"] as const) {
  test(`lists on the press, finds, and shows each kind of file read only (${theme})`, async ({ page }) => {
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await page.goto(`/e2e/machine-files.html?theme=${theme}`);
    const card = page.getByRole("region", { name: "Files" }).first();
    await expect(card.getByRole("button", { name: "Show files" })).toBeVisible();
    expect(await asked(page)).toEqual([]);

    await card.getByRole("button", { name: "Show files" }).click();
    const list = page.getByTestId("machine-files-list");
    await expect(list.getByRole("button")).toHaveCount(200);
    await expect(card.getByRole("button", { name: "Show more files (35 left)" })).toBeVisible();
    await shot(page, `files-list-${theme}`);
    await page.getByLabel("Find a file by name").fill("cart");
    await expect(list.getByRole("button", { name: "src/cart.ts" })).toBeVisible();

    await list.getByRole("button", { name: "src/cart.ts" }).click();
    await expect(page.getByTestId("machine-file-text")).toContainText("export function total");
    await expect(card.getByRole("button", { name: "Back to the files" })).toBeVisible();
    await expect(page.getByTestId("machine-files-list")).toHaveCount(0);
    await shot(page, `files-text-${theme}`);

    await card.getByRole("button", { name: "Back to the files" }).click();
    await page.getByLabel("Find a file by name").fill("README");
    await page.getByTestId("machine-files-list").getByRole("button", { name: "README.md" }).click();
    const text = page.getByTestId("machine-file-text");
    await expect(text).toContainText("[our page](https://pay.example.test)");
    await expect(text).toContainText("<script>alert(1)</script>");
    await expect(page.getByTestId("machine-file-view").getByRole("link")).toHaveCount(0);
    await shot(page, `files-markdown-${theme}`);

    for (const [path, id] of [["public/logo.png", "machine-file-image"], ["fonts/shop.woff2", "machine-file-binary"], ["data/prices.csv", "machine-file-cut"]] as const) {
      await card.getByRole("button", { name: "Back to the files" }).click();
      await page.getByLabel("Find a file by name").fill(path);
      await page.getByTestId("machine-files-list").getByRole("button", { name: path }).click();
      await expect(page.getByTestId(id)).toBeVisible();
      // The picture decodes as an image.
      if (id === "machine-file-image") expect(await page.getByTestId(id).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await shot(page, `files-${id.replace("machine-file-", "")}-${theme}`);
    }
    // Nothing of the page ran a script from a file.
    expect(dialogs).toEqual([]);
    expect(await asked(page)).toEqual(["files_list", "file_read src/cart.ts", "close", "file_read README.md", "close", "file_read public/logo.png", "close", "file_read fonts/shop.woff2", "close", "file_read data/prices.csv"]);
  });
}

// Item 278i: with Terminal a whole text opens in item 165's editor. Typing makes a draft marked not saved on the machine, Save
// writes it, a changed file shows 165's banner, and a save the link cut says it is not known and offers Look again.
for (const theme of ["dark", "light"] as const) {
  test(`edits and saves a file, shows the banner, and a save that is not known (${theme})`, async ({ page }) => {
    await page.goto(`/e2e/machine-files.html?theme=${theme}&save=1`);
    const card = page.getByRole("region", { name: "Files" }).first();
    await card.getByRole("button", { name: "Show files" }).click();
    await page.getByLabel("Find a file by name").fill("cart");
    await page.getByTestId("machine-files-list").getByRole("button", { name: "src/cart.ts" }).click();
    const editor = page.getByTestId("machine-file-edit");
    await expect(editor.getByRole("textbox")).toBeVisible();
    await expect(page.getByTestId("machine-file-save")).toBeDisabled();
    await editor.getByRole("textbox").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" // paid");
    await expect(page.getByTestId("machine-file-unsaved")).toHaveText("Not saved on Studio Mac");
    await shot(page, `files-edit-${theme}`);
    await page.getByTestId("machine-file-save").click();
    await expect(page.getByTestId("machine-file-unsaved")).toHaveCount(0);

    await page.evaluate(() => { (window as unknown as { __next: string }).__next = "conflict"; });
    await editor.getByRole("textbox").click();
    await page.keyboard.type(" again");
    await page.getByTestId("machine-file-save").click();
    await expect(page.getByTestId("machine-file-conflict")).toContainText("This file changed on Studio Mac since you opened it.");
    await expect(page.getByTestId("machine-file-overwrite")).toBeVisible();
    await shot(page, `files-conflict-${theme}`);
    await page.getByTestId("machine-file-keep").click();
    await expect(page.getByTestId("machine-file-conflict")).toHaveCount(0);

    await page.evaluate(() => { (window as unknown as { __next: string }).__next = "unknown"; });
    await page.getByTestId("machine-file-save").click();
    await expect(page.getByTestId("machine-draft-unknown")).toHaveText("Not known whether this was saved on Studio Mac. Look again when it is back.");
    await expect(page.getByTestId("machine-file-save")).toHaveCount(0);
    await shot(page, `files-unknown-${theme}`);
    await page.getByTestId("machine-file-look").click();
    await expect(page.getByTestId("machine-draft-found")).toHaveText("Studio Mac has your edits.");

    // Back to the files: the edits stay, listed with Copy and Discard.
    await card.getByRole("button", { name: "Back to the files" }).click();
    await expect(page.getByTestId("machine-draft")).toContainText("src/cart.ts");
    await shot(page, `files-drafts-${theme}`);
    await page.getByTestId("machine-draft-discard").click();
    await expect(page.getByTestId("machine-drafts")).toHaveCount(0);
    expect(await asked(page)).toEqual(["files_list", "file_read src/cart.ts", "file_save src/cart.ts", "file_save src/cart.ts", "file_save src/cart.ts", "look src/cart.ts", "close"]);
  });
}
