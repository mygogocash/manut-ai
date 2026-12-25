// An item's menu on the Artifacts page (item 237q2; src/pages/MadeList.tsx, src/pages/madeChanges.ts), in Practice and by keyboard
// alone: the open item's menu button opens Rename, Download and Delete…; Rename changes only the name and gives focus back to the
// button; Esc leaves the name as it was; Download says it needs the app in a plain browser and "Saved." through the shell's stand-in;
// Delete… opens the removal ask naming the item with focus on Keep, Esc keeps it, and Delete takes only the sample off the list.
// Nothing reaches an API path. What Connected sends is tested in src/runtime/http/madeKept.test.ts.
import { expect, test, type Page } from "@playwright/test";
import { openMenuPage } from "./start";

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

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

/** The Artifacts page with the sample sheet open beside the list, by keyboard. */
async function openSheet(page: Page) {
  await page.goto("/");
  await openMenuPage(page, "artifacts");
  await expect(page.getByTestId("made-list")).toBeVisible();
  await page.locator('[data-testid="made-item"][data-kind="sheet"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("made-canvas")).toContainText("Design packages");
}

/** Opens the menu from its button by keyboard and picks `line`, reached with the arrow keys. */
async function pick(page: Page, line: "rename" | "download" | "delete") {
  await page.getByTestId("made-menu-btn").focus();
  await page.keyboard.press("Enter");
  const menu = page.getByTestId("made-menu");
  await expect(menu).toBeVisible();
  await expect(page.getByTestId("made-menu-rename")).toBeFocused();
  const steps = { rename: 0, download: 1, delete: 2 }[line];
  for (let i = 0; i < steps; i++) await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId(`made-menu-${line}`)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
}

test("Rename, Download and Delete… on an item, by keyboard, through the removal ask, sending nothing", async ({ page }) => {
  const api: string[] = [];
  page.on("request", (r) => {
    if (/\/v1\//.test(r.url())) api.push(`${r.method()} ${r.url()}`);
  });
  await openSheet(page);

  // The menu: Esc closes it and gives focus back to its button.
  await page.getByTestId("made-menu-btn").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("made-menu").getByRole("menuitem")).toHaveText(["Rename", "Download", "Delete…"]);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("made-menu")).toHaveCount(0);
  await expect(page.getByTestId("made-menu-btn")).toBeFocused();
  // The canvas is still open: the menu's Esc was the menu's alone.
  await expect(page.getByTestId("made-canvas")).toBeVisible();

  // Rename: the field takes focus with the name in it; an empty name is refused in words; Esc leaves it as it was.
  await pick(page, "rename");
  const name = page.getByTestId("made-rename-name");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Design packages");
  await name.fill("");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("made-rename-err")).toHaveText("Give it a name.");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("made-rename")).toHaveCount(0);
  await expect(page.getByTestId("made-menu-btn")).toBeFocused();
  await expect(page.locator('[data-testid="made-item"][data-kind="sheet"]')).toContainText("Design packages");

  // Rename again, saved with Enter: the row and the canvas show the new name, and focus is back on the menu button.
  await pick(page, "rename");
  await page.getByTestId("made-rename-name").fill("  Studio packages ");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("made-change-note")).toHaveText("Renamed.");
  await expect(page.locator('[data-testid="made-item"][data-kind="sheet"]')).toContainText("Studio packages");
  await expect(page.getByTestId("made-canvas").getByRole("heading")).toHaveText("Studio packages");
  await expect(page.getByTestId("made-menu-btn")).toBeFocused();

  // Download in a plain browser says where it works, and saves nothing.
  await pick(page, "download");
  await expect(page.getByTestId("made-change-note")).toHaveText("Download works in the Manut AI app. Copy it instead.");

  // Delete…: the ask names the item and says what Delete does, focus starts on Keep, and Esc keeps it.
  await pick(page, "delete");
  const ask = page.getByTestId("made-ask");
  await expect(ask).toHaveAttribute("role", "alertdialog");
  await expect(ask).toContainText("Delete “Studio packages”?");
  await expect(page.getByTestId("made-ask-what")).toHaveText("This deletes it from Manut AI. It can't be undone.");
  await expect(page.getByTestId("made-ask-practice")).toHaveText("This is Practice, so only the sample is deleted.");
  await expect(page.getByTestId("made-ask-no")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("made-ask-yes")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId("made-menu-btn")).toBeFocused();
  await expect(page.locator('[data-testid="made-item"][data-kind="sheet"]')).toHaveCount(1);

  // Delete… again, and Delete: only the sample sheet leaves the list.
  const before = await page.getByTestId("made-item").count();
  await pick(page, "delete");
  await page.getByTestId("made-ask-no").focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-testid="made-item"][data-kind="sheet"]')).toHaveCount(0);
  await expect(page.getByTestId("made-item")).toHaveCount(before - 1);
  await expect(page.getByTestId("made-canvas")).toHaveCount(0);
  await expect(page.getByTestId("made-change-note")).toHaveText("Deleted.");
  await expect(page.getByTestId("made-item").first()).toBeFocused();
  expect(api).toEqual([]);
});

test("deleting the only item under a chosen chip gives focus to Show all, never leaves it on the page", async ({ page }) => {
  await openSheet(page);
  // The sample has one sheet: with the Sheet chip chosen, its delete leaves the chip matching nothing.
  await page.locator('[data-testid="made-chip"][data-chip="sheet"]').click();
  await expect(page.getByTestId("made-item")).toHaveCount(1);
  await page.getByTestId("made-item").focus();
  await page.keyboard.press("Enter");
  await pick(page, "delete");
  await page.getByTestId("made-ask-no").focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("made-change-note")).toHaveText("Deleted.");
  await expect(page.getByTestId("made-nomatch")).toBeVisible();
  await expect(page.getByTestId("made-showall")).toBeFocused();
});

test("Download saves what Copy gives through the shell's save command", async ({ page }) => {
  // The stand-in shell answers its save dialog as the person saving.
  await page.addInitScript(() => {
    (window as unknown as { __manutSaveCsv: string }).__manutSaveCsv = "saved";
  });
  await openSheet(page);
  await pick(page, "download");
  await expect(page.getByTestId("made-change-note")).toHaveText("Saved.");
  await expect(page.getByTestId("made-menu-btn")).toBeFocused();
});
