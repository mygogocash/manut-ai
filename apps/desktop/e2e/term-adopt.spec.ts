// Items 214 and 214b in a real browser: reloading the page adopts running TERMINALS rows and bottom panel shells
// kept locally in the app (with the terminal helper off), redraws their screens without dimmed restored history or a
// fresh start, and stops any kept terminal whose row or panel tab closes before adoption finishes.
import { expect, test, type Page } from "@playwright/test";
import { codeTab, openCode as openCodePage, startDone } from "./start";
/** The Code page on its Terminals tab (item 351), where the terminals' list is since the Developer view became one workspace. */
async function openCode(page: Page): Promise<void> {
  await openCodePage(page);
  await codeTab(page, "terminals");
}
import { mock } from "./term-find-helpers";

const FOLDER = "/home/you/code/web-app";
const BOOT = "00000001";

type SessionCall = { op: string; id?: number | string; terminals?: string[] };
type ShellCall = { op: string; id: number; cwd?: string | null; kept?: true | "local" };
type LocalHeld = { id: string; label: string; folder: string; running: boolean; attached: boolean; local: number | null; screen: string };

const sessionCalls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: SessionCall[] }).__manutSessionCalls ?? []));
const shellCalls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutShellCalls?: ShellCall[] }).__manutShellCalls ?? []));
const localHeld = (page: Page) => page.evaluate(() => ((window as unknown as { __manutMockLocalKeep?: { held: LocalHeld[] } }).__manutMockLocalKeep?.held ?? []));

/** Open the app with the opt-in local-keep mirror persisted in sessionStorage across `page.reload()`. */
async function openWithLocalKeep(page: Page, initialHeld: Record<string, unknown>[] = [], savedRows: Record<string, unknown>[] = [], savedPanel: Record<string, unknown> | null = null) {
  await page.addInitScript(
    ([boot, held, rows, panel]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__manutMockAgents = ["claude", "codex"];
      w.__manutPickFolder = "/home/you/code/web-app";
      const stored = sessionStorage.getItem("__localKeepState");
      w.__manutMockLocalKeep = stored ? JSON.parse(stored) : { boot, held };
      addEventListener("pagehide", () => {
        if (w.__manutMockLocalKeep) sessionStorage.setItem("__localKeepState", JSON.stringify(w.__manutMockLocalKeep));
      });
      if (!sessionStorage.getItem("__localKeepInit")) {
        sessionStorage.setItem("__localKeepInit", "1");
        for (const k of ["manut.sessions.recent", "manut.sessions.open", "manut.termpanel.tabs", "__manutMockHistory", "manut.term"]) localStorage.removeItem(k);
        if ((rows as unknown[]).length) {
          localStorage.setItem(
            "manut.resume",
            JSON.stringify({ v: 1, at: Date.now() - 5_000, bot: "kami", view: "chat", session: null, panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts: {}, sessions: rows }),
          );
        }
        if (panel) localStorage.setItem("manut.termpanel.tabs", JSON.stringify(panel));
      }
    },
    [BOOT, initialHeld, savedRows, savedPanel] as const,
  );
  await page.goto("/");
  await startDone(page);
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("reloading with a running TERMINALS terminal adopts its live screen without starting a new program (item 214)", async ({ page }) => {
  await openWithLocalKeep(page);
  const id = await page.evaluate((f) => (window as unknown as { __manutSessions: { startTerminal(a: string, f: string): string } }).__manutSessions.startTerminal("claude", f), FOLDER);
  await openCode(page);
  await page.getByTestId(`session-${id}`).locator(".ss-open").click();
  await expect(page.getByTestId("terminal")).toBeVisible();
  await expect(page.locator(".xterm-rows").last()).toContainText("(mock)");
  await page.locator("[data-testid=terminal] .xterm-helper-textarea").last().focus();
  await page.keyboard.type("hello-before-reload");
  await page.keyboard.press("Enter");
  await expect(page.locator(".xterm-rows").last()).toContainText("you said: hello-before-reload");
  // Wait for the app-local keep name to be learned and saved in the resume snapshot.
  await expect.poll(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("manut.resume") || "null")))?.sessions?.find((s: { id: string }) => s.id === id)?.daemon).toMatch(/^local-00000001[0-9a-f]{8}$/);
  const keptName = (await localHeld(page))[0]?.id;
  expect(keptName).toMatch(/^local-00000001[0-9a-f]{8}$/);

  await page.reload();
  await startDone(page);
  await openCode(page);
  await expect(page.getByTestId(`session-${id}`)).toHaveAttribute("data-status", "running");
  await page.getByTestId(`session-${id}`).locator(".ss-open").click();
  await expect(page.locator(".xterm-rows").last()).toContainText("you said: hello-before-reload");
  // Adopted directly from the ring: no fresh `start`, and no dimmed restored-history divider.
  const calls = await sessionCalls(page);
  expect(calls.filter((c) => c.op === "reset")[0]?.terminals).toContain(keptName);
  expect(calls.filter((c) => c.op === "daemon.adopt").map((c) => c.id)).toEqual([keptName]);
  expect(calls.filter((c) => c.op === "start")).toEqual([]);
  await expect(page.locator(".xterm-rows").last()).not.toContainText("--- restored");

  // Typing still reaches the adopted program and survives a second reload.
  await page.locator("[data-testid=terminal] .xterm-helper-textarea").last().focus();
  await page.keyboard.type("second-turn-live");
  await page.keyboard.press("Enter");
  await expect(page.locator(".xterm-rows").last()).toContainText("you said: second-turn-live");
  await page.reload();
  await startDone(page);
  await openCode(page);
  await page.getByTestId(`session-${id}`).locator(".ss-open").click();
  await expect(page.locator(".xterm-rows").last()).toContainText("you said: second-turn-live");
  expect((await sessionCalls(page)).filter((c) => c.op === "start")).toEqual([]);
});

