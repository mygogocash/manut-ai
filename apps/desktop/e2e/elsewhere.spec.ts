// Elsewhere: header places chip, away lines that link to their thread, Details panel (where + routines).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chatOpen, homeOpen, openChat } from "./start";
import { MOCK_PORT } from "./mockPort";

const MOCK = MOCK_PORT;
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "__shots__");

test.use({ colorScheme: "dark" });

/** One request to the mock bridge over its own websocket (mock.reset, mock.calls, mock.emit). */
async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "x1") res(msg);
    };
    ws.send(JSON.stringify({ id: "x1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

const calls = async (): Promise<{ op: string; params: Record<string, unknown> }[]> => (await mock("mock.calls")).calls;

async function open(page: Page) {
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
}

/** No text entry anywhere inside the read-only elsewhere UI. */
async function expectNoInputs(page: Page) {
  for (const scope of [page.getByTestId("away"), page.getByTestId("details")]) {
    expect(await scope.locator("textarea, input, [contenteditable=true], [contenteditable='']").count()).toBe(0);
  }
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("header chip counts the other places and toggles the panel", async ({ page }) => {
  await open(page);
  const chip = page.getByTestId("places");
  await expect(chip).toHaveText("3 other places");
  // words only: no other company's mark in the header (item 85f, the Chat board); its tooltip names each app once
  // (1 Slack + 2 Discord sessions -> Slack and Discord), not once per session
  await expect(chip.locator(".src-ic, .src-sq, svg, img")).toHaveCount(0);
  await expect(chip).toHaveAttribute("title", "Where Kami is: Slack and Discord");
  // the header right keeps only the panel button: the model is in the chat box
  await expect(page.getByTestId("head-right").locator(":scope > *")).toHaveCount(1);

  const details = page.getByTestId("details");
  await chip.click();
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBe(300);
  await expect(chip).toHaveAttribute("aria-expanded", "true");
  await chip.click();
  await expect.poll(async () => Math.round((await details.boundingBox())?.width ?? 0)).toBeLessThan(2);

  // a bot with no sessions elsewhere shows no chip
  await openChat(page, "default");
  await expect(page.getByTestId("header").getByText("Hermes", { exact: true })).toBeVisible();
  await expect(page.getByTestId("places")).toHaveCount(0);
  // Friren has one Telegram session
  await openChat(page, "friren");
  await expect(page.getByTestId("places")).toHaveText("1 other place");
});

test("other places stay out of the chat: the timeline has no away line, the panel links each thread", async ({ page }) => {
  const opened: string[] = [];
  await page.exposeFunction("__manutOpened", (u: string) => opened.push(u));
  await page.addInitScript(() => {
    window.open = ((u: string) => {
      (window as unknown as { __manutOpened: (u: string) => void }).__manutOpened(String(u));
      return null;
    }) as typeof window.open;
  });
  await open(page);
  // khope: answers from other channels in this chat, with nothing saying where they came from, were hard to follow
  await expect(page.getByTestId("places")).toHaveText("3 other places");
  await expect(page.getByTestId("timeline").getByTestId("away")).toHaveCount(0);
  await page.getByTestId("places").click();
  const slack = page.getByTestId("details-panel").locator("[data-testid=where-row][data-session=slack-og-dev-502]");
  await expect(slack).toContainText("Slack #og-dev");
  await slack.locator("a.ew-ss").click();
  await expect.poll(() => opened).toEqual([expect.stringMatching(/^slack:\/\/channel\?team=T1&id=C1/)]);
  // the thread's history is never replayed or read here
  expect((await calls()).filter((c) => c.op === "elsewhere.peek")).toEqual([]);
  await expectNoInputs(page);
});

test("Details panel: identity, where the bot is, note, routines", async ({ page }) => {
  await open(page);
  await page.getByTestId("places").click();
  const panel = page.getByTestId("details-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("ID · kami");
  await expect(panel.locator(".details-sub.mono")).toHaveText("Opus 5.5");
  await expect(panel.getByTestId("where-sec")).toHaveText("Where Kami is4");

  const rows = panel.getByTestId("where-row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("This chat");
  await expect(rows.nth(0)).toContainText("Manut AI");
  await expect(rows.nth(1)).toContainText("gateway 502 on /v1/responses");
  await expect(rows.nth(1)).toContainText("Slack #og-dev");
  await expect(rows.nth(1)).toContainText(/working · \d+m/);
  await expect(rows.nth(2)).toContainText("OpenMausBot 조사후 브리핑");
  await expect(rows.nth(3)).toContainText("PR #2657 review");
  await expect(rows.nth(3)).toContainText("Discord #oh-my-hermes");

  await expect(panel.getByTestId("where-note")).toHaveText(
    "Talk to Kami here: it knows what it did in Slack and Discord. “Reply there” points your next message at that thread; ↗ opens it in its app.",
  );

  await expect(panel.getByTestId("routines-sec")).toHaveText("Routines2");
  const routines = panel.getByTestId("routine-row");
  await expect(routines).toHaveCount(2);
  await expect(routines.nth(0)).toContainText("Repo watch");
  await expect(routines.nth(0)).toContainText(/next \d\d:\d\d/);
  await expect(routines.nth(0)).toContainText("daily");
  await expect(routines.nth(1)).toContainText("OG digest");
  await expect(routines.nth(1)).toContainText(/next (Sun|Mon|Tue|Wed|Thu|Fri|Sat)/);
  await expect(routines.nth(1)).toContainText("weekly");

  await expectNoInputs(page);
  // the only controls on other sessions are links out to their own apps
  const links = panel.getByTestId("where-list").locator("a");
  await expect(links).toHaveCount(3);
  for (const l of await links.all()) await expect(l).toHaveAttribute("href", /^(slack:\/\/|https:\/\/discord\.com\/channels\/)/);
  expect(await panel.getByTestId("where-list").locator("input, textarea, [contenteditable]").count()).toBe(0);

  await panel.getByRole("button", { name: "Close details" }).click();
  await expect.poll(async () => Math.round((await page.getByTestId("details").boundingBox())?.width ?? 0)).toBeLessThan(2);
});

test("Details panel in Practice: Manut's id is read as manut, never as the wire id buddy (item 320)", async ({ page }) => {
  // The app's own runtime, as Practice runs it, where Manut is the lead and its chat opens from Team. The panel's id line is the one
  // place that printed a member's id, so for Manut it printed the identifier that item 320b renames, not the name.
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.removeItem("manut.resume");
  });
  await page.goto("/");
  await homeOpen(page);
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("panel-button").click();
  await page.getByTestId("panel-tabs").getByRole("tab").first().click();
  const panel = page.locator("[data-tab=details]").first();
  await expect(panel).toContainText("ID · manut");
  await expect(panel).toContainText("Talk to Manut here, in Manut AI.");
  await expect(panel).not.toContainText(/buddy/i);
});

test("elsewhere.update re-fetches the list; no request names another session", async ({ page }) => {
  await open(page);
  await page.getByTestId("places").click();
  await expect(page.getByTestId("where-row")).toHaveCount(4);
  const listed = (await calls()).filter((c) => c.op === "elsewhere.list").length;
  await mock("mock.emit", { events: [{ event: "elsewhere.update", bot: "kami" }] });
  await expect.poll(async () => (await calls()).filter((c) => c.op === "elsewhere.list").length).toBeGreaterThan(listed);
  await expect(page.getByTestId("where-row")).toHaveCount(4);

  // send a message to the main chat
  await page.getByTestId("composer").fill("status?");
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("bubble-user").filter({ hasText: "status?" })).toBeVisible();

  const all = await calls();
  expect(all.filter((c) => "session_id" in c.params)).toEqual([]); // no request ever names another session
  const send = all.filter((c) => c.op === "chat.send");
  expect(send).toEqual([expect.objectContaining({ params: { bot: "kami", text: "status?" } })]);
});

test("panel shows the 6 latest sessions, running first, and Show all for the rest", async ({ page }) => {
  await page.routeWebSocket(/127\.0\.0\.1/, (ws) => {
    const server = ws.connectToServer();
    const ops = new Map<string, string>();
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      ops.set(msg.id, msg.op);
      server.send(raw);
    });
    server.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (ops.get(msg.id) === "elsewhere.list" && msg.ok && msg.result.sessions.length) {
        const t = msg.result.sessions[0].last_active;
        for (let i = 0; i < 6; i++)
          msg.result.sessions.push({ id: `cron-${i}`, source: "cron", label: `superagent-observe run ${i + 1}`, title: "",
            started_at: t - 9000 - i * 3600, last_active: t - 8000 - i * 3600, message_count: 2, running: false, url: null, place: null });
        ws.send(JSON.stringify(msg));
        return;
      }
      ws.send(raw);
    });
  });
  await open(page);
  await page.getByTestId("places").click();
  const panel = page.getByTestId("details-panel");
  const rows = panel.getByTestId("where-row");
  await expect(rows).toHaveCount(7); // This chat + 6
  await expect(rows.nth(1)).toContainText(/working/); // running first
  await expect(panel.getByTestId("routines-sec")).toBeInViewport();
  await panel.getByTestId("where-more").click();
  await expect(rows).toHaveCount(10);
  await expect(panel.getByTestId("where-more")).toHaveText("Show fewer");
});

test("screenshots: dark and light with the panel open", async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.addInitScript(() => localStorage.removeItem("manut.theme"));
  await open(page);
  await page.getByTestId("places").click();
  await expect(page.getByTestId("routine-row")).toHaveCount(2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, "elsewhere-dark.png") });
  await page.evaluate(async () => {
    const m = await import(/* @vite-ignore */ "/src/state/store.ts");
    m.getStore().actions.setTheme("light");
  });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, "elsewhere-light.png") });
  await page.evaluate(() => localStorage.removeItem("manut.theme"));
});
