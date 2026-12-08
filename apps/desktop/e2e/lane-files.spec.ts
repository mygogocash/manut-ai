// The real shell's boundary is covered in Rust; this walks the Files and palette UI against the same-shaped mock answers.
import { expect, test, type Page } from "@playwright/test";
const ROOT = "/home/you/code/northlight-portal";
const KEY = "sk-FAKE0000000000000000TEST";
async function lane(page: Page): Promise<string> {
  return page.evaluate(async (root) => {
    const sessions = (window as any).__manutSessions;
    await sessions.loadAgents();
    const id = sessions.draft("claude");
    sessions.setDraft(id, { cwd: root });
    await sessions.start(id, "Read the files.");
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    getStore().actions.openSession(id);
    return id;
  }, ROOT);
}
test.beforeEach(async ({ page }) => {
  // Wide enough that the Files tree sits beside the file: a lane pane under 560px folds it behind a button (item 352).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(({ root, key }) => {
    localStorage.removeItem("manut.lane.files.recent");
    localStorage.removeItem("manut.lane.pane");
    localStorage.removeItem("manut.editor");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutLaneFolder = { "*": {
      // git's marks (item 255): the changed file is in `src`, so the tree opens that folder at first
      files: { paths: ["README.md", "logo.png", "src/main.ts", "other.bin"], cut: true, marks: [{ path: "src/main.ts", mark: "modified" }, { path: "README.md", mark: "untracked" }] },
      contents: {
        "README.md": { path: "README.md", kind: "markdown", content: "# The shop\n\n**Ready**", cut: false },
        "logo.png": { path: "logo.png", kind: "image", content: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", cut: false },
        "src/main.ts": { path: "src/main.ts", kind: "text", content: `token=${key}\n${"line\n".repeat(600)}`, cut: true },
        "other.bin": { path: "other.bin", kind: "binary", content: "", cut: false },
      },
      search: { "--help": { hits: [{ path: "src/main.ts", row: 3, text: `--help ${key}` }], cut: true } },
    } };
  }, { root: ROOT, key: KEY });
  await page.goto("/");
});

test("Files reads masked text, Markdown, raster images and binary names; find treats an option-shaped query as text", async ({ page }) => {
  await lane(page);
  await page.getByTestId("lane-chip-files").click();
  await expect(page.getByTestId("lane-files-cut")).toBeVisible();
  const list = page.getByTestId("lane-files-list");
  const row = (path: string) => list.locator(`[data-path="${path}"]`);
  await row("src/main.ts").click();
  await expect(page.getByTestId("lane-file-text")).toContainText("••••");
  await expect(page.getByTestId("lane-file-text")).not.toContainText(KEY);
  await expect(page.getByTestId("lane-file-cut")).toBeVisible();
  await expect(page.getByTestId("lane-file-view").getByText("Read only", { exact: true })).toBeInViewport();
  await expect(page.getByTestId("lane-file-view").locator("textarea, input, [contenteditable=true]")).toHaveCount(0);
  await page.getByTestId("lane-file-editor").click();
  await expect.poll(() => page.evaluate(() => (window as any).__manutSessionCalls.filter((c: any) => c.op === "editor").at(-1))).toMatchObject({ editor: "vscode", file: "src/main.ts", cwd: expect.stringContaining("/.manut/lanes/") });
  await row("README.md").click();
  await expect(page.getByTestId("lane-file-markdown").getByRole("heading", { name: "The shop" })).toBeVisible();
  await row("logo.png").click();
  await expect(page.getByTestId("lane-file-image")).toHaveAttribute("src", /^data:image\/png;base64,/);
  await row("other.bin").click();
  await expect(page.getByTestId("lane-file-binary")).toContainText("Binary file");
  await page.getByTestId("lane-files-query").fill("--help");
  await page.getByTestId("lane-files-query").press("Enter");
  await expect(page.getByTestId("lane-files-results")).toContainText("src/main.ts:3");
  await expect(page.getByTestId("lane-files-results")).not.toContainText(KEY);
});

