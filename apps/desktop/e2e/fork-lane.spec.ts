import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";
const calls = (page: Page) => page.evaluate(() => (window as any).__manutSessionCalls ?? []);
const record = (page: Page, id: string) => page.evaluate(i => (window as any).__manutSessions.getState().list.find((r: any) => r.id === i), id);
const open = (page: Page, id: string) => page.evaluate(async i => {
  const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
  getStore().actions.openSession(i);
}, id);
async function startLane(page: Page, agent: string) {
  return page.evaluate(async ({ root, agent }) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draftChat(agent, root);
    await s.start(id, "/kit pass");
    return id as string;
  }, { root: ROOT, agent });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(root => {
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await page.goto("/");
});

for (const agent of ["claude", "codex"]) {
  test(`${agent}: the header copies the lane in Ask with an empty box and sends nothing`, async ({ page }) => {
    const source = await startLane(page, agent);
    await open(page, source);
    await expect(page.getByTestId("session-fork")).toBeVisible();
    await expect.poll(async () => (await record(page, source)).agentSession).toBeTruthy();
    await expect.poll(async () => (await calls(page)).filter((c: any) => c.op === "chat.input" && c.input.kind === "send").length).toBe(1);
    await page.getByTestId("composer").fill("Keep this unsent in the first lane");
    const before = await record(page, source);
    const inputs = (await calls(page)).filter((c: any) => c.op === "chat.input" && c.input.kind === "send");
    await page.getByTestId("session-fork").click();
    await expect(page.getByTestId("composer")).toHaveValue("");
    await expect(page.getByText(/A copy of the conversation and this lane's current files/)).toBeVisible();
    const copy = await page.evaluate(() => (window as any).__manutSessions.getState().list[0]);
    expect(copy.lane.worktree).not.toBe(before.lane.worktree);
    expect(copy.lane.name).not.toBe(before.lane.name);
    expect(copy.mode).toBe(agent === "claude" ? "default" : "ask");
    const started = (await calls(page)).filter((c: any) => c.op === "chat.start").at(-1);
    expect(started).toMatchObject({ agent, cwd: copy.lane.dir, resume: before.agentSession, fork: true, mode: copy.mode });
    expect((await calls(page)).filter((c: any) => c.op === "chat.input" && c.input.kind === "send")).toEqual(inputs);
    // A running source may finish its test turn meanwhile. Its folder, branch, mode and conversation remain its own.
    expect(await record(page, source)).toMatchObject({ lane: before.lane, agentSession: before.agentSession, mode: before.mode });
    await open(page, source);
    await expect(page.getByTestId("composer")).toHaveValue("Keep this unsent in the first lane");
  });
}

test("the lane row menu offers the same copy, and a lane without an id offers neither action", async ({ page }) => {
  const source = await startLane(page, "claude");
  await expect.poll(async () => (await record(page, source)).agentSession).toBeTruthy();
  await openCode(page);
  await page.getByTestId(`lane-${source}`).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Try another way from here" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Try another way from here" }).click();
  await expect(page.getByTestId("composer")).toHaveValue("");
  expect((await calls(page)).filter((c: any) => c.op === "lane.fork")).toHaveLength(1);

  await page.evaluate(id => {
    const r = (window as any).__manutSessions.getState().list.find((r: any) => r.id === id);
    delete r.agentSession;
  }, source);
  await openCode(page);
  await page.getByTestId(`lane-${source}`).click({ button: "right" });
  await expect(page.getByTestId("lane-fork")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await open(page, source);
  await expect(page.getByTestId("session-fork")).toHaveCount(0);
});

// Item 145: a project's setup commands are asked for every new lane before its agent starts, and a copy is a new lane.
test("the copy asks for the project's setup commands before its agent starts; the row menu is gone while the card waits", async ({ page }) => {
  const source = await startLane(page, "claude");
  await expect.poll(async () => (await record(page, source)).agentSession).toBeTruthy();
  // the project gets its list after the first lane started, so only the copy meets the card
  await page.evaluate(root => {
    (window as any).__manutMockLaneScripts = { [root]: { source: ".manut/lane.json", setup: { commands: ["pnpm install"], hash: "setup-one", refused: null } } };
  }, ROOT);
  const starts = async () => (await calls(page)).filter((c: any) => c.op === "chat.start");
  const before = (await starts()).length;
  await openCode(page);
  await page.getByTestId(`lane-${source}`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Try another way from here" }).click();
  const card = page.locator('[data-testid="lane-script-card"][data-kind="setup"][data-phase="waiting"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("pnpm install");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  expect(await starts()).toHaveLength(before);
  await card.getByTestId("lane-script-no").click();
  await expect.poll(async () => (await starts()).length).toBe(before + 1);
  expect((await starts()).at(-1)).toMatchObject({ agent: "claude", fork: true, mode: "default" });
});
