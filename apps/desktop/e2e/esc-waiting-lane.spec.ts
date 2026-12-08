// Esc leaves a turn alone while it waits on the person (item 357, issue #832), in a lane: the stand-in Claude Code agent's `/approve` asks
// to run a command and waits. Esc in the lane's box moves the focus to the ask's first button; the turn and its ask stay as they were, no
// interrupt is sent. The Stop button still sends the agent's own interrupt. The Buddy chat's twin is in usability.spec.ts.
import { expect, test, type Page } from "@playwright/test";

const ROOT = "/home/you/code/northlight-portal";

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
const openSession = (page: Page, id: string) =>
  page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
type Call = { op: string; input?: { kind?: string } };
const interrupts = async (page: Page) => (await page.evaluate(() => (window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? [])).filter((c) => c.input?.kind === "interrupt").length;

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
    (window as any).__manutMockTaken = [];
  }, ROOT);
  await page.goto("/");
});

test("in a lane, Esc leaves a turn that waits on an ask alone, and Stop still ends it", async ({ page }) => {
  const id = await startIn(page, "/approve");
  await openSession(page, id);
  const card = page.getByTestId("card-approval");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("stop")).toBeVisible();
  await page.getByTestId("composer").focus();
  await page.keyboard.press("Escape");
  await expect(card.getByRole("button", { name: "Not now", exact: true })).toBeFocused();
  await expect(card).toBeVisible();
  await expect(page.getByTestId("stop")).toBeVisible();
  expect(await interrupts(page)).toBe(0);
  await page.getByTestId("stop").click();
  await expect.poll(() => interrupts(page)).toBe(1);
});

test("in a lane, Esc still stops a turn that waits on nothing", async ({ page }) => {
  const id = await startIn(page, "/slow");
  await openSession(page, id);
  await expect(page.getByTestId("stop")).toBeVisible();
  await page.getByTestId("composer").focus();
  await page.keyboard.press("Escape");
  await expect.poll(() => interrupts(page)).toBe(1);
});
