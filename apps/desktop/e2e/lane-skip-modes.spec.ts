// Item 355 (the owner, 8 Dec 2026: "for approval should also support bypass and auto mode"): a coding lane's approval menu offers
// Claude Code's Auto and Bypass and Codex's Full access. The two that skip every ask open a card once per lane, whose focus starts
// on Cancel; Cancel and Esc leave the mode as it was; Turn on sets it, the chip takes the warning tone and names it, and the lane's
// header marks it. Another lane asks again, and a new lane starts in Ask. On the stand-in coding agent of src/sessions/host.mock.ts.
import { expect, test, type Page } from "@playwright/test";

const ROOT = "/home/you/code/northlight-portal";
type Call = { op: string; id?: number; mode?: string; resume?: string; input?: { kind: string; mode?: string } };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));
const SHOTS = process.env.MANUT_SHOTS_DIR;
/** A picture for the pull request, when MANUT_SHOTS_DIR names a folder: taken once every animation on the page has finished. */
async function shot(page: Page, name: string) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
  }, ROOT);
  await page.goto("/");
});

/** A lane of `agent` in the project, started through the sessions store as the + menu's Chat with Kit does, then open. */
async function lane(page: Page, agent: "claude" | "codex"): Promise<string> {
  const id = await page.evaluate(
    async ([root, a]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft(a);
      s.setDraft(id, { cwd: root });
      await s.start(id, "/status");
      return id as string;
    },
    [ROOT, agent],
  );
  await open(page, id);
  return id;
}
async function open(page: Page, id: string) {
  await page.evaluate(async (i) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { actions: { openSession(id: string): void } } };
    store.getStore().actions.openSession(i);
  }, id);
  await expect(page.getByTestId("session-status")).toHaveText("Ready");
}

const CASES = [
  { agent: "claude" as const, ask: "Ask", skip: "Bypass", value: "bypassPermissions", opts: [/^Ask/, /^Plan/, /^Accept edits/, /^Auto/, /^Bypass/], askValue: "default" },
  { agent: "codex" as const, ask: "Ask", skip: "Full access", value: "full-access", opts: [/^Read-only/, /^Ask/, /^Auto in folder/, /^Full access/], askValue: "ask" },
];

for (const c of CASES) {
  test(`${c.agent}: ${c.skip} asks once per lane by a card, then marks the chip and the header; a new lane starts in Ask`, async ({ page }) => {
    const first = await lane(page, c.agent);
    const mode = page.getByTestId("session-mode");
    await expect(mode).toHaveText(c.ask);
    await mode.click();
    await expect(page.getByTestId("session-mode-opt")).toHaveText(c.opts);
    if (SHOTS && c.agent === "claude") await shot(page, "355-menu");
    await page.locator(`[data-testid=session-mode-opt][data-mode="${c.value}"]`).click();

    // the card: what runs unasked, that Kit is not asked, that Manut's own approvals still ask; the focus on Cancel
    const card = page.getByTestId("skip-card");
    await expect(card).toBeVisible();
    await expect(card.locator("#skip-card-t")).toHaveText(`Turn on ${c.skip} for this lane?`);
    await expect(card).toContainText("without asking you. Kit is not asked either.");
    await expect(card).toContainText("Manut's own approvals still ask: merging, putting up for review, sending, posting, paying and deleting.");
    await expect(card.getByTestId("skip-card-cancel")).toBeFocused();
    if (SHOTS && c.agent === "claude") await shot(page, "355-card");
    // by keyboard alone: Tab goes round its two buttons, Shift+Tab back, and Esc leaves the mode as it was
    await page.keyboard.press("Tab");
    await expect(card.getByTestId("skip-card-on")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(card.getByTestId("skip-card-cancel")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(card.getByTestId("skip-card-on")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(mode).toHaveText(c.ask);
    await expect(mode).toBeFocused();
    await expect(page.getByTestId("session-skip-mark")).toHaveCount(0);
    // Cancel leaves it too
    await mode.click();
    await page.locator(`[data-testid=session-mode-opt][data-mode="${c.value}"]`).click();
    await card.getByTestId("skip-card-cancel").click();
    await expect(card).toHaveCount(0);
    await expect(mode).toHaveText(c.ask);
    expect((await calls(page)).filter((x) => x.input?.kind === "mode" || (x.op === "chat.start" && x.mode === c.value))).toEqual([]);

    // Turn on, by Enter on the focused button
    await mode.click();
    await page.locator(`[data-testid=session-mode-opt][data-mode="${c.value}"]`).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(card).toHaveCount(0);
    await expect(mode).toHaveText(c.skip);
    await expect(mode).toHaveAttribute("data-skip", "every-ask");
    await expect(mode).toHaveClass(/\bskip\b/);
    await expect(page.getByTestId("session-skip-mark")).toHaveText(c.skip);
    const tone = await mode.evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(tone).not.toBe("rgba(0, 0, 0, 0)");
    if (SHOTS && c.agent === "claude") await shot(page, "355-box");
    const sent = await calls(page);
    if (c.agent === "claude") {
      // Bypass started the lane again on its own conversation, with the mode named at the start, and never as a switch
      const starts = sent.filter((x) => x.op === "chat.start" && x.mode === c.value);
      expect(starts).toHaveLength(1);
      expect(starts[0].resume).toMatch(/^[0-9a-f-]{36}$/);
      expect(sent.filter((x) => x.input?.kind === "mode")).toEqual([]);
    } else {
      expect(sent.filter((x) => x.input?.kind === "mode").map((x) => x.input?.mode)).toEqual([c.value]);
    }

    // leaving it is the ordinary switch; picking it again on the same lane needs no second card
    await mode.click();
    await page.locator(`[data-testid=session-mode-opt][data-mode="${c.askValue}"]`).click();
    await expect(mode).toHaveText(c.ask);
    await expect(page.getByTestId("session-skip-mark")).toHaveCount(0);
    await mode.click();
    await page.locator(`[data-testid=session-mode-opt][data-mode="${c.value}"]`).click();
    await expect(card).toHaveCount(0);
    await expect(mode).toHaveText(c.skip);

    // another lane asks again, and starts in Ask
    const second = await lane(page, c.agent);
    expect(second).not.toBe(first);
    await expect(mode).toHaveText(c.ask);
    await expect(page.getByTestId("session-skip-mark")).toHaveCount(0);
    const started = (await calls(page)).filter((x) => x.op === "chat.start").at(-1)!;
    expect(started.mode === undefined || started.mode === c.askValue).toBe(true);
    await mode.click();
    await page.locator(`[data-testid=session-mode-opt][data-mode="${c.value}"]`).click();
    await expect(card).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(mode).toHaveText(c.ask);
  });
}
