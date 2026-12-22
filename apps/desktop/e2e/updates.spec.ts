// Manut's updates (item 333a): from the lead's own chat, Updates opens a page of short posts from the team. With none it is all
// caught up; when the feed cannot be read it says so with Try again; a post is an article named by member and time whose one button
// opens what it came from; and the keyboard walks the posts one by one. Screenshots go to MANUT_SHOTS_DIR to be looked at.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { chatOpen } from "./start";

const MOCK = Number(process.env.MANUT_MOCK_PORT || 5308);
const SHOTS = process.env.MANUT_SHOTS_DIR || "test-results/updates-shots";

/** One request to the mock bridge over its own websocket. */
async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

async function openUpdates(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await page.getByTestId("menu-manut").click();
  await chatOpen(page, "default");
  await page.getByTestId("head-updates").click();
  await expect(page.getByTestId("page-updates")).toBeVisible();
}

const HOUR = 3_600_000;

test.beforeEach(async () => {
  await mock("mock.reset");
  mkdirSync(SHOTS, { recursive: true });
});

test("is all caught up with nothing to say, and Back returns to the lead's chat", async ({ page }) => {
  await openUpdates(page);
  await expect(page.getByTestId("upd-empty")).toHaveText("All caught up. I'll post here when something's worth knowing.");
  await page.screenshot({ path: `${SHOTS}/updates-empty.png` });
  await page.getByTestId("page-back").click();
  await chatOpen(page, "default");
  // the Updates button stands beside the header's right side, which keeps the panel's button alone
  await expect(page.getByTestId("head-right").locator(":scope > *")).toHaveCount(1);
  await page.getByTestId("header").screenshot({ path: `${SHOTS}/updates-header.png` });
});

test("says when the feed cannot be read, and Try again reads it again", async ({ page }) => {
  await mock("mock.updates", { refused: true });
  await openUpdates(page);
  await expect(page.getByRole("alert")).toContainText("Couldn't load updates");
  await page.screenshot({ path: `${SHOTS}/updates-failed.png` });
  await mock("mock.updates", { posts: [] });
  await page.getByTestId("upd-retry").click();
  await expect(page.getByTestId("upd-empty")).toBeVisible();
});

test("lists posts as articles the keyboard walks one by one, and a click opens the source", async ({ page }) => {
  const now = Date.now();
  await mock("mock.updates", {
    posts: [
      { id: "upd-3", kind: "night.replied", member: "nam", at: now - HOUR, opens: { routine: "rt-1" }, params: { routineId: "rt-1", count: 3 } },
      { id: "upd-2", kind: "device.new", member: "manut", at: now - 2 * HOUR, opens: { page: "people" }, params: { helperId: "h-1" } },
      { id: "upd-1", kind: "budget.near", member: "manut", at: now - 3 * HOUR, opens: { page: "budget" }, params: { percent: 80, month: "2026-12" } },
    ],
  });
  await openUpdates(page);
  const posts = page.getByRole("article");
  await expect(posts).toHaveCount(3);
  await expect(posts.first()).toContainText("answered 3 order questions overnight");
  await expect(page.getByTestId("upd-me")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/updates-list.png` });
  // the first post's button takes the focus first, then the next post's controls in order
  await page.getByTestId("upd-open").first().focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("upd-open").nth(1)).toBeFocused();
  // It was me rests the sign-in card on this Mac
  await page.getByTestId("upd-me").click();
  await expect(page.getByTestId("upd-seen")).toBeVisible();
  // the budget post opens the activity log
  await page.getByTestId("upd-open").nth(2).click();
  await expect(page.getByTestId("upd-post")).toHaveCount(0);
});

// Manut's daily summary (item 333b): the owner's switch above the posts, off by default at 08:00 with the line on what it spends; on
// it says so and keeps a new hour; a summary post says Manut's own words; and a helper's page shows nothing of the switch.
test("the owner turns the daily summary on and moves its hour; a summary post says Manut's words", async ({ page }) => {
  await mock("mock.updates", { posts: [{ id: "upd-9", kind: "summary", member: "manut", at: Date.now() - HOUR, opens: { page: "team" },
    params: { day: "2026-12-04" }, text: "A calm day: the team finished two jobs." }] });
  await openUpdates(page);
  const sw = page.getByRole("switch", { name: "Daily summary" });
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("upd-summary-cost")).toContainText("Off: nothing is written or spent.");
  await expect(page.getByTestId("upd-summary-hour")).toHaveValue("8");
  await expect(page.getByRole("article")).toContainText("A calm day: the team finished two jobs.");
  await page.screenshot({ path: `${SHOTS}/updates-summary-off.png` });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("upd-summary-cost")).not.toContainText("Off:");
  await page.getByTestId("upd-summary-hour").selectOption("19");
  await expect(page.getByTestId("upd-summary-hour")).toHaveValue("19");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(sw).toBeEnabled();
  await page.screenshot({ path: `${SHOTS}/updates-summary-on.png`, animations: "disabled" });
});

test("a helper's page shows nothing of the daily summary's switch", async ({ page }) => {
  await mock("mock.summary", { helper: true });
  await openUpdates(page);
  await expect(page.getByTestId("upd-empty")).toBeVisible();
  await expect(page.getByTestId("upd-summary")).toHaveCount(0);
});

test("shows night-reply morning notes for answered plus waiting, quiet nights, and failed sends in red words", async ({ page }) => {
  const now = Date.now();
  await mock("mock.updates", {
    posts: [
      { id: "upd-n1", kind: "night.replied", member: "nam", at: now - HOUR, opens: { routine: "rt-1" }, params: { routineId: "rt-1", count: 2, waiting: 1, failed: 1 } },
      { id: "upd-n2", kind: "night.replied", member: "nam", at: now - 2 * HOUR, opens: { routine: "rt-2" }, params: { routineId: "rt-2", count: 0 } },
    ],
  });
  await openUpdates(page);
  const posts = page.getByRole("article");
  await expect(posts).toHaveCount(2);
  await expect(posts.first()).toContainText("Answered 2 last night. 1 is waiting for you.");
  await expect(posts.first().getByTestId("upd-night-err")).toHaveText("1 reply couldn't be confirmed last night. Open to check.");
  await expect(posts.nth(1)).toContainText("Nobody wrote last night.");
  await page.screenshot({ path: `${SHOTS}/updates-night-notes.png` });
});
