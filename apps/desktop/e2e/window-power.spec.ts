// Settings › General › System (tray + keep awake, src/lib/power.ts):
// 1. both rows render with their defaults (keep running in the tray; keep awake on), each choice survives a reload,
//    and the window choice reaches the shell (`window_prefs`, recorded by the mock as `__manutWindowPrefs`);
// 2. a TERMINALS agent printing sends one `power.busy(true)` to the shell, and its going quiet one `power.busy(false)`,
//    never one call per output; turning the setting off while busy lets go at once (`now: true`) and sends no more;
// 3. the first time the close hides the window, one notification says manut still runs; the next hide says nothing.
// Shots (dark and light) when MANUT_SHOTS=<dir>: kwin-settings-system-dark.png, kwin-settings-system-light.png.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { codeTab, openCode as openCodePage, startDone, settingsFromMenu } from "./start";
/** The Code page on its Terminals tab (item 351), where the terminals' list is since the Developer view became one workspace. */
async function openCode(page: Page): Promise<void> {
  await openCodePage(page);
  await codeTab(page, "terminals");
}
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = process.env.MANUT_SHOTS || "";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  await new Promise<void>((res) => {
    ws.onmessage = () => res();
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

async function open(page: Page, theme: "dark" | "light" = "dark") {
  await page.addInitScript((th) => {
    if (!sessionStorage.getItem("__kept")) {
      for (const k of ["manut.sessions.recent", "manut.sessions.open", "manut.resume", "manut.term.folders", "manut.term", "manut.window.close", "manut.awake", "manut.window.hiddenNoted"]) localStorage.removeItem(k);
      sessionStorage.setItem("__kept", "1");
    }
    localStorage.setItem("manut.theme", th);
    const w = window as unknown as Record<string, unknown>;
    w.__manutPickFolder = "/home/you/code/web-app";
    w.__manutMockAgents = ["claude", "codex", "omh"];
    w.__manutPowerTiming = { poll: 100, work: 1200, quiet: 1000 };
    const notes: { title: string; body?: string }[] = [];
    w.__notes = notes;
    class FakeNotification {
      static permission = "granted";
      static requestPermission = async () => "granted";
      onclick: (() => void) | null = null;
      constructor(title: string, opts?: { body?: string }) {
        notes.push({ title, body: opts?.body });
      }
      close() {}
    }
    w.Notification = FakeNotification;
  }, theme);
  await page.goto("/");
  // no snapshot on a first load: the app starts on Home (a reload comes back to what it saved)
  await startDone(page);
}

async function openGeneral(page: Page) {
  await settingsFromMenu(page);
  await expect(page.getByTestId("settings-nav-general")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("set-system")).toBeVisible();
}

/** The mock seeds kami mid-turn: set every bot's turn by hand. */
const botTurn = (running: boolean) =>
  mock("mock.emit", { events: ["kami", "friren", "default", "omh-tui"].map((bot) => ({ event: "bot.status", bot, status: "online", running })) });

const powerCalls = (page: Page) =>
  page.evaluate(() => (((window as any).__manutSessionCalls ?? []) as { op: string; busy?: boolean; now?: boolean }[]).filter((c) => c.op === "power.busy").map((c) => ({ busy: c.busy, now: c.now })));

test("System rows: defaults, persisted choices, the shell hears the window choice", async ({ page }) => {
  await open(page);
  await openGeneral(page);
  const close = page.getByTestId("window-close-seg");
  await expect(close.getByRole("radio", { name: "Keep running" })).toHaveAttribute("aria-checked", "true");
  // the hint names where manut goes on this platform (the browser's own platform here)
  await expect(page.getByTestId("set-system")).toContainText(/Manut AI stays in the (menu bar|notification area)/);
  await expect(page.getByTestId("set-awake")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("set-system")).toContainText("Closing the lid still sleeps it.");
  await expect.poll(() => page.evaluate(() => (window as any).__manutWindowPrefs?.[0])).toEqual({ hide: true, awake: true, open: "Open Manut AI", quit: "Quit Manut AI", machineLabel: "Manut AI is running as a machine" });

  await close.getByRole("radio", { name: "Quit", exact: true }).click();
  await page.getByTestId("set-awake").click();
  await expect(page.getByTestId("set-awake")).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => page.evaluate(() => (window as any).__manutWindowPrefs.at(-1).hide)).toBe(false);

  await page.reload();
  await startDone(page);
  await openGeneral(page);
  await expect(page.getByTestId("window-close-seg").getByRole("radio", { name: "Quit", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("set-awake")).toHaveAttribute("aria-checked", "false");
  // after the reload the shell hears the saved choice first thing
  await expect.poll(() => page.evaluate(() => (window as any).__manutWindowPrefs?.[0]?.hide)).toBe(false);

  // the tray labels follow the language
  await page.getByTestId("language").getByRole("radio", { name: "한국어" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__manutWindowPrefs.at(-1))).toMatchObject({ hide: false, open: "Manut AI 열기", quit: "Manut AI 종료" });
});

test("a bot turn holds the computer awake until it ends", async ({ page }) => {
  await open(page);
  await expect.poll(() => powerCalls(page)).toEqual([{ busy: true, now: false }]);
  await botTurn(false);
  await expect.poll(() => powerCalls(page), { timeout: 8_000 }).toEqual([
    { busy: true, now: false },
    { busy: false, now: false },
  ]);
  await mock("mock.emit", { events: [{ event: "bot.status", bot: "friren", status: "online", running: true }] });
  await expect.poll(() => powerCalls(page).then((c) => c.at(-1))).toEqual({ busy: true, now: false });
  expect((await powerCalls(page)).length).toBe(3);
});

test("a mock agent printing then going quiet sends one busy and one idle edge", async ({ page }) => {
  await open(page);
  // the seeded bot turn first ends (its own edges), then only the terminal counts
  await expect.poll(() => powerCalls(page)).toEqual([{ busy: true, now: false }]);
  await botTurn(false);
  await expect.poll(() => powerCalls(page), { timeout: 8_000 }).toEqual([
    { busy: true, now: false },
    { busy: false, now: false },
  ]);
  const after = async () => (await powerCalls(page)).slice(2);
  await openCode(page);
  await page.getByTestId("session-new").or(page.getByTestId("session-start")).first().click();
  await page.getByTestId("session-folder").click();
  await page.getByTestId("session-choose").click();
  await page.getByTestId("session-agent-claude").click();
  await expect(page.locator('[data-testid="terminal"] .xterm-rows')).toContainText("(mock)");
  const id = await page.evaluate(() => (window as any).__manutSessions.getState().list.at(-1).id as string);
  const pty = await page.evaluate((i) => (window as any).__manutSessions.ptyOf(i) as number, id);
  // The mock agent's own startup banner triggers a busy -> idle pair; wait for it to settle before driving controlled output so
  // a slow CI xterm mount never splits the startup banner and our print loop across an unexpected idle edge.
  await expect.poll(after, { timeout: 8_000 }).toEqual([
    { busy: true, now: false },
    { busy: false, now: false },
  ]);
  const controlled = async () => (await powerCalls(page)).slice(4);

  // it keeps printing: one busy edge, no more calls while it does
  await page.evaluate((p) => (window as any).__manutMockOut(p, "working 0\r\n"), pty);
  await expect.poll(controlled, { intervals: [50] }).toEqual([{ busy: true, now: false }]);
  for (let i = 1; i < 6; i++) {
    await page.evaluate(([p, n]) => (window as any).__manutMockOut(p, `working ${n}\r\n`), [pty, i] as const);
    await page.waitForTimeout(150);
  }
  expect(await controlled()).toEqual([{ busy: true, now: false }]);
  // it stops: one idle edge, and nothing after it
  await expect.poll(controlled, { timeout: 8_000 }).toEqual([
    { busy: true, now: false },
    { busy: false, now: false },
  ]);
  await page.waitForTimeout(1_000);
  expect((await controlled()).length).toBe(2);

  // busy again, then the setting goes off: the shell lets go at once and hears nothing more. Settings opens first and we emit one
  // more output line immediately before clicking the switch so slow CI click latency never lets the quiet timer expire first.
  await openGeneral(page);
  await page.evaluate((p) => (window as any).__manutMockOut(p, "again\r\n"), pty);
  await expect.poll(() => controlled().then((c) => c.length), { intervals: [50] }).toBe(3);
  await page.evaluate((p) => (window as any).__manutMockOut(p, "keep-busy\r\n"), pty);
  await page.getByTestId("set-awake").click();
  await expect.poll(controlled).toEqual([
    { busy: true, now: false },
    { busy: false, now: false },
    { busy: true, now: false },
    { busy: false, now: true },
  ]);
  await page.evaluate((p) => (window as any).__manutMockOut(p, "more\r\n"), pty);
  await page.waitForTimeout(800);
  expect((await controlled()).length).toBe(4);
});

test("the first hide of the window shows one 'still running' notification", async ({ page }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => typeof (window as any).__manutWindowHidden)).toBe("function");
  await page.evaluate(() => (window as any).__manutWindowHidden());
  await page.evaluate(() => (window as any).__manutWindowHidden());
  const notes = await page.evaluate(() => (window as any).__notes as { title: string; body?: string }[]);
  expect(notes.length).toBe(1);
  expect(notes[0].title).toBe("Manut AI is still running");
  expect(notes[0].body).toMatch(/^Quit from the (menu bar|notification area) icon$/);
  // once per install: a reload does not say it again
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof (window as any).__manutWindowHidden)).toBe("function");
  await page.evaluate(() => (window as any).__manutWindowHidden());
  expect(await page.evaluate(() => (window as any).__notes.length)).toBe(0);
});

for (const theme of ["dark", "light"] as const) {
  test(`shot: Settings › General › System (${theme})`, async ({ page }) => {
    test.skip(!SHOTS, "MANUT_SHOTS not set");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await open(page, theme);
    await openGeneral(page);
    await page.getByTestId("set-system").scrollIntoViewIfNeeded();
    await page.mouse.move(10, 890);
    await page.waitForTimeout(300);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `kwin-settings-system-${theme}.png`), animations: "disabled" });
  });
}
