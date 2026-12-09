// Item 351: the Code room's Developer view as one workspace (docs/design/351-dev-workspace.md). The side menu lists the lanes, the Code
// page is a strip of tabs over a body that scrolls on its own, an open lane is its chat with the pane beside it, and the terminals are
// the bottom panel that ⌃` shows and hides. Walked at 1440x900 and 1024x720: no two regions overlap and the window never scrolls, the
// newest chat line stays in view when the panel opens, each edge moves by a drag and by its arrow keys within its limits, the sizes
// are kept per project through a reload, and Simple view is what it was.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const OTHER = "/home/you/code/harbour-books";

async function startIn(page: Page, first: string, root = ROOT): Promise<string> {
  return page.evaluate(
    async ([r, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: r });
      await s.start(id, text);
      return id as string;
    },
    [root, first],
  );
}
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
const ready = (page: Page) => expect(page.getByTestId("session-status")).toHaveText(/^(Ready|Checked|Tests failed|Not confirmed|Reverted)$/);
const panel = (page: Page) => page.getByTestId("termpanel");
const paneEdge = (page: Page) => page.getByTestId("lane-pane-resizer");
const panelEdge = (page: Page) => page.getByTestId("termpanel-resizer");
const now = (loc: ReturnType<Page["getByTestId"]>) => loc.getAttribute("aria-valuenow").then(Number);
const width = async (page: Page, id: string) => Math.round((await page.getByTestId(id).boundingBox())!.width);
const height = async (page: Page, id: string) => Math.round((await page.getByTestId(id).boundingBox())!.height);

type Box = { x: number; y: number; width: number; height: number };
/** Two boxes overlap when they share more than a pixel of area: the rules between regions are a pixel wide and may touch. */
const overlap = (a: Box, b: Box) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;

/** Every named region is drawn, inside the window, and no two of them overlap; neither the document nor the main column scrolls. */
async function laidOut(page: Page, ids: readonly string[]) {
  const size = page.viewportSize()!;
  const boxes: Box[] = [];
  for (const id of ids) {
    const b = await page.getByTestId(id).boundingBox();
    expect(b, id).not.toBeNull();
    expect(b!.x, id).toBeGreaterThanOrEqual(0);
    expect(b!.y, id).toBeGreaterThanOrEqual(0);
    expect(b!.x + b!.width, id).toBeLessThanOrEqual(size.width + 1);
    expect(b!.y + b!.height, id).toBeLessThanOrEqual(size.height + 1);
    boxes.push(b!);
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j]), `${ids[i]} and ${ids[j]}`).toBe(false);
  const scrolls = await page.evaluate(() =>
    [document.scrollingElement!, document.querySelector(".main")!, document.querySelector(".mpage-body")].filter(Boolean).map((el) => el!.scrollHeight - el!.clientHeight),
  );
  for (const s of scrolls) expect(s).toBeLessThanOrEqual(1);
}

/** A project's sizes as the store keeps them (src/code/workspaceSizes.ts). */
const kept = (page: Page) => page.evaluate(() => localStorage.getItem("manut.code.workspace"));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    ([root, other]) => {
      localStorage.removeItem("manut.kit.projects");
      (window as any).__manutBranches = { [root]: "main", [other]: "main" };
      (window as any).__manutMockTaken = [];
    },
    [ROOT, OTHER],
  );
  await page.goto("/");
});

