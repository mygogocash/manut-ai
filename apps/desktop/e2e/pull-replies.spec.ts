// Item 158: the browser uses stand-in hosts. No real GitHub call or agent turn is made here.
import { expect, test, type Page } from "@playwright/test";
import { openCode, startDone } from "./start";

const ROOT = "/home/you/code/shop-site";
const REPO = "shop/site";
const KEY = `github:${REPO}:12`;
async function openPull(page: Page) {
  await openCode(page);
  await page.getByTestId("tasks-open").click();
  await page.getByTestId("tasks-scope-pulls").click();
  await page.locator(`[data-testid="prs-row"][data-pull="${KEY}"]`).click();
  await expect(page.getByTestId("prs-thread")).toBeVisible();
}
const writes = (page: Page) => page.evaluate(() => ((window as any).__manutTaskCalls ?? []).filter((c: any) => c.op === "pullActionWrite"));
const editor = (page: Page) => page.getByTestId("prs-action-editor");
async function approve(page: Page) {
  await expect(editor(page).getByTestId("prs-action-words")).toContainText("shop/site · Request #12");
  await editor(page).getByTestId("prs-action-yes").click();
  await expect(editor(page)).toContainText("Done. This approval has been used.");
  await editor(page).getByTestId("prs-action-cancel").click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ root, repo, key }) => {
    const w = window as any;
    localStorage.removeItem("manut.tasks"); localStorage.removeItem("manut.kit.projects");
    w.__manutMockAgents = ["claude"];
    w.__manutBranches = { [root]: "main" };
    w.__manutLanes = [{ worktree: `${root}-lanes/kept`, dir: `${root}-lanes/kept`, branch: "kit/kept", base: "main", project: root, made: 1 }];
    const pull = { number: 12, title: "Check the cart", state: "open", url: `https://github.com/${repo}/pull/12`, labels: [], author: "noi", created: 1, updated: 2, checks: { passed: 1, failed: 0, pending: 0, total: 1 }, head: "fix/cart", same: true, from: repo, review: "changes", conflict: false, base: "main" };
    w.__manutTasks = {
      remotes: { [root]: { source: "github", repo } }, boards: { [`github:${repo}`]: [pull] },
      pullDetails: { [key]: { body: "Cart changes" } },
      pullDiffs: { [key]: { files: [{ path: "src/cart.ts", state: "changed", diff: "diff --git a/src/cart.ts b/src/cart.ts\n--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -12,2 +12,2 @@\n-old\n+new\n context\n", note: null }], more_files: 0, too_large: false } },
      pullComments: { [key]: { threads: [{ id: "PRRT_thread", path: "src/cart.ts", line: 12, resolved: false, comments: [{ id: "PRRC_comment", body: "Check this total", author: "noi", created: 1, url: "", kind: "comment", state: "" }], more: false }], comments: [], more: false } },
    };
  }, { root: ROOT, repo: REPO, key: KEY });
  await page.goto("/"); await startDone(page); await openPull(page);
});

test("reply shows every word, Cancel sends nothing, Yes and a second press post once", async ({ page }) => {
  const body = "First line\nSecond line with $(words); 'quotes'";
  await page.getByTestId("prs-thread-reply").click();
  await editor(page).getByTestId("prs-action-body").fill(body);
  await editor(page).getByTestId("prs-action-ask").click();
  await expect(editor(page)).toContainText("Thread PRRT_thread · Comment PRRC_comment");
  await expect(editor(page).locator("pre")).toHaveText(body);
  expect(await writes(page)).toHaveLength(0);
  await editor(page).getByTestId("prs-action-cancel").click();
  expect(await writes(page)).toHaveLength(0);
  await page.getByTestId("prs-thread-reply").click();
  await editor(page).getByTestId("prs-action-body").fill(body);
  await editor(page).getByTestId("prs-action-ask").click();
  await editor(page).getByTestId("prs-action-yes").evaluate((button) => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await expect(editor(page)).toContainText("Done. This approval has been used.");
  expect(await writes(page)).toHaveLength(1);
  expect((await writes(page))[0].ask.request.action).toEqual({ kind: "reply", thread: "PRRT_thread", comment: "PRRC_comment", body });
});

test("closing the request detail withdraws a waiting ask without posting", async ({ page }) => {
  await page.getByTestId("prs-thread-reply").click();
  await editor(page).getByTestId("prs-action-body").fill("Leave this unsent.");
  await editor(page).getByTestId("prs-action-ask").click();
  await expect(editor(page).getByTestId("prs-action-yes")).toBeVisible();
  await page.getByTestId("prs-detail").getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => page.evaluate(() => ((window as any).__manutTaskCalls ?? []).filter((c: any) => c.op === "pullActionWithdraw").length)).toBe(1);
  expect(await writes(page)).toEqual([]);
});

