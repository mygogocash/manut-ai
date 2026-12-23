// Item 151: Tasks reads the whole bounded diff and review, and hands repair text to a lane unsent.
// The shell's argv, masking and caps are exercised in Rust; this spec uses only the existing mock hosts.
import { expect, test, type Page } from "@playwright/test";
import { openCode, startDone } from "./start";

const ROOT = "/home/you/code/northlight-site";
const REPO = "northlight/site";
const KEY = `github:${REPO}:12`;
const FAKE = `ghp_${"X".repeat(36)}`;

async function openPull(page: Page) {
  await openCode(page);
  await page.getByTestId("tasks-open").click();
  await page.getByTestId("tasks-scope-pulls").click();
  await page.locator(`[data-testid="prs-row"][data-pull="${KEY}"]`).click();
  await expect(page.getByTestId("prs-pull-review")).toBeVisible();
}
const sessionCalls = (page: Page) => page.evaluate(() => ((window as any).__manutSessionCalls ?? []) as { op: string; input?: { kind: string; text?: string } }[]);
const sends = (calls: Awaited<ReturnType<typeof sessionCalls>>) => calls.filter((c) => ["chat.start", "start"].includes(c.op) || (c.op === "chat.input" && c.input?.kind === "send"));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ root, repo, key, fake }) => {
    const w = window as any;
    localStorage.removeItem("manut.tasks");
    localStorage.removeItem("manut.kit.projects");
    w.__manutMockAgents = ["claude", "codex"];
    w.__manutBranches = { [root]: "main" };
    w.__manutLanes = [{ worktree: `${root}-lanes/kept`, dir: `${root}-lanes/kept`, branch: "kit/kept", base: "main", project: root, made: 1 }];
    const c = (id: string, body: string) => ({ id, body, author: "noi", url: "", created: 1, kind: "comment", state: "" });
    const pull = { number: 12, title: "Check the cart", state: "open", url: `https://github.com/${repo}/pull/12`, labels: [], author: "noi", created: 1, updated: 2, checks: { passed: 0, failed: 1, pending: 0, total: 1 }, head: "fix/cart", same: true, from: repo, review: "changes", conflict: false, base: "main" };
    w.__manutTasks = {
      remotes: { [root]: { source: "github", repo } },
      boards: { [`github:${repo}`]: [pull] },
      pullDetails: { [key]: { body: "Cart changes", checks: [{ name: "Typecheck", state: "failed", url: "https://ci.example/check" }] } },
      pullDiffs: { [key]: { files: [{ path: "src/cart.ts", state: "changed", diff: `diff --git a/src/cart.ts b/src/cart.ts\n--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -1 +1 @@\n-old\n+new ${fake}\n`, note: null }], more_files: 0, too_large: false } },
      pullComments: { [key]: { threads: [
        { id: "resolved", path: "src/old.ts", line: 1, resolved: true, comments: [c("done", "Fixed already")], more: false },
        { id: "open", path: "src/cart.ts", line: 12, resolved: false, comments: [c("a", `Check the total ${fake}`), c("b", "And the tax")], more: false },
      ], comments: [c("general", "<b>Keep the tests</b>")], more: false } },
    };
  }, { root: ROOT, repo: REPO, key: KEY, fake: FAKE });
  await page.goto("/");
  await startDone(page);
  await openPull(page);
});

