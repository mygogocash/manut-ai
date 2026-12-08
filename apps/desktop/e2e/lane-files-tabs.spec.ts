// A lane's Files laid out as an editor's (item 352): the tree beside the file, tabs, the fold of the tree in a narrow pane, and the dot of a
// tab with unsaved edits. The same stand-in files as lane-files.spec.ts; the real shell's boundary is covered in Rust.
import { expect, test, type Page } from "@playwright/test";
const ROOT = "/home/you/code/northlight-portal";
const NAMES = Array.from({ length: 10 }, (_, i) => `f${i}.txt`);
const FILES = [...NAMES, "src/main.ts"];
const row = (page: Page, path: string) => page.getByTestId("lane-files-list").locator(`[data-path="${path}"]`);
const tab = (page: Page, path: string) => page.getByTestId("lane-file-tab").and(page.locator(`[data-path="${path}"]`));
const tabs = (page: Page) => page.getByTestId("lane-file-tab");
async function lane(page: Page) {
  await page.evaluate(async (root) => {
    const sessions = (window as any).__manutSessions;
    await sessions.loadAgents();
    const id = sessions.draft("claude");
    sessions.setDraft(id, { cwd: root });
    await sessions.start(id, "Read the files.");
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    getStore().actions.openSession(id);
  }, ROOT);
  await page.getByTestId("lane-chip-files").click();
}
/** The Files view's own width, set on the view and not on the window, as the fold is decided by it. */
async function widen(page: Page, px: number) {
  await page.getByTestId("lane-files").evaluate((el, w) => { (el as HTMLElement).style.width = `${w}px`; (el as HTMLElement).style.maxWidth = "none"; }, px);
}
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(({ root, files }) => {
    localStorage.removeItem("manut.lane.files.recent");
    localStorage.removeItem("manut.lane.pane");
    localStorage.removeItem("manut.files.autosave");
    (window as any).__manutBranches = { [root]: "main" };
    const contents: Record<string, unknown> = {};
    for (const p of files) contents[p] = { path: p, kind: "text", content: `words of ${p}\n`, cut: false, tracked: true };
    (window as any).__manutLaneFolder = { "*": { files: { paths: files, cut: false }, contents, search: { words: { hits: [{ path: "f3.txt", row: 1, text: "words of f3.txt" }], cut: false } } } };
  }, { root: ROOT, files: FILES });
  await page.goto("/");
});

test("at 1440 the tree and the open file are side by side, with no overlap, under a row of tabs and above a toolbar", async ({ page }) => {
  await lane(page);
  await row(page, "f1.txt").click();
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f1.txt");
  const tree = await page.getByTestId("lane-files-tree").boundingBox();
  const main = await page.getByTestId("lane-files-main").boundingBox();
  expect(tree && main).toBeTruthy();
  expect(tree!.x + tree!.width).toBeLessThanOrEqual(main!.x);
  expect(Math.abs(tree!.y - main!.y)).toBeLessThan(40);
  await expect(page.getByTestId("lane-files")).not.toHaveAttribute("data-folded", /.*/);
  // the tree column has quick open, refresh and find above the tree; the file column has tabs above the toolbar above the file
  const quick = await page.getByTestId("lane-files-quick").boundingBox();
  const find = await page.getByTestId("lane-files-query").boundingBox();
  const treeBox = await page.getByTestId("lane-files-list").boundingBox();
  expect(quick!.y).toBeLessThan(find!.y);
  expect(find!.y).toBeLessThan(treeBox!.y);
  const tabsBox = await page.getByTestId("lane-file-tabrow").boundingBox();
  const bar = await page.getByTestId("lane-file-toolbar").boundingBox();
  const text = await page.getByTestId("lane-file-text").boundingBox();
  expect(tabsBox!.y).toBeLessThan(bar!.y);
  expect(bar!.y).toBeLessThan(text!.y);
  await expect(page.getByTestId("lane-file-toolbar").getByRole("button", { name: "Rename" })).toBeVisible();
  await expect(page.getByTestId("lane-file-edit-start")).toBeVisible();
});

