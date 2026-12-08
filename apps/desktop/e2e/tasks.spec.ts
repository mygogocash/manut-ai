// Tasks (src/tasks), against the mock bridge and the mock task host (window.__manutTasks). The Tasks row is on the
// Code page now (src/pages/CodePage.tsx, under the terminals), where the sidebar's row was, so every spec opens Code
// before it reaches for the row:
// 1. the Tasks row sits on the Code page at the end of its tab strip (item 351); each source mark opens the page on that source;
// 2. filters and kinds reach the host as fixed words (list calls recorded in window.__manutTaskCalls); search filters
//    the page; pagination asks for the next page;
// 3. a row opens the read-only drawer (description, comments, checks for a PR, Open in browser);
// 4. Start in thread and Start N lanes use coding chat drafts, each in Ask mode, with the masked issue text; the lanes that wait for
//    a place are still waiting, in order, after a page reload, and a lane that ran or was closed is not started (item 259);
// 5. gh not signed in: one sentence naming `gh auth login` and a button that opens a terminal shell;
// 6. right-click the row -> Hide from sidebar; Settings › General shows it again.
// The old seventh test, Linear's connect screen, is gone: the page offers GitHub and GitLab only (SOURCES in
// src/tasks/types.ts), because Linear was reached through a bot's Hermes, which Manut AI does not have.
// Shots first (MANUT_SHOTS=<dir>): tasks-bar-dark, tasks-page-github-{dark,light}, tasks-detail, tasks-start-thread.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { codeTab, chatOpen, openCode as openCodePage, openSettings, startDone, openHistory } from "./start";
/** The Code page on its Terminals tab (item 351), where the terminals' list is since the Developer view became one workspace. */
async function openCode(page: Page): Promise<void> {
  await openCodePage(page);
  await codeTab(page, "terminals");
}
import { taskLaneCalls, taskLaneTitles, taskSends } from "./task-lanes";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = process.env.MANUT_SHOTS || "";
const REPO = "rlaope/oh-my-hermes";
const FOLDER = "/home/you/code/oh-my-hermes";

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

const H = 3600;
const now = () => Math.floor(Date.now() / 1000);
function issues() {
  const base = [
    { number: 1836, title: "Measurement path for the Claude composer calibration", labels: [], author: "rlaope", ago: 2 * 86_400, assignee: true },
    { number: 1817, title: "Shadow, decline, refuse and replay — an OMH decision surface from the owner's traffic", labels: [{ name: "enhancement", color: "a2eeef" }, { name: "area/routing", color: "1d76db" }], author: "rlaope", ago: 5 * 86_400, mine: true },
    { number: 1815, title: "Measure the routing-questions lane's model and decision-model arms", labels: [{ name: "area/quality", color: "0052cc" }], author: "kana", ago: 9 * 86_400, mentions: true },
    { number: 1789, title: "No chat trigger reaches the story close: the token set over-fires", labels: [{ name: "bug", color: "d73a4a" }], author: "friren", ago: 20 * 86_400 },
    { number: 1692, title: "Relational database work has no owner (index sizing, online migration)", labels: [], author: "kana", ago: 60 * 86_400 },
  ];
  const extra = Array.from({ length: 26 }, (_, i) => ({ number: 1600 - i, title: `Older open issue ${i + 1}`, labels: [], author: "rlaope", ago: (70 + i) * 86_400 }));
  return [...base, ...extra].map(({ ago, ...r }) => ({ ...r, state: "open", url: `https://github.com/${REPO}/issues/${r.number}`, created: now() - ago, updated: now() - ago + H, checks: null }));
}
function prs() {
  return [
    { number: 2907, title: "manut: bot threads, harness marks and the terminal panel", state: "open", author: "rlaope", checks: { passed: 11, failed: 0, pending: 2, total: 13 }, ago: 3 * H },
    { number: 2906, title: "manut: stacked bot threads integration", state: "draft", author: "rlaope", checks: { passed: 9, failed: 1, pending: 0, total: 10 }, ago: 26 * H },
    { number: 2899, title: "manut: live plans in the side panel", state: "open", author: "kana", checks: { passed: 12, failed: 0, pending: 0, total: 12 }, ago: 4 * 86_400 },
  ].map(({ ago, ...r }) => ({ ...r, labels: [{ name: "manut", color: "f07cc4" }], url: `https://github.com/${REPO}/pull/${r.number}`, created: now() - ago, updated: now() - ago, mine: true }));
}
const BODY = "## What\nThe composer calibration needs a **measurement path** before any change.\n\n- record 20 real turns\n- compare `p50` and `p90`\n\n" + "Detail line. ".repeat(500);