test("Quick open uses the palette, keeps recent opens first, reveals a hidden pane and uses a settable key", async ({ page }) => {
  await lane(page);
  await expect(page.getByTestId("lane-chip-files")).toBeVisible();
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await page.keyboard.press(`${mod}+p`);
  const input = page.getByTestId("palette-input");
  await expect(input).toHaveAttribute("aria-label", "Quick open");
  await input.fill("main");
  await expect(page.getByTestId("palette-row")).toHaveText(["src/main.ts"]);
  await input.press("Enter");
  await expect(page.getByTestId("lane-chip-files")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("lane-file-text")).toBeVisible();
  await page.getByTestId("lane-pane-toggle").click();
  await page.keyboard.press(`${mod}+p`);
  await expect(page.getByTestId("palette-row").first()).toHaveText("src/main.ts");
  await input.press("Enter");
  await expect(page.getByTestId("lane-file-text")).toBeVisible();
  await page.evaluate(async () => {
    const { setKeys } = await import(/* @vite-ignore */ "/src/app/keys.ts" as string);
    setKeys("quick-open", [{ meta: /Mac/.test(navigator.platform), ctrl: !/Mac/.test(navigator.platform), alt: true, shift: false, code: "KeyO" }]);
  });
  await page.keyboard.press(`${mod}+Alt+o`);
  await expect(page.getByTestId("palette")).toBeVisible();
  await input.press("Escape");
});

