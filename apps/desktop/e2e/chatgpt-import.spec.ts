// Item 311, bringing over from ChatGPT, against the mock host with a ChatGPT export made by hand (src/chatgpt/testExport.ts):
// 1. Settings › General's row opens the import, which says once that nothing is uploaded; the chosen .zip is read in the page,
//    and the dialog shows how many chats and their dates before anything is kept; Import adds them to History, marked From
//    ChatGPT, where the search finds one and it opens read-only; a second import of the same file adds nothing twice;
// 2. a file that is not an export is refused with its reason;
// 3. what ChatGPT remembers, pasted, is shown one fact per line for editing, and kept in what the team knows (Customize).
// Shots (MANUT_SHOTS=<dir>): the look, History with the imported chats, and a chat read, light and dark.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { exportZip, FIXTURE } from "../src/chatgpt/testExport";
import { openHistory, openMore, openSettings } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";

async function setup(page: Page, theme: "dark" | "light" = "light") {
  await page.addInitScript((theme) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("manut.theme", theme);
    // Bring over's own offer of Claude Code work, made already, so it does not open over this spec's dialogs
    localStorage.setItem("manut.importPast", JSON.stringify({ offered: true, folders: [] }));
  }, theme);
  await page.goto("/");
}

async function zipFile(name = "chatgpt-export.zip") {
  const blob = await exportZip(FIXTURE);
  return { name, mimeType: "application/zip", buffer: Buffer.from(await blob.arrayBuffer()) };
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled", caret: "initial" });
}

const dialog = (page: Page) => page.getByTestId("gpt-import");

for (const theme of ["light", "dark"] as const) {
  test(`an export is read on this Mac, imported into History once, and read there (${theme})`, async ({ page }) => {
    await setup(page, theme);
    await openSettings(page, "general");
    await page.getByTestId("set-chatgpt-import-open").click();
    await expect(dialog(page)).toHaveAttribute("data-step", "start");
    await expect(page.getByTestId("gpt-privacy")).toHaveText("The file is read on this Mac and nothing is uploaded: an imported chat goes to an AI only if you open it and continue it.");
    await page.getByTestId("gpt-file").setInputFiles(await zipFile());
    await expect(dialog(page)).toHaveAttribute("data-step", "found");
    await expect(page.getByTestId("gpt-found")).toContainText("3 chats");
    await expect(page.getByTestId("gpt-range")).toContainText("2025");
    await expect(page.getByTestId("gpt-skipped")).toHaveText("1 conversation had nothing to show and is left out.");
    await shot(page, `gpt-found-${theme}`);
    await page.getByTestId("gpt-go").click();
    await expect(dialog(page)).toHaveAttribute("data-step", "done");
    await expect(page.getByTestId("gpt-added")).toHaveText("3 chats added.");
    await page.getByTestId("gpt-history").click();
    await expect(page.getByTestId("page-history")).toBeVisible();
    const rows = page.locator('[data-testid="history-row"][data-kind="chatgpt"]');
    await expect(rows).toHaveCount(3);
    await expect(rows.first().getByTestId("history-from-chatgpt")).toHaveText("From ChatGPT");
    await shot(page, `gpt-history-${theme}`);
    // the search finds an imported chat by its last message
    await page.getByTestId("history-find").fill("4,200 baht");
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    await expect(page.getByTestId("gpt-read")).toHaveAttribute("data-step", "ready");
    await expect(page.getByTestId("gpt-read-only")).toBeVisible();
    await expect(page.getByTestId("gpt-read-files")).toHaveText("files: sales-week.csv");
    await shot(page, `gpt-read-${theme}`);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("gpt-read")).toHaveCount(0);
    // and by a message in the middle of it that its title and last message do not hold; its row shows that line
    await page.getByTestId("history-find").fill("add up this");
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByTestId("history-line")).toContainText("Add up this week's sales");
    // opening that row reads the chat at that message, marked and in view; the person can still scroll to the top
    await rows.first().click();
    await expect(page.getByTestId("gpt-read")).toHaveAttribute("data-step", "ready");
    const found = page.locator('[data-testid="gpt-read-msgs"] li[data-found="true"]');
    await expect(found).toHaveCount(1);
    await expect(found).toContainText("Add up this week's sales");
    await expect(found).toHaveAttribute("aria-current", "true");
    await expect(found.getByTestId("gpt-read-found")).toHaveText("Found by your search");
    await expect(found).toBeInViewport();
    await page.getByTestId("gpt-read-msgs").evaluate((el) => (el.scrollTop = 0));
    await expect(page.locator('[data-testid="gpt-read-msgs"] li').first()).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("gpt-read")).toHaveCount(0);
    // a second import of the same file finds them all here already, and History still has three
    await page.getByTestId("history-find").fill("");
    await openSettings(page, "general");
    await page.getByTestId("set-chatgpt-import-open").click();
    await page.getByTestId("gpt-file").setInputFiles(await zipFile());
    await expect(page.getByTestId("gpt-already")).toHaveText("3 of them are in History already: they are updated, not added twice.");
    await page.getByTestId("gpt-go").click();
    await expect(page.getByTestId("gpt-replaced")).toHaveText("3 chats were there already and are updated.");
    await page.getByTestId("gpt-history").click();
    await expect(page.locator('[data-testid="history-row"][data-kind="chatgpt"]')).toHaveCount(3);
  });
}