async function setup(page: Page, opts: { theme?: "dark" | "light"; gh?: { installed: boolean; signed_in: boolean } } = {}) {
  const data = {
    status: { github: opts.gh ?? { installed: true, signed_in: true }, gitlab: { installed: false, signed_in: false } },
    items: { [`github:${REPO}:issues`]: issues(), [`github:${REPO}:prs`]: prs() },
    details: {
      [`github:${REPO}:issues:1836`]: { body: BODY, comments: [{ author: "kana", body: "I can take the recording part.", created: now() - 86_400 }] },
      [`github:${REPO}:prs:2907`]: {
        body: "Bot threads replace SESSIONS.",
        checks: [
          { name: "manut / e2e", state: "passed", url: "https://github.com/x" },
          { name: "manut / cargo test", state: "pending", url: "" },
          { name: "Hermes compatibility", state: "passed", url: "" },
        ],
      },
    },
    remotes: { [FOLDER]: { source: "github", repo: REPO } },
  };
  await page.addInitScript(
    ([theme, d]) => {
      localStorage.setItem("manut.theme", theme as string);
      if (!sessionStorage.getItem("__tk")) {
        localStorage.removeItem("manut.tasks");
        sessionStorage.setItem("__tk", "1");
      }
      const w = window as unknown as { __manutTasks: unknown; __opened: unknown[] };
      w.__manutTasks = d;
      (window as any).__manutMockAgents = ["claude", "codex"];
      (window as any).__manutBranches = { "/home/you/code/oh-my-hermes": "main" };
      w.__opened = [];
      window.open = ((...a: unknown[]) => {
        w.__opened.push(a);
        return null;
      }) as typeof window.open;
    },
    [opts.theme ?? "dark", data] as const,
  );
  // the open thread's folder is a clone of the repository: the page picks it
  await mock("mock.threads", { bot: "kami", threads: [{ title: "Tasks port", ago: 60, cwd: FOLDER }] });
  await page.goto("/");
  await chatOpen(page);
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled", caret: "initial" });
}

const taskCalls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutTaskCalls?: any[] }).__manutTaskCalls ?? []));

/** The Tasks page on `src`, opened from its mark on the Tasks row. The row is on the Code page, which the page itself
 *  replaces in the main column, so every call starts from Code. */
async function openOn(page: Page, src: "github" | "gitlab") {
  await openCode(page);
  await page.getByTestId("tasks-bar").hover();
  await page.getByTestId(`tasks-bar-${src}`).click();
  await expect(page.getByTestId("tasks-page")).toBeVisible();
  await expect(page.getByTestId(`tasks-src-${src}`)).toHaveAttribute("aria-pressed", "true");
}

/** Open the seeded thread so its folder becomes the page's context (it stays the open thread while Code is the page).
 *  The thread trees under the bot rows left with the sidebar, so it is opened from History. A second `setup` in one
 *  test (the light page in the shots) seeds the thread again, so the first row is taken, as the tree's was. */
