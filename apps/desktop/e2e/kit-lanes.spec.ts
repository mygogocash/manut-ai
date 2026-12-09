// Kit's lanes on the Code page (src/code/Lanes.tsx, the design canvas's Code and StatesCode boards): each coding session
// that runs as a chat is a lane with a branch of its own, in a folder of its own (a git worktree the mock shell stands in
// for, under ~/.manut/lanes), and a state read from what happened in it. The developer's folder stays on its own branch. The stand-in coding
// agent (src/sessions/host.ts) edits a file and runs the tests when told `/kit pass`, `fail`, `unread` or `slow`, with the
// output on the step's end as the shell sends it; the page reads the result from that output. As in kit-code.spec.ts the
// session runs as a chat, and most tests start it through the sessions store, which is what the + menu's Chat with Kit
// calls; the first test starts one from the menu itself, as a person does.
import { expect, test, type Page } from "@playwright/test";
import { codeTab, openCode } from "./start";
import { showDetails } from "./lane-rows";

const ROOT = "/home/you/code/northlight-portal";
/** Where the mock shell makes this project's lanes' folders, as lane.rs names them. */
const LANES = "/home/you/.manut/lanes/northlight-portal";

/** A Claude Code session in `cwd`, started with `first`. */
async function startIn(page: Page, first: string, cwd = ROOT): Promise<string> {
  return page.evaluate(
    async ([root, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft("claude");
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [cwd, first],
  );
}

/** The session fills the main column, as a notification would open it, without going through its row in the Lanes band. */
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
const send = (page: Page, id: string, text: string) => page.evaluate(([i, t]) => (window as any).__manutSessions.send(i, t), [id, text]);
const lane = (page: Page, id: string) => page.getByTestId(`lane-${id}`);
const branchOf = (page: Page, cwd = ROOT) => page.evaluate((c) => (window as any).__manutBranches[c], cwd);
/** The session's lane, as the sessions store keeps it. */
const laneRec = (page: Page, id: string) => page.evaluate((i) => (window as any).__manutSessions.getState().list.find((r: { id: string }) => r.id === i)?.lane, id);
type Call = { op: string; cwd?: string; path?: string; branch?: string; size?: number };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));
const close = (page: Page, id: string) => page.evaluate((i) => (window as any).__manutSessions.close(i), id);

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await page.goto("/");
});

test("the + menu's Chat with Kit starts a lane: a New session chat in the chip's folder, then the lane with its pane, listed on the Code page", async ({ page }) => {
  await openCode(page);
  // no lane yet: the band is not drawn, and the empty terminals section opens the same + menu
  await expect(page.getByTestId("lanes")).toHaveCount(0);
  await codeTab(page, "terminals");
  await page.getByTestId("session-new").or(page.getByTestId("session-start")).first().click();
  const menu = page.getByTestId("session-menu");
  await expect(menu).toBeVisible();
  // the folder chip: the canvas's project, picked in the native dialog the mock stands in for
  await page.evaluate((root) => ((window as any).__manutPickFolder = root), ROOT);
  await menu.getByTestId("session-folder").click();
  await menu.getByTestId("session-choose").click();
  await expect(menu.getByTestId("session-folder")).toHaveAttribute("title", ROOT);
  await expect(menu.getByTestId("session-chat-claude")).toHaveAttribute("title", "Claude Code in a chat with Kit, on a branch and in a folder of its own. It starts with your first message.");
  await menu.getByTestId("session-chat-claude").click();
  await expect(menu).toHaveCount(0);

  // its New session chat, in that folder: nothing runs until the first message, which names the lane's branch
  const chat = page.getByTestId("session-chat");
  await expect(chat).toHaveAttribute("data-draft", "true");
  await expect(page.getByTestId("draft-note")).toHaveText("Claude Code starts in northlight-portal with your first message");
  await expect(page.getByTestId("session-way-chat")).toHaveAttribute("aria-checked", "true");
  expect((await calls(page)).filter((c) => c.op === "chat.start" || c.op === "start")).toEqual([]);
  await page.getByTestId("composer").fill("Add a PromptPay QR to the checkout.");
  await page.getByTestId("composer").press("Enter");

  // the lane: its own branch and folder, the chat with the pane beside it (Diff, Preview, Tests)
  const dir = `${LANES}/add-promptpay-qr-checkout`;
  await expect(page.getByTestId("session-branch")).toContainText("kit/add-promptpay-qr-checkout");
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect(page.getByRole("group", { name: "What to look at" }).getByRole("button")).toHaveText(["Diff", "Preview", "Tests", "Files"]);
  expect((await calls(page)).filter((c) => c.op === "chat.start").map((c) => c.cwd)).toEqual([dir]);
  // no terminal was started for it
  expect((await calls(page)).some((c) => c.op === "start")).toBe(false);

  // on the Code page, the Lanes band lists it, and its row opens it again; TERMINALS does not list it
  await openCode(page);
  const id = await page.evaluate(() => (window as any).__manutSessions.getState().list[0].id as string);
  // The terminals' list is drawn only while its tab is shown, so it is read there, before Lanes is picked: TERMINALS does not list
  // the lane (CodeRabbit on #830). The page keeps the Terminals tab picked above.
  await codeTab(page, "terminals");
  await expect(page.getByTestId("side-sessions")).toBeVisible();
  await expect(page.getByTestId(`session-${id}`)).toHaveCount(0);
  await codeTab(page, "lanes");
  const row = lane(page, id);
  await expect(row).toContainText("Add a PromptPay QR to the checkout");
  await showDetails(page, id);
  await expect(row).toContainText("Kit · Claude Code");
  await expect(row.getByTestId("lane-branch")).toHaveText("kit/add-promptpay-qr-checkout");
  await row.locator(".rowl").click();
  await expect(page.getByTestId("lane-pane")).toBeVisible();
});