test("an imported chat is removed only after the question, and Cancel keeps it", async ({ page }) => {
  await setup(page);
  await openSettings(page, "general");
  await page.getByTestId("set-chatgpt-import-open").click();
  await page.getByTestId("gpt-file").setInputFiles(await zipFile());
  await page.getByTestId("gpt-go").click();
  await page.getByTestId("gpt-history").click();
  const rows = page.locator('[data-testid="history-row"][data-kind="chatgpt"]');
  await expect(rows).toHaveCount(3);
  const mine = page.locator(".hist-li", { has: page.getByText("Sales this week") });
  await mine.hover();
  await mine.getByTestId("history-gpt-remove").click();
  const ask = page.getByTestId("gpt-remove");
  await expect(ask).toBeVisible();
  await expect(page.getByTestId("gpt-remove-name")).toHaveText("Sales this week");
  // the safe answer holds the focus, so Enter does not remove
  await expect(page.getByTestId("gpt-remove-cancel")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("gpt-remove-yes")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("gpt-remove-cancel")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("gpt-remove-yes")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("gpt-remove-cancel")).toBeFocused();
  // what is behind the dialog cannot be reached while it is open
  await expect(page.locator("#root")).toHaveJSProperty("inert", true);
  // Enter on Cancel cancels: nothing is removed
  await page.keyboard.press("Enter");
  await expect(ask).toHaveCount(0);
  await expect(rows).toHaveCount(3);
  await expect(page.locator("#root")).toHaveJSProperty("inert", false);
  await mine.hover();
  await mine.getByTestId("history-gpt-remove").click();
  await expect(page.getByTestId("gpt-remove-cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(rows).toHaveCount(3);
  await mine.hover();
  await mine.getByTestId("history-gpt-remove").click();
  await page.getByTestId("gpt-remove-yes").click();
  await expect(ask).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(page.getByText("Sales this week")).toHaveCount(0);
  // the row that opened the question is gone, so the focus is in the page, not lost
  await expect(page.getByTestId("history-find")).toBeFocused();
  // it stays gone after the page is read again
  await page.reload();
  await openHistory(page);
  await expect(page.locator('[data-testid="history-row"][data-kind="chatgpt"]')).toHaveCount(2);
});

test("a file that is not an export is refused with its reason, and nothing is added", async ({ page }) => {
  await setup(page);
  await openSettings(page, "general");
  await page.getByTestId("set-chatgpt-import-open").click();
  await page.getByTestId("gpt-file").setInputFiles({ name: "notes.zip", mimeType: "application/zip", buffer: Buffer.from("not a zip at all, only words") });
  await expect(page.getByTestId("gpt-fail")).toHaveText("This file is not a .zip, or it is damaged. Choose the .zip file ChatGPT emailed you.");
  await expect(dialog(page)).toHaveAttribute("data-step", "start");
});

test("what ChatGPT remembers is pasted, checked line by line, and kept in what the team knows", async ({ page }) => {
  // The suite's mock bridge has no memory ops, so this test runs on the app's own runtime, where Practice keeps what the
  // team knows, as memory-routines.spec.ts does (`__MANUT_IN_PROCESS__`, src/lib/bridge.ts).
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
  await setup(page);
  await openSettings(page, "general");
  await page.getByTestId("set-chatgpt-memory-open").click();
  await page.getByTestId("gpt-mem-paste").fill("- Runs a small bakery\n- Prefers short answers\n");
  await page.getByTestId("gpt-mem-next").click();
  await expect(page.getByTestId("gpt-mem-fact")).toHaveCount(2);
  await page.getByTestId("gpt-mem-fact").nth(1).fill("Prefers short, plain answers");
  await page.getByTestId("gpt-mem-save").click();
  await expect(page.getByTestId("gpt-mem")).toHaveAttribute("data-step", "done");
  await expect(page.getByTestId("gpt-mem-saved")).toHaveText("2 things kept.");
  await page.getByTestId("gpt-mem-close").click();
  // Customize is in the sidebar's More since item 323
  await openMore(page, "customize");
  await expect(page.getByTestId("memory-known")).toContainText("Prefers short, plain answers");
  await expect(page.getByTestId("memory-known")).toContainText("Runs a small bakery");
});