async function openThreadFolder(page: Page) {
  await openHistory(page);
  await page.getByTestId("history-row").filter({ hasText: "Tasks port" }).first().click();
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

test.describe("shots", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");

  test("bar, page (dark and light), detail, start in thread", async ({ page }) => {
    test.setTimeout(60_000);
    await setup(page);
    await openThreadFolder(page);
    await openCode(page);
    await page.getByTestId("tasks-bar").hover();
    await shot(page, "tasks-bar-dark");
    await openOn(page, "github");
    await expect(page.getByTestId("tasks-row-1836")).toBeVisible();
    await page.mouse.move(5, 700);
    await shot(page, "tasks-page-github-dark");
    await page.getByTestId("tasks-row-1836").click();
    await expect(page.getByTestId("tasks-drawer-body")).toContainText("measurement path");
    await shot(page, "tasks-detail");
    await page.getByTestId("tasks-kind-prs").click();
    await page.getByTestId("tasks-row-2907").click();
    await expect(page.getByTestId("tasks-drawer-checks")).toBeVisible();
    await shot(page, "tasks-detail-pr");
    await page.getByTestId("tasks-kind-issues").click();
    await page.getByTestId("tasks-row-1836").click();
    await page.getByTestId("tasks-start").click();
    await expect(page.getByTestId("tasks-page")).toBeHidden();
    await expect(page.getByText("Work on this issue.").first()).toBeVisible();
    await shot(page, "tasks-start-thread");

    const light = await page.context().newPage();
    await setup(light, { theme: "light" });
    await openThreadFolder(light);
    await openOn(light, "github");
    await expect(light.getByTestId("tasks-row-1836")).toBeVisible();
    await light.mouse.move(5, 700);
    await shot(light, "tasks-page-github-light");
  });
});

test("the Tasks row sits on the Code page at the end of the Developer view's tab strip, and each mark opens its source", async ({ page }) => {
  await setup(page);
  await openCode(page);
  // since item 351 it is beside the tabs, on every tab, above the tab's body (the terminals' list here)
  const bar = await page.getByTestId("tasks-bar").boundingBox();
  const terminals = await page.getByTestId("side-sessions").boundingBox();
  const tabs = await page.getByRole("tablist", { name: "Developer view" }).boundingBox();
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(terminals!.y + 1);
  expect(bar!.x).toBeGreaterThan(tabs!.x + tabs!.width);
  // the bar's marks are the sources the page offers: GitHub and GitLab, never Linear
  await expect(page.getByTestId("tasks-bar").locator('[data-testid^="tasks-bar-"]')).toHaveCount(2);
  await expect(page.getByTestId("tasks-bar-linear")).toHaveCount(0);
  for (const src of ["gitlab", "github"] as const) await openOn(page, src);
  // the plain row keeps the last source
  await page.getByTestId("tasks-page").getByRole("button", { name: "Close tasks" }).click();
  await page.getByTestId("tasks-open").click();
  await expect(page.getByTestId("tasks-src-github")).toHaveAttribute("aria-pressed", "true");
});

