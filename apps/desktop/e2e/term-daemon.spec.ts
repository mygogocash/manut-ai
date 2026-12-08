// The terminal helper, the page's side (item 153f; docs/terminal-daemon.md, "What 153f built"). The mock host stands for the shell:
// `window.__manutMockDaemon` is what the helper keeps and `window.__manutMockQuitAsk` is the shell's question at a quit. Rule S9 is
// what these specs hold to: ending a person's work is a press, so Stop everything asks first with a card that names how many, a quit
// with Keep ends nothing, and a page load, a program the helper no longer has and a number that changed end nothing either.
import { expect, test, type Page } from "@playwright/test";
import { codeTab, openCode as openCodePage, openSettings, startDone } from "./start";
/** The Code page on its Terminals tab (item 351), where the terminals' list is since the Developer view became one workspace. */
async function openCode(page: Page): Promise<void> {
  await openCodePage(page);
  await codeTab(page, "terminals");
}

const FOLDER = "/home/you/code/web-app";
const A = "s1-0123456789abcdef";
const B = "s2-0123456789abcdef";
const C = "s3-0123456789abcdef";
const HOUR = 3_600_000;

type Call = { op: string; id?: number | string; agent?: string; expected?: number; answer?: string; always?: boolean; on?: boolean; quit?: string };
const calls = (page: Page, prefix: string) => page.evaluate((p) => (((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []) as Call[]).filter((c) => c.op.startsWith(p)), prefix);

const kept = (id: string, over: Record<string, unknown> = {}) => ({ id, label: "claude", folder: FOLDER, startedAtMs: Date.now() - 3 * HOUR, cols: 100, rows: 30, running: true, exitCode: null, attached: false, local: null, screen: "", ...over });

/** The page starts with the mock helper `daemon` (none: the shell says nothing of one) and, when `rows` are given, a resume snapshot
 *  saved `ago` ms before with those terminal rows. Only on the first load, so a reload keeps what the page has made. */
async function open(page: Page, daemon: Record<string, unknown> | null, rows: Record<string, unknown>[] = [], ago = 2 * HOUR + 10 * 60_000) {
  await page.addInitScript(
    ([d, sessions, at]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__manutMockAgents = ["claude", "codex"];
      // what the helper keeps outlives a page load, as the real one does: kept in this tab's storage as the page goes away
      if (d) w.__manutMockDaemon = JSON.parse(sessionStorage.getItem("__daemonState") ?? JSON.stringify(d));
      addEventListener("pagehide", () => {
        if (w.__manutMockDaemon) sessionStorage.setItem("__daemonState", JSON.stringify(w.__manutMockDaemon));
      });
      if (!sessionStorage.getItem("__daemon")) {
        sessionStorage.setItem("__daemon", "1");
        for (const k of ["manut.sessions.recent", "manut.sessions.open", "manut.termpanel.tabs", "__manutMockHistory", "manut.term"]) localStorage.removeItem(k);
        if ((sessions as unknown[]).length) localStorage.setItem("manut.resume", JSON.stringify({ v: 1, at: Date.now() - (at as number), bot: "kami", view: "chat", session: null, panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts: {}, sessions }));
      }
    },
    [daemon, rows, ago] as const,
  );
  await page.goto("/");
  await startDone(page);
}

const row = (id: string, daemon?: string, over: Record<string, unknown> = {}) => ({ id, agent: "claude", cwd: FOLDER, startedAt: Date.now() - 3 * HOUR, view: "terminal", open: "terminal", running: true, ...(daemon ? { daemon } : {}), ...over });

test.describe("Settings, Terminal", () => {
  test("says nothing of the helper where the shell has none, so the page is as it always was", async ({ page }) => {
    await open(page, null);
    await openSettings(page, "terminal");
    await expect(page.getByTestId("term-settings")).toBeVisible();
    await expect(page.getByTestId("daemon-settings")).toHaveCount(0);
  });

  test("the switch, the quit answer and the helper's state: turning it off ends nothing", async ({ page }) => {
    await open(page, { on: false, held: [kept(A)] });
    await openSettings(page, "terminal");
    await expect(page.getByTestId("daemon-settings")).toHaveText("Terminals that keep running");
    await expect(page.getByTestId("daemon-state")).toContainText("Off. Terminals end when Manut AI quits.");
    // with it off there is no quit answer to choose and no Stop everything
    await expect(page.getByTestId("daemon-quit-row")).toHaveCount(0);
    await expect(page.getByTestId("daemon-stop-everything")).toHaveCount(0);
    await page.getByTestId("daemon-switch").getByRole("radio", { name: "On" }).click();
    await expect(page.getByTestId("daemon-state")).toContainText("Running");
    await expect(page.getByTestId("daemon-state")).toContainText("Version 0.1.1");
    await expect(page.getByTestId("daemon-state")).toContainText("Keeping 1 program");
    await expect(page.getByTestId("daemon-switch-row")).toContainText("Turning this off ends nothing.");
    expect(await calls(page, "daemon.set")).toEqual([expect.objectContaining({ on: true })]);
    // the quit answer is Ask until it is chosen
    await expect(page.getByTestId("daemon-quit-pick").getByRole("radio", { name: "Ask me" })).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("daemon-quit-pick").getByRole("radio", { name: "Keep them running" }).click();
    await expect(page.getByTestId("daemon-quit-pick").getByRole("radio", { name: "Keep them running" })).toHaveAttribute("aria-checked", "true");
    // turned off again: what it kept runs on, untouched
    await page.getByTestId("daemon-switch").getByRole("radio", { name: "Off" }).click();
    await expect(page.getByTestId("daemon-state")).toContainText("Off.");
    expect(await calls(page, "daemon.stopAll")).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __manutMockDaemon: { held: { running: boolean }[] } }).__manutMockDaemon.held.map((h) => h.running))).toEqual([true]);
  });

  test("Stop everything asks first with a card that names how many, and a number that changed stops nothing (S9)", async ({ page }) => {
    await open(page, { on: true, held: [kept(A), kept(B, { label: "shell" })] });
    await openSettings(page, "terminal");
    await expect(page.getByTestId("daemon-state")).toContainText("Keeping 2 programs");
    // the press opens the card and stops nothing
    await page.getByTestId("daemon-stop-everything").click();
    const card = page.getByTestId("daemon-stop-card");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("daemon-stop-count")).toHaveText("2 programs are running in the helper. Stopping them ends the work in them.");
    expect(await calls(page, "daemon.stopAll")).toEqual([]);
    // the safe button has the focus, and Cancel and Escape both leave everything running
    await expect(page.getByTestId("daemon-stop-cancel")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await page.getByTestId("daemon-stop-everything").click();
    await page.getByTestId("daemon-stop-cancel").click();
    await expect(card).toHaveCount(0);
    expect(await calls(page, "daemon.stopAll")).toEqual([]);
    // a third program starts while the person is deciding: the card named 2, so nothing is stopped, and the page says 3 run now
    await page.getByTestId("daemon-stop-everything").click();
    await expect(card).toBeVisible();
    await page.evaluate((id) => (window as unknown as { __manutMockDaemon: { held: unknown[] } }).__manutMockDaemon.held.push({ id, label: "codex", folder: "/w", startedAtMs: Date.now(), cols: 80, rows: 24, running: true, exitCode: null, attached: false, local: null }), C);
    await page.getByTestId("daemon-stop-confirm").click();
    await expect(page.getByTestId("daemon-stop-said")).toHaveText("The number changed while you were deciding: 3 run now. Nothing was stopped.");
    expect(await calls(page, "daemon.stopAll")).toEqual([expect.objectContaining({ expected: 2 })]);
    expect(await page.evaluate(() => (window as unknown as { __manutMockDaemon: { held: unknown[] } }).__manutMockDaemon.held.length)).toBe(3);
    // asked again, the card names 3, and its Stop is the only thing that stops them
    await page.getByTestId("daemon-stop-everything").click();
    await expect(page.getByTestId("daemon-stop-count")).toContainText("3 programs");
    await page.getByTestId("daemon-stop-confirm").click();
    await expect(page.getByTestId("daemon-stop-said")).toHaveText("Stopped.");
    expect((await calls(page, "daemon.stopAll")).map((c) => c.expected)).toEqual([2, 3]);
    await expect(page.getByTestId("daemon-state")).toContainText("Keeping nothing");
  });

  test("with nothing kept, Stop everything says so and opens no card", async ({ page }) => {
    await open(page, { on: true, held: [] });
    await openSettings(page, "terminal");
    await page.getByTestId("daemon-stop-everything").click();
    await expect(page.getByTestId("daemon-stop-said")).toHaveText("Nothing is running in the helper.");
    await expect(page.getByTestId("daemon-stop-card")).toHaveCount(0);
    expect(await calls(page, "daemon.stopAll")).toEqual([]);
  });
});

