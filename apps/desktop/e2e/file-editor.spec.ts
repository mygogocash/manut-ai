// CI runs this browser proof. Local file boundaries, hashing and atomic replacement are proved with real Git in Rust.
import { expect, test, type Page } from "@playwright/test";
const ROOT = "/home/you/code/northlight-portal";
/** A path's row in the Files tree (item 255): a folder's, or a file's. A row shows a name and not the whole path, so a row is found by its path. */
const row = (page: Page, path: string) => page.getByTestId("lane-files-list").locator(`[data-path="${path}"]`);
/** Opens the folders above a path that the tree shows shut, as a person clicks them, so that the path's row is there to use. */
async function reveal(page: Page, path: string) {
  const folders = path.split("/").slice(0, -1);
  for (let i = 1; i <= folders.length; i++) {
    const folder = row(page, folders.slice(0, i).join("/"));
    await expect(folder).toBeVisible();
    if ((await folder.getAttribute("aria-expanded")) === "false") await folder.click();
  }
}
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
  await reveal(page, path);
  await row(page, path).click();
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
/** How many times the shell was asked to write a file: the stand-in logs a save only when it wrote. */
const saves = (page: Page) => page.evaluate(() => ((window as any).__manutSessionCalls ?? []).filter((c: any) => c.op === "lane.file.save").length as number);
test.beforeEach(async ({ page }) => {
  // Wide enough that the Files tree sits beside the file: a lane pane under 560px folds it behind a button (item 352).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.lane.pane");
    localStorage.removeItem("manut.files.autosave");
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
  // the tree draws the name `moved.txt` inside the folder `src`, and shows the folder open since the file the person just moved is there
  await expect(row(page, "src/moved.txt")).toBeVisible();
  await expect(row(page, "src")).toHaveAttribute("aria-expanded", "true");
});

test("an unsaved draft survives a file or pane switch and closing asks before discarding", async ({ page }) => {
  await openFile(page); await edit(page, "keep my draft");
  await row(page, "new.txt").click();
  await row(page, "src/main.ts").click();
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

// Compare and auto save (item 255)
test("Compare with saved shows the lines the draft adds and removes, writes nothing, and says when nothing is different", async ({ page }) => {
  await openFile(page);
  await edit(page, "const saved = 2;\n");
  await page.getByTestId("lane-file-compare-toggle").click();
  const compare = page.getByTestId("lane-file-compare");
  await expect(compare).toContainText("Your draft against the saved file");
  const body = page.getByTestId("lane-file-compare-diff-body");
  await expect(body.locator(".dv-l.del .dv-t")).toHaveText("const original = 1;");
  await expect(body.locator(".dv-l.add .dv-t")).toHaveText("const saved = 2;");
  expect(await onDisk(page)).toBe("const original = 1;\n");
  expect(await saves(page)).toBe(0);
  // saved, the draft is the saved file, and the comparison says so in words
  await page.getByTestId("lane-file-save").click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("lane-file-compare-same")).toHaveText("Nothing is different.");
  await page.getByTestId("lane-file-compare-toggle").click();
  await expect(compare).toHaveCount(0);
});

test("beside a conflict, Compare with disk shows the file as it is now against the draft, and the three answers are all still there", async ({ page }) => {
  await openFile(page);
  await edit(page, "my draft");
  await disk(page, "src/main.ts", "agent changed the file");
  await page.getByTestId("lane-file-save").click();
  const banner = page.getByTestId("lane-file-conflict");
  await expect(banner).toBeVisible();
  // the banner holds the three answers and no more: the comparison is beside it
  await expect(banner.getByRole("button")).toHaveCount(3);
  await page.getByTestId("lane-file-compare-disk").click();
  await expect(page.getByTestId("lane-file-compare")).toContainText("Your draft against the file on disk");
  const body = page.getByTestId("lane-file-compare-diff-body");
  await expect(body.locator(".dv-l.del .dv-t")).toHaveText("agent changed the file");
  await expect(body.locator(".dv-l.add .dv-t")).toHaveText("my draft");
  await expect(banner).toBeVisible();
  await expect(page.getByRole("textbox", { name: "File source", exact: true })).toHaveText("my draft");
  expect(await onDisk(page)).toBe("agent changed the file");
  expect(await saves(page)).toBe(0);
});

test("auto save is off at first, and turned on it writes a draft that waited, a moment after the person turns it on", async ({ page }) => {
  await openFile(page);
  await edit(page, "first words");
  const box = page.getByTestId("lane-file-autosave");
  await expect(box).not.toBeChecked();
  await expect(page.getByTestId("lane-file-auto-hint")).toHaveCount(0);
  // off: the draft waits as long as the person likes, and the file is as it was
  await page.clock.runFor(1500);
  expect(await onDisk(page)).toBe("const original = 1;\n");
  expect(await saves(page)).toBe(0);
  await box.check();
  await expect(page.getByTestId("lane-file-auto-hint")).toContainText("never replaces a file that changed on disk");
  await page.clock.runFor(1100);
  await expect.poll(() => onDisk(page)).toBe("first words");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await saves(page)).toBe(1);
  // and the choice is the person's own: it is kept on this computer
  expect(await page.evaluate(() => localStorage.getItem("manut.files.autosave"))).toBe("1");
});

