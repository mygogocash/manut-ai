// A lane in the Code page's List as one row of one line (item 353, src/code/LaneRowLine.tsx): its state, title, branch, counts, checks and
// time, then the one button a lane that needs the person keeps, and a menu that holds what the old card's buttons did (Let Kit merge while
// main moved, Put up for review, Remove, the pane's views), run by the same handlers. The full "main changed while Kit worked" box is in the
// open lane, once. MANUT_SHOTS=<dir> keeps pictures at 1440x900 and 1024x720 (the last test; skipped without it).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
/** The named height of a row, `LANE_ROW_PX` in src/code/LaneRowLine.tsx. */
const LANE_ROW_PX = 40;
const SHOTS = process.env.MANUT_SHOTS || "";
const MOVED_BRANCH = "kit/add-promptpay-qr-checkout";

type Call = { op: string; id?: number; cwd?: string; base?: string; input?: { kind: string; text?: string } };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));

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
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
const row = (page: Page, id: string) => page.getByTestId(`lane-${id}`);

/** The three lanes: the first moved under (main changed while Kit worked) and checked, the second asks, the third checked. */
async function threeLanes(page: Page): Promise<{ moved: string; needs: string; checked: string }> {
  await page.addInitScript(([root, only]) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMovedOnly = [only];
    (window as any).__manutMockTaken = [];
  }, [ROOT, MOVED_BRANCH]);
  await page.goto("/");
  const moved = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, moved, "/kit pass");
  const needs = await startIn(page, "Thai date format");
  await send(page, needs, "/kit install");
  const checked = await startIn(page, "Fix invoice sync with Xero");
  await send(page, checked, "/kit pass");
  await openCode(page);
  await expect(row(page, moved)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  await expect(row(page, needs)).toHaveAttribute("data-status", "needs_you", { timeout: 20_000 });
  await expect(row(page, checked)).toHaveAttribute("data-status", "checked", { timeout: 20_000 });
  // Kit's edit is the moved lane's own work, which is what the stand-in says a lane changed (item 358), and the rows read git when the page
  // opened, before that edit was made: the window is looked at again, which is when the page reads it, and the mark is waited for
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(row(page, moved).getByTestId("lane-moved")).toBeVisible();
  return { moved, needs, checked };
}

/** Opens a row's menu from the keyboard: the button is its own tab stop, so focus it and press Enter. */
async function menuByKeyboard(page: Page, id: string) {
  const more = row(page, id).getByTestId("row-more");
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
}

test("at 1440x900 each of three lanes is one row of at most the named height, and all three fit above the fold", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { moved, needs, checked } = await threeLanes(page);
  for (const id of [moved, needs, checked]) {
    const box = (await row(page, id).getByTestId("lane-row").boundingBox())!;
    expect(box.height, id).toBeLessThanOrEqual(LANE_ROW_PX);
    expect(box.y + box.height, `${id} above the fold`).toBeLessThan(900);
  }
  // main moved is a mark on the row, and no box and no second Let Kit merge is in the list
  await expect(row(page, moved).getByTestId("lane-moved")).toHaveAttribute("aria-label", "main changed while Kit worked");
  await expect(row(page, moved).getByTestId("lane-moved")).toHaveAttribute("title", "main changed while Kit worked");
  await expect(page.getByTestId("kit-moved")).toHaveCount(0);
  await expect(page.getByTestId("kit-moved-merge")).toHaveCount(0);
  await expect(row(page, needs).getByTestId("lane-moved")).toHaveCount(0);
  await expect(row(page, checked).getByTestId("lane-moved")).toHaveCount(0);
});

test("a 200-character title is cut with an ellipsis, whole in its tooltip, and the row keeps its height at 1024 wide", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  const { moved } = await threeLanes(page);
  // the store keeps a person's name for a lane up to its own limit, so the longest title a row can be given is what it keeps of 200 characters
  const long = `Long ${"title ".repeat(40)}`.slice(0, 200);
  expect(long).toHaveLength(200);
  await page.evaluate(([id, title]) => (window as any).__manutSessions.rename(id, title), [moved, long]);
  const title = row(page, moved).getByTestId("lane-title");
  await expect(title).toHaveText(/^Long title title/);
  const kept = (await title.getAttribute("title"))!;
  expect(kept.length).toBeGreaterThan(60);
  expect(long.startsWith(kept.trim())).toBe(true);
  // the whole title is the tooltip, and the text is cut with an ellipsis inside the row when it does not fit
  await expect(title).toHaveText(kept);
  const cut = await title.evaluate((el) => ({ ellipsis: getComputedStyle(el).textOverflow, nowrap: getComputedStyle(el).whiteSpace, overflow: getComputedStyle(el).overflow }));
  expect(cut).toEqual({ ellipsis: "ellipsis", nowrap: "nowrap", overflow: "hidden" });
  const box = (await row(page, moved).getByTestId("lane-row").boundingBox())!;
  expect(box.height).toBeLessThanOrEqual(LANE_ROW_PX);
  // nothing in the row spills past the window's edge
  expect(box.x + box.width).toBeLessThanOrEqual(1024);
  // the state, the time and the menu button are still shown whole
  await expect(row(page, moved).getByTestId("lane-state")).toBeVisible();
  await expect(row(page, moved).getByTestId("row-more")).toBeInViewport();
});

