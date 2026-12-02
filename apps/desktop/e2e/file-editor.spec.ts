// CI runs this browser proof. Local file boundaries, hashing and atomic replacement are proved with real Git in Rust.
import { expect, test, type Page } from "@playwright/test";
const ROOT = "/home/you/code/baanmali-preorder";
async function openFile(page: Page, path = "src/main.ts") {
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
  await page.getByTestId("lane-files-list").getByRole("button", { name: path, exact: true }).click();
}
async function edit(page: Page, text: string) {
  await page.getByTestId("lane-file-edit-start").click();
  const source = page.getByRole("textbox", { name: "File source", exact: true });
  await expect(source).toBeVisible();
  // Playwright's `fill` on CodeMirror's editable text sometimes keeps the file's last, empty line on a loaded machine (2 runs in 60
  // here on 1 Dec 2026, and both tries of train 18's CI run): the draft is then the text and a newline, and an Overwrite writes that.
  // A person's select-all and typing go through CodeMirror itself. So the editor's lines are counted back, and the fill is done
  // again until they are the text's, and every case starts from the very draft it names.
  const lines = text.split("\n").length;
  await expect(async () => {
    await source.fill(text);
    expect(await page.locator(".cm-content .cm-line").count()).toBe(lines);
  }).toPass({ timeout: 10_000 });
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
}
async function disk(page: Page, path: string, content: string) {
  await page.evaluate(({ path, content }) => { (window as any).__manutLaneFolder["*"].contents[path].content = content; }, { path, content });
}
async function onDisk(page: Page, path = "src/main.ts") {
  return page.evaluate((path) => (window as any).__manutLaneFolder["*"].contents[path]?.content, path);
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.lane.pane");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutLaneFolder = { "*": {
      files: { paths: ["src/main.ts", "new.txt"], cut: false },
      contents: {
        "src/main.ts": { path: "src/main.ts", kind: "text", content: "const original = 1;\n", cut: false, tracked: true },
        "new.txt": { path: "new.txt", kind: "text", content: "not committed", cut: false, tracked: false },
      },
    } };
  }, ROOT);
  await page.goto("/");
});

test("CodeMirror Save persists the draft, including after closing and switching panes", async ({ page }) => {
  await openFile(page);
  await edit(page, "const saved = 2;\n");
  await page.getByTestId("lane-file-save").click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await onDisk(page)).toBe("const saved = 2;\n");
  await page.getByRole("button", { name: "Close editor", exact: true }).click();
  await page.getByTestId("lane-chip-diff").click();
  await page.getByTestId("lane-chip-files").click();
  await expect(page.getByTestId("lane-file-text")).toContainText("const saved = 2;");
});

for (const answer of ["Keep editing", "Load from disk", "Overwrite"] as const) {
  test(`a changed file offers ${answer}, preserving the draft until the person's answer`, async ({ page }) => {
    await openFile(page); await edit(page, "my draft");
    await disk(page, "src/main.ts", "agent changed the file");
    await page.getByTestId("lane-file-save").click();
    const banner = page.getByTestId("lane-file-conflict");
    await expect(banner).toBeVisible();
    expect(await onDisk(page)).toBe("agent changed the file");
    await expect(page.getByRole("textbox", { name: "File source", exact: true })).toHaveText("my draft");
    await banner.getByRole("button", { name: answer, exact: true }).click();
    await expect(banner).toHaveCount(0);
    if (answer === "Load from disk") await expect(page.getByRole("textbox", { name: "File source", exact: true })).toHaveText("agent changed the file");
    else await expect(page.getByRole("textbox", { name: "File source", exact: true })).toHaveText("my draft");
    // The banner goes when the answer is taken; the write behind an Overwrite lands a moment later, so the file is read
    // until it holds the answer's text (a read at once failed under load, 1 run in 20 on 1 Dec 2026, on pilot too).
    await expect.poll(() => onDisk(page)).toBe(answer === "Overwrite" ? "my draft" : "agent changed the file");
    if (answer === "Keep editing") {
      await page.getByTestId("lane-file-save").click();
      await expect(banner).toBeVisible();
    }
  });
}

test("an Overwrite checks again if disk changed after the banner appeared", async ({ page }) => {
  await openFile(page); await edit(page, "my draft");
  await disk(page, "src/main.ts", "first change"); await page.getByTestId("lane-file-save").click();
  const banner = page.getByTestId("lane-file-conflict"); await expect(banner).toBeVisible();
  await disk(page, "src/main.ts", "second change");
  await banner.getByRole("button", { name: "Overwrite", exact: true }).click();
  await expect(banner).toBeVisible(); expect(await onDisk(page)).toBe("second change");
  await banner.getByRole("button", { name: "Overwrite", exact: true }).click();
  // as above: the second Overwrite's write lands after the banner goes
  await expect(banner).toHaveCount(0); await expect.poll(() => onDisk(page)).toBe("my draft");
});

test("new, rename, move and an untracked file's Delete question", async ({ page }) => {
  await openFile(page, "new.txt");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const ask = page.getByTestId("lane-file-action");
  await expect(ask).toContainText('Delete "new.txt"');
  await expect(ask).toContainText("cannot be brought back");
  await ask.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await onDisk(page, "new.txt")).toBe("not committed");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await ask.getByTestId("lane-file-confirm").click();
  await expect(page.getByTestId("lane-files-list")).not.toContainText("new.txt");
  await page.getByTestId("lane-file-new").click();
  await page.getByTestId("lane-file-target").fill("notes.txt"); await ask.getByTestId("lane-file-confirm").click();
  // a new file is empty, so its text block has no height: present, not "visible"
  await expect(page.getByTestId("lane-file-text")).toBeAttached();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByTestId("lane-file-target").fill("renamed.txt"); await ask.getByTestId("lane-file-confirm").click();
  await expect(page.getByTestId("lane-files-list")).toContainText("renamed.txt");
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await page.getByTestId("lane-file-target").fill("src/moved.txt"); await ask.getByTestId("lane-file-confirm").click();
  await expect(page.getByTestId("lane-files-list")).toContainText("src/moved.txt");
});

test("an unsaved draft survives a file or pane switch and closing asks before discarding", async ({ page }) => {
  await openFile(page); await edit(page, "keep my draft");
  await page.getByTestId("lane-files-list").getByRole("button", { name: "new.txt", exact: true }).click();
  await page.getByTestId("lane-files-list").getByRole("button", { name: "src/main.ts", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "File source", exact: true })).toHaveText("keep my draft");
  await page.getByRole("button", { name: "Close editor", exact: true }).click();
  const ask = page.getByRole("alertdialog", { name: "Discard your unsaved changes and close the editor?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(ask).toHaveCount(0);
  expect(await onDisk(page)).toBe("const original = 1;\n");
});

test("Command+S or Ctrl+S saves without moving focus out of CodeMirror", async ({ page }) => {
  await openFile(page); await edit(page, "keyboard save");
  const source = page.getByRole("textbox", { name: "File source", exact: true });
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await source.press(`${mod}+s`);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(source).toBeFocused();
  expect(await onDisk(page)).toBe("keyboard save");
});
