// Item 147 uses the + menu's chat draft for branches, listed requests and kept branches. The shell is the local mock;
// the real checkout, fetch arguments and config refusals are covered by lane_source.rs's temporary repositories.
import { expect, test, type Page } from "@playwright/test";
import { openCode, startDone } from "./start";

const ROOT = "/home/you/code/northlight-site";
const KEPT = "/home/you/.manut/lanes/northlight-site/kept";
const REPO = "northlight/site";
type Call = { op: string; cwd?: string; branch?: string; source?: unknown; mode?: string };
const calls = (page: Page) => page.evaluate(() => ((window as any).__manutSessionCalls ?? []) as Call[]);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ root, kept, repo }) => {
    localStorage.removeItem("manut.kit.projects");
    localStorage.removeItem("manut.tasks");
    const w = window as any;
    w.__manutMockAgents = ["claude", "codex"];
    w.__manutBranches = { [root]: "main", [kept]: "kit/kept" };
    w.__manutMockTaken = ["kit/kept", "feature/Existing"];
    w.__manutProjectBranches = { [root]: [
      { branch: "main", remote: "" },
      { branch: "feature/Existing", remote: "" },
      { branch: "feature/Remote", remote: "origin" },
    ] };
    w.__manutLanes = [{ worktree: kept, dir: kept, branch: "kit/kept", base: "main", project: root, made: 1 }];
    const pull = { number: 12, title: "Review the checkout", state: "open", labels: [], author: "noi",
      created: 1, updated: 2, checks: null, head: "--never-a-refspec", same: false, from: "someone/site",
      review: "", conflict: false, base: "main" };
    w.__manutTasks = {
      status: { github: { installed: true, signed_in: true }, gitlab: { installed: true, signed_in: true } },
      remotes: { [root]: { source: "github", repo } },
      boards: { [`github:${repo}`]: [pull] },
    };
  }, { root: ROOT, kept: KEPT, repo: REPO });
  await page.goto("/");
  await startDone(page);
  await openCode(page);
});

async function pickAgent(page: Page, source: string, agent: "claude" | "codex") {
  const menu = page.getByTestId("session-menu");
  await expect(menu.getByTestId("lane-source")).toHaveText(source);
  // The + menu hangs from the Terminals header, below the fold of this 820px window: the step is brought into view, so a press
  // in Tasks or on Make again does not seem to do nothing.
  await expect(menu.getByTestId(`session-chat-${agent}`)).toBeInViewport();
  await menu.getByTestId(`session-chat-${agent}`).click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  await expect(page.getByTestId("draft-source")).toHaveText(`The lane starts on ${source} with your first message.`);
  await expect(page.getByTestId("session-way-terminal")).toHaveCount(0);
  // A selection only opens a draft. Neither the checkout nor an agent starts before the first message.
  expect((await calls(page)).filter((c) => ["lane.worktree", "chat.start", "start"].includes(c.op))).toEqual([]);
  await page.getByTestId("composer").fill("Read this branch first.");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  const log = await calls(page);
  const made = log.find((c) => c.op === "lane.worktree")!;
  const starts = log.filter((c) => c.op === "chat.start");
  expect(starts).toHaveLength(1);
  expect(starts[0].mode).toBe(agent === "codex" ? "ask" : "default");
  expect(starts[0].cwd).not.toBe(ROOT);
  expect(log.some((c) => c.op === "start")).toBe(false);
  expect(await page.evaluate((root) => (window as any).__manutBranches[root], ROOT)).toBe("main");
  return made;
}

for (const row of [
  { branch: "feature/Existing", remote: "", agent: "claude" },
  { branch: "feature/Remote", remote: "origin", agent: "codex" },
] as const) {
  test(`New lane lists and starts from ${row.remote || "local"} branch ${row.branch}`, async ({ page }) => {
    await page.getByTestId("lane-new").click();
    const menu = page.getByTestId("session-menu");
    await menu.getByTestId("lane-from-branch").click();
    await expect(menu.getByTestId("lane-branch")).toHaveCount(3);
    const shown = row.remote ? `${row.remote}/${row.branch}` : row.branch;
    await menu.locator(`[data-testid="lane-branch"][data-branch="${shown}"]`).click();
    const made = await pickAgent(page, shown, row.agent);
    expect(made.source).toEqual({ kind: "branch", branch: row.branch, remote: row.remote });
    expect(made.branch).toBe(row.branch);
    // the lane took the branch itself, so it says its commits go on that branch and does not say it was made from another
    await expect(page.getByTestId("timeline")).toContainText(`Kit works on ${row.branch} in a folder of its own:`);
    await expect(page.getByTestId("timeline")).toContainText(`What Kit commits there goes on ${row.branch}.`);
  });
}

test("a branch checked out in the developer's folder gets a new branch and says so", async ({ page }) => {
  await page.getByTestId("lane-new").click();
  await page.getByTestId("lane-from-branch").click();
  await page.locator('[data-testid="lane-branch"][data-branch="main"]').click();
  const made = await pickAgent(page, "main", "claude");
  expect(made.branch).toMatch(/^kit\//);
  await expect(page.getByTestId("timeline")).toContainText(`main is already checked out in another folder. Kit uses a new branch, ${made.branch}, made from it.`);
});

for (const source of ["github", "gitlab"] as const) {
  test(`Tasks starts a lane from the ${source} request's number, including a fork`, async ({ page }) => {
    if (source === "gitlab") {
      await page.evaluate(async ({ root, repo }) => {
        const w = window as any;
        const rows = w.__manutTasks.boards[`github:${repo}`];
        w.__manutTasks.remotes[root] = { source: "gitlab", repo };
        w.__manutTasks.boards = { [`gitlab:${repo}`]: rows };
      }, { root: ROOT, repo: REPO });
    }
    await page.getByTestId("tasks-open").click();
    await page.getByTestId("tasks-scope-pulls").click();
    await page.locator(`[data-testid="prs-row"][data-pull="${source}:${REPO}:12"]`).click();
    await page.getByTestId("prs-start-lane").click();
    const made = await pickAgent(page, `${REPO} #12`, "codex");
    expect(made.source).toEqual({ kind: "pull", source, repo: REPO, number: 12 });
    expect(made.branch).toBe(`manut/${source === "github" ? "pr" : "mr"}-12`);
    await expect(page.getByTestId("timeline")).toContainText(`Kit works on ${made.branch} in a folder of its own:`);
  });
}

test("Make again starts a draft from the kept branch and copies it while the old folder holds it", async ({ page }) => {
  await page.getByTestId("kept-lane").filter({ hasText: "kit/kept" }).getByTestId("kept-make").click();
  const made = await pickAgent(page, "kit/kept", "claude");
  expect(made.source).toEqual({ kind: "branch", branch: "kit/kept" });
  expect(made.branch).toMatch(/^kit\//);
  expect(made.branch).not.toBe("kit/kept");
});