// A working lane's tag says its step, which a status event can make long: the tag stops at a named width and is cut with an ellipsis, so
// the title keeps its room and the row its height (CodeRabbit on #829). The step is written into the drawn tag, as the agent's words
// would be, since the mock agent names short steps only.
test("a long working step is cut inside its tag, and the title keeps its room, at 1024 wide", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  const { checked } = await threeLanes(page);
  const tag = row(page, checked).getByTestId("lane-state");
  await tag.evaluate((el) => {
    el.lastChild!.textContent = `Reading ${"src/checkout/promptpay/".repeat(12)}qr.ts`;
  });
  const sizes = await row(page, checked).evaluate((el) => {
    const width = (sel: string) => el.querySelector<HTMLElement>(sel)!.getBoundingClientRect().width;
    const t = el.querySelector<HTMLElement>('[data-testid="lane-state"]')!;
    return { tag: width('[data-testid="lane-state"]'), title: width('[data-testid="lane-title"]'), row: width('[data-testid="lane-row"]'),
      height: el.querySelector<HTMLElement>('[data-testid="lane-row"]')!.getBoundingClientRect().height,
      cut: getComputedStyle(t).textOverflow, overflow: getComputedStyle(t).overflow };
  });
  expect(sizes.tag).toBeLessThanOrEqual(200);
  expect(sizes.title).toBeGreaterThan(80);
  expect(sizes.height).toBeLessThanOrEqual(LANE_ROW_PX);
  expect(sizes).toMatchObject({ cut: "ellipsis", overflow: "hidden" });
  await expect(row(page, checked).getByTestId("row-more")).toBeInViewport();
});

test("Tab reaches each row and then its menu button; the next step of a lane that needs the person comes before its menu", async ({ page }) => {
  const { moved, needs, checked } = await threeLanes(page);
  // the list is newest first: the checked lane, the one that needs the person, then the moved one
  await row(page, checked).getByTestId("lane-expand").focus();
  // chevron, the row, the menu button; the second lane has its one next step between the row and the menu
  const seen: string[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return `${el?.closest("[data-row-key]")?.getAttribute("data-testid") ?? ""}|${el?.getAttribute("data-testid") ?? ""}`;
    });
    seen.push(at);
  }
  expect(seen).toEqual(
    [
      [checked, "lane-open"],
      [checked, "row-more"],
      [needs, "lane-expand"],
      [needs, "lane-open"],
      [needs, "lane-next-step"],
      [needs, "row-more"],
      [moved, "lane-expand"],
      [moved, "lane-open"],
      [moved, "row-more"],
    ]
      .map(([id, testid]) => `lane-${id}|${testid}`)
      .concat(seen.slice(9)),
  );
});

test("the row opens the lane by a press and by Enter; the menu button does not", async ({ page }) => {
  const { checked } = await threeLanes(page);
  await row(page, checked).getByTestId("row-more").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByTestId("session-chat")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await row(page, checked).getByTestId("lane-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("session-chat")).toBeVisible();
});

test("the menu, opened by keyboard, holds Let Kit merge for the moved lane only, and Let Kit merge asks the lane it was pressed on", async ({ page }) => {
  const { moved, checked } = await threeLanes(page);
  await menuByKeyboard(page, checked);
  await expect(page.getByTestId("lane-merge-main")).toHaveCount(0);
  await expect(page.getByTestId("lane-review-start")).toBeVisible();
  await page.keyboard.press("Escape");

  await menuByKeyboard(page, moved);
  await expect(page.getByTestId("lane-merge-main")).toHaveText("Let Kit merge");
  // the first entry takes the keyboard's Enter: it is the same press the card's primary button had
  await page.getByTestId("lane-merge-main").focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await calls(page)).some((c) => c.op === "chat.input" && (c.input?.text ?? "").includes(`Merge main into ${MOVED_BRANCH}.`))).toBe(true);
  const starts = (await calls(page)).filter((c) => c.op === "chat.start");
  const ask = (await calls(page)).find((c) => c.op === "chat.input" && (c.input?.text ?? "").includes(`Merge main into ${MOVED_BRANCH}.`))!;
  expect(ask.id, "the moved lane's chat, not another").toBe(starts[0].id);
});

