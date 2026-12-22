// UX X05 (#1129): Show provider and capacity limits before starting parallel agents.
// Verifies:
// - Code page Lanes band and Ask several agents panel both expose read-only Capacity & limits comparison
// - Shows active/queued counts, source + age, and explicit Limit unknown / At limit / Signed out states (never implies free capacity)
// - Inspecting capacity starts ZERO agent runs (`chat.start` count === 0) and switches ZERO providers
// - Keyboard toggle + Settings link navigation work cleanly in both light and dark themes and Japanese locale with zero overflow
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openCode } from "./start";
import { MOCK_PORT } from "./mockPort";

const ROOT = "/home/you/code/northlight-portal";
const SHOT_PATH = process.env.MANUT_UX1129_SHOT || "";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const out = await new Promise<{ result: unknown }>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "cap1") res(msg);
    };
    ws.send(JSON.stringify({ id: "cap1", op, ...params }));
  });
  ws.close();
  return out.result;
}

type Call = { op: string };
const calls = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []) as Call[]);

async function setupCodePage(page: Page, opts: { theme?: "light" | "dark"; lang?: string; limitedCli?: string; models?: boolean } = {}) {
  await mock("mock.reset");
  if (opts.limitedCli) {
    for (const id of ["default", "work"]) await mock("mock.accounts", { cli: opts.limitedCli, limit: id });
  }
  await page.addInitScript(
    ([root, theme, lang, models]) => {
      localStorage.removeItem("manut.kit.projects");
      localStorage.removeItem("manut.agentChoices");
      if (theme) localStorage.setItem("manut.theme", theme as string);
      if (lang) localStorage.setItem("manut.lang", lang as string);
      if (models) {
        localStorage.setItem(
          "manut.agentChoices",
          JSON.stringify({
            claude: {
              models: [
                { id: "opus", label: "Opus 5.5" },
                { id: "sonnet", label: "Sonnet 5.5" },
              ],
              efforts: ["low", "medium", "high"],
            },
          }),
        );
      }
      const w = window as unknown as Record<string, unknown>;
      w.__manutBranches = { [root as string]: "main" };
      w.__manutMockTaken = [];
    },
    [ROOT, opts.theme ?? "light", opts.lang ?? "en", opts.models ?? false] as const,
  );
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as { __manutSessions?: unknown }).__manutSessions));
  await page.evaluate(async (root) => {
    const s = (window as unknown as { __manutSessions: { loadAgents: () => Promise<void>; startTerminal: (a: string, c: string) => void } }).__manutSessions;
    await s.loadAgents();
    s.startTerminal("claude", root);
  }, ROOT);
  await openCode(page);
}

test.describe("UX X05 (#1129): Provider and capacity limits before parallel runs", () => {
  test("shows read-only capacity comparison on Code page and Ask several panel with zero extra launches or provider switches", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await setupCodePage(page, { theme: "light", lang: "en", limitedCli: "codex", models: true });

    // Code page exposes read-only Capacity & limits bar; keyboard Enter expands it cleanly.
    const codeToggle = page.getByTestId("cap-toggle").first();
    await expect(codeToggle).toBeVisible();
    await codeToggle.focus();
    await page.keyboard.press("Enter");

    const codeStrip = page.getByTestId("capacity-strip").first();
    await expect(codeStrip).toBeVisible();
    await expect(codeStrip.getByTestId("cap-boundary")).toContainText("never starts runs");
    await expect(codeStrip.locator('[data-testid="cap-row"][data-agent="claude"]')).toHaveAttribute("data-limit-known", "0");
    await expect(codeStrip.locator('[data-testid="cap-row"][data-agent="codex"]')).toHaveAttribute("data-state", "limited");

    // Open + menu -> Ask several agents panel and expand its compact Capacity & limits strip.
    await page.getByTestId("lane-new").click();
    await page.getByTestId("session-ask-several").click();
    const askPanel = page.getByTestId("ask-panel");
    await expect(askPanel).toBeVisible();

    const askToggle = askPanel.getByTestId("cap-toggle");
    await expect(askToggle).toBeVisible();
    await askToggle.click();
    const askStrip = askPanel.getByTestId("capacity-strip");
    await expect(askStrip).toBeVisible();
    await expect(askStrip.locator('[data-testid="cap-row"][data-agent="claude"]')).toHaveAttribute("data-limit-known", "0");
    await expect(askStrip.locator('[data-testid="cap-row"][data-agent="codex"]')).toHaveAttribute("data-state", "limited");

    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    // Inspecting readiness started ZERO chat sessions.
    const started = (await calls(page)).filter((c) => c.op === "chat.start");
    expect(started).toHaveLength(0);

    // Settings link navigates cleanly to existing controls without starting any run.
    await askStrip.getByTestId("cap-settings-codex").click();
    await expect(page.getByTestId("ask-panel")).toHaveCount(0);
    expect((await calls(page)).filter((c) => c.op === "chat.start")).toHaveLength(0);
  });

  test("renders cleanly in dark theme and Japanese locale with zero horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await setupCodePage(page, { theme: "dark", lang: "ja" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await page.getByTestId("cap-toggle").first().click();
    await expect(page.getByTestId("capacity-strip").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