test.describe("the quit card", () => {
  const ask = (page: Page, counts = { terminals: 2, agents: 1 }) => page.evaluate((c) => (window as unknown as { __manutMockQuitAsk: (a: unknown) => void }).__manutMockQuitAsk(c), counts);

  test("names what still runs and says that asks still wait; Keep ends nothing and is the answer the focus starts on", async ({ page }) => {
    await open(page, { on: true, held: [kept(A)] });
    await ask(page);
    const card = page.getByTestId("daemon-quit");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("daemon-quit-what")).toHaveText("Still running: 2 terminals and 1 agent. Keep them running after you quit, or stop them?");
    await expect(page.getByTestId("daemon-quit-note")).toHaveText("Asks still wait for you: nothing is allowed while Manut AI is closed.");
    await expect(page.getByTestId("daemon-quit-keep")).toBeFocused();
    await page.getByTestId("daemon-quit-keep").click();
    await expect(card).toHaveCount(0);
    expect(await calls(page, "daemon.quit")).toEqual([expect.objectContaining({ answer: "keep", always: false })]);
    expect(await calls(page, "daemon.stopAll")).toEqual([]);
  });

  test("Stop and quit is its own press, Cancel and Escape stay, and Do this every time is saved with the answer", async ({ page }) => {
    await open(page, { on: true, held: [kept(A)] });
    await ask(page, { terminals: 1, agents: 0 });
    await expect(page.getByTestId("daemon-quit-what")).toContainText("Still running: 1 terminal.");
    await page.getByTestId("daemon-quit-cancel").click();
    await ask(page);
    await expect(page.getByTestId("daemon-quit")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("daemon-quit")).toHaveCount(0);
    expect((await calls(page, "daemon.quit")).map((c) => c.answer)).toEqual(["cancel", "cancel"]);
    await ask(page);
    await expect(page.getByTestId("daemon-quit")).toBeVisible();
    await page.getByTestId("daemon-quit-always").check();
    await page.getByTestId("daemon-quit-stop").click();
    await expect(page.getByTestId("daemon-quit")).toHaveCount(0);
    expect((await calls(page, "daemon.quit")).pop()).toMatchObject({ answer: "stop", always: true });
  });

  test("a quit the shell does not ask about draws no card", async ({ page }) => {
    await open(page, null);
    await expect(page.getByTestId("daemon-quit")).toHaveCount(0);
  });
});