test("the open thread's repository, filters, kinds, search and pages reach the host as fixed words", async ({ page }) => {
  await setup(page);
  await openThreadFolder(page);
  await openOn(page, "github");
  await expect(page.getByTestId("tasks-repo")).toHaveText(REPO);
  await expect(page.getByTestId("tasks-list").locator(".tk-row")).toHaveCount(25);
  await page.getByTestId("tasks-next").click();
  await expect(page.getByTestId("tasks-list").locator(".tk-row")).toHaveCount(6);
  await page.getByTestId("tasks-f-assigned").click();
  await expect(page.getByTestId("tasks-list").locator(".tk-row")).toHaveCount(1);
  await expect(page.getByTestId("tasks-row-1836")).toBeVisible();
  await page.getByTestId("tasks-f-mentioned").click();
  await expect(page.getByTestId("tasks-row-1815")).toBeVisible();
  await page.getByTestId("tasks-f-open").click();
  await page.getByTestId("tasks-search").fill("routing");
  await expect(page.getByTestId("tasks-list").locator(".tk-row")).toHaveCount(2);
  await page.getByTestId("tasks-search").fill("");
  await page.getByTestId("tasks-kind-prs").click();
  await expect(page.getByTestId("tasks-row-2907").getByTestId("tasks-checks")).toHaveText("2 pending");
  await expect(page.getByTestId("tasks-row-2906").getByTestId("tasks-checks")).toHaveText("1 failing");
  await expect(page.getByTestId("tasks-row-2899").getByTestId("tasks-checks")).toHaveText("12 of 12 passing");
  const lists = (await taskCalls(page)).filter((c: any) => c.op === "list");
  // only source, repo, kind, filter and page cross
  for (const c of lists) expect(Object.keys(c).sort()).toEqual(["filter", "kind", "op", "page", "repo", "source"]);
  expect(lists.map((c: any) => `${c.kind}:${c.filter}:${c.page}`)).toEqual(
    expect.arrayContaining(["issues:open:0", "issues:open:1", "issues:assigned:0", "issues:mentioned:0", "prs:open:0"]),
  );
  expect(new Set(lists.map((c: any) => c.repo))).toEqual(new Set([REPO]));
});

test("a row opens the read-only drawer; Start in thread opens an Ask-mode coding lane with the issue's text", async ({ page }) => {
  await setup(page);
  await openThreadFolder(page);
  await openOn(page, "github");
  await page.getByTestId("tasks-row-1836").click();
  const dr = page.getByTestId("tasks-drawer");
  await expect(dr.getByTestId("tasks-drawer-title")).toHaveText("Measurement path for the Claude composer calibration");
  await expect(dr.getByTestId("tasks-drawer-body").locator("strong")).toHaveText("measurement path");
  await expect(dr.getByTestId("tasks-drawer-comments")).toContainText("I can take the recording part.");
  // nothing on the drawer writes to GitHub: its only buttons are these
  const names = await dr.getByRole("button").allInnerTexts();
  for (const n of names) expect(n).not.toMatch(/comment|close issue|assign|merge|label|edit/i);
  await dr.getByTestId("tasks-browser").click();
  expect(await page.evaluate(() => (window as any).__opened[0][0])).toBe(`https://github.com/${REPO}/issues/1836`);
  await expect(dr.getByTestId("tasks-terminal")).toBeEnabled();

  await dr.getByTestId("tasks-agent").selectOption("codex");
  await dr.getByTestId("tasks-start").click();
  await expect(page.getByTestId("tasks-page")).toBeHidden();
  await expect.poll(async () => (await taskSends(page)).length).toBe(1);
  const made = (await taskLaneCalls(page)).filter((c) => c.op === "chat.start");
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ agent: "codex", mode: "ask" });
  await expect.poll(() => taskLaneTitles(page)).toContain("#1836 Measurement path for the Claude composer calibration");
  const sent = (await taskSends(page))[0];
  expect(sent.session).toBeTruthy();
  expect(sent.text.startsWith(`https://github.com/${REPO}/issues/1836\n\n#1836 Measurement path for the Claude composer calibration\n\n## What`)).toBe(true);
  expect(sent.text.endsWith("\n\nWork on this issue.")).toBe(true);
  expect(new TextEncoder().encode(sent.text).length).toBeLessThan(4096 + 300);
  await openCodePage(page);
  await codeTab(page, "lanes");
  await expect(page.getByTestId("lane-title").filter({ hasText: "#1836 Measurement path" })).toBeVisible();
});

