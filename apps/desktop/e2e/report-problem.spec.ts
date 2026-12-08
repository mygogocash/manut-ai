// Settings › Report a problem (item 105): the report shows, Copy puts it on the clipboard, the agent action puts it in a new
// coding chat's box without sending it, and the issue action asks first, naming the address, before the browser is opened.
// Item 212 adds the counters kept on this computer (src/measures/): shown in the report, told to the shell by the real page's start.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { motionDone } from "./motion";
import { chatOpen, codeTab, openCode, openSettings } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
/** Where the pictures go (unset: none are taken). */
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

type Call = { op: string };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: Call[] }).__manutSessionCalls ?? []));
/** What the page told the shell's counters: the browser has no shell, so its stand-in notes each call (src/measures/shell.ts). */
type Told = { op: string; arg: unknown }[];
const measuresTold = (page: Page): Promise<Told> => page.evaluate(() => (window as unknown as { __manutMeasuresCalls?: Told }).__manutMeasuresCalls ?? []);

test.beforeEach(async ({ page }) => {
  await mock("mock.reset");
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__manutReportSystem = { app: "0.1.1", macos: "26.1", chip: "Apple M2" };
    // the clipboard and the browser are stood in, so what they were given can be read
    w.__written = [];
    w.__opened = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => void (w.__written as string[]).push(s) }, configurable: true });
    window.open = ((u: string) => void (w.__opened as string[]).push(String(u))) as typeof window.open;
  });
  await page.goto("/");
  await chatOpen(page);
  // a problem this run met, from the page's own error hook
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent("error", { message: "the agent would not start: exit 1" })));
  await openSettings(page, "report");
  await expect(page.getByTestId("report-text")).toHaveAttribute("data-ready", "true");
});

test("shows the report in a read-only block, with the facts and the last problem", async ({ page }) => {
  const text = await page.getByTestId("report-text").innerText();
  expect(text).toContain("Manut AI problem report");
  expect(text).toContain("App: Manut AI 0.1.1 (GitHub)");
  expect(text).toContain("macOS: 26.1");
  expect(text).toContain("Chip: Apple M2");
  expect(text).toContain("the agent would not start: exit 1");
  // a plain browser has no shell to keep the counters (item 212): the report says so, and does not invent any
  expect(text).toContain("Measures: not kept in this build");
  expect(text).not.toMatch(/\/home\/you|@/);
  expect(await page.getByTestId("report-text").evaluate((e) => e.tagName)).toBe("PRE");
});

test("shows the counters the shell keeps, in plain English, and Copy puts them on the clipboard", async ({ page }) => {
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__manutMeasures = {
      since: Date.UTC(2026, 11, 1, 8, 0),
      now: Date.UTC(2026, 11, 3, 9, 0),
      launches: [
        {
          at: Date.UTC(2026, 11, 3, 1, 2),
          loads: 3,
          ends: 1,
          pages: [
            { beganMs: 30, firstPaintMs: 410, listMs: 520, chatsMs: [800] },
            { beganMs: 60000, firstPaintMs: 120, listMs: 200, chatsMs: [] },
            { beganMs: 90000, firstPaintMs: 100, listMs: null, chatsMs: [250] },
          ],
        },
      ],
      asks: { answered: 3, allowed: 2, refused: 1 },
    };
  });
  await page.getByTestId("report-refresh").click();
  const report = page.getByTestId("report-text");
  await expect(report).toContainText("Measures (kept on this computer only, counted since 2026-12-01 08:00 UTC):");
  await expect(report).toContainText("main's page loaded again 2 times, main's content process ended 1 time");
  await expect(report).toContainText("first paint 440 ms, session list 550 ms, continuing chats' first events 830 ms");
  await expect(report).toContainText("Asks you answered that Kit's dial was never given: 3; its rules would have allowed 2 and refused 1 by themselves");
  await expect(report).not.toContainText("not kept in this build");
  await page.getByTestId("report-copy").click();
  const written = await page.evaluate(() => (window as unknown as { __written: string[] }).__written);
  expect(written).toHaveLength(1);
  expect(written[0]).toContain("main's page loaded again 2 times, main's content process ended 1 time");
});

