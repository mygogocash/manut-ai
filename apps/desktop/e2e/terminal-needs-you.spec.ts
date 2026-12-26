// Item 152 uses only the mock host's lifecycle records. Opening a wait never writes to its PTY.
import { expect, test, type Page } from "@playwright/test";
import { codeTab, needsStill, openCode as openCodePage, startDone } from "./start";
/** The Code page on its Terminals tab (item 351), where the terminals' list is since the Developer view became one workspace. */
async function openCode(page: Page): Promise<void> {
  await openCodePage(page);
  await codeTab(page, "terminals");
}

async function startTerminal(page: Page) {
  await page.addInitScript(() => {
    for (const key of ["manut.resume", "manut.sessions.open", "manut.sessions.recent"]) localStorage.removeItem(key);
    const g = window as unknown as Record<string, unknown>;
    g.__manutMockAgents = ["claude"];
    g.__manutPickFolder = "/home/you/code/web-app";
  });
  await page.goto("/");
  await startDone(page);
  await openCode(page);
  await page.getByTestId("session-new").or(page.getByTestId("session-start")).first().click();
  await page.getByTestId("session-agent-claude").click();
  const term = page.getByTestId("terminal");
  await expect(term).toBeVisible();
  await expect(page.locator(".xterm-rows").last()).toContainText("(mock)");
  const id = (await term.getAttribute("data-session"))!;
  const pty = await page.evaluate(() => {
    const g = window as unknown as { __manutSessionCalls: { op: string; agent?: string; id: number }[] };
    return g.__manutSessionCalls.filter((c) => c.op === "start" && c.agent === "claude").at(-1)!.id;
  });
  return { id, pty };
}

async function observe(page: Page, pty: number, state: "working" | "needs_you" | "done") {
  await page.evaluate(({ pty, state }) => {
    const g = window as unknown as { __manutMockTerminalState?: Record<number, { state: string; at: number }> };
    (g.__manutMockTerminalState ??= {})[pty] = { state, at: Date.now() };
  }, { pty, state });
}

const writes = (page: Page) => page.evaluate(() => {
  const g = window as unknown as { __manutSessionCalls: { op: string }[] };
  return g.__manutSessionCalls.filter((c) => c.op === "write" || c.op === "chat.input").length;
});

test("a terminal's row and open header use the lane's one mark, and Needs you only opens its prompt", async ({ page }) => {
  const { id, pty } = await startTerminal(page);
  await observe(page, pty, "working");
  await expect(page.getByTestId("session-status").locator('.lane-dot[data-status="working"]')).toHaveCount(1);
  await openCode(page);
  const row = page.getByTestId(`session-${id}`);
  await expect(row.locator('.lane-dot[data-status="working"]')).toHaveCount(1);
  await expect(row.getByTestId("term-row-mark")).not.toHaveAttribute("data-live", "true");
  await observe(page, pty, "needs_you");
  await expect(row.locator('.lane-dot[data-status="needs_you"][data-tone="warn"]')).toHaveCount(1);
  await expect(page.getByTestId("menu-needs-count")).toHaveText("1");
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("needs-row")).toHaveCount(1);
  await expect(page.getByTestId("needs-row")).toContainText("Claude Code is waiting for you in its terminal");
  const before = await writes(page);
  await needsStill(page);
  await page.getByTestId("needs-look").click();
  await expect(page.getByTestId("terminal")).toHaveAttribute("data-session", id);
  await expect(page.getByTestId("session-status").locator('.lane-dot[data-status="needs_you"]')).toHaveCount(1);
  expect(await writes(page)).toBe(before);
  // Merely looking does not clear a permission prompt.
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("needs-row")).toHaveCount(1);
  await observe(page, pty, "working");
  await expect(page.getByTestId("needs-row")).toHaveCount(0);
});

test("done while elsewhere is neutral and not looked at until opened; the next turn clears it", async ({ page }) => {
  const { id, pty } = await startTerminal(page);
  await observe(page, pty, "working");
  await expect(page.getByTestId("session-status")).toContainText("Working");
  await openCode(page);
  await observe(page, pty, "done");
  const row = page.getByTestId(`session-${id}`);
  await expect(row.getByTestId("terminal-state-mark")).toHaveAttribute("data-not-looked", "true");
  await expect(row.locator('.lane-dot[data-status="done"][data-tone="plain"]')).toHaveCount(1);
  await expect(row.getByTestId("session-name")).toHaveCSS("font-weight", "600");
  await expect(row.getByTestId("term-meta")).toContainText("Finished at");
  await row.locator(".ss-open").click();
  await expect(page.getByTestId("session-status")).toContainText("Done");
  await openCode(page);
  await expect(row.getByTestId("terminal-state-mark")).not.toHaveAttribute("data-not-looked", "true");
  await observe(page, pty, "working");
  await expect(row.locator('.lane-dot[data-status="working"]')).toHaveCount(1);
});