test("select three issues and Start 3 lanes: one Ask-mode lane each, through the shared two-at-once queue", async ({ page }) => {
  await setup(page);
  await openThreadFolder(page);
  await openOn(page, "github");
  for (const n of [1836, 1817, 1815]) await page.getByTestId(`tasks-select-${n}`).check();
  await expect(page.getByTestId("tasks-start-lanes")).toHaveText("Start 3 lanes");
  await expect(page.getByTestId("tasks-lanes-counts")).toHaveText("2 start now; 1 wait their turn. This Mac runs 2 at once; the rest wait their turn.");
  await expect(page.getByTestId("tasks-lanes-agent").locator("option")).toHaveCount(2);
  await page.getByTestId("tasks-lanes-agent").selectOption("codex");
  await page.getByTestId("tasks-start-lanes").click();
  await expect.poll(async () => (await taskSends(page)).length).toBe(3);
  const starts = (await taskLaneCalls(page)).filter((c) => c.op === "chat.start");
  expect(starts).toHaveLength(3);
  expect(starts.every((c) => c.agent === "codex" && c.mode === "ask")).toBe(true);
  await openCodePage(page);
  await codeTab(page, "lanes");
  await expect(page.getByTestId("lane-title")).toHaveCount(3);
  for (const n of [1836, 1817, 1815]) await expect(page.getByTestId("lane-title").filter({ hasText: `#${n} ` })).toBeVisible();
  expect((await taskCalls(page)).every((c: any) => ["status", "remote", "list", "view", "ghAccounts", "me", "board", "pullView", "methods", "otherRemote", "otherBoard"].includes(c.op))).toBe(true);
});