for (const [w, h] of [[1440, 900], [1024, 720]] as const) {
  test(`at ${w}x${h} the Code page and an open lane are one workspace: nothing overlaps, the window never scrolls`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    const ids: string[] = [];
    for (const [first, then] of [["Add a PromptPay QR to the checkout.", "/kit pass"], ["Round the price list to whole baht.", "/kit fail"], ["Explain how checkout works.", ""]] as const) {
      const id = await startIn(page, first);
      if (then) await send(page, id, then);
      ids.push(id);
    }
    await openCode(page);
    await expect(page.getByTestId("dev-workspace")).toBeVisible();
    // the lanes are listed once, in the side menu; the Lanes tab is their overview
    for (const id of ids) await expect(page.getByTestId(`lane-${id}`)).toBeVisible();
    await page.keyboard.press("Control+Backquote");
    await expect(panel(page)).toBeVisible();
    await laidOut(page, ["sidebar", "dev-tab-lanes", "dev-ws-body", "termpanel"]);
    // the tab's body scrolls on its own, inside the workspace, and the panel stays where it is
    const body = page.getByTestId("dev-ws-body");
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    const before = (await panel(page).boundingBox())!;
    await body.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    expect((await panel(page).boundingBox())!.y).toBe(before.y);
    // each other tab is reached from the strip, and the terminals' list is one of them
    await page.getByTestId("dev-tab-terminals").click();
    await expect(page.getByTestId("side-sessions")).toBeVisible();
    // the Lanes tab's body stays mounted behind it, out of sight, for the jobs and drafts it holds (DevTabs.tsx `keep`)
    await expect(page.getByTestId("lanes-band")).toBeHidden();
    await laidOut(page, ["sidebar", "dev-tab-terminals", "dev-ws-body", "termpanel"]);
    // an open lane: the chat, the pane beside it on Files and the terminals under both
    await openSession(page, ids[0]);
    await expect(page.getByTestId("lane-pane")).toBeVisible();
    await page.getByTestId("lane-chip-files").click();
    await laidOut(page, ["sidebar", "session-chat", "lane-pane", "termpanel"]);
  });
}

test("the newest chat line stays in view when the bottom panel opens", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await ready(page).catch(() => undefined);
  for (let i = 1; i <= 6; i++) await send(page, id, `Line ${i}: say this back, and add a sentence about the checkout so the chat is taller than its column.`);
  await openSession(page, id);
  const tl = page.getByTestId("session-chat").getByTestId("timeline");
  await expect(tl.getByText("Line 6:").last()).toBeInViewport();
  const gap = () => tl.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  expect(await tl.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const tall = await tl.evaluate((el) => el.clientHeight);
  await page.keyboard.press("Control+Backquote");
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => tl.evaluate((el) => el.clientHeight)).toBeLessThan(tall - 100);
  await expect.poll(gap).toBeLessThan(40);
  await expect(tl.getByText("Line 6:").last()).toBeInViewport();
  // and when the pane's edge moves, which makes the chat narrower and its lines longer
  await paneEdge(page).focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(gap).toBeLessThan(40);
  await expect(tl.getByText("Line 6:").last()).toBeInViewport();
});

test("each edge moves by a drag and by its arrow keys, within its limits, and a double click or Enter gives its default back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openSession(page, id);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  // the pane's edge: a separator that says its limits
  const edge = paneEdge(page);
  await expect(edge).toHaveAttribute("role", "separator");
  const [min, max] = [Number(await edge.getAttribute("aria-valuemin")), Number(await edge.getAttribute("aria-valuemax"))];
  expect([min, max]).toEqual([240, 880]);
  const start = await width(page, "lane-pane");
  await edge.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => width(page, "lane-pane")).toBe(start + 16);
  await expect.poll(() => now(edge)).toBe(start + 16);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => width(page, "lane-pane")).toBe(start);
  // dragged far past its least, it stops there
  const b = (await edge.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 900, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => width(page, "lane-pane")).toBe(min);
  await expect.poll(() => now(edge)).toBe(min);
  // and Shift with the arrows moves it further: never past its most
  for (let i = 0; i < 14; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => now(edge)).toBeLessThanOrEqual(max);
  await edge.dblclick();
  await expect.poll(() => width(page, "lane-pane")).toBe(start);

  // the panel's edge: the same, up and down
  await page.keyboard.press("Control+Backquote");
  await expect(panel(page)).toBeVisible();
  const top = panelEdge(page);
  await expect(top).toHaveAttribute("aria-valuemin", "120");
  await expect(top).toHaveAttribute("aria-valuemax", String(900 - 160));
  const tall = await height(page, "termpanel");
  await top.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => height(page, "termpanel")).toBe(tall + 16);
  const t = (await top.boundingBox())!;
  await page.mouse.move(t.x + 40, t.y + t.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + 40, t.y + 2000, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => height(page, "termpanel")).toBe(120);
  await page.mouse.move(t.x + 40, (await top.boundingBox())!.y + 2);
  await page.mouse.down();
  await page.mouse.move(t.x + 40, -500, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => height(page, "termpanel")).toBe(900 - 160);
  await top.dblclick();
  await expect.poll(() => height(page, "termpanel")).toBe(260);
  // Enter gives the default back too, as on the pane's edge (CodeRabbit on #830)
  await top.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => height(page, "termpanel")).toBe(260 + 16);
  await page.keyboard.press("Enter");
  await expect.poll(() => height(page, "termpanel")).toBe(260);
});

