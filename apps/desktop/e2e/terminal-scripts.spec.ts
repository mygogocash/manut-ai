// Saved terminal scripts use the existing terminal-panel mock style. CI runs this spec; no real agent is started.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { chatOpen } from "./start";
import { mock, openApp } from "./term-find-helpers";
const PROJECT = "/home/you/code/web-app";
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __manutShellCalls?: { op: string; data?: string; cwd?: string }[] }).__manutShellCalls ?? []);
async function open(page: Page) {
  await openApp(page);
  await page.evaluate(async (folder) => {
    const m = await import("/src/terminal/state.ts" as string);
    m.setTerminalCwd(folder);
  }, PROJECT);
  await page.keyboard.press("Control+Backquote");
  await expect(page.locator('[data-testid="termpanel-terminal"] .xterm-rows')).toContainText(`login shell in ${PROJECT}`);
}
async function add(page: Page, name: string, mode = "sequence") {
  await page.getByTestId("script-manage").click();
  const sheet = page.getByTestId("script-sheet");
  await sheet.getByLabel("Name", { exact: true }).fill(name);
  await sheet.getByLabel("Commands", { exact: true }).fill("echo script-first\npwd");
  await sheet.getByLabel("Open as", { exact: true }).selectOption(mode);
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
}
test.beforeEach(async () => { await mock("mock.reset"); });

test("save, edit, reload, run a new tab and split panes, and remove in the bar's key order", async ({ page }) => {
  await open(page); await add(page, "Checks"); await add(page, "Servers", "split");
  await expect(page.getByTestId("script-run")).toHaveText([/Checks/, /Servers/]);
  await expect(page.getByTestId("script-run").nth(0)).toHaveAttribute("aria-keyshortcuts", "Control+1");
  await expect(page.getByTestId("script-run").nth(1)).toHaveAttribute("aria-keyshortcuts", "Control+2");
  await page.getByTestId("script-manage").click();
  await page.getByLabel("Edit a saved script").selectOption({ label: "Checks" });
  await page.getByLabel("Name", { exact: true }).fill("Quick checks");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.reload(); await chatOpen(page); await page.keyboard.press("Control+Backquote");
  await expect(page.getByTestId("script-run").first()).toContainText("Quick checks");
  // Keys work with the keyboard in the terminal, before xterm can encode them.
  await page.locator('[data-testid="termpanel-terminal"] .xterm-helper-textarea').last().focus();
  await page.keyboard.press("Control+1");
  await expect.poll(async () => (await calls(page)).filter((c) => c.op === "write").map((c) => c.data)).toContain("echo script-first\rpwd\r");
  await page.getByTestId("script-run").nth(1).click();
  await expect(page.locator('[data-testid="termpanel-layout"]:not([hidden])')).toHaveAttribute("data-panes", "2");
  await expect.poll(async () => (await calls(page)).filter((c) => c.op === "write").map((c) => c.data)).toEqual(expect.arrayContaining(["echo script-first\r", "pwd\r"]));
  await page.getByTestId("script-manage").click();
  await page.getByLabel("Edit a saved script").selectOption({ label: "Quick checks" });
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByTestId("script-run")).toHaveCount(1);
  await expect(page.getByTestId("script-run")).toHaveAttribute("aria-keyshortcuts", "Control+1");
});

test("save refuses with the shell's reason, and a refused old script starts nothing", async ({ page }) => {
  await open(page); await add(page, "Kept script");
  const before = (await calls(page)).length;
  // The Rust checker owns parsing. The browser stand-in supplies only its public refusal label.
  await page.evaluate(() => { (window as unknown as { __manutScriptRefusal?: string }).__manutScriptRefusal = "pi"; });
  await page.getByTestId("script-manage").click();
  await page.getByLabel("Name", { exact: true }).fill("Unsafe");
  await page.getByLabel("Commands", { exact: true }).fill("echo safe\npi");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("script-save-error")).toContainText("pi cannot run");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByTestId("script-run").click();
  await expect(page.getByTestId("script-run-error")).toContainText("Nothing ran");
  expect((await calls(page)).slice(before).filter((c) => c.op === "start" || c.op === "write")).toEqual([]);
  await expect(page.getByTestId("script-run")).toHaveCount(1);
});