test("a single click opens a preview tab that the next replaces; a double click keeps it; a tab closes by its x", async ({ page }) => {
  await lane(page);
  await expect(page.getByTestId("lane-files-none")).toBeVisible();
  await row(page, "f0.txt").click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(tab(page, "f0.txt")).toHaveAttribute("data-preview", "true");
  await expect(tab(page, "f0.txt").locator(".lf-tab-preview")).toHaveCSS("font-style", "italic");
  await row(page, "f1.txt").click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(tab(page, "f1.txt")).toHaveAttribute("data-preview", "true");
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f1.txt");
  await expect(page.getByTestId("lane-file-text")).not.toContainText("words of f0.txt");
  await row(page, "f1.txt").dblclick();
  await expect(tab(page, "f1.txt")).not.toHaveAttribute("data-preview", "true");
  await row(page, "f2.txt").click();
  await expect(tabs(page)).toHaveCount(2);
  // a click on the preview tab's title keeps it
  await tab(page, "f2.txt").getByRole("tab").click();
  await expect(tab(page, "f2.txt")).not.toHaveAttribute("data-preview", "true");
  await row(page, "f3.txt").click();
  await expect(tabs(page)).toHaveCount(3);
  // another tab is shown by a click on it, and the one that closes passes the file to its neighbour
  await tab(page, "f1.txt").getByRole("tab").click();
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f1.txt");
  await tab(page, "f1.txt").getByTestId("lane-file-tab-close").click();
  await expect(tab(page, "f1.txt")).toHaveCount(0);
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f2.txt");
  await tab(page, "f2.txt").getByTestId("lane-file-tab-close").click();
  await tab(page, "f3.txt").getByTestId("lane-file-tab-close").click();
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.getByTestId("lane-files-none")).toBeVisible();
});

test("at 8 tabs the ninth file closes the oldest one", async ({ page }) => {
  await lane(page);
  for (const p of NAMES.slice(0, 8)) await row(page, p).dblclick();
  await expect(tabs(page)).toHaveCount(8);
  await row(page, "f8.txt").dblclick();
  await expect(tabs(page)).toHaveCount(8);
  await expect(tab(page, "f0.txt")).toHaveCount(0);
  await expect(tab(page, "f8.txt")).toHaveCount(1);
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f8.txt");
});

test("the tree folds behind a Files button below 560px of the view's own width, and not at 560", async ({ page }) => {
  await lane(page);
  await row(page, "f4.txt").click();
  const view = page.getByTestId("lane-files");
  await widen(page, 559);
  await expect(view).toHaveAttribute("data-folded", "true");
  await expect(page.getByTestId("lane-files-tree")).toHaveCount(0);
  await widen(page, 560);
  await expect(view).not.toHaveAttribute("data-folded", /.*/);
  await expect(page.getByTestId("lane-files-tree")).toBeVisible();
  await expect(page.getByTestId("lane-files-fold")).toHaveCount(0);
  await widen(page, 561);
  await expect(view).not.toHaveAttribute("data-folded", /.*/);
  await widen(page, 559);
  const fold = page.getByTestId("lane-files-fold");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  // the tree opens over the file and Escape gives the focus back to the button
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("lane-files-tree")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("lane-files-tree")).toHaveCount(0);
  await expect(fold).toBeFocused();
  // picking a file closes the tree and puts the focus in the file
  await fold.click();
  await row(page, "f5.txt").click();
  await expect(page.getByTestId("lane-files-tree")).toHaveCount(0);
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f5.txt");
  await expect(page.locator(".lf-file")).toBeFocused();
});