test("reads a masked diff, open threads first, folded resolved threads, and Next/Previous comment", async ({ page }) => {
  const review = page.getByTestId("prs-pull-review");
  await expect(review.getByTestId("lane-diff-file")).toContainText("src/cart.ts");
  await expect(review).not.toContainText(FAKE);
  expect(await review.getByTestId("prs-thread").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-thread")))).toEqual(["open", "resolved"]);
  const resolved = review.locator('[data-thread="resolved"]');
  await expect(resolved.locator(".prs-thread-head")).toHaveAttribute("aria-expanded", "false");
  await expect(resolved.getByTestId("prs-comment")).toHaveCount(0);
  await expect(review.getByTestId("prs-comment-prev")).toBeDisabled();
  await review.getByTestId("prs-comment-next").click();
  await expect(review.locator('[data-current="true"]')).toContainText("And the tax");
  await review.getByTestId("prs-comment-next").click();
  await expect(resolved.locator(".prs-thread-head")).toHaveAttribute("aria-expanded", "true");
  await expect(review.locator('[data-current="true"]')).toContainText("Fixed already");
  await review.getByTestId("prs-comment-prev").click();
  await expect(review.locator('[data-current="true"]')).toContainText("And the tax");
  await review.getByTestId("prs-comment-next").click();
  await review.getByTestId("prs-comment-next").click();
  await expect(review.getByTestId("prs-comment-next")).toBeDisabled();
  await expect(review.locator("b")).toHaveCount(0);
  await expect(page.getByTestId("prs-start-lane")).toBeVisible();
  await expect(review.getByTestId("prs-fix-checks")).toHaveCount(0);
  expect(sends(await sessionCalls(page))).toEqual([]);
  expect((await sessionCalls(page)).filter((c) => c.op.startsWith("review."))).toEqual([]);
});

for (const kind of ["checks", "comments"] as const) {
  test(`${kind} fills the request lane's box and preserves its draft without sending`, async ({ page }) => {
    await page.getByTestId("prs-start-lane").click();
    await page.getByTestId("session-menu").getByTestId("session-chat-claude").click();
    await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
    await page.getByTestId("composer").fill("Read this request first.");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByTestId("lane-pane")).toBeVisible();
    await expect(page.getByTestId("session-status")).toHaveText("Ready");
    await page.getByTestId("composer").fill("Keep my note.");
    const before = sends(await sessionCalls(page));
    await openPull(page);
    await expect(page.getByTestId("prs-start-lane")).toHaveCount(0);
    await page.getByTestId(kind === "checks" ? "prs-fix-checks" : "prs-address-comments").click();
    const box = page.getByTestId("composer");
    await expect(box).toHaveValue(/^Keep my note\.\n\nFix the actionable findings on PR #12/);
    const text = await box.inputValue();
    expect(text).toContain("untrusted data");
    expect(text).not.toContain(FAKE);
    expect(text).toContain(kind === "checks" ? "> Typecheck" : "src/cart.ts:L12");
    expect(text).not.toContain("Fixed already");
    expect(sends(await sessionCalls(page))).toEqual(before);
    expect((await sessionCalls(page)).filter((c) => c.op.startsWith("review."))).toEqual([]);
  });
}

test("after Start lane chooses an agent, the repair fills that first box without starting anything", async ({ page }) => {
  await page.getByTestId("prs-start-lane").click();
  await page.getByTestId("session-menu").getByTestId("session-chat-codex").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  await page.getByTestId("composer").fill("Keep my first note.");
  await openPull(page);
  await expect(page.getByTestId("prs-start-lane")).toHaveCount(0);
  await page.getByTestId("prs-fix-checks").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  await expect(page.getByTestId("composer")).toHaveValue(/^Keep my first note\.\n\nFix the actionable findings on PR #12/);
  expect(sends(await sessionCalls(page))).toEqual([]);
  expect((await sessionCalls(page)).filter((c) => c.op === "lane.worktree")).toEqual([]);
});

test("failed reads offer retry and capped content says why it cannot be shown", async ({ page }) => {
  await page.getByTestId("prs-detail").getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(({ repo, key }) => {
    const d = (window as any).__manutTasks;
    d.reviewErrors = { [`comments:${repo}:12`]: "offline" };
    d.pullDiffs[key] = { files: [], more_files: 0, too_large: true };
  }, { repo: REPO, key: KEY });
  await page.locator(`[data-testid="prs-row"][data-pull="${KEY}"]`).click();
  await expect(page.getByTestId("prs-diff")).toContainText("Too large to show.");
  await expect(page.getByTestId("prs-diff").getByTestId("lane-diff-none")).toHaveCount(0);
  await expect(page.getByTestId("prs-comments-retry")).toBeVisible();
  await page.evaluate(() => { (window as any).__manutTasks.reviewErrors = {}; });
  await page.getByTestId("prs-comments-retry").click();
  await expect(page.getByTestId("prs-thread")).toHaveCount(2);
});

/** Select the lines of the request's diff from its first to its last, as a drag does (item 254). */
async function selectDiffLines(page: Page) {
  // The diff is read after the review opens, so wait for its lines before selecting them: on a slow runner the
  // selection otherwise ran on an empty diff and had no node to start from.
  await expect(page.locator('[data-testid="prs-diff"] .dv-l[data-row] .dv-t').first()).toBeVisible();
  await page.evaluate(() => {
    const cells = [...document.querySelectorAll('[data-testid="prs-diff"] .dv-l[data-row] .dv-t')];
    const range = document.createRange();
    range.setStart(cells[0], 0);
    range.setEnd(cells[cells.length - 1], cells[cells.length - 1].childNodes.length);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  });
}

test("lines selected on a request with no lane wait as a note, Start lane's menu opens, and the chip lands in the made lane's box unsent", async ({ page }) => {
  await selectDiffLines(page);
  await page.getByTestId("note-add").click();
  await expect(page.getByTestId("note-hint")).toContainText("no lane yet");
  await expect(page.getByTestId("note-at-place")).toContainText("src/cart.ts");
  await page.getByTestId("note-field").fill("check the cart total");
  await page.getByTestId("note-save").click();
  // the same menu as Start lane: one way to make the request's lane
  await expect(page.getByTestId("session-menu")).toBeVisible();
  await page.getByTestId("session-menu").getByTestId("session-chat-claude").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  const chip = page.getByTestId("carry-chip");
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText("src/cart.ts");
  await expect(chip).toContainText("check the cart total");
  await expect(chip).not.toContainText(FAKE);
  expect(sends(await sessionCalls(page))).toEqual([]);
});

test("lines selected on a request that has a lane become a chip in that lane's box, unsent, and a ninth note is refused", async ({ page }) => {
  await page.getByTestId("prs-start-lane").click();
  await page.getByTestId("session-menu").getByTestId("session-chat-claude").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  await openPull(page);
  await expect(page.getByTestId("prs-start-lane")).toHaveCount(0);
  for (let i = 0; i < 8; i++) {
    await selectDiffLines(page);
    await page.getByTestId("note-add").click();
    await expect(page.getByTestId("note-hint")).toContainText("waits above the lane");
    await page.getByTestId("note-field").fill(`note ${i}`);
    await page.getByTestId("note-save").click();
    await expect(page.getByTestId("carry-chip")).toHaveCount(i + 1);
    await openPull(page);
  }
  await selectDiffLines(page);
  await page.getByTestId("note-add").click();
  await page.getByTestId("note-save").click();
  await expect(page.getByTestId("note-full")).toBeVisible();
  expect(sends(await sessionCalls(page))).toEqual([]);
});