test("the palette shows a script's key and uses the same Run action", async ({ page }) => {
  await open(page); await add(page, "Palette checks");
  await page.getByTestId("termpanel-hide").click();
  const mod = await page.evaluate(() => /Mac/.test(navigator.platform) ? "Meta" : "Control");
  await page.keyboard.press(`${mod}+k`);
  await page.getByTestId("palette-input").fill("Palette checks");
  const row = page.getByTestId("palette-row").filter({ hasText: "Run Palette checks" });
  await expect(row).toHaveAttribute("aria-keyshortcuts", "Control+1");
  await expect(row.getByTestId("keycaps")).toContainText("1");
  await row.click();
  await expect(page.getByTestId("palette")).toBeHidden();
  await expect.poll(async () => (await calls(page)).filter((c) => c.op === "write").map((c) => c.data)).toContain("echo script-first\rpwd\r");
});

test("with no saved script the dock has no bar: Scripts… is a small button in the tab row beside the new-terminal button, and focus returns to it (item 358)", async ({ page }) => {
  await open(page);
  const dock = page.getByTestId("termpanel");
  const box = async (l: Locator) => (await l.boundingBox())!;
  await expect(page.getByTestId("script-bar")).toHaveCount(0);
  // the tab row is the dock's first row: a row of 45px for one button no longer stands above it (the dock's own top edge is 1px)
  expect((await box(dock.locator(".termpanel-bar"))).y - (await box(dock)).y).toBeLessThan(4);
  // Scripts… follows the new-terminal button in the same row, centred with it, and is no taller than the row's other buttons
  const manage = dock.locator(".termpanel-bar").getByTestId("script-manage");
  await expect(manage).toHaveCount(1);
  const plus = await box(dock.getByTestId("termpanel-new"));
  const at = await box(manage);
  expect(Math.abs(at.y + at.height / 2 - (plus.y + plus.height / 2))).toBeLessThan(2);
  expect(at.x - (plus.x + plus.width)).toBeGreaterThanOrEqual(0);
  expect(at.x - (plus.x + plus.width)).toBeLessThan(16);
  expect(at.height).toBeLessThanOrEqual(24);
  await expect(manage).toHaveAttribute("aria-expanded", "false");
  // its sheet opens above it and stays in the window
  const sheet = page.getByTestId("script-sheet");
  await manage.click();
  await expect(sheet).toBeVisible();
  await expect(manage).toHaveAttribute("aria-expanded", "true");
  const shown = await box(sheet);
  const view = page.viewportSize()!;
  expect(shown.x).toBeGreaterThanOrEqual(0);
  expect(shown.x + shown.width).toBeLessThanOrEqual(view.width);
  expect(shown.y).toBeGreaterThanOrEqual(0);
  expect(shown.y + shown.height).toBeLessThanOrEqual(at.y);
  // every way out gives the focus back to the button that opened it: Escape, Cancel, and the button itself, which is no press outside
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(manage).toBeFocused();
  await manage.click();
  await expect(sheet).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(manage).toBeFocused();
  await manage.click();
  await expect(sheet).toBeVisible();
  await manage.click();
  await expect(sheet).toBeHidden();
  await expect(manage).toBeFocused();
  // saving the first script draws the bar, and the button is in it now, with the focus
  await add(page, "Checks");
  await expect(page.getByTestId("script-bar")).toHaveCount(1);
  await expect(page.getByTestId("script-run")).toHaveText([/Checks/]);
  await expect(dock.locator(".termpanel-bar").getByTestId("script-manage")).toHaveCount(0);
  await expect(page.getByTestId("script-bar").getByTestId("script-manage")).toBeFocused();
  // and removing the last one takes the bar away again, with Scripts… back in the tab row and the focus on it
  await page.getByTestId("script-manage").click();
  await page.getByLabel("Edit a saved script").selectOption({ label: "Checks" });
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId("script-bar")).toHaveCount(0);
  await expect(dock.locator(".termpanel-bar").getByTestId("script-manage")).toBeFocused();
});

test("composing Enter and Escape neither save nor close the script sheet", async ({ page }) => {
  await open(page); await page.getByTestId("script-manage").click();
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("Composing");
  await page.getByLabel("Commands", { exact: true }).fill("pwd");
  for (const key of ["Enter", "Escape"]) {
    await name.evaluate((el, key) => el.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, cancelable: true })), key);
    await expect(page.getByTestId("script-sheet")).toBeVisible();
    await expect(page.getByTestId("script-run")).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
});