test("closing a kept terminal row before its adoption finishes ends the kept terminal on this page (item 214b)", async ({ page }) => {
  const KEPT = `local-${BOOT}00000009`;
  await openWithLocalKeep(
    page,
    [{ id: KEPT, label: "claude", folder: FOLDER, startedAtMs: Date.now() - 5_000, cols: 80, rows: 24, running: true, exitCode: null, attached: false, local: null, screen: "waiting-to-adopt\r\n" }],
    [{ id: "s1", agent: "claude", cwd: FOLDER, startedAt: Date.now() - 5_000, view: "terminal", open: "terminal", running: true, daemon: KEPT }],
  );
  // Close the row immediately on this page: whether adoption had started or not, the kept terminal must end right away.
  await page.evaluate(() => (window as unknown as { __manutSessions: { close(id: string): void } }).__manutSessions.close("s1"));
  await expect.poll(async () => (await localHeld(page)).length).toBe(0);
  const calls = await sessionCalls(page);
  expect(calls.some((c) => c.op === "close")).toBe(true);
});

test("reloading keeps the bottom panel's shell and pre-adoption tab close ends an unopened tab's shell (item 214b)", async ({ page }) => {
  await openWithLocalKeep(page);
  await page.evaluate(async (p) => {
    const m = (await import("/src/terminal/state.ts" as string)) as { setTerminalCwd(p: string | null): void };
    m.setTerminalCwd(p);
  }, FOLDER);
  await page.keyboard.press("Control+Backquote");
  const shown = page.locator('[data-testid="termpanel-terminal"]:not([hidden]) .xterm-rows');
  await expect(shown).toContainText(`login shell in ${FOLDER}`);
  await page.keyboard.type("echo panel-live-214b\r");
  await expect(shown).toContainText("echo panel-live-214b");
  // Add a second panel tab so we can test closing a restored tab before opening the panel.
  await page.getByTestId("termpanel-new").click();
  await expect(page.getByTestId("termpanel-tab")).toHaveCount(2);
  await expect(shown).toContainText(`login shell in ${FOLDER}`);
  await expect.poll(async () => {
    const raw = await page.evaluate(() => localStorage.getItem("manut.termpanel.tabs"));
    const tabs = raw ? (JSON.parse(raw) as { tabs: { daemon?: string }[] }).tabs : [];
    return tabs.filter((t) => typeof t.daemon === "string" && t.daemon.startsWith(`local-${BOOT}`)).length;
  }).toBe(2);
  const savedBefore = await page.evaluate(() => JSON.parse(localStorage.getItem("manut.termpanel.tabs")!) as { tabs: { key: number; daemon: string }[] });
  const [firstTab, secondTab] = savedBefore.tabs;

  // Reload: both panel shells are named to reset and stay alive while the panel is still hidden.
  await page.reload();
  await startDone(page);
  await expect.poll(async () => (await sessionCalls(page)).filter((c) => c.op === "reset").length).toBe(1);
  expect((await sessionCalls(page)).find((c) => c.op === "reset")?.terminals).toEqual(expect.arrayContaining([firstTab.daemon, secondTab.daemon]));
  expect((await localHeld(page)).map((h) => h.id)).toEqual(expect.arrayContaining([firstTab.daemon, secondTab.daemon]));

  // Close the second tab BEFORE opening the panel: its kept shell must stop immediately on this page.
  await page.evaluate(async (key) => {
    const m = (await import("/src/terminal/state.ts" as string)) as { closeTerminalTab(k: number): void };
    m.closeTerminalTab(key);
  }, secondTab.key);
  await expect.poll(async () => (await localHeld(page)).map((h) => h.id)).toEqual([firstTab.daemon]);

  // Now open the panel: tab 1 adopts its live shell with zero new `start` calls and no dimmed restored divider.
  await page.keyboard.press("Control+Backquote");
  await expect(page.getByTestId("termpanel-tab")).toHaveCount(1);
  await expect(shown).toContainText("echo panel-live-214b");
  await expect(shown).not.toContainText("--- restored");
  expect((await shellCalls(page)).filter((c) => c.op === "start")).toEqual([]);
  expect((await sessionCalls(page)).filter((c) => c.op === "daemon.adopt").map((c) => c.id)).toContain(firstTab.daemon);

  // Typing still works in the adopted panel shell.
  await page.locator('[data-testid="termpanel-terminal"] .xterm-helper-textarea').focus();
  await page.keyboard.type("after-panel-adopt\r");
  await expect(shown).toContainText("you said: after-panel-adopt");
});