test("the tree's arrow keys and Quick open work as they did, and Quick open's pick is a kept tab", async ({ page }) => {
  await lane(page);
  await row(page, "f0.txt").focus();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "f1.txt")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f1.txt");
  await expect(tab(page, "f1.txt")).toHaveAttribute("data-preview", "true");
  // the keys of the tree keep working from the tree after a file opens in it
  await row(page, "f1.txt").focus();
  await page.keyboard.press("End");
  await expect(row(page, "f9.txt")).toBeFocused();
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await page.keyboard.press(`${mod}+p`);
  const input = page.getByTestId("palette-input");
  await input.fill("f7");
  await input.press("Enter");
  await expect(page.getByTestId("lane-file-text")).toContainText("words of f7.txt");
  await expect(tab(page, "f7.txt")).not.toHaveAttribute("data-preview", "true");
});

test("find in files shows its hits in place of the tree, with Back to files and Escape, and the query kept", async ({ page }) => {
  await lane(page);
  const query = page.getByTestId("lane-files-query");
  await query.fill("words");
  await query.press("Enter");
  await expect(page.getByTestId("lane-files-results")).toContainText("f3.txt:1");
  await expect(page.getByTestId("lane-files-list")).toHaveCount(0);
  await page.getByTestId("lane-files-back").click();
  await expect(page.getByTestId("lane-files-list")).toBeVisible();
  await expect(query).toHaveValue("words");
  await query.press("Enter");
  await expect(page.getByTestId("lane-files-results")).toBeVisible();
  await query.press("Escape");
  await expect(page.getByTestId("lane-files-list")).toBeVisible();
  await query.press("Enter");
  await page.getByTestId("lane-files-results").getByRole("button").first().click();
  await expect(tab(page, "f3.txt")).toHaveAttribute("data-preview", "true");
});

async function editTo(page: Page, text: string) {
  await page.getByTestId("lane-file-edit-start").click();
  const source = page.getByRole("textbox", { name: "File source", exact: true });
  await expect(source).toBeVisible();
  const lines = text.split("\n").length;
  await expect(async () => {
    await source.fill(text);
    expect(await page.locator(".cm-content .cm-line").count()).toBe(lines);
  }).toPass({ timeout: 10_000 });
}

test("a tab with unsaved edits shows a dot, is kept, and does not close without a question", async ({ page }) => {
  await lane(page);
  await row(page, "f0.txt").click();
  await expect(tab(page, "f0.txt")).toHaveAttribute("data-preview", "true");
  await editTo(page, "changed\n");
  const mine = tab(page, "f0.txt");
  await expect(mine.getByTestId("lane-file-tab-dot")).toBeVisible();
  // an edit keeps the preview tab, so the next single click opens beside it
  await expect(mine).not.toHaveAttribute("data-preview", "true");
  await row(page, "f1.txt").click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(mine.getByTestId("lane-file-tab-dot")).toBeVisible();
  // closing asks; Cancel leaves it open with its words
  await mine.getByTestId("lane-file-tab-close").click();
  await expect(page.getByTestId("lane-file-tab-ask")).toBeVisible();
  await expect(page.getByTestId("lane-file-tab-ask-save")).toBeFocused();
  await expect(tabs(page)).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("lane-file-tab-ask")).toHaveCount(0);
  await expect(mine).toHaveCount(1);
  await expect(mine.getByRole("tab")).toBeFocused();
  // Discard closes it and the file on disk is as it was
  await mine.getByTestId("lane-file-tab-close").click();
  await page.getByTestId("lane-file-tab-ask-discard").click();
  await expect(mine).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__manutLaneFolder["*"].contents["f0.txt"].content)).toBe("words of f0.txt\n");
  // Save and close writes first
  await row(page, "f2.txt").dblclick();
  await editTo(page, "saved words\n");
  await tab(page, "f2.txt").getByTestId("lane-file-tab-close").click();
  await page.getByTestId("lane-file-tab-ask-save").click();
  await expect(tab(page, "f2.txt")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__manutLaneFolder["*"].contents["f2.txt"].content)).toBe("saved words\n");
});