test("New lane in the Lanes band opens the + menu on Chat with Kit, in this project's folder, even before the project has a lane", async ({ page }) => {
  // a session in its own terminal lists the project on the Code page, as the + menu does
  await page.evaluate(async (root) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    s.startTerminal("claude", root);
  }, ROOT);
  await openCode(page);
  // a project with a terminal and no lane: the band is there with its link, and lists nothing
  await expect(page.getByTestId("lanes-band")).toBeVisible();
  await expect(page.getByTestId("lanes")).toHaveCount(0);
  await page.getByTestId("lane-new").click();
  const menu = page.getByTestId("session-menu");
  await expect(menu).toBeVisible();
  // the chip names the project's folder, and the first Chat with Kit row has the focus (the + button keeps the terminal row)
  await expect(menu.getByTestId("session-folder")).toHaveAttribute("title", ROOT);
  await expect(menu.locator('[data-testid^="session-chat-"][role="menuitem"]').first()).toBeFocused();
  // the same choice the + menu gives: picking an agent opens its New session chat in that folder, with no second way to start
  await menu.getByTestId("session-chat-claude").click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  await expect(page.getByTestId("draft-note")).toHaveText("Claude Code starts in northlight-portal with your first message");
});

test("a lane gets a branch and a folder of its own, made from the branch the developer's folder is on, which stays on it", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  const dir = `${LANES}/add-promptpay-qr-checkout`;
  await expect.poll(() => laneRec(page, id)).toEqual({ name: "kit/add-promptpay-qr-checkout", base: "main", dir, worktree: dir });
  // the developer's folder is left on its own branch, and the agent works in the lane's folder, which is on the lane's
  expect(await branchOf(page)).toBe("main");
  expect(await branchOf(page, dir)).toBe("kit/add-promptpay-qr-checkout");
  expect((await calls(page)).filter((c) => c.op === "chat.start").map((c) => c.cwd)).toEqual([dir]);
  await openSession(page, id);
  await expect(page.getByTestId("session-branch")).toContainText("kit/add-promptpay-qr-checkout");
  // the chat says where Kit works, and that nothing is installed there yet
  await expect(page.getByTestId("session-chat")).toContainText(`Kit works on kit/add-promptpay-qr-checkout in a folder of its own, made from main: ${dir}.`);
  await expect(page.getByTestId("session-chat")).toContainText("Nothing is installed in it yet. Kit asks before it installs anything.");
  await openCode(page);
  const row = lane(page, id);
  await expect(page.getByTestId("lanes")).toBeVisible();
  await expect(row.getByTestId("lane-branch")).toHaveText("kit/add-promptpay-qr-checkout");
  await expect(row.getByTestId("lane-branch")).toHaveAttribute("title", `Made from main, in a folder of its own: ${dir}. Kit never pushes or merges from here.`);
  await expect(row).toContainText("Add a PromptPay QR to the checkout");
  await showDetails(page, id);
  await expect(row).toContainText("Kit · Claude Code");
});