// The tree and git's marks (item 255)
test("Files is a tree: the folder with a change is open, git's marks sit beside the changed files, and the keyboard walks it", async ({ page }) => {
  await lane(page);
  await page.getByTestId("lane-chip-files").click();
  const tree = page.getByTestId("lane-files-list");
  await expect(tree).toHaveAttribute("role", "tree");
  const row = (path: string) => tree.locator(`[data-path="${path}"]`);
  // the folder that holds a change is open without a press, and a mark is a letter for the eye and a word for a screen reader
  await expect(row("src")).toHaveAttribute("aria-expanded", "true");
  await expect(row("src/main.ts")).toHaveAttribute("aria-level", "2");
  await expect(row("src/main.ts").locator(".ft-mark")).toHaveText("M");
  await expect(row("src/main.ts")).toContainText("Modified");
  await expect(row("README.md").locator(".ft-mark")).toHaveText("U");
  await expect(row("README.md")).toContainText("Untracked");
  await expect(row("logo.png").locator(".ft-mark")).toHaveCount(0);
  // folders come first, then the files with no regard to letter case
  expect(await tree.locator("[data-path]").evaluateAll((els) => els.map((e) => e.getAttribute("data-path")))).toEqual(["src", "src/main.ts", "logo.png", "other.bin", "README.md"]);
  // one row is in the tab order, and the arrows move from it
  await expect(tree.locator('[tabindex="0"]')).toHaveCount(1);
  await row("src").focus();
  await page.keyboard.press("ArrowDown");
  await expect(row("src/main.ts")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(row("src")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  // shut, the folder is a row of its own, and says in a dot and in words that a change is inside
  await expect(row("src")).toHaveAttribute("aria-expanded", "false");
  await expect(row("src/main.ts")).toHaveCount(0);
  await expect(row("src")).toHaveAttribute("data-mark", "modified");
  await expect(row("src").locator(".ft-dot")).toHaveCount(1);
  await expect(row("src")).toContainText("Has changes inside");
  await page.keyboard.press("ArrowRight");
  await expect(row("src")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect(row("src/main.ts")).toBeFocused();
  await page.keyboard.press("End");
  await expect(row("README.md")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(row("src")).toBeFocused();
  // Enter on a file opens it, and its row says it is the open one
  await row("README.md").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("lane-file-markdown").getByRole("heading", { name: "The shop" })).toBeVisible();
  await expect(row("README.md")).toHaveAttribute("aria-selected", "true");
});

test("when git could not say which files changed, Files says so in words and marks nothing", async ({ page }) => {
  await lane(page);
  await page.getByTestId("lane-chip-files").click();
  const tree = page.getByTestId("lane-files-list");
  await expect(tree.locator("[data-mark]").first()).toBeVisible();
  await expect(page.getByTestId("lane-files-marks-unread")).toHaveCount(0);
  await page.evaluate(() => { (window as any).__manutLaneFolder["*"].files.marks = null; });
  await page.getByTestId("lane-files").getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByTestId("lane-files-marks-unread")).toHaveText("Git could not say which files changed, so none are marked.");
  await expect(tree.locator("[data-mark]")).toHaveCount(0);
  await expect(tree.locator('[data-path="README.md"]')).toBeVisible();
});

test("a long list is drawn 200 rows at a time, and says how many are left", async ({ page }) => {
  await page.evaluate(() => {
    const paths = Array.from({ length: 300 }, (_, i) => `f${String(i).padStart(3, "0")}.txt`);
    (window as any).__manutLaneFolder["*"].files = { paths, cut: false };
  });
  await lane(page);
  await page.getByTestId("lane-chip-files").click();
  const tree = page.getByTestId("lane-files-list");
  await expect(tree.locator("[data-path]")).toHaveCount(200);
  const more = page.getByTestId("lane-files-more");
  await expect(more).toHaveText("Show more (100 left)");
  await more.click();
  await expect(tree.locator("[data-path]")).toHaveCount(300);
  await expect(more).toHaveCount(0);
});

test("Show more adds rows on every press when the open file's row lies past the first 200", async ({ page }) => {
  await page.evaluate(() => {
    const staged = (window as any).__manutLaneFolder["*"];
    staged.files = { paths: Array.from({ length: 700 }, (_, i) => `f${String(i).padStart(3, "0")}.txt`), cut: false };
    // the file is found by its words, as it is when it comes from Quick open or a found line, and so is opened from past the first page
    staged.contents["f450.txt"] = { path: "f450.txt", kind: "text", content: "four hundred and fifty", cut: false };
    staged.search = { f450: { hits: [{ path: "f450.txt", row: 1, text: "four hundred and fifty" }], cut: false } };
  });
  await lane(page);
  await page.getByTestId("lane-chip-files").click();
  const query = page.getByTestId("lane-files-query");
  await query.fill("f450");
  await query.press("Enter");
  await page.getByTestId("lane-files-results").getByRole("button").first().click();
  await expect(page.getByTestId("lane-file-view")).toBeVisible();
  await query.fill("");
  const tree = page.getByTestId("lane-files-list");
  const more = page.getByTestId("lane-files-more");
  // the open file's row is always drawn, so 451 rows are on the screen under a limit of 200, and a page more than the limit would add none
  await expect(tree.locator("[data-path]")).toHaveCount(451);
  await expect(tree.locator('[data-path="f450.txt"]')).toHaveAttribute("aria-selected", "true");
  await expect(more).toHaveText("Show more (249 left)");
  await more.click();
  await expect(tree.locator("[data-path]")).toHaveCount(651);
  await expect(more).toHaveText("Show more (49 left)");
  await more.click();
  await expect(tree.locator("[data-path]")).toHaveCount(700);
  await expect(more).toHaveCount(0);
});

test("the left arrow from the open file, past the first 200 rows, goes to its folder and shuts it with the folder still drawn and focused", async ({ page }) => {
  await page.evaluate(() => {
    const staged = (window as any).__manutLaneFolder["*"];
    // 250 shut folders, then `zz` with the open file in it: `zz` is the 251st row and the file the 252nd
    const paths = [...Array.from({ length: 250 }, (_, i) => `d${String(i).padStart(3, "0")}/a.txt`), "zz/deep.txt"];
    staged.files = { paths, cut: false };
    staged.contents["zz/deep.txt"] = { path: "zz/deep.txt", kind: "text", content: "deep down", cut: false };
    staged.search = { deep: { hits: [{ path: "zz/deep.txt", row: 1, text: "deep down" }], cut: false } };
  });
  await lane(page);
  await page.getByTestId("lane-chip-files").click();
  const query = page.getByTestId("lane-files-query");
  await query.fill("deep");
  await query.press("Enter");
  await page.getByTestId("lane-files-results").getByRole("button").first().click();
  await expect(page.getByTestId("lane-file-view")).toBeVisible();
  await query.fill("");
  const tree = page.getByTestId("lane-files-list");
  const folder = tree.locator('[data-path="zz"]');
  const file = tree.locator('[data-path="zz/deep.txt"]');
  // opening the file opened `zz`, and both rows are drawn though they lie past the limit of 200
  await expect(tree.locator("[data-path]")).toHaveCount(252);
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await file.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(folder).toBeFocused();
  // shutting `zz` takes the open file's row away: the folder must stay, with focus, so the keys still have a row to act on
  await page.keyboard.press("ArrowLeft");
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(file).toHaveCount(0);
  await expect(folder).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await expect(folder).toBeFocused();
});
