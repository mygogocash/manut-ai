// The chips above the box (item 324; the flow's "Attach files"): the same file twice is left out and the box says "Already attached" in a
// toast above it, and Delete (or Backspace) on a chip removes it and hands the focus to a neighbour, or back to the box when it was the
// last. CHAT_ATTACH_SHOTS=<dir> keeps a picture of the toast and of the focus after a Delete.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatOpen, openChat } from "./start";

const SHOTS = process.env.CHAT_ATTACH_SHOTS;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await chatOpen(page);
  await openChat(page, "friren");
  await expect(page.getByTestId("composer")).toBeEnabled();
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // the toast rises in once: the picture is of it at rest
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Files made in the page and dropped on the chat, each with the time it was last changed: the same name, size and time is the
 *  same file, as a file on disk is each time it is picked (the page's own `new File` would stamp every one with the moment it was made). */
async function drop(page: Page, files: { name: string; stamp: number; text?: string }[]) {
  const dt = await page.evaluateHandle((list) => {
    const d = new DataTransfer();
    for (const f of list) d.items.add(new File([f.text ?? "x"], f.name, { type: "text/plain", lastModified: f.stamp }));
    return d;
  }, files);
  const pane = page.locator(".pane");
  await pane.dispatchEvent("dragenter", { dataTransfer: dt });
  await pane.dispatchEvent("dragover", { dataTransfer: dt });
  await pane.dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByTestId("attach-drop")).toHaveCount(0);
}

const chips = (page: Page) => page.getByTestId("attach-chip");
const names = (page: Page) => chips(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-name")));
const toast = (page: Page) => page.getByTestId("composer-toasts").locator(".k-toast");
const removeOf = (chip: Locator) => chip.getByTestId("attach-remove");
/** The remove button the focus is on, as the chip it belongs to, or "box" when it is in the text field. */
const focusedOn = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el?.matches("[data-testid=composer]")) return "box";
    return el?.closest("[data-testid=attach-chip]")?.getAttribute("data-name") ?? `other:${el?.tagName}`;
  });

test("the same file picked twice is left out, and a toast above the box says Already attached", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "manut-attach-"));
  const menu = join(dir, "menu-dec.txt");
  const notes = join(dir, "notes.txt");
  writeFileSync(menu, "ข้าวมันไก่ 60\nก๋วยเตี๋ยว 50\n");
  writeFileSync(notes, "closed on Mondays\n");
  const input = page.getByTestId("attach-file-input");

  await input.setInputFiles(menu);
  await expect(chips(page)).toHaveCount(1);
  await expect(toast(page)).toHaveCount(0);

  // the same file from the same place: its name, size and time are the same, so it is not added again
  await input.setInputFiles(menu);
  await expect(toast(page)).toHaveText("Already attached");
  await expect(chips(page)).toHaveCount(1);
  // the box keeps the focus, so typing goes on
  await expect(page.getByTestId("composer")).toBeFocused();
  // a screen reader hears it once, politely, from the shelf's own live region
  const live = page.getByTestId("composer-toasts").locator("[role=status]");
  await expect(live).toHaveText("Already attached");
  await expect(live).toHaveAttribute("aria-atomic", "false");

  // it rises just above the box and is centred on the column, off the box's own buttons
  const t = (await toast(page).boundingBox())!;
  const box = (await page.getByTestId("composer-box").boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(box.y + 0.5);
  expect(Math.abs(t.x + t.width / 2 - (box.x + box.width / 2))).toBeLessThan(2);
  await shot(page, "already-attached");

  // a different file is added with no toast; the first one's toast goes of itself after four seconds
  await input.setInputFiles(notes);
  await expect(chips(page)).toHaveCount(2);
  await expect(toast(page)).toHaveCount(0, { timeout: 9000 });
});

test("two alike in one drop make one chip and one toast, and the same name and size with a newer change time is a new file", async ({ page }) => {
  // two copies of one file in one drop (from two folders): one chip, and the toast speaks once for the whole drop
  await drop(page, [{ name: "b.txt", stamp: 7000 }, { name: "b.txt", stamp: 7000 }, { name: "c.txt", stamp: 7000 }]);
  expect(await names(page)).toEqual(["b.txt", "c.txt"]);
  await expect(toast(page)).toHaveCount(1);
  await expect(toast(page)).toHaveText("Already attached");

  await drop(page, [{ name: "a.txt", stamp: 5000 }]);
  expect(await names(page)).toEqual(["b.txt", "c.txt", "a.txt"]);

  // dropped again as it was: left out
  await drop(page, [{ name: "a.txt", stamp: 5000 }]);
  expect(await names(page)).toEqual(["b.txt", "c.txt", "a.txt"]);

  // saved again after an edit: the newer one is wanted, so it joins
  await drop(page, [{ name: "a.txt", stamp: 6000 }]);
  expect(await names(page)).toEqual(["b.txt", "c.txt", "a.txt", "a.txt"]);
});

test("Delete on a chip removes it and the focus goes to the next, else the one before, and the last hands it back to the box", async ({ page }) => {
  await drop(page, [{ name: "a.txt", stamp: 1 }, { name: "b.txt", stamp: 2 }, { name: "c.txt", stamp: 3 }]);
  expect(await names(page)).toEqual(["a.txt", "b.txt", "c.txt"]);

  // each remove button reads as the file, its name, its size and the action
  await expect(page.getByRole("button", { name: "File, b.txt, 1 B, remove" })).toBeVisible();

  // Delete on the middle one: it goes, and the focus is on the one that followed it
  await removeOf(chips(page).nth(1)).focus();
  await page.keyboard.press("Delete");
  expect(await names(page)).toEqual(["a.txt", "c.txt"]);
  expect(await focusedOn(page)).toBe("c.txt");
  await shot(page, "after-delete");

  // a modifier is the page's own shortcut, not a removal
  await page.keyboard.press("Meta+Delete");
  await page.keyboard.press("Shift+Delete");
  expect(await names(page)).toEqual(["a.txt", "c.txt"]);

  // Backspace, a Mac's delete key, does the same; the last of the row has no next, so the one before takes the focus
  await page.keyboard.press("Backspace");
  expect(await names(page)).toEqual(["a.txt"]);
  expect(await focusedOn(page)).toBe("a.txt");

  // the only one left: it goes and the box has the focus again, with nothing for the keyboard to fall out of
  await page.keyboard.press("Delete");
  await expect(chips(page)).toHaveCount(0);
  await expect(page.getByTestId("composer")).toBeFocused();
});

test("the chips are in the tab order, before the box, and Enter on a remove button removes the chip as a click does", async ({ page }) => {
  await drop(page, [{ name: "a.txt", stamp: 1 }, { name: "b.txt", stamp: 2 }]);
  await page.getByTestId("composer").focus();
  await page.keyboard.press("Shift+Tab");
  expect(await focusedOn(page)).toBe("b.txt");
  await page.keyboard.press("Shift+Tab");
  expect(await focusedOn(page)).toBe("a.txt");
  await page.keyboard.press("Enter");
  expect(await names(page)).toEqual(["b.txt"]);
});