test.describe("a terminal the helper kept", () => {
  test("comes back with its screen, says how long it ran while the app was closed, and nothing is started", async ({ page }) => {
    await open(page, { on: true, held: [kept(A, { screen: "kept screen text\r\n" })] }, [row("s1", A)]);
    await openCode(page);
    await expect(page.getByTestId("session-s1")).toBeVisible();
    await expect(page.getByTestId("session-s1")).toHaveAttribute("data-status", "running");
    await expect(page.getByTestId("session-s1").getByTestId("term-kept")).toHaveText("Kept running while Manut AI was closed (2 h 10 min)");
    await page.getByTestId("session-s1").locator(".ss-open").click();
    await expect(page.getByTestId("terminal")).toBeVisible();
    await expect(page.locator(".xterm-rows").last()).toContainText("kept screen text");
    // no program was started for it, and it asked for the kept one once
    expect((await calls(page, "start"))).toEqual([]);
    expect(await calls(page, "daemon.adopt")).toEqual([expect.objectContaining({ id: A })]);
    await expect(page.getByTestId("session-paused")).toHaveCount(0);
    // typing reaches it, and the first key ends the line that said how long it ran without the person
    await page.locator("[data-testid=terminal] .xterm-helper-textarea").last().focus();
    await page.keyboard.type("hello");
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText("you said");
    await expect(page.getByTestId("session-s1").getByTestId("term-kept")).toHaveCount(0);
    // it is saved with the helper's name for it, so the next load takes it up again
    await expect.poll(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("manut.resume") || "null")))?.sessions?.find((s: { id: string }) => s.id === "s1")?.daemon).toBe(A);
  });

  test("a program that ended while the app was closed stays on its row, ended, with its last screen", async ({ page }) => {
    await open(page, { on: true, held: [kept(A, { running: false, exitCode: 3, screen: "last words\r\n" })] }, [row("s1", A)]);
    await openCode(page);
    await expect(page.getByTestId("session-s1")).toHaveAttribute("data-status", "exited");
    await expect(page.getByTestId("session-s1").getByTestId("term-kept")).toHaveText("Ended while Manut AI was closed (exit 3)");
    await page.getByTestId("session-s1").locator(".ss-open").click();
    await expect(page.locator(".xterm-rows").last()).toContainText("last words");
    await expect(page.locator(".xterm-rows").last()).toContainText("ended while Manut AI was closed (exit 3)");
    // it is still there: nothing closed the row or the program
    await openCode(page);
    await expect(page.getByTestId("session-s1")).toBeVisible();
    expect(await calls(page, "start")).toEqual([]);
  });

  test("a program the helper no longer has falls back to Resume, and nothing is started for it (S9)", async ({ page }) => {
    await open(page, { on: true, held: [] }, [row("s1", A)]);
    await openCode(page);
    await expect(page.getByTestId("session-s1")).toHaveAttribute("data-status", "exited");
    await page.getByTestId("session-s1").locator(".ss-open").click();
    await expect(page.getByTestId("session-paused")).toBeVisible();
    expect(await calls(page, "start")).toEqual([]);
    expect(await calls(page, "daemon.adopt")).toEqual([expect.objectContaining({ id: A })]);
    await expect(page.getByTestId("session-s1").getByTestId("term-kept")).toHaveCount(0);
  });

  test("a row saved without the helper's name is put back exactly as it always was", async ({ page }) => {
    await open(page, { on: true, held: [kept(A)] }, [row("s1")]);
    await openCode(page);
    await expect(page.getByTestId("session-s1")).toHaveAttribute("data-status", "exited");
    await page.getByTestId("session-s1").locator(".ss-open").click();
    await expect(page.getByTestId("session-paused")).toBeVisible();
    expect(await calls(page, "daemon.adopt")).toEqual([]);
  });

  test("a terminal the page starts is the helper's, and a reload takes the same program up again", async ({ page }) => {
    await open(page, { on: true, held: [] });
    const id = await page.evaluate((f) => (window as unknown as { __manutSessions: { startTerminal(a: string, f: string): string } }).__manutSessions.startTerminal("claude", f), FOLDER);
    await openCode(page);
    await page.getByTestId(`session-${id}`).locator(".ss-open").click();
    await expect(page.locator(".xterm-rows").last()).toContainText("(mock)");
    // learned, and saved with the row
    await expect.poll(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("manut.resume") || "null")))?.sessions?.find((s: { id: string }) => s.id === id)?.daemon).toMatch(/^s\d+-[0-9a-f]{16}$/);
    await page.reload();
    await startDone(page);
    await openCode(page);
    await expect(page.getByTestId(`session-${id}`)).toHaveAttribute("data-status", "running");
    expect((await calls(page, "start")).length).toBeLessThanOrEqual(1);
    expect(await calls(page, "daemon.adopt")).toHaveLength(1);
  });
});