test("the chat says how many of the developer's changed files did not come along", async ({ page }) => {
  await page.evaluate((root) => ((window as any).__manutLeft = { [root]: 2 }), ROOT);
  const id = await startIn(page, "Fix the totals");
  await openSession(page, id);
  await expect(page.getByTestId("session-chat")).toContainText("2 changed files in your folder did not come along: Kit starts from the last commit on main.");
});

test("is Checked only after a run whose output says its tests passed, with their number", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await expect(lane(page, id).getByTestId("lane-state")).toHaveText("Not run yet");
  await send(page, id, "/kit pass");
  // the canvas's one tag, with the number of tests that passed (item 250)
  await expect(lane(page, id).getByTestId("lane-state")).toHaveText("Checked: 14 tests passed");
  await expect(lane(page, id).getByTestId("lane-state")).toHaveAttribute("data-mark", "ok");
  // the turn ends while the person is on the Code page, so the lane is not looked at (item 167b) and its line says when it finished first;
  // a turn that ended before the page changed was looked at, which e2e/lane-mark.spec.ts holds, so the words are optional here. The
  // stand-in agent edits one file (src/checkout.tsx) before it runs the tests, and the line says both, as the canvas's does
  await showDetails(page, id);
  await expect(lane(page, id).getByTestId("lane-line")).toHaveText(/^(Finished at \d\d:\d\d\. )?Edited 1 file and ran 14 tests\.$/);
});

test("is Tests failed after a run that failed, with how many, and which test", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit fail");
  await openCode(page);
  const row = lane(page, id);
  await expect(row.getByTestId("lane-state")).toHaveText("Tests failed");
  await expect(row.getByTestId("lane-state")).toHaveAttribute("data-mark", "err");
  await showDetails(page, id);
  await expect(row.getByTestId("lane-line")).toHaveText(/^(Finished at \d\d:\d\d\. )?1 of 14 tests failed\. Nothing is live\.$/);
  await showDetails(page, id);
  await expect(row.getByTestId("lane-failed")).toHaveText("promptpay > locks the amount into the QR");
});

test("never says Checked for a run it could not read", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit unread");
  await openCode(page);
  await expect(lane(page, id).getByTestId("lane-state")).toHaveText("Not confirmed");
  await showDetails(page, id);
  await expect(lane(page, id).getByTestId("lane-line")).toHaveText(/^(Finished at \d\d:\d\d\. )?Kit ran the tests, but the result could not be read\. Nothing is marked as passed\.$/);
  await expect(page.getByTestId("lanes")).not.toContainText("Checked");
});

test("is Working while the turn runs, names the step and the time, and says nothing is live", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  await send(page, id, "/kit slow");
  const state = lane(page, id).getByTestId("lane-state");
  await expect(state).toHaveAttribute("data-mark", "run");
  await expect(state).toContainText("Running tests");
  await expect(state).toContainText(/\d+s/);
  await showDetails(page, id);
  await expect(lane(page, id).getByTestId("lane-line")).toHaveText("Kit works on a separate branch. Nothing is live.");
  // the run ends, and its output says the tests passed
  await expect(state).toHaveText("Checked: 14 tests passed", { timeout: 10_000 });
});

test("is Needs you while Kit asks, and Answer Kit opens the lane", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit install");
  await openCode(page);
  const row = lane(page, id);
  await expect(row.getByTestId("lane-state")).toHaveText("Needs you");
  await showDetails(page, id);
  await expect(row.getByTestId("lane-line")).toContainText("Kit asks: Allow pnpm add qrcode?");
  await row.getByRole("button", { name: "Answer Kit" }).click();
  await expect(page.getByTestId("card-approval")).toBeVisible();
});

test("is Reverted after the turn is taken back, and the next turn is a lane at work again", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit pass");
  await openCode(page);
  await expect(lane(page, id).getByTestId("lane-state")).toHaveText("Checked: 14 tests passed");
  await page.evaluate((i) => (window as any).__manutSessions.rewind(i), id);
  await expect(lane(page, id).getByTestId("lane-state")).toHaveText("Reverted");
  await showDetails(page, id);
  await expect(lane(page, id).getByTestId("lane-line")).toContainText("The files stay as they are.");
  await send(page, id, "/kit slow");
  await expect(lane(page, id).getByTestId("lane-state")).toContainText("Running tests");
});