test("Put up for review, from the menu, opens the draft under the row, and nothing is sent until Yes", async ({ page }) => {
  const { checked } = await threeLanes(page);
  await menuByKeyboard(page, checked);
  await page.getByTestId("lane-review-start").focus();
  await page.keyboard.press("Enter");
  await expect(row(page, checked).getByTestId("review-draft")).toBeVisible();
  expect((await calls(page)).some((c) => c.op === "review.settle")).toBe(false);
  // Cancel from the keyboard takes the draft away, and focus goes back to the menu's button that opened it (CodeRabbit on #829).
  await row(page, checked).getByTestId("review-cancel").focus();
  await page.keyboard.press("Enter");
  await expect(row(page, checked).getByTestId("review-draft")).toHaveCount(0);
  await expect(row(page, checked).getByTestId("row-more")).toBeFocused();
});

test("Remove, from the menu, asks first with the folder's numbers and removes nothing until it is confirmed", async ({ page }) => {
  const { checked } = await threeLanes(page);
  await menuByKeyboard(page, checked);
  await page.getByTestId("lane-folder-remove").focus();
  await page.keyboard.press("Enter");
  await expect(row(page, checked).getByTestId("kept-confirm")).toBeVisible();
  expect((await calls(page)).some((c) => c.op === "lane.remove")).toBe(false);
  // Its Cancel, from the keyboard, gives focus back to the menu's button too.
  await row(page, checked).getByTestId("kept-confirm").getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.press("Enter");
  await expect(row(page, checked).getByTestId("kept-confirm")).toHaveCount(0);
  await expect(row(page, checked).getByTestId("row-more")).toBeFocused();
});

test("the pane's views are in the menu, and one opens the lane on it", async ({ page }) => {
  const { checked } = await threeLanes(page);
  await menuByKeyboard(page, checked);
  await expect(page.getByTestId("lane-show-diff")).toBeVisible();
  await expect(page.getByTestId("lane-show-preview")).toBeVisible();
  await expect(page.getByTestId("lane-show-tests")).toBeVisible();
  await page.getByTestId("lane-show-tests").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("lane-chip-tests")).toHaveAttribute("aria-pressed", "true");
});

test("a lane that needs the person keeps its mark and its one next step on the row, and no other lane has a step", async ({ page }) => {
  const { moved, needs, checked } = await threeLanes(page);
  await expect(row(page, needs).getByTestId("lane-state")).toHaveText("Needs you");
  await expect(row(page, needs).getByTestId("lane-state")).toHaveAttribute("data-mark", "warn");
  const next = row(page, needs).getByTestId("lane-next-step");
  await expect(next).toHaveCount(1);
  await expect(next).toHaveText("Answer Kit");
  await expect(row(page, moved).getByTestId("lane-next-step")).toHaveCount(0);
  await expect(row(page, checked).getByTestId("lane-next-step")).toHaveCount(0);
  await next.click();
  await expect(page.getByTestId("card-approval")).toBeVisible();
});

test("the open lane shows the main-moved box once, with Let Kit merge, and the list shows none", async ({ page }) => {
  const { moved, needs } = await threeLanes(page);
  await row(page, moved).getByTestId("lane-open").click();
  const box = page.getByTestId("lane-moved-box").getByTestId("kit-moved");
  await expect(box.getByTestId("kit-moved-line")).toHaveText("main changed while Kit worked. 1 file needs both changes.");
  await expect(page.getByTestId("kit-moved")).toHaveCount(1);
  await box.getByTestId("kit-moved-merge").click();
  await expect.poll(async () => (await calls(page)).some((c) => c.op === "chat.input" && (c.input?.text ?? "").includes(`Merge main into ${MOVED_BRANCH}.`))).toBe(true);
  // a lane main did not move under has no box
  await openCode(page);
  await row(page, needs).getByTestId("lane-open").click();
  await expect(page.getByTestId("kit-moved")).toHaveCount(0);
});

test("the lines behind the chevron are the card's own: who works on it, and what its state means", async ({ page }) => {
  const { checked } = await threeLanes(page);
  await expect(row(page, checked).getByTestId("lane-details")).toHaveCount(0);
  await row(page, checked).getByTestId("lane-expand").click();
  await expect(row(page, checked).getByTestId("lane-who")).toContainText("Claude Code");
  await expect(row(page, checked).getByTestId("lane-line")).toBeVisible();
  await row(page, checked).getByTestId("lane-expand").click();
  await expect(row(page, checked).getByTestId("lane-details")).toHaveCount(0);
});

test("pictures of the list at 1440x900 and 1024x720, and of the open lane's box", async ({ page }) => {
  test.skip(!SHOTS, "set MANUT_SHOTS=<dir> to keep pictures");
  mkdirSync(SHOTS, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const { moved } = await threeLanes(page);
  await page.screenshot({ path: join(SHOTS, "lane-rows-1440.png") });
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.screenshot({ path: join(SHOTS, "lane-rows-1024.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await row(page, moved).getByTestId("lane-open").click();
  await expect(page.getByTestId("kit-moved")).toBeVisible();
  await page.screenshot({ path: join(SHOTS, "lane-rows-open-lane.png") });
});
