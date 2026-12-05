// Item 167c: the held switcher and the palette only open lanes, including an unanswered card.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/baanmali-preorder";

/** The same Chat with Kit setup as menu-lanes.spec.ts and kit-lanes.spec.ts. */
async function startIn(page: Page, first: string): Promise<string> {
  return page.evaluate(async ([root, text]) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude");
    s.setDraft(id, { cwd: root });
    await s.start(id, text);
    return id as string;
  }, [ROOT, first]);
}
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
type Call = { op: string };
const writes = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []).filter((c) => /chat\.input|approval|clarify|chat\.start/.test(c.op)));
const current = (page: Page) => page.evaluate(async () => {
  const store = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
  const ui = store.getStore().getState().ui;
  return ui.view === "session" ? ui.session : null;
});

async function threeLanes(page: Page) {
  const done = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, done, "/kit pass");
  const asking = await startIn(page, "Thai date format");
  await send(page, asking, "/kit install");
  const working = await startIn(page, "Gift wrap option");
  await send(page, working, "/kit slow");
  await openCode(page);
  await expect(page.getByTestId(`menu-lane-${asking}`)).toHaveAttribute("data-status", "needs_you");
  // A focused menu button leaves the chord to the app, as the history specs do.
  await page.getByTestId("menu-code").focus();
  return { done, asking, working };
}
async function hold(page: Page) {
  await page.keyboard.down("Alt");
  await page.keyboard.down("Meta");
  await page.keyboard.press("l");
}
async function release(page: Page) {
  await page.keyboard.up("Meta");
  await page.keyboard.up("Alt");
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    // Settings keeps explicit bindings here; CI's Linux browsers have no switcher default.
    localStorage.setItem("manut.keys", JSON.stringify({ "lane-switcher": ["Meta+Alt+KeyL"] }));
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await page.goto("/");
});

test("asking first; release opens its card in view and leaves it unanswered", async ({ page }) => {
  const { asking } = await threeLanes(page);
  const before = await writes(page);
  await hold(page);
  const rows = page.getByTestId("lane-switcher-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute("data-lane", asking);
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  expect(await current(page)).toBeNull();
  await release(page);
  await expect(page.getByTestId("lane-switcher")).toHaveCount(0);
  await expect.poll(() => current(page)).toBe(asking);
  await expect(page.getByTestId("card-approval")).toBeInViewport();
  await expect(page.getByTestId("card-approval").locator("button")).toHaveText(["Not now", "Approve", "Always allow in this project"]);
  await expect(page.getByTestId(`menu-lane-${asking}`)).toHaveAttribute("data-status", "needs_you");
  expect(await writes(page)).toEqual(before);
});

test("fresh presses cycle, Shift goes back and Esc cancels the later release", async ({ page }) => {
  const { asking } = await threeLanes(page);
  const before = await writes(page);
  await hold(page);
  const selected = () => page.locator('[data-testid="lane-switcher-row"][aria-selected="true"]');
  await page.keyboard.press("l");
  await expect(selected()).not.toHaveAttribute("data-lane", asking);
  await page.keyboard.press("Shift+l");
  await expect(selected()).toHaveAttribute("data-lane", asking);
  await page.keyboard.press("Escape");
  await release(page);
  await expect(page.getByTestId("lane-switcher")).toHaveCount(0);
  expect(await current(page)).toBeNull();
  expect(await writes(page)).toEqual(before);
});

test("the palette lists lanes first and opens the asking lane by title or branch without a write", async ({ page }) => {
  const { asking } = await threeLanes(page);
  const before = await writes(page);
  for (const byBranch of [false, true]) {
    await page.getByTestId("menu-search").click();
    await expect(page.locator('[data-testid="palette-list"] > li').first()).toHaveAttribute("data-testid", "palette-group-lanes");
    const lane = page.locator(`[data-testid="palette-row"][data-row="lane:${asking}"]`);
    const words = byBranch ? await lane.locator(".pal-sub").innerText() : "Thai date format";
    await page.getByTestId("palette-input").fill(words);
    await expect(lane).toBeVisible();
    await lane.click();
    await expect.poll(() => current(page)).toBe(asking);
    await expect(page.getByTestId("card-approval")).toBeInViewport();
    await expect(page.getByTestId(`menu-lane-${asking}`)).toHaveAttribute("data-status", "needs_you");
  }
  expect(await writes(page)).toEqual(before);
});
