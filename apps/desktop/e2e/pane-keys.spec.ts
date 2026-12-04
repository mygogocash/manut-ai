// Item 167f: the lane's remembered pane and keys, and the terminal panel's settable splits.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mock, openApp, platformIsMac } from "./term-find-helpers";
import { shortcutsPage } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const SHOTS = process.env.MANUT_SHOTS || "";
async function lane(page: Page): Promise<string> {
  return page.evaluate(async (cwd) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd });
    await s.start(id, "Add a checkout.");
    return id;
  }, ROOT);
}
async function open(page: Page, id: string) {
  await page.evaluate(async (id) => {
    const { getStore } = await import("/src/state/store.ts" as string);
    getStore().actions.openSession(id);
  }, id);
  await expect(page.getByTestId("lane-pane-toggle")).toBeVisible();
}
async function blur(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
const width = (page: Page) => page.getByTestId("lane-pane").evaluate((el) => Math.round(el.getBoundingClientRect().width));
const active = (page: Page, view: string) => expect(page.getByTestId("lane-pane")).toHaveAttribute("data-view", view);
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name), animations: "disabled" });
}
test.beforeEach(async () => { await mock("mock.reset"); });

for (const theme of ["light", "dark"] as const) test(`width drags, survives reload and resets; each lane keeps its chip (${theme})`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, { theme });
  // openApp clears session history on a first visit; this test's reload must keep the two lanes it creates.
  await page.evaluate(() => sessionStorage.setItem("__kept", "1"));
  const a = await lane(page);
  await open(page, a);
  const original = await width(page);
  const handle = page.getByTestId("lane-pane-resizer");
  const box = await handle.boundingBox();
  if (!box) throw Error("missing resize handle");
  await page.mouse.move(box.x, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x - 90, box.y + 100, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => width(page)).toBe(original + 90);
  await page.getByTestId("lane-chip-tests").click();
  const b = await lane(page);
  await open(page, b);
  await active(page, "diff");
  await page.getByTestId("lane-chip-preview").click();
  await open(page, a);
  await active(page, "tests");
  await page.reload();
  await open(page, a);
  await active(page, "tests");
  await expect.poll(() => width(page)).toBe(original + 90);
  await open(page, b);
  await active(page, "preview");
  await shot(page, `pane-keys-${theme}.png`);
  // The handle's real hit area reaches three pixels into either column.
  const back = await handle.boundingBox();
  if (!back) throw Error("missing resize handle");
  await page.mouse.dblclick(back.x, back.y + 100);
  await expect.poll(() => width(page)).toBe(original);
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => width(page)).toBe(original + 16);
  await page.keyboard.press("Enter");
  await expect.poll(() => width(page)).toBe(original);
  await page.setViewportSize({ width: 900, height: 760 });
  await expect(handle).toBeHidden();
  await shot(page, `pane-keys-narrow-${theme}.png`);
});

test("all six keys change in Settings and appear on their actions and the key sheet", async ({ page }) => {
  await openApp(page);
  const a = await lane(page);
  await open(page, a);
  const mac = await platformIsMac(page);
  const mod = mac ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+Comma`);
  await shortcutsPage(page);
  const actions = ["pane", "pane-diff", "pane-preview", "pane-tests", "terminal-split-right", "terminal-split-down"];
  for (let n = 0; n < actions.length; n++) {
    const row = page.getByTestId(`keys-${actions[n]}`);
    await row.getByTestId("keys-change").click();
    await page.keyboard.press(`Alt+F${n + 6}`);
    await expect(row.getByTestId("keys-now")).toHaveText(mac ? `⌥F${n + 6}` : `Alt+F${n + 6}`);
  }
  await page.keyboard.press(`${mod}+Comma`);
  await open(page, a);
  await expect(page.getByTestId("lane-pane-toggle")).toHaveAttribute("title", `Hide lane pane (${mac ? "⌥F6" : "Alt+F6"})`);
  for (const [view, f] of [["diff", 7], ["preview", 8], ["tests", 9]] as const) {
    await blur(page);
    await page.keyboard.press(`Alt+F${f}`);
    await active(page, view);
    await expect(page.getByTestId(`lane-chip-${view}`)).toHaveAttribute("title", `${view[0].toUpperCase() + view.slice(1)} (${mac ? `⌥F${f}` : `Alt+F${f}`})`);
  }
  await page.keyboard.press("Alt+F6");
  await expect(page.getByTestId("lane-pane")).toHaveCount(0);
  await page.keyboard.press("Alt+F8");
  await active(page, "preview");
  await page.keyboard.press("Control+Backquote");
  const panels = page.locator('[data-testid="termpanel-layout"]:not([hidden]) [data-testid="termpanel-terminal"]');
  await expect(panels).toHaveCount(1);
  await expect(panels.locator(".xterm-rows")).toContainText("login shell");
  await expect(page.getByTestId("termpanel-split-right")).toHaveAttribute("title", `Split right (${mac ? "⌥F10" : "Alt+F10"})`);
  await page.keyboard.press("Alt+F10");
  await expect(panels).toHaveCount(2);
  await expect(page.getByTestId("termpanel-split-down")).toHaveAttribute("title", `Split down (${mac ? "⌥F11" : "Alt+F11"})`);
  await page.keyboard.press("Alt+F11");
  await expect(panels).toHaveCount(3);
  await page.keyboard.press("Control+Backquote");
  await blur(page);
  await page.keyboard.press(`${mod}+Slash`);
  await expect(page.getByTestId("keysheet")).toBeVisible();
  for (let n = 0; n < actions.length; n++) {
    await expect(page.locator(`[data-testid="keysheet-row"][data-row="key:${actions[n]}"]`)).toContainText(mac ? `⌥F${n + 6}` : `Alt+F${n + 6}`);
  }
  await shot(page, "pane-keys-sheet.png");
});

test("pane keys leave text fields, terminals and the code pane alone", async ({ page }) => {
  await openApp(page);
  await open(page, await lane(page));
  const mod = await platformIsMac(page) ? "Meta" : "Control";
  const composer = page.getByTestId("composer");
  await composer.focus();
  await page.keyboard.press(`${mod}+KeyL`);
  await page.keyboard.press(`${mod}+Alt+KeyT`);
  await active(page, "diff");
  await expect(composer).toBeFocused();
  await page.getByTestId("lane-pane").evaluate((el) => { el.setAttribute("tabindex", "-1"); (el as HTMLElement).focus(); });
  await page.keyboard.press(`${mod}+Alt+KeyP`);
  await active(page, "diff");
  await page.keyboard.press("Control+Backquote");
  await expect(page.locator('[data-testid="termpanel-terminal"] .xterm-helper-textarea')).toBeFocused();
  await page.keyboard.press(`${mod}+KeyL`);
  await page.keyboard.press(`${mod}+Alt+KeyT`);
  await active(page, "diff");
});