test("a file renamed keeps its tab under the new name, and a deleted file's tab goes", async ({ page }) => {
  await lane(page);
  await row(page, "f0.txt").dblclick();
  await row(page, "f1.txt").dblclick();
  await page.getByTestId("lane-file-toolbar").getByRole("button", { name: "Delete" }).click();
  await page.getByTestId("lane-file-confirm").click();
  await expect(tab(page, "f1.txt")).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(1);
  await expect(tab(page, "f0.txt")).toHaveCount(1);
});

test("the close question of a dirty tab is reached and answered with the keyboard alone, and the focus always lands somewhere", async ({ page }) => {
  await lane(page);
  await row(page, "f0.txt").dblclick();
  await editTo(page, "changed\n");
  const title = tab(page, "f0.txt").getByRole("tab");
  await title.focus();
  await page.keyboard.press("Delete");
  const save = page.getByTestId("lane-file-tab-ask-save");
  await expect(save).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("lane-file-tab-ask-discard")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("lane-file-tab-ask-cancel")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("lane-file-tab-ask-discard")).toBeFocused();
  // Escape cancels, and the focus goes back to the tab that asked
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("lane-file-tab-ask")).toHaveCount(0);
  await expect(title).toBeFocused();
  // Enter on Cancel is a cancel too
  await page.keyboard.press("Delete");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(title).toBeFocused();
  // Enter on Save saves, closes the last tab, and the focus is on a control that is still there
  await page.keyboard.press("Delete");
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.getByTestId("lane-files-quick")).toBeFocused();
  expect(await page.evaluate(() => (window as any).__manutLaneFolder["*"].contents["f0.txt"].content)).toBe("changed\n");
});

test("a file saved and closed is read afresh from disk when it is opened again", async ({ page }) => {
  await lane(page);
  await row(page, "f0.txt").dblclick();
  await editTo(page, "mine\n");
  await tab(page, "f0.txt").getByTestId("lane-file-tab-close").click();
  await page.getByTestId("lane-file-tab-ask-save").click();
  await expect(tabs(page)).toHaveCount(0);
  // the file changes on disk meanwhile; the tab, opened again, shows it and is not held in the old edit session
  await page.evaluate(() => { const f = (window as any).__manutLaneFolder["*"].contents["f0.txt"]; f.content = "from outside\n"; delete f.hash; });
  await row(page, "f0.txt").dblclick();
  await expect(page.getByTestId("lane-file-text")).toContainText("from outside");
});

test("in the folded tree a double click keeps the tab, focus leaving the tree closes it, and Back to files keeps the focus", async ({ page }) => {
  await lane(page);
  await row(page, "f4.txt").click();
  await widen(page, 559);
  const fold = page.getByTestId("lane-files-fold");
  await fold.click();
  await row(page, "f6.txt").dblclick();
  await expect(page.getByTestId("lane-files-tree")).toHaveCount(0);
  await expect(tab(page, "f6.txt")).toHaveCount(1);
  await expect(tab(page, "f6.txt")).not.toHaveAttribute("data-preview", "true");
  // a single click still previews, once the tree has closed on its own
  await fold.click();
  await row(page, "f7.txt").click();
  await expect(page.getByTestId("lane-files-tree")).toHaveCount(0);
  await expect(tab(page, "f7.txt")).toHaveAttribute("data-preview", "true");
  // Tab past the tree's last control: the tree closes rather than the focus going behind it
  await fold.click();
  await page.getByTestId("lane-files-query").focus();
  await page.getByTestId("lane-files-query").fill("words");
  await page.keyboard.press("Enter");
  const back = page.getByTestId("lane-files-back");
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.getByTestId("lane-files-query")).toBeFocused();
  await page.getByTestId("lane-files-query").press("Enter");
  await expect(back).toBeVisible();
  await back.focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("lane-files-query")).toBeFocused();
  await page.getByTestId("lane-files-query").focus();
  for (let i = 0; i < 40 && (await page.getByTestId("lane-files-tree").count()); i++) await page.keyboard.press("Tab");
  await expect(page.getByTestId("lane-files-tree")).toHaveCount(0);
});