test("the page tells the shell how its start went, once each, and makes no request of its own to do it", async ({ page }) => {
  const origin = new URL(page.url()).origin;
  const requested: { method: string; url: string; body: string | null }[] = [];
  page.on("request", (r) => requested.push({ method: r.method(), url: r.url(), body: r.postData() }));
  await page.reload();
  await chatOpen(page);
  const marks = async () => (await measuresTold(page)).filter((c) => c.op === "mark").map((c) => c.arg as { kind: string; ms: number });
  // the first paint of a real page, told once by the real hook
  await expect.poll(async () => (await marks()).filter((m) => m.kind === "first_paint").length, { timeout: 10_000 }).toBe(1);
  // the session list is on the Code page only (an empty one draws the "start a session" card), so a page that opened on a chat has
  // not drawn it and tells nothing of it
  expect((await marks()).filter((m) => m.kind === "list")).toEqual([]);
  await openCode(page);
  // the list is the Developer view's Terminals tab (item 351), kept as the page's tab when the page comes back
  await codeTab(page, "terminals");
  await expect(page.getByTestId("side-sessions")).toBeVisible();
  await expect.poll(async () => (await marks()).filter((m) => m.kind === "list").length, { timeout: 10_000 }).toBe(1);
  // leaving the page and coming back draws the list again, which is not another start
  await openSettings(page, "report");
  await openCode(page);
  await expect(page.getByTestId("side-sessions")).toBeVisible();
  await page.waitForTimeout(300);
  const told = await marks();
  for (const kind of ["first_paint", "list"]) expect(told.filter((m) => m.kind === kind), kind).toHaveLength(1);
  for (const m of told) {
    expect(Number.isFinite(m.ms)).toBe(true);
    expect(m.ms).toBeGreaterThanOrEqual(0);
    expect(m.ms).toBeLessThan(120_000);
  }
  // no ask was answered that the dial was never given, so none is told
  expect((await measuresTold(page)).filter((c) => c.op === "ask")).toEqual([]);
  // nothing went anywhere to say it: every request the page made was a plain read from the app's own address (its own modules
  // included), with no body and no query that names the counters
  expect(requested.length).toBeGreaterThan(0);
  for (const { method, url, body } of requested) {
    expect([method, url, url.startsWith(origin) || url.startsWith("data:") || url.startsWith("blob:")]).toEqual(["GET", url, true]);
    expect(body, url).toBeNull();
    expect(new URL(url).search, url).not.toMatch(/measure/i);
  }
});

test("Copy puts the report on the clipboard and says so", async ({ page }) => {
  await page.getByTestId("report-copy").click();
  await expect(page.getByTestId("report-copy")).toHaveText("Copied");
  const written = await page.evaluate(() => (window as unknown as { __written: string[] }).__written);
  expect(written).toHaveLength(1);
  expect(written[0]).toContain("Manut AI problem report");
});

test("the agent action puts the report in a new coding chat's box and sends nothing", async ({ page }) => {
  // the agent chip opens the app's agent menu; the three controls of the row share one 34px line
  const heights = await page.evaluate(() => ["report-agent", "report-folder", "report-ask"].map((id) => document.querySelector<HTMLElement>(`[data-testid=${id}]`)!.getBoundingClientRect().height));
  expect(heights).toEqual([34, 34, 34]);
  await page.getByTestId("report-agent").click();
  await expect(page.getByTestId("report-agent-menu").getByTestId("report-agent-pick").first()).toBeVisible();
  await page.getByTestId("report-agent-pick").first().click();
  await page.getByTestId("report-ask").click();
  await expect(page.getByTestId("composer")).toHaveValue(/Manut AI problem report/);
  await expect(page.getByTestId("composer")).toHaveValue(/the agent would not start/);
  await page.waitForTimeout(300);
  const ops = (await calls(page)).map((c) => c.op);
  expect(ops.filter((o) => o === "chat.start" || o === "start" || o === "input" || o === "chat.input")).toEqual([]);
});

test("the issue action asks first, naming the address, and opens the browser only on a yes", async ({ page }) => {
  const opened = () => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  await page.getByTestId("report-issue").click();
  const ask = page.getByTestId("report-issue-ask");
  await expect(ask).toContainText("https://github.com/mygogocash/manut-ai/issues/new");
  await expect(ask).toContainText("anyone who can see that repository's issues");
  expect(await opened()).toEqual([]);
  // no is no
  await page.getByTestId("report-issue-cancel").click();
  await expect(ask).toHaveCount(0);
  expect(await opened()).toEqual([]);
  await page.getByTestId("report-issue").click();
  await page.getByTestId("report-issue-open").click();
  const urls = await opened();
  expect(urls).toHaveLength(1);
  expect(urls[0]).toMatch(/^https:\/\/github\.com\/mygogocash\/manut-ai\/issues\/new\?title=/);
  expect(decodeURIComponent(urls[0])).toContain("Manut AI problem report");
});

test("the palette lists the action and opens the page", async ({ page }) => {
  const key = (await page.evaluate(() => navigator.platform)).includes("Mac") ? "Meta" : "Control";
  await page.keyboard.press(`${key}+k`);
  const input = page.getByTestId("palette-input");
  await expect(input).toBeVisible();
  await input.fill("Report a problem");
  const row = page.getByTestId("palette-row").filter({ hasText: /^Report a problem$/ }).first();
  await expect(row).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("report-page")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 900]) {
    test(`picture: ${theme} at ${width}`, async ({ page }) => {
      test.skip(!SHOTS, "pictures only when MANUT_SHOTS names a folder");
      await page.setViewportSize({ width, height: 820 });
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await motionDone(page);
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `report-${theme}-${width}.png`) });
      await page.getByTestId("report-issue").click();
      await motionDone(page);
      await page.screenshot({ path: join(SHOTS, `report-ask-${theme}-${width}.png`) });
    });
  }
}