test("lanes waiting for a place when the app closes are still waiting, in order, when it opens; lanes that ran are not sent again and a closed one stays closed (item 259)", async ({ page }) => {
  await setup(page);
  // A message that opens with the stand-in agent's /slow never ends its first turn, so each lane that starts keeps its place and the rest wait.
  await page.evaluate(() => localStorage.setItem("manut.tasks.template.codex", "/slow #{number} {title}"));
  await openThreadFolder(page);
  await openOn(page, "github");
  const numbers = [1836, 1817, 1815, 1789, 1692, 1600];
  for (const n of numbers) await page.getByTestId(`tasks-select-${n}`).check();
  await page.getByTestId("tasks-lanes-agent").selectOption("codex");
  await page.getByTestId("tasks-start-lanes").click();
  const issueOf = (text: string) => Number(/#(\d+)/.exec(text)?.[1]);
  const sent = async () => (await taskSends(page)).map((s) => issueOf(s.text));
  // This Mac runs 2 at once: two lanes run and four wait.
  await expect.poll(sent).toHaveLength(2);
  const ran = await sent();
  // What the resume snapshot keeps of the waiting lanes, in the queue's order.
  const waiting = () =>
    page.evaluate(() => {
      const snap = JSON.parse(localStorage.getItem("manut.resume") || "null") as { sessions?: { id: string; queued?: { first: string; place: number } }[] } | null;
      return (snap?.sessions ?? []).flatMap((s) => (s.queued ? [{ id: s.id, place: s.queued.place, issue: Number(/#(\d+)/.exec(s.queued.first)?.[1]) }] : [])).sort((a, b) => a.place - b.place);
    });
  await expect.poll(async () => (await waiting()).length).toBe(4);
  const queue = await waiting();
  expect(queue.map((w) => w.place)).toEqual([0, 1, 2, 3]);
  expect([...ran, ...queue.map((w) => w.issue)].sort((a, b) => a - b)).toEqual([...numbers].sort((a, b) => a - b));
  // The person closes the lane at the front of the queue: it leaves the snapshot and the lanes behind it close ranks.
  const [closed, ...left] = queue;
  await page.evaluate((id) => (window as unknown as { __manutSessions: { close(id: string): void } }).__manutSessions.close(id), closed.id);
  await expect.poll(async () => (await waiting()).map((w) => [w.issue, w.place])).toEqual(left.map((w, i) => [w.issue, i]));
  // The app closes and opens again. Nothing runs after a restart, so both places are free: the lanes that waited start in their order
  // and the third keeps waiting, the two that ran come back paused, and the closed one is not there.
  await page.reload();
  const [first, second] = left.map((w) => w.issue);
  await expect.poll(sent).toEqual([first, second]);
  await page.waitForTimeout(1_500);
  const starts = (await taskLaneCalls(page)).filter((c) => c.op === "chat.start");
  expect(starts).toHaveLength(2);
  expect(starts.every((c) => c.agent === "codex" && c.mode === "ask")).toBe(true);
  expect(await sent()).toEqual([first, second]);
  await openCodePage(page);
  await codeTab(page, "lanes");
  const titles = page.getByTestId("lane-title");
  for (const n of [...ran, first, second]) await expect(titles.filter({ hasText: `#${n} ` })).toHaveCount(1);
  await expect(titles.filter({ hasText: `#${closed.issue} ` })).toHaveCount(0);
});

test("Select all follows the visible search; closing Tasks forgets the selection", async ({ page }) => {
  await setup(page);
  await openThreadFolder(page);
  await openOn(page, "github");
  await page.getByTestId("tasks-search").fill("routing");
  await page.getByTestId("tasks-select-all").check();
  await expect(page.getByTestId("tasks-start-lanes")).toHaveText("Start 2 lanes");
  await page.getByTestId("tasks-select-all").uncheck();
  await expect(page.getByTestId("tasks-start-lanes")).toHaveCount(0);
  await page.getByTestId("tasks-select-1815").check();
  await page.getByTestId("tasks-page").getByRole("button", { name: "Close tasks" }).click();
  await openOn(page, "github");
  await expect(page.getByTestId("tasks-start-lanes")).toHaveCount(0);
  await expect(page.getByTestId("tasks-select-1815")).not.toBeChecked();
});

test("a PR's drawer lists its checks", async ({ page }) => {
  await setup(page);
  await openThreadFolder(page);
  await openOn(page, "github");
  await page.getByTestId("tasks-kind-prs").click();
  await page.getByTestId("tasks-row-2907").click();
  const ck = page.getByTestId("tasks-drawer-checks");
  await expect(ck.locator(".tk-check")).toHaveCount(3);
  await expect(ck.locator('.tk-check[data-state="pending"]')).toContainText("manut / cargo test");
});

test("gh not signed in: one sentence naming gh auth login, and a button that opens a terminal shell", async ({ page }) => {
  await setup(page, { gh: { installed: true, signed_in: false } });
  await openOn(page, "github");
  const box = page.getByTestId("tasks-signin");
  await expect(box.locator("p")).toHaveText("Run `gh auth login` in a terminal.");
  await box.getByTestId("tasks-signin-terminal").click();
  await expect(page.getByTestId("termpanel")).toBeVisible();
  // the panel starts its shell after it shows: wait for the one start
  await expect.poll(() => page.evaluate(() => ((window as any).__manutShellCalls ?? []).filter((c: any) => c.op === "start").length)).toBe(1);
  // no list was asked while signed out
  expect((await taskCalls(page)).some((c: any) => c.op === "list")).toBe(false);
});

test("right-click › Hide from sidebar; Settings › General shows it again", async ({ page }) => {
  await setup(page);
  await openCode(page);
  await page.getByTestId("tasks-bar").click({ button: "right" });
  await page.getByTestId("tasks-bar-hide").click();
  await expect(page.getByTestId("tasks-bar")).toHaveCount(0);
  await page.reload();
  // the app starts wherever it was left; the row is looked for on Code, once the start is done
  await startDone(page);
  await openCode(page);
  await expect(page.getByTestId("tasks-bar")).toHaveCount(0);
  await openSettings(page, "general");
  const tog = page.getByTestId("set-tasks-bar");
  await expect(tog).toHaveAttribute("aria-checked", "false");
  await tog.click();
  await openCode(page);
  await expect(page.getByTestId("tasks-bar")).toBeVisible();
});