test.describe("What keeps running", () => {
  test("offers a kept terminal the page has no row for, with Open and Stop, and never one it has a row for", async ({ page }) => {
    await open(page, { on: true, held: [kept(A, { screen: "from the helper\r\n" }), kept(B, { label: "shell", folder: FOLDER })] }, [row("s1", A)]);
    await openCodePage(page);
    // what keeps running is under Kit's panel, on the Lanes tab
    await codeTab(page, "lanes");
    const list = page.getByTestId("kept-terminals");
    await expect(list).toBeVisible();
    // s1 has a row; only the shell the page has no row for is listed
    await expect(page.getByTestId("kept-row")).toHaveCount(1);
    await expect(page.getByTestId("kept-name")).toHaveText("Shell");
    // Stop is a press on that one program
    await page.getByTestId("kept-stop").click();
    await expect.poll(async () => (await calls(page, "daemon.adopt")).length).toBeGreaterThan(1);
    await expect(list).toHaveCount(0);
    expect((await calls(page, "close")).length).toBe(1);
    expect(await calls(page, "daemon.stopAll")).toEqual([]);
  });

  test("Open takes it up as a terminal with its screen as it stands", async ({ page }) => {
    await open(page, { on: true, held: [kept(A, { label: "shell", screen: "still here\r\n" })] }, [row("s1")]);
    await openCodePage(page);
    // what keeps running is under Kit's panel, on the Lanes tab
    await codeTab(page, "lanes");
    await expect(page.getByTestId("kept-row")).toHaveCount(1);
    await page.getByTestId("kept-open").click();
    await expect(page.getByTestId("terminal")).toBeVisible();
    // the screen as it stands: only the adoption's replay draws it, and the adoption runs as the new row's terminal starts, a moment
    // after it shows, so the stand-in's log is read once it is drawn (CI's run of train 18 read it before, once)
    await expect(page.locator(".xterm-rows").last()).toContainText("still here");
    expect(await calls(page, "daemon.adopt")).toEqual([expect.objectContaining({ id: A })]);
    await expect(page.getByTestId("kept-terminals")).toHaveCount(0);
  });
});
