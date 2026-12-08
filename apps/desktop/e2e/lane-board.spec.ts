// Item 162: the list and Board share lane rows, and opening either way never answers an ask.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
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
const writes = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []).filter(c => /chat\.input|approval|clarify|chat\.start/.test(c.op)));
const card = (page: Page, id: string) => page.getByTestId(`lane-${id}`).locator("button[data-lane-open]");

test.beforeEach(async ({ page }) => {
  await page.addInitScript(root => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await page.goto("/");
});

test("Board keeps the columns, one mark per card, quiet empty columns and the view choice across reloads", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit pass");
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
  await openCode(page);
  await expect(page.getByTestId("lane-view-list")).toHaveAttribute("aria-pressed", "true");
  const branch = await page.getByTestId(`lane-${id}`).getByTestId("lane-branch").textContent();
  await page.getByTestId("lane-view-board").click();
  const board = page.getByTestId("lane-board");
  expect(await board.locator(":scope > section").evaluateAll(nodes => nodes.map(n => n.getAttribute("data-testid")))).toEqual([
    "lane-column-needs", "lane-column-unseen", "lane-column-working", "lane-column-checked", "lane-column-review", "lane-column-merged", "lane-column-removed",
  ]);
  await expect(page.getByTestId("lane-column-checked").getByTestId(`lane-${id}`)).toBeVisible();
  await expect(page.getByTestId(`lane-${id}`).getByTestId("lane-state")).toHaveCount(1);
  await expect(page.getByTestId(`lane-${id}`).getByTestId("lane-branch")).toHaveText(branch!);
  await expect(card(page, id)).not.toHaveAttribute("draggable", "true");
  await expect(page.getByTestId("lane-column-needs")).toContainText("No lanes here.");
  await expect(page.getByTestId("lane-column-removed")).toContainText("No lanes here.");
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("lane-view-board")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("lane-board")).toBeVisible();
  await page.getByTestId("lane-view-list").click();
  await expect(page.getByTestId("lane-board")).toHaveCount(0);
  await page.reload();
  await openCode(page);
  await expect(page.getByTestId("lane-view-list")).toHaveAttribute("aria-pressed", "true");
});

test("Board takes the page's width: in a wide window every column, and every lane in it, is in view with no sideways scroll", async ({ page }) => {
  // Seven columns of lanes once sat in the room's reading column (736px): two and a half showed, and a lane in Checked or a later
  // column was behind a scroll that macOS draws only while it moves.
  await page.setViewportSize({ width: 1440, height: 900 });
  const ids: string[] = [];
  // Each lane's turn is let finish before the next starts, so the columns hold settled states (all three in Checked or Tests
  // failed, the last as "Not run yet"). A lane still working when the page is measured would fill another column of 280px,
  // and a Board with more full columns than the window holds is allowed to scroll sideways.
  const lanes = [["Add a PromptPay QR to the checkout.", "/kit pass", "checked", "checked"], ["Round the price list to whole baht.", "/kit fail", "checked", "tests_failed"], ["Explain how checkout works.", "", "checked", null]] as const;
  for (const [first, then, , status] of lanes) {
    const id = await startIn(page, first);
    if (then) await send(page, id, then);
    // The lane's own Checked mark is the end of its work: the header reads Ready between the first turn and the held follow-up, so
    // waiting on it alone let the next lane start while this one's /kit turn was still to run.
    if (status) await expect(page.getByTestId("lane-head-state").first()).toHaveAttribute("data-status", status);
    await expect(page.getByTestId("session-status")).toHaveText("Ready");
    ids.push(id);
  }
  await openCode(page);
  await page.getByTestId("lane-view-board").click();
  const board = page.getByTestId("lane-board");
  await expect(board).toBeVisible();
  for (const [n, id] of ids.entries()) await expect(page.getByTestId(`lane-column-${lanes[n][2]}`).getByTestId(`lane-${id}`)).toBeVisible();
  expect(await board.evaluate((b) => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(1);
  for (const column of ["needs", "unseen", "working", "checked", "review", "merged", "removed"]) {
    await expect(page.getByTestId(`lane-column-${column}`).locator("h3")).toBeInViewport({ ratio: 1 });
  }
  for (const id of ids) {
    const at = (await board.getByTestId(`lane-${id}`).boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(1440);
  }
  // the list is the Developer view's workspace column again (1200px, item 351): Board's unbounded width is Board's alone
  await page.getByTestId("lane-view-list").click();
  await expect(page.getByTestId("lanes")).toBeVisible();
  const col = await page.getByTestId("page-code").locator(".col").boundingBox();
  expect(col!.width).toBeLessThanOrEqual(1200 + 1);
});

for (const source of ["click", "keyboard"] as const) test(`${source} opens the asking lane with its card in view and nothing answered, sent or started`, async ({ page }) => {
  const done = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, done, "/kit pass");
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
  const asking = await startIn(page, "Thai date format");
  await send(page, asking, "/kit install");
  await expect(page.getByTestId("card-approval")).toBeVisible();
  await openCode(page);
  const before = await writes(page);
  await page.getByTestId("lane-view-board").click();
  await expect(page.getByTestId("lane-column-needs").getByTestId(`lane-${asking}`)).toBeVisible();
  if (source === "click") await card(page, asking).click();
  else {
    await card(page, asking).focus();
    await page.keyboard.press("ArrowRight");
    await expect(card(page, done)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(card(page, asking)).toBeFocused();
    expect(await writes(page)).toEqual(before);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByTestId("card-approval")).toBeInViewport();
  await expect(page.getByTestId("card-approval").locator("button")).toHaveText(["Not now", "Approve", "Always allow in this project"]);
  await expect(page.getByTestId(`menu-lane-${asking}`)).toHaveAttribute("data-status", "needs_you");
  expect(await writes(page)).toEqual(before);
});

test("Removed holds a closed lane's kept folder and still asks before removing anything", async ({ page }) => {
  const id = await startIn(page, "Thai date format");
  const dir = "/home/you/.manut/lanes/northlight-portal/thai-date-format";
  await page.evaluate(async ([id, dir]) => {
    (window as any).__manutLaneChanged = { [dir]: 2 };
    (window as any).__manutLaneAhead = { [dir]: 1 };
    await (window as any).__manutSessions.close(id);
  }, [id, dir]);
  await openCode(page);
  await page.getByTestId("lane-view-board").click();
  const kept = page.getByTestId("lane-column-removed").getByTestId("kept-lane");
  await expect(kept).toHaveCount(1);
  await expect(kept).toContainText("kit/thai-date-format");
  await expect(kept.getByTestId("kept-line")).toHaveText("2 changed files in it are not on the branch.");
  await kept.getByTestId("kept-remove").click();
  await expect(kept.getByTestId("kept-lose")).toHaveText("2 changed files in it go with it.");
  await expect(kept.getByTestId("kept-ahead")).toHaveText("The branch stays, with its commits.");
  expect(await page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []).filter(c => c.op === "lane.remove"))).toEqual([]);
});