test("two lanes work at once, each in a folder of its own on its own branch, both made from the developer's branch", async ({ page }) => {
  const a = await startIn(page, "Thai date format");
  await send(page, a, "/kit slow");
  const b = await startIn(page, "Fix invoice sync with Xero");
  await openCode(page);
  // the second lane is made while the first works, from main: never joined to the first's branch, never stacked on it
  await expect(lane(page, a).getByTestId("lane-branch")).toHaveText("kit/thai-date-format");
  await expect(lane(page, b).getByTestId("lane-branch")).toHaveText("kit/fix-invoice-sync-xero");
  await expect(lane(page, b).getByTestId("lane-branch")).toHaveAttribute("title", `Made from main, in a folder of its own: ${LANES}/fix-invoice-sync-xero. Kit never pushes or merges from here.`);
  await expect(lane(page, a).getByTestId("lane-state")).toContainText("Running tests");
  // each agent works in its own folder, at the same time
  await send(page, b, "/kit pass");
  await expect(lane(page, b).getByTestId("lane-state")).toHaveText("Checked: 14 tests passed");
  await expect(lane(page, a).getByTestId("lane-state")).toHaveText("Checked: 14 tests passed", { timeout: 10_000 });
  expect((await calls(page)).filter((c) => c.op === "chat.start").map((c) => c.cwd)).toEqual([`${LANES}/thai-date-format`, `${LANES}/fix-invoice-sync-xero`]);
  expect(await branchOf(page)).toBe("main");
  // a lane started after the first stopped is made from main too
  const c = await startIn(page, "Rename the client portal page");
  await openCode(page);
  await expect(lane(page, c).getByTestId("lane-branch")).toHaveAttribute("title", `Made from main, in a folder of its own: ${LANES}/rename-client-portal-page. Kit never pushes or merges from here.`);
});

test("a name that is taken gets a number, and a folder that is no repository gets no branch", async ({ page }) => {
  await page.evaluate(() => ((window as any).__manutMockTaken = ["kit/thai-date-format"]));
  const a = await startIn(page, "Thai date format");
  await expect.poll(() => laneRec(page, a)).toMatchObject({ name: "kit/thai-date-format-2", dir: `${LANES}/thai-date-format-2` });
  expect(await branchOf(page)).toBe("main");
  const plain = "/home/you/code/notes";
  const b = await startIn(page, "Tidy the notes", plain);
  await openCode(page);
  // the Code page shows the project of the newest session: the folder that is no repository
  await expect(lane(page, b)).toBeVisible();
  await expect(lane(page, a)).toHaveCount(0);
  await page.getByTestId("kit-project").selectOption(ROOT);
  await expect(lane(page, a).getByTestId("lane-branch")).toHaveText("kit/thai-date-format-2");
  // no branch tag, and its words do not say it works on a separate branch
  await page.getByTestId("kit-project").selectOption(plain);
  await expect(lane(page, b)).toBeVisible();
  await expect(lane(page, b).getByTestId("lane-branch")).toHaveCount(0);
  await send(page, b, "/kit slow");
  await showDetails(page, b);
  await expect(lane(page, b).getByTestId("lane-line")).toHaveText("Kit is working in this folder. Nothing is live.");
});

test("the lane's states are in the owner's language", async ({ page }) => {
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await send(page, id, "/kit fail");
  await page.evaluate(async () => {
    // The app loads a language's dictionary before it switches (item rfb1), so the spec switches the same way.
    const i18n = (await import(/* @vite-ignore */ "/src/i18n/index.ts" as string)) as { switchLang(l: string): Promise<boolean> };
    if (!(await i18n.switchLang("zh"))) throw new Error("zh did not load");
  });
  await openCode(page);
  await expect(lane(page, id).getByTestId("lane-state")).toHaveText("测试未通过");
  await showDetails(page, id);
  await expect(lane(page, id).getByTestId("lane-line")).toHaveText(/^(完成于 \d\d:\d\d。 )?14 个测试中有 1 个未通过。没有任何内容上线。$/);
});

test("closing a lane lets its folder go when nothing in it would be lost, and its branch stays", async ({ page }) => {
  const id = await startIn(page, "Thai date format");
  await close(page, id);
  // a closed lane's folder goes through the clean-up's release since item 73, which never forces and never takes a branch;
  // Remove, which can do both, is only the person's own press
  await expect.poll(async () => (await calls(page)).filter((c) => c.op === "lane.release").map((c) => c.path)).toEqual([`${LANES}/thai-date-format`]);
  expect((await calls(page)).find((c) => c.op === "lane.remove")).toBeUndefined();
  expect(await page.evaluate(() => (window as any).__manutMockTaken)).toContain("kit/thai-date-format");
  await openCode(page);
  await expect(page.getByTestId("kept-lane")).toHaveCount(0);
});