test("resolve and unresolve each have their own ask", async ({ page }) => {
  await page.getByTestId("prs-thread-resolve").click();
  expect(await writes(page)).toHaveLength(0);
  await approve(page);
  const thread = page.getByTestId("prs-thread");
  await expect(thread).toHaveAttribute("data-resolved", "true");
  await thread.locator(".prs-thread-head").click();
  await page.getByTestId("prs-thread-resolve").click();
  await expect(editor(page)).toContainText("Reopen thread");
  expect(await writes(page)).toHaveLength(1);
  await approve(page);
  await expect(thread).toHaveAttribute("data-resolved", "false");
  expect((await writes(page)).map((c: any) => c.ask.request.action.kind)).toEqual(["resolve", "unresolve"]);
});

test("line comments name file, side, range, commit and exact words", async ({ page }) => {
  await page.getByTestId("prs-lines-comment").click();
  await editor(page).getByLabel("First line").fill("12");
  await editor(page).getByLabel("Last line").fill("13");
  await editor(page).getByTestId("prs-action-body").fill("Check both lines.\nKeep this whole.");
  await editor(page).getByTestId("prs-action-ask").click();
  await expect(editor(page)).toContainText("src/cart.ts:L12-L13 · RIGHT");
  await expect(editor(page)).toContainText(`Commit ${"a".repeat(40)}`);
  await expect(editor(page).locator("pre")).toHaveText("Check both lines.\nKeep this whole.");
  expect(await writes(page)).toHaveLength(0);
  await editor(page).getByTestId("prs-action-yes").click();
  await expect(editor(page)).toContainText("Done. This approval has been used.");
  expect((await writes(page))[0].ask.request.action).toMatchObject({ kind: "lines", path: "src/cart.ts", start: 12, line: 13, side: "RIGHT" });
});

test("close and reopen send no message and each require one approval", async ({ page }) => {
  await page.getByTestId("prs-request-state").click();
  expect(await writes(page)).toHaveLength(0);
  await expect(editor(page)).toContainText("No message will be sent.");
  await editor(page).getByTestId("prs-action-yes").click();
  await expect(editor(page)).toContainText("Done. This approval has been used.");
  await editor(page).getByTestId("prs-action-cancel").click();
  await expect(page.getByTestId("prs-request-state")).toHaveText("Reopen request");
  await page.getByTestId("prs-request-state").click();
  expect(await writes(page)).toHaveLength(1);
  await approve(page);
  expect((await writes(page)).map((c: any) => c.ask.request.action.kind)).toEqual(["close", "reopen"]);
});

test("Kit's Address comments only fills a draft and sends no reply", async ({ page }) => {
  await page.getByTestId("prs-start-lane").click();
  await page.getByTestId("session-menu").getByTestId("session-chat-claude").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  await openPull(page);
  await page.getByTestId("prs-address-comments").click();
  await expect(page.getByTestId("composer")).toHaveValue(/Check this total/);
  expect(await writes(page)).toEqual([]);
  expect(await page.evaluate(() => ((window as any).__manutSessionCalls ?? []).filter((c: any) => c.op === "start" || c.op === "chat.start" || (c.op === "chat.input" && c.input?.kind === "send")))).toEqual([]);
});