test("each project's sizes and tab come back after a reload, and another project keeps its own", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const one = await startIn(page, "Add a PromptPay QR to the checkout.");
  const two = await startIn(page, "Add a receipt page.", OTHER);
  await openSession(page, one);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  const start = await width(page, "lane-pane");
  await paneEdge(page).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => width(page, "lane-pane")).toBe(start + 64);
  await page.keyboard.press("Control+Backquote");
  await expect(panel(page)).toBeVisible();
  await panelEdge(page).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
  await expect.poll(() => height(page, "termpanel")).toBe(260 + 48);
  // the other project's lane: it starts from the last size set, and what is set there is its own
  await openSession(page, two);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect.poll(() => width(page, "lane-pane")).toBe(start + 64);
  await paneEdge(page).focus();
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => width(page, "lane-pane")).toBe(start + 32);
  await panelEdge(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => height(page, "termpanel")).toBe(260 + 32);
  expect(await kept(page)).toContain(OTHER);
  // the Code page keeps its tab for its project
  await openCode(page);
  await page.getByTestId("dev-tab-terminals").click();
  await expect(page.getByTestId("dev-tab-terminals")).toHaveAttribute("aria-selected", "true");

  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("dev-tab-terminals")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("side-sessions")).toBeVisible();
  await openSession(page, one);
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect.poll(() => width(page, "lane-pane")).toBe(start + 64);
  await page.keyboard.press("Control+Backquote");
  await expect.poll(() => height(page, "termpanel")).toBe(260 + 48);
  await openSession(page, two);
  await expect.poll(() => width(page, "lane-pane")).toBe(start + 32);
  await expect.poll(() => height(page, "termpanel")).toBe(260 + 32);
  // The edge stays as the lane's pane is replaced, and says the width of the pane on screen, not the one before it, the keyboard's steps
  // included (CodeRabbit on #830).
  await expect.poll(() => now(paneEdge(page))).toBe(start + 32);
  await openSession(page, one);
  await expect.poll(() => width(page, "lane-pane")).toBe(start + 64);
  await expect.poll(() => now(paneEdge(page))).toBe(start + 64);
  await paneEdge(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => now(paneEdge(page))).toBe(start + 80);
});

