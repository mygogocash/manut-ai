// Item 145: the browser shell is a stand-in. Every script start and preview start is recorded; no project command or
// coding agent runs. The lead's CI runs this spec after committing the helper's work.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/baanmali-preorder";
const FAKE_KEY = "sk-FAKE0000000000000000TEST";
const starts = (page: Page) => page.evaluate(() => ((window as any).__manutScriptCalls ?? []).filter((c: any) => c.op === "start"));
const commands = ["printf first", `API_KEY=${FAKE_KEY} pnpm install`, 'cp "$MANUT_ROOT_PATH/.env" .env'];

async function newLane(page: Page) {
  return page.evaluate(async (root) => {
    const s = (window as any).__manutSessions;
    await s.loadAgents();
    const id = s.draft("claude"); s.setDraft(id, { cwd: root });
    // Setup waits for the card. Return the row now so the spec can answer it.
    void s.start(id, "Build a sample checkout.");
    return id as string;
  }, ROOT);
}
const card = (page: Page, kind = "setup") => page.locator(`[data-testid="lane-script-card"][data-kind="${kind}"][data-phase="waiting"]`);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ root, commands }) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
    (window as any).__manutMockLaneScripts = { [root]: { source: ".manut/lane.json", setup: { commands, hash: "setup-one", refused: null } } };
  }, { root: ROOT, commands });
  await page.goto("/"); await openCode(page);
});

test("whole masked commands appear before any start; Not now runs nothing", async ({ page }) => {
  await newLane(page);
  const c = card(page); await expect(c).toBeVisible();
  await expect(c.getByTestId("lane-script-command")).toHaveCount(3);
  await expect(c).toContainText('cp "$MANUT_ROOT_PATH/.env" .env');
  await expect(c).toContainText("pnpm install"); await expect(c).not.toContainText(FAKE_KEY);
  expect(await starts(page)).toEqual([]);
  await c.getByTestId("lane-script-no").click();
  await expect(c).toHaveCount(0); expect(await starts(page)).toEqual([]);
});

test("Allow keeps the exact list for the project; a changed list asks again", async ({ page }) => {
  await newLane(page); await card(page).getByTestId("lane-script-allow").click();
  await expect.poll(async () => (await starts(page)).length).toBe(1);
  await newLane(page); await expect.poll(async () => (await starts(page)).length).toBe(2);
  await page.evaluate((root) => {
    (window as any).__manutMockLaneScripts[root].setup = { commands: ["printf changed"], hash: "setup-two", refused: null };
  }, ROOT);
  await newLane(page); await expect(card(page)).toContainText("printf changed");
  expect(await starts(page)).toHaveLength(2);
  await card(page).getByTestId("lane-script-no").click(); expect(await starts(page)).toHaveLength(2);
});

test("teardown Skip removes the folder without a script start", async ({ page }) => {
  await page.evaluate((root) => {
    (window as any).__manutMockLaneScripts[root] = { source: ".paradev/config.json", teardown: { commands: ["printf cleanup"], hash: "tear-one", refused: null } };
  }, ROOT);
  await newLane(page);
  await expect.poll(() => page.evaluate(() => (window as any).__manutLanes?.length ?? 0)).toBe(1);
  const worktree = await page.evaluate(async () => {
    const wt = (window as any).__manutLanes[0].worktree;
    const { getHost } = await import(/* @vite-ignore */ "/src/sessions/host.ts" as string);
    void getHost().laneRemove(wt, { changed: 0, branch: false, ahead: null });
    return wt as string;
  });
  await expect(card(page, "teardown")).toContainText("printf cleanup"); expect(await starts(page)).toEqual([]);
  await card(page, "teardown").getByTestId("lane-script-no").click();
  await expect.poll(() => page.evaluate((wt) => (window as any).__manutLanes.some((l: any) => l.worktree === wt), worktree)).toBe(false);
  expect(await starts(page)).toEqual([]);
});

test("Run is shown whole in Preview and Start still needs its exact-list Allow", async ({ page }) => {
  await page.evaluate((root) => {
    (window as any).__manutMockLaneScripts[root] = { source: ".superset/config.json", run: { commands: ["pnpm prepare", "pnpm dev"], hash: "run-one", refused: null } };
  }, ROOT);
  const id = await newLane(page);
  await page.evaluate(async (id) => {
    const { getStore } = await import(/* @vite-ignore */ "/src/state/store.ts" as string);
    getStore().actions.openSession(id);
  }, id);
  await page.getByTestId("lane-chip-preview").click();
  await expect(page.getByTestId("lane-preview-command")).toContainText("pnpm prepare");
  await expect(page.getByTestId("lane-preview-command")).toContainText("pnpm dev");
  await page.getByTestId("lane-preview-start").click(); await expect(card(page, "run")).toBeVisible();
  expect(await page.evaluate(() => ((window as any).__manutPreviewCalls ?? []).filter((c: any) => c.op === "start"))).toEqual([]);
  await card(page, "run").getByTestId("lane-script-no").click();
  await page.getByTestId("lane-preview-start").click(); await card(page, "run").getByTestId("lane-script-allow").click();
  await expect.poll(() => page.evaluate(() => ((window as any).__manutPreviewCalls ?? []).filter((c: any) => c.op === "start").length)).toBe(1);
});

test("an agent refusal explains why and offers no Allow", async ({ page }) => {
  await page.evaluate((root) => {
    (window as any).__manutMockLaneScripts[root].setup = { commands: ["pi"], hash: "pi", refused: "pi" };
  }, ROOT);
  await newLane(page); await expect(card(page)).toContainText("pi would start without its asks");
  await expect(card(page).getByTestId("lane-script-allow")).toHaveCount(0);
  expect(await starts(page)).toEqual([]);
});
