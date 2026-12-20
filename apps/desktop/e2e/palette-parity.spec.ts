// The command palette as an editor's (item 354): ⇧⌘P (Ctrl+Shift+P elsewhere) opens the same box ⌘K opens, and the lane's Put up for
// review and the terminals' Show or hide are commands in it, each doing what its button or key does. With no lane open neither lane
// row is offered. Item 358: ⌘P, Quick open's key, opens that same box where no lane offers its files, and stays Quick open in a lane.
// MANUT_SHOTS=<dir> keeps a picture of the palette on "review" with a lane open (the last test; skipped without it).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chatOpen, openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const REPO = "you/northlight-portal";
const SHOTS = process.env.MANUT_SHOTS || "";

async function open(page: Page) {
  await page.goto("/");
  await chatOpen(page);
}
const mac = (page: Page) => page.evaluate(() => /Mac/.test(navigator.platform));
const palette = (page: Page) => page.getByTestId("palette");
const row = (page: Page, id: string) => palette(page).locator(`[data-row="${id}"]`);
async function openByCommandKey(page: Page) {
  await page.keyboard.press((await mac(page)) ? "Meta+Shift+P" : "Control+Shift+P");
}

async function startIn(page: Page, first: string): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [ROOT, first],
  );
}
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
type Call = { op: string };
const count = (page: Page, op: string) => page.evaluate((o) => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []).filter((c) => c.op === o).length, op);

/** A lane open on the project, a clone of `you/northlight-portal` with no pull request, so its button is Put up for review. */
async function laneOpen(page: Page) {
  await page.addInitScript(
    ([root, repo]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.setItem("manut.code.view", "developer");
      const w = window as any;
      w.__manutBranches = { [root as string]: "main" };
      w.__manutMockTaken = [];
      w.__manutTasks = { remotes: { [root as string]: { source: "github", repo } }, boards: { [`github:${repo}`]: [] } };
    },
    [ROOT, REPO] as const,
  );
  await page.goto("/");
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
  await expect(page.getByTestId("lane-step-button")).toHaveText("Put up for review");
  return id;
}

test("⇧⌘P opens the box ⌘K opens, with the focus in its field, and the same key closes it again", async ({ page }) => {
  await open(page);
  await page.getByTestId("composer").focus();
  await openByCommandKey(page);
  await expect(palette(page)).toBeVisible();
  await expect(page.getByTestId("palette-input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await openByCommandKey(page);
  await expect(palette(page)).toBeVisible();
  await openByCommandKey(page);
  await expect(palette(page)).toHaveCount(0);
});

test("⌘P with no lane open opens the palette as ⌘K does, on Home and on the Code page, and a second press closes it (item 358)", async ({ page }) => {
  await open(page);
  const mod = (await mac(page)) ? "Meta" : "Control";
  // it did nothing here before: no lane offers files to find
  await page.getByTestId("composer").focus();
  await page.keyboard.press(`${mod}+KeyP`);
  await expect(palette(page)).toBeVisible();
  await expect(page.getByTestId("palette-input")).toBeFocused();
  await expect(page.getByTestId("palette-input")).toHaveAttribute("aria-label", "Command palette");
  await page.keyboard.press(`${mod}+KeyP`);
  await expect(palette(page)).toHaveCount(0);
  await openCode(page);
  await page.keyboard.press(`${mod}+KeyP`);
  await expect(palette(page)).toBeVisible();
  await expect(page.getByTestId("palette-input")).toHaveAttribute("aria-label", "Command palette");
  // with nothing to open there is no Quick open row, and Esc closes the palette
  await page.getByTestId("palette-input").fill("Quick open");
  await expect(row(page, "do:quick-open")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
});

test("⌘P with a lane open is still Quick open: the palette on the lane's files (item 358)", async ({ page }) => {
  await laneOpen(page);
  const mod = (await mac(page)) ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+KeyP`);
  await expect(palette(page)).toBeVisible();
  await expect(page.getByTestId("palette-input")).toHaveAttribute("aria-label", "Quick open");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
});

test("with no lane open the palette offers no Put up for review, and offers Show terminals", async ({ page }) => {
  await open(page);
  await openByCommandKey(page);
  await page.getByTestId("palette-input").fill("review");
  await expect(row(page, "do:lane-review")).toHaveCount(0);
  await page.getByTestId("palette-input").fill("terminals");
  await expect(row(page, "do:terminals")).toHaveText(/Show terminals/);
});

test("with a lane open, Put up for review in the palette starts the lane's own flow: the draft, then its one ask, sent only on Yes", async ({ page }) => {
  await laneOpen(page);
  await openByCommandKey(page);
  await page.getByTestId("palette-input").fill("review");
  const r = row(page, "do:lane-review");
  await expect(r).toHaveText(/Put up for review/);
  // the lane's button has no key of its own, so the row shows none
  await expect(r.getByTestId("keycaps")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  const panel = page.getByTestId("lane-step-panel");
  await expect(panel.getByTestId("review-draft")).toBeVisible();
  await expect(panel.getByTestId("review-title")).toHaveValue("Work in this lane");
  await expect(page.getByTestId("lane-step-button")).toHaveAttribute("aria-expanded", "true");
  // the draft is not a send: nothing is asked or settled until the person goes on
  expect(await count(page, "review.ask")).toBe(0);
  await panel.getByTestId("review-ask-button").click();
  await expect(panel.getByTestId("review-ask")).toBeVisible();
  expect(await count(page, "review.settle")).toBe(0);
  await panel.getByTestId("review-yes").click();
  await expect(panel.getByTestId("review-done")).toHaveAttribute("data-outcome", "opened");
  expect(await count(page, "review.settle")).toBe(1);
  // once the step is open the row is not offered again, so a second press never starts a draft over one on screen
  await openByCommandKey(page);
  await page.getByTestId("palette-input").fill("review");
  await expect(row(page, "do:lane-review")).toHaveCount(0);
});

test("Show terminals in the palette toggles the terminal panel as Ctrl+` does, and says Hide terminals while it shows", async ({ page }) => {
  await open(page);
  await openByCommandKey(page);
  await page.getByTestId("palette-input").fill("terminals");
  const r = row(page, "do:terminals");
  await expect(r).toHaveText(/Show terminals/);
  await expect(r.getByTestId("keycaps").locator("kbd")).toHaveText([(await mac(page)) ? "⌃" : "Ctrl", "`"]);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("termpanel")).toBeVisible();
  await openByCommandKey(page);
  await page.getByTestId("palette-input").fill("terminals");
  await expect(row(page, "do:terminals")).toHaveText(/Hide terminals/);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("termpanel")).toBeHidden();
  // the key still does the same
  await page.keyboard.press("Control+Backquote");
  await expect(page.getByTestId("termpanel")).toBeVisible();
});

test("a lane open: the palette opened by the command key on 'review' (a picture, when MANUT_SHOTS is set)", async ({ page }) => {
  test.skip(!SHOTS, "set MANUT_SHOTS=<dir> to keep the picture");
  await laneOpen(page);
  await openByCommandKey(page);
  await page.getByTestId("palette-input").fill("review");
  await expect(row(page, "do:lane-review")).toBeVisible();
  mkdirSync(SHOTS, { recursive: true });
  // the palette fades in; the picture is taken once that has finished
  await page.screenshot({ path: join(SHOTS, "palette-parity-review.png"), animations: "disabled" });
});