test("the terminal key shows and hides the bottom panel on the Code page, and the tabs answer the arrow keys", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("Control+Backquote");
  await expect(panel(page)).toBeVisible();
  await expect(page.getByTestId("termpanel-tab")).toHaveCount(1);
  // the body above it is shorter by the panel, so nothing goes under it
  const body = (await page.getByTestId("dev-ws-body").boundingBox())!;
  expect(body.y + body.height).toBeLessThanOrEqual((await panel(page).boundingBox())!.y + 1);
  await page.keyboard.press("Control+Backquote");
  await expect(panel(page)).toBeHidden();
  // a keyboard-only pass of the tab strip: one Tab stop, the arrows move and pick, Home and End go to the ends
  await page.getByTestId("dev-tab-lanes").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("dev-tab-terminals")).toBeFocused();
  await expect(page.getByTestId("dev-tab-terminals")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("dev-tab-lanes")).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("End");
  const last = page.getByRole("tablist", { name: "Developer view" }).getByRole("tab").last();
  await expect(last).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("dev-tab-lanes")).toBeFocused();
  await expect(page.getByTestId("lanes-band")).toBeVisible();
});

test("New session's + is at the tab strip's end on every tab: New lane on the Lanes tab opens its menu there, inside the window", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await expect(page.getByTestId("dev-tab-lanes")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("lane-new").click();
  const menu = page.getByTestId("session-menu");
  await expect(menu).toBeVisible();
  // the page stays on Lanes, where the lane or job about to start will be listed
  await expect(page.getByTestId("dev-tab-lanes")).toHaveAttribute("aria-selected", "true");
  const m = (await menu.boundingBox())!;
  expect(m.x).toBeGreaterThanOrEqual(0);
  expect(m.x + m.width).toBeLessThanOrEqual(1024);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("session-new")).toBeFocused();
  // one + on every tab, and the Terminals list's header has none of its own: one menu for a press
  for (const tab of ["terminals", "plans", "lanes"] as const) {
    await page.getByTestId(`dev-tab-${tab}`).click();
    await expect(page.getByTestId("session-new")).toHaveCount(1);
  }
  await page.getByTestId("dev-tab-terminals").click();
  await page.getByTestId("session-new").click();
  await expect(page.getByTestId("session-menu")).toHaveCount(1);
});

// With the terminal panel at its tallest the page's body, which hides what overflows it, is shorter than New session's menu: the menu
// opened from the tab strip then stands over the panel, inside the window, and every row of it can be reached (CodeRabbit on #830).
test("New session's menu is whole and every row of it reachable when the terminal panel is at its tallest", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await page.keyboard.press("Control+Backquote");
  await expect(panel(page)).toBeVisible();
  const t = (await panelEdge(page).boundingBox())!;
  await page.mouse.move(t.x + 40, t.y + t.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + 40, -500, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => height(page, "termpanel")).toBe(720 - 160);
  await page.getByTestId("session-new").click();
  const menu = page.getByTestId("session-menu");
  await expect(menu).toBeVisible();
  const m = (await menu.boundingBox())!;
  expect(m.y + m.height).toBeLessThanOrEqual(720);
  // each row is drawn on top, where a press lands on it, the last one after a scroll inside the menu if it needs one
  const rows = menu.getByRole("menuitem");
  for (const row of [rows.first(), rows.last()]) {
    await row.scrollIntoViewIfNeeded();
    const hit = await row.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    });
    expect(hit).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // closed, the page's body hides what overflows it again and the window does not scroll
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".mpage-body")!).overflowY)).toBe("hidden");
});

test("Simple view looks as it did: the reading column, Kit's panel in the owner's form, no tabs and no terminals' list", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await page.getByTestId("code-view-simple").click();
  await expect(page.locator('[data-testid=page-code] .col[data-view="owner"]')).toBeVisible();
  await expect(page.getByTestId("kit-panel")).toHaveAttribute("data-view", "owner");
  for (const id of ["dev-workspace", "side-sessions", "tasks-bar", "code-plans", "np-open", "lanes-band"]) await expect(page.getByTestId(id), id).toHaveCount(0);
  // the reading column, 736px at the most, and the page's body scrolls as other pages do
  expect((await page.locator('[data-testid=page-code] .col[data-view="owner"]').boundingBox())!.width).toBeLessThanOrEqual(736);
  expect(await page.locator("[data-testid=page-code] .mpage-body").evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
});
