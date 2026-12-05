// The empty Code page's next step (item 167g, src/code/NextStep.tsx; Paradev's "What should we build next?"): while the project the
// Code page shows has no lane, the page asks what Kit should build over the lane's own chat box, with the folder, the branch a lane
// starts from, and the agent with its approval level on chips, and suggestions that fill the box and send nothing. Send starts the
// lane by the + menu's own Chat with Kit path, in the agent's Ask mode, with the stand-in agent answering. A new lane's draft lists
// what opens there, each with its key. NEXT_SHOTS=<dir> keeps pictures of the box in light and dark.
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/baanmali-preorder";
const LANES = "/home/you/.manut/lanes/baanmali-preorder";
const SHOTS = process.env.NEXT_SHOTS;

type Call = { op: string; cwd?: string; agent?: string; mode?: string };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));
const sessionsNow = (page: Page) => page.evaluate(() => (window as any).__manutSessions.getState().list.map((r: { id: string; status: string }) => r.status) as string[]);

/** A terminal in the project's folder lists the project on the Code page, with no lane yet; the page then offers New lane, not the
 *  box, which shows only while a project has nothing in it. */
const project = (page: Page) =>
  page.evaluate(async (root) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    s.startTerminal("claude", root);
  }, ROOT);

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
    // pi and OmO are installed here, and still no lane may start on them (item 139)
    (window as any).__manutMockAgents = ["claude", "codex", "pi", "omo"];
  }, ROOT);
  await page.goto("/");
});

/** The project as a folder the person added, with nothing in it yet: the Code page lists it and offers the box. */
const added = (page: Page) => page.addInitScript((root) => localStorage.setItem("manut.term.folders", JSON.stringify({ collapsed: [], order: [], added: [root] })), ROOT);

test("from the empty Code page to a started lane: the chips, a suggestion that sends nothing, then Send by Chat with Kit in Ask mode", async ({ page }) => {
  await added(page);
  await page.reload();
  await openCode(page);
  const box = page.getByTestId("next-step");
  await expect(box).toBeVisible();
  await expect(box.getByRole("heading", { name: "What should Kit build?" })).toBeVisible();
  // the chips: the Code page's project, the branch a lane starts from, the agent with its approval level
  await expect(box.getByTestId("next-folder")).toHaveAttribute("title", ROOT);
  await expect(box.getByTestId("next-folder")).toContainText("baanmali-preorder");
  await expect(box.getByTestId("next-branch")).toHaveText("From main");
  await expect(box.getByTestId("next-agent")).toContainText("Claude Code");
  await expect(box.getByTestId("next-approval")).toHaveText("Ask");
  await expect(box.getByTestId("next-approval")).toHaveAttribute("data-mode", "default");
  // the approval menu offers the Ask mode alone, with Kit's dial for the project under it
  await box.getByTestId("next-approval").click();
  await expect(page.getByTestId("next-approval-opt")).toHaveCount(1);
  await expect(page.getByTestId("next-approval-opt")).toHaveAttribute("data-mode", "default");
  await expect(page.getByTestId("next-level")).toBeVisible();
  if (SHOTS) for (const theme of ["light", "dark"] as const) {
    await page.evaluate((th) => document.documentElement.setAttribute("data-theme", th), theme);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `next-approval-${theme}.png`), animations: "disabled" });
  }
  await page.keyboard.press("Escape");
  // the agent menu is the + menu's Chat with Kit rows: never pi or OmO, which cannot ask before a tool runs
  await box.getByTestId("next-agent").click();
  const agents = page.getByTestId("next-agent-menu");
  await expect(agents.locator('[data-testid^="session-chat-"][role="menuitem"]')).toHaveCount(2);
  await expect(agents.getByTestId("session-chat-pi")).toHaveCount(0);
  await expect(agents.getByTestId("session-chat-omo")).toHaveCount(0);
  await agents.getByTestId("session-chat-codex").click();
  await expect(box.getByTestId("next-agent")).toContainText("Codex");
  await expect(box.getByTestId("next-approval")).toHaveAttribute("data-mode", "ask");
  await box.getByTestId("next-agent").click();
  await page.getByTestId("next-agent-menu").getByTestId("session-chat-claude").click();
  await expect(box.getByTestId("next-agent")).toContainText("Claude Code");

  // a suggestion fills the box, unsent: no session is made and no agent starts
  const before = await sessionsNow(page);
  await box.getByTestId("next-s-bug").click();
  const composer = box.getByTestId("composer");
  await expect(composer).toHaveValue(/^Find a small, low-risk bug in this project and fix it\./);
  await expect(composer).toBeFocused();
  await expect(box.getByTestId("next-suggestions")).toHaveCount(0);
  expect(await sessionsNow(page)).toEqual(before);
  expect((await calls(page)).filter((c) => c.op === "chat.start")).toEqual([]);
  if (SHOTS) for (const theme of ["light", "dark"] as const) {
    await page.evaluate((th) => document.documentElement.setAttribute("data-theme", th), theme);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `next-filled-${theme}.png`), animations: "disabled" });
  }

  // Send: the + menu's own path opens the lane's chat, makes its branch and folder, and starts the agent there in its Ask mode
  await composer.fill("Add a PromptPay QR to the checkout.");
  await composer.press("Enter");
  const dir = `${LANES}/add-promptpay-qr-checkout`;
  await expect(page.getByTestId("lane-pane")).toBeVisible();
  await expect(page.getByTestId("session-branch")).toContainText("kit/add-promptpay-qr-checkout");
  await expect(page.getByTestId("session-chat")).toContainText("Add a PromptPay QR to the checkout.");
  await expect.poll(async () => (await calls(page)).filter((c) => c.op === "chat.start").map((c) => ({ agent: c.agent, cwd: c.cwd, mode: c.mode }))).toEqual([{ agent: "claude", cwd: dir, mode: "default" }]);
  // the Code page lists the lane, and the box is gone: it offers the next step only while there is no lane
  await openCode(page);
  await expect(page.getByTestId("lanes")).toContainText("Add a PromptPay QR to the checkout");
  await expect(page.getByTestId("next-step")).toHaveCount(0);
});