test("a lane's folder with changes is kept when its session closes, listed with its project, and Remove asks first", async ({ page }) => {
  const id = await startIn(page, "Thai date format");
  const dir = `${LANES}/thai-date-format`;
  await page.evaluate((d) => {
    (window as any).__manutLaneChanged = { [d]: 2 };
    (window as any).__manutLaneAhead = { [d]: 1 };
  }, dir);
  await close(page, id);
  await openCode(page);
  // its project stays on the Code page for the kept folder, though no session is left in it
  const kept = page.getByTestId("kept-lane");
  await expect(kept).toHaveCount(1);
  await expect(kept).toContainText("kit/thai-date-format");
  await expect(kept.getByTestId("kept-line")).toHaveText("2 changed files in it are not on the branch.");
  expect((await calls(page)).filter((c) => c.op === "lane.remove")).toEqual([]);

  await kept.getByTestId("kept-remove").click();
  const panel = kept.getByTestId("kept-confirm");
  await expect(panel.getByTestId("kept-lose")).toHaveText("2 changed files in it go with it.");
  await expect(panel.getByTestId("kept-ahead")).toHaveText("The branch stays, with its commits.");
  await panel.getByTestId("kept-branch").check();
  await expect(panel.getByTestId("kept-ahead")).toHaveText("1 commit on it is not on main. It goes with the branch.");
  // a file changed in it before the press: nothing is removed, and the panel shows the number there is now
  await page.evaluate((d) => ((window as any).__manutLaneChanged = { [d]: 3 }), dir);
  await panel.getByTestId("kept-confirm-remove").click();
  await expect(panel.getByTestId("kept-changed")).toHaveText("What is in it changed since. Nothing was removed: look again.");
  await expect(panel.getByTestId("kept-lose")).toHaveText("3 changed files in it go with it.");
  expect((await calls(page)).filter((c) => c.op === "lane.remove")).toEqual([]);
  await panel.getByTestId("kept-confirm-remove").click();
  await expect(page.getByTestId("kept-lane")).toHaveCount(0);
  expect((await calls(page)).filter((c) => c.op === "lane.remove")).toEqual([expect.objectContaining({ path: dir, branch: "kit/thai-date-format", size: 3 })]);
});

test("names each failing and passing pull request check on the lane row and top bar (item 237r)", async ({ page }) => {
  await page.evaluate((root) => {
    const repo = "you/northlight-portal";
    const now = Math.floor(Date.now() / 1000);
    (window as any).__manutTasks = {
      remotes: { [root]: { source: "github", repo } },
      boards: {
        [`github:${repo}`]: [
          {
            number: 12,
            title: "Add a PromptPay QR to the checkout",
            state: "open",
            url: `https://github.com/${repo}/pull/12`,
            labels: [],
            author: "you",
            created: now - 3600,
            updated: now - 600,
            checks: {
              passed: 1,
              failed: 1,
              pending: 0,
              total: 2,
              items: [
                { name: "lint", state: "failed" },
                { name: "Tests", state: "passed" },
              ],
            },
            head: "kit/add-promptpay-qr-checkout",
            same: true,
            from: repo,
            review: "",
            conflict: false,
            base: "main",
          },
        ],
      },
    };
  }, ROOT);
  const id = await startIn(page, "Add a PromptPay QR to the checkout.");
  await openCode(page);
  const row = lane(page, id);
  await showDetails(page, id);
  await expect(row.getByTestId("lane-pr")).toHaveText("Pull request #12 (Open)");
  await showDetails(page, id);
  await expect(row.getByTestId("lane-pr-checks")).toHaveText("lint failed. Tests passed.");
  await showDetails(page, id);
  await expect(row.getByTestId("lane-pr-checks")).toHaveAttribute("data-tone", "fail");
  await showDetails(page, id);
  await expect(row.getByTestId("lane-fix")).toHaveText("Ask Kit to fix it");

  // Opening the lane names the failing check in the top bar beside Merge too.
  await row.locator(".rowl").click();
  await expect(page.getByTestId("lane-step-checks")).toHaveText("lint failed");
  await expect(page.getByTestId("lane-step-checks")).toHaveAttribute("data-tone", "fail");
});
