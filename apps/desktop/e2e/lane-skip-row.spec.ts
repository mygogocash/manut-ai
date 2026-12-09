// Item 355b: a lane's row in the Code page's list marks a mode that skips every ask (Claude Code's Bypass, Codex's Full access) with the
// words and the look of the open lane's header mark, while it is on, and with none for any other mode. The mark is information only: the
// row's own controls are the same with and without it. The mode is changed through the sessions store's own confirmed path (the card's
// Turn on is walked in lane-skip-modes.spec.ts), while the list is on screen, to see the row follow it. On the stand-in agents of
// src/sessions/host.mock.ts.
import { expect, test, type Page } from "@playwright/test";
import { openCode } from "./start";

const ROOT = "/home/you/code/northlight-portal";

test.beforeEach(async ({ page }) => {
  await page.addInitScript((root) => {
    localStorage.removeItem("manut.kit.projects");
    (window as any).__manutBranches = { [root]: "main" };
  }, ROOT);
  await page.goto("/");
});

async function startLane(page: Page, agent: "claude" | "codex", first: string): Promise<string> {
  return page.evaluate(
    async ([root, a, text]) => {
      const s = (window as any).__manutSessions;
      await s.loadAgents();
      const id = s.draft(a);
      s.setDraft(id, { cwd: root });
      await s.start(id, text);
      return id as string;
    },
    [ROOT, agent, first],
  );
}
/** Claude Code's Bypass restarts the lane on its conversation, so it waits for one and for the turn to end (`enterBypass`). */
const settled = (page: Page, id: string) =>
  expect
    .poll(() => page.evaluate((i) => { const s = (window as any).__manutSessions.getState(); const r = s.list.find((x: { id: string }) => x.id === i); return !!r?.agentSession && r.status === "running"; }, id))
    .toBe(true);
const setMode = (page: Page, id: string, mode: string, confirmed: boolean) =>
  page.evaluate(([i, m, c]) => ((window as any).__manutSessions[c === "yes" ? "confirmSkip" : "setMode"] as (i: string, m: string) => Promise<void>)(i, m), [id, mode, confirmed ? "yes" : "no"] as const);

const CASES = [
  { agent: "claude" as const, skip: "Bypass", value: "bypassPermissions", other: "default", otherWords: "Ask" },
  { agent: "codex" as const, skip: "Full access", value: "full-access", other: "ask", otherWords: "Ask" },
];

for (const c of CASES) {
  test(`${c.agent}: the lane's row marks ${c.skip} while it is on, follows the mode, and shows nothing otherwise`, async ({ page }) => {
    const id = await startLane(page, c.agent, "/status");
    const other = await startLane(page, c.agent, "/status");
    await settled(page, id);
    await openCode(page);
    const row = page.getByTestId(`lane-${id}`);
    const mark = row.getByTestId("lane-skip-mark");
    await expect(row).toBeVisible();
    // Bypass restarts a Claude Code lane, which it does only between turns
    await expect(row).not.toHaveAttribute("data-status", "working", { timeout: 20_000 });
    // in Ask, and in the modes that ask or only narrow, there is no mark
    await expect(mark).toHaveCount(0);
    const menuBefore = await row.getByTestId("row-more").getAttribute("aria-label");

    // turned on while the list shows: the row names it with the chip's own words, in the warning ink, with the chip's own tooltip
    await setMode(page, id, c.value, true);
    await expect(mark).toHaveText(c.skip);
    await expect(mark).toHaveAttribute("data-mode", c.value);
    await expect(mark).toHaveAttribute("title", /./);
    // the warning ink the header's mark has, not the row's own text colour
    const ink = await mark.evaluate((el) => getComputedStyle(el).color);
    const need = await page.evaluate(() => { const p = document.createElement("i"); p.style.color = "var(--needs)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
    expect(ink).toBe(need);
    // another lane of the same agent in Ask has none, and the row's own controls are as they were
    await expect(page.getByTestId(`lane-${other}`).getByTestId("lane-skip-mark")).toHaveCount(0);
    expect(await row.getByTestId("row-more").getAttribute("aria-label")).toBe(menuBefore);
    await expect(row.getByTestId("lane-open")).toBeVisible();
    // a click on the mark opens the lane as the rest of the row does: it adds no control and no way round an ask
    await expect(row.getByTestId("lane-open").getByTestId("lane-skip-mark")).toHaveCount(1);

    // turned off again: the mark goes
    await setMode(page, id, c.other, false);
    await expect(mark).toHaveCount(0);
    // and on again, which needs no second card on the same lane
    await setMode(page, id, c.value, true);
    await expect(mark).toHaveText(c.skip);
  });
}

test("a bypass mode asked for through the plain setMode without its card is refused, and the row stays unmarked", async ({ page }) => {
  const id = await startLane(page, "codex", "/status");
  await openCode(page);
  await setMode(page, id, "full-access", false);
  await expect(page.getByTestId(`lane-${id}`)).toBeVisible();
  await expect(page.getByTestId(`lane-${id}`).getByTestId("lane-skip-mark")).toHaveCount(0);
});