test("with no project yet the box starts where a New session would, and says a folder that is not a repository has no branch", async ({ page }) => {
  await openCode(page);
  const box = page.getByTestId("lanes-empty").getByTestId("next-step");
  await expect(box).toBeVisible();
  await expect(box.getByTestId("next-folder")).toHaveAttribute("title", "/home/you/.manut/scratch");
  await expect(box.getByTestId("next-branch")).toHaveText("No branch");
  await expect(box.getByTestId("next-branch")).toHaveAttribute("title", /not a git repository/);
  // the folder chip picks the project the + menu's chip would, and the branch follows it
  await page.evaluate((root) => ((window as any).__manutPickFolder = root), ROOT);
  await box.getByTestId("next-folder").click();
  await page.getByTestId("next-choose").click();
  await expect(box.getByTestId("next-folder")).toHaveAttribute("title", ROOT);
  await expect(box.getByTestId("next-branch")).toHaveText("From main");
  if (SHOTS) for (const theme of ["light", "dark"] as const) {
    await page.evaluate((th) => document.documentElement.setAttribute("data-theme", th), theme);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `next-empty-${theme}.png`), animations: "disabled" });
  }
});

test("a project with a terminal and no lane keeps New lane and no box; a new lane's draft lists what opens there, each with its key", async ({ page }) => {
  await project(page);
  await openCode(page);
  await expect(page.getByTestId("lanes-band")).toBeVisible();
  await expect(page.getByTestId("next-step")).toHaveCount(0);
  await page.getByTestId("lane-new").click();
  await page.getByTestId("session-menu").getByTestId("session-chat-claude").click();
  await expect(page.getByTestId("session-chat")).toHaveAttribute("data-draft", "true");
  const opens = page.getByTestId("lane-opens");
  await expect(opens.getByRole("button")).toHaveText([/^Open a terminal/, /^Open Details/, /^Open the command palette/, /^Show every shortcut/]);
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const caps = async (action: string) => opens.getByTestId(`lane-open-${action}`).locator("kbd").allTextContents();
  expect(await caps("terminal")).toEqual(mac ? ["⌃", "`"] : ["Ctrl", "`"]);
  expect(await caps("key-sheet")).toEqual(mac ? ["⌘", "/"] : ["Ctrl", "/"]);
  if (SHOTS) for (const theme of ["light", "dark"] as const) {
    await page.evaluate((th) => document.documentElement.setAttribute("data-theme", th), theme);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `lane-draft-${theme}.png`), animations: "disabled" });
  }
  await opens.getByTestId("lane-open-key-sheet").click();
  await expect(page.getByTestId("keysheet")).toBeVisible();
  // nothing started: the draft waits for its first message
  expect((await calls(page)).filter((c) => c.op === "chat.start")).toEqual([]);
});