test("auto save writes once for a burst of typing, and not again for a draft that is already saved", async ({ page }) => {
  await openFile(page);
  await page.getByTestId("lane-file-edit-start").click();
  const source = page.getByRole("textbox", { name: "File source", exact: true });
  await expect(source).toBeVisible();
  await page.getByTestId("lane-file-autosave").check();
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await source.click();
  await page.keyboard.press(`${mod}+a`);
  // each key starts the second again, so a burst with a short gap between its keys is one write, after the last
  await page.keyboard.type("one two three four", { delay: 40 });
  await page.clock.runFor(1100);
  await expect.poll(() => onDisk(page)).toBe("one two three four");
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await saves(page)).toBe(1);
  await page.clock.runFor(1500);
  expect(await saves(page)).toBe(1);
});

test("auto save leaves a file that changed on disk alone, pauses, and does not start again when the person keeps editing", async ({ page }) => {
  await openFile(page);
  await edit(page, "my draft");
  await disk(page, "src/main.ts", "agent changed the file");
  await page.getByTestId("lane-file-autosave").check();
  await expect(page.getByTestId("lane-file-auto-hint")).toBeVisible();
  // a second after it was turned on, the draft meets a file that is not the one it began from
  await page.clock.runFor(1100);
  const banner = page.getByTestId("lane-file-conflict");
  await expect(banner).toBeVisible();
  await expect(page.getByTestId("lane-file-auto-paused")).toContainText("Auto save is paused");
  expect(await onDisk(page)).toBe("agent changed the file");
  expect(await saves(page)).toBe(0);
  // Keep editing is an answer to the banner and not a request to try again
  await banner.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(banner).toHaveCount(0);
  await page.clock.runFor(2000);
  await expect(banner).toHaveCount(0);
  await expect(page.getByTestId("lane-file-auto-paused")).toBeVisible();
  expect(await onDisk(page)).toBe("agent changed the file");
  expect(await saves(page)).toBe(0);
  // a Save of the person's own tries again, and once the person has answered it, auto save is back
  await page.getByTestId("lane-file-save").click();
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Overwrite", exact: true }).click();
  await expect.poll(() => onDisk(page)).toBe("my draft");
  await expect(page.getByTestId("lane-file-auto-paused")).toHaveCount(0);
  await expect(page.getByTestId("lane-file-auto-hint")).toBeVisible();
});

test("words typed just before moving to another file are saved on the way out", async ({ page }) => {
  await openFile(page);
  await page.getByTestId("lane-file-edit-start").click();
  const source = page.getByRole("textbox", { name: "File source", exact: true });
  await expect(source).toBeVisible();
  await page.getByTestId("lane-file-autosave").check();
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await source.click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type("quick words");
  // the other file is opened before the second is up
  await row(page, "new.txt").click();
  await expect.poll(() => onDisk(page)).toBe("quick words");
  expect(await saves(page)).toBe(1);
});

test("where storage refuses the choice, the switch still follows the person, and the page says it will not be there next time", async ({ page }) => {
  // the choice was stored as a yes, and from then on this storage takes neither a write nor a removal of it (it is full, or blocked for writes)
  await page.addInitScript(() => {
    const key = "manut.files.autosave";
    localStorage.setItem(key, "1");
    const refused = () => new DOMException("The quota has been exceeded.", "QuotaExceededError");
    const set = Storage.prototype.setItem;
    const remove = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) { if (k === key) throw refused(); return set.call(this, k, v); };
    Storage.prototype.removeItem = function (this: Storage, k: string) { if (k === key) throw refused(); return remove.call(this, k); };
  });
  await page.reload();
  await openFile(page);
  await page.getByTestId("lane-file-edit-start").click();
  const source = page.getByRole("textbox", { name: "File source", exact: true });
  await expect(source).toBeVisible();
  const box = page.getByTestId("lane-file-autosave");
  const note = page.getByTestId("lane-file-auto-unkept");
  // until a write has failed, what storage says is the choice, and there is nothing to say
  await expect(box).toBeChecked();
  await expect(note).toHaveCount(0);
  // the person turns it off and storage refuses: the switch goes off and stays off (Playwright checks that the click changed it), and the
  // page says that this holds only until the app is closed, since storage still says yes
  await box.uncheck();
  await expect(box).not.toBeChecked();
  await expect(note).toBeVisible();
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await source.click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type("typed while it is off");
  await page.clock.runFor(1500);
  expect(await saves(page)).toBe(0);
  // turned on again, it is what storage says already, so the next start agrees and the note goes; the draft that waited is then written
  await box.check();
  await expect(box).toBeChecked();
  await expect(note).toHaveCount(0);
  await page.clock.runFor(1100);
  await expect.poll(() => onDisk(page)).toBe("typed while it is off");
});
