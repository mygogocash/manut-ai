// The message box is quiet while all is well (item 382d): no line over it, which AI answers as one unmarked button beside Send, and amber
// kept for what is worth a warning. quiet-box-webkit.spec.ts walks what can differ there in the engine of the macOS window.
// Shots: MANUT_SHOTS=<dir> (quiet-box-<place>-<theme>.png).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openHome, PRACTICE } from "./home-news";
import { keyboardStays, menuLeadsToSettings, noLine, painted, rowOf } from "./quiet-box";
import { homeAsk, openChat, pickWho } from "./start";

const SHOTS = process.env.MANUT_SHOTS || "";
const ROOT = "/home/you/code/northlight-portal";

test.use({ storageState: PRACTICE });

/** A lane of Codex, which its own settings let run without asking when `unguarded` was set before the page loaded. */
async function codexLane(page: Page): Promise<void> {
  const id = await page.evaluate(async (root) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("codex");
    s.setDraft(id, { cwd: root });
    await s.start(id, "/status");
    return id as string;
  }, ROOT);
  await page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `quiet-box-${name}.png`), animations: "disabled" });
}

test("nothing stands over the box while all is well: on Home, in Manut's chat, in a member's, and in a chat Home starts", async ({ page }) => {
  await openHome(page);
  await noLine(page);
  await openChat(page, "buddy", "Manut");
  await noLine(page);
  await openChat(page, "nam", "Nam");
  await noLine(page);
  await page.getByTestId("menu-new").click();
  await pickWho(page, "Nam");
  await homeAsk(page).fill("Tell Ploy her order is on its way");
  await homeAsk(page).press("Enter");
  await expect(page.getByTestId("thread-chat")).toBeVisible();
  await noLine(page);
});

test("which AI answers is beside Send and how much it asks is by the +, and the keyboard goes through the row as it is drawn", async ({ page }) => {
  await openHome(page);
  await homeAsk(page).fill("Tell Ploy her order is on its way");
  const row = ["attach", "nc-to", "box-approval", "model-pill", "send"];
  expect(await rowOf(page)).toEqual(row);
  const stops: (string | null)[] = [];
  for (let i = 0; i < row.length; i += 1) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null));
  }
  expect(stops).toEqual(row);
  await openChat(page, "buddy", "Manut");
  // who gets it is asked on Home alone
  expect(await rowOf(page)).toEqual(["attach", "box-approval", "model-pill", "send"]);
});

for (const theme of ["light", "dark"] as const) {
  test(`asking first is drawn as the bar's other chips, and amber is kept for what asks nothing (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => {
      localStorage.setItem("manut.theme", t);
      (window as any).__manutMockCodexUnguarded = true;
    }, theme);
    await openHome(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const all = { ground: true, ink: true };
    const ask = page.getByTestId("box-approval");
    await expect(ask).toHaveText("Ask");
    expect(await painted(ask, "", "--muted")).toEqual(all);
    expect(await painted(page.getByTestId("model-pill"), "", "--muted")).toEqual(all);
    await shot(page, `home-${theme}`);

    await openChat(page, "buddy", "Manut");
    expect(await painted(ask, "", "--muted")).toEqual(all);
    await ask.click();
    await page.locator('[data-testid="box-approval-opt"][data-mode="bypassPermissions"]').click();
    await page.getByTestId("skip-card-on").click();
    await expect(ask).toHaveText("Bypass");
    await expect.poll(() => painted(ask, "--warnbg", "--needs")).toEqual(all);
    await shot(page, `bypass-${theme}`);

    // a coding agent whose own settings ask nothing: the warning is its ink, as sessions.css says, and not the bar's grey
    await codexLane(page);
    const own = page.locator(".composer-row .bx-approval");
    await expect(own).toHaveText("No approvals · full disk access");
    expect(await painted(own, "", "--needs")).toEqual(all);
    await shot(page, `own-setting-${theme}`);
  });
}

test("its menu is whole in the smallest window, on Home and in a chat, and leads to the setting", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await openHome(page);
  await menuLeadsToSettings(page);
  await openChat(page, "buddy", "Manut");
  await menuLeadsToSettings(page);
});

test("a line that goes from under the keyboard leaves it in the words, and one that comes and goes takes it from nowhere", async ({ page }) => {
  await openHome(page);
  await keyboardStays(page);
});
