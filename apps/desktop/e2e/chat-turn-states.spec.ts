// How a turn ends and how it waits (item 324; the flow's "Watch a turn run, queue, stop"): a stopped turn keeps the words it wrote,
// marked, and says one quiet line of what happened; a turn that fails halfway keeps what arrived and says why in red; a model that says
// nothing for ten seconds says it is slow, and for a minute offers Stop and a faster model.
// CHAT_TURN_SHOTS=<dir> keeps a picture of each state in light and dark. Time is moved by skewing the page's Date.now, which the app's
// one clock reads (src/app/clock.ts), so no test waits for a real ten seconds or a minute.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, startDone } from "./start";

const MOCK = Number(process.env.MANUT_MOCK_PORT || 5308);
const SHOTS = process.env.CHAT_TURN_SHOTS;

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "c1") res(msg);
    };
    ws.send(JSON.stringify({ id: "c1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}
const ev = (event: string, extra: Record<string, unknown> = {}) => ({ event, bot: "kami", ...extra });
const emit = (...events: Record<string, unknown>[]) => mock("mock.emit", { events });

async function open(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript(() => {
    // the app's clock, moved on by `window.__skew` milliseconds: a wait of ten seconds or a minute without waiting for it
    const real = Date.now.bind(Date);
    (window as unknown as { __skew: number }).__skew = 0;
    Date.now = () => real() + (window as unknown as { __skew: number }).__skew;
  });
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await chatOpen(page);
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();
  await startDone(page);
}
const skew = (page: Page, ms: number) => page.evaluate((n) => void ((window as unknown as { __skew: number }).__skew = n), ms);

// the bridge is shared by the spec files a worker runs after this one (e2e/standIns.ts): reset before each test and after it
test.beforeEach(async () => {
  await mock("mock.reset");
});
test.afterEach(async () => {
  await mock("mock.reset");
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const tl = (page: Page) => page.getByTestId("timeline");

/** The person's Allow once on a card, as the store records it (`respondApproval` dispatches this after the bridge took the answer). The
 *  mock bridge answers an approval by running the rest of its script, which ends the turn by itself within a second, so a test that
 *  must Stop after an allowed action records the answer here instead of racing it; the click itself is the approval specs'. */
const allowOnce = (page: Page, requestId: string) =>
  page.evaluate(async (id) => {
    const store = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as { getStore(): { dispatch(a: unknown): void } };
    store.getStore().dispatch({ type: "approval.resolved", bot: "kami", request_id: id, choice: "once" });
  }, requestId);

/** A turn that runs until it is stopped: the mock starts it on the person's message and runs no script, so the test drives it with
 *  `emit` and a Stop ends it through the bridge's own interrupt, as a real one does (mock.manual in e2e/mock-bridge.mjs). */
async function startManual(page: Page, text = "check the stock") {
  await mock("mock.manual", { bot: "kami" });
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("composer").press("Enter");
  await expect(page.getByTestId("stop")).toBeVisible();
}

test("Stop keeps the whole lines written, marks them, and says in one quiet line that nothing was sent", async ({ page }) => {
  await open(page);
  await startManual(page);
  await emit(ev("delta", { text: "Step one is done.\nStep two is half" }));
  await expect(tl(page).getByTestId("bubble-streaming")).toContainText("Step one is done.");
  await page.getByTestId("stop").click();
  // the turn is over: Stop goes, and the thread says what happened
  await expect(page.getByTestId("stop")).toHaveCount(0);
  const line = tl(page).getByTestId("turn-stopped");
  await expect(line).toHaveText("You stopped this turn. Nothing was sent.");
  await expect(line).toHaveAttribute("data-allowed", "0");
  // what was written stays, marked; the half line that was never shown is not kept
  const kept = tl(page).locator('[data-testid="bubble-bot"][data-partial="stopped"]');
  await expect(kept).toContainText("Step one is done.");
  await expect(kept).not.toContainText("Step two is half");
  await expect(kept.getByTestId("answer-stopped")).toHaveText("Stopped");
  // Copy beside it, and Try again where Regenerate would be: the same send as the box's, so nothing goes round an approval
  await expect(kept.getByTestId("copy-answer")).toBeVisible();
  await expect(kept.getByTestId("bubble-regenerate")).toHaveText("Try again");
  await expect(kept.getByTestId("bubble-continue")).toHaveText("Continue");
  // one line, after the answer, in the column
  await expect(tl(page).getByTestId("turn-stopped")).toHaveCount(1);
  await expect(page.getByTestId("answer-said")).toHaveText("You stopped this turn. Nothing was sent.");
  await shot(page, "stopped-light");
});

test("Continue after Stop sits right beside Try again, never auto-sends, and sends an explicit continuation prompt on click", async ({ page }) => {
  await open(page);
  await startManual(page, "Write a checklist for opening the cafe");
  await emit(ev("delta", { text: "1. Unlock the front door.\n2. Heat the" }));
  await expect(tl(page).getByTestId("bubble-streaming")).toContainText("Unlock the front door.");
  const beforeUsers = await tl(page).getByTestId("bubble-user").count();
  await page.getByTestId("stop").click();
  await expect(page.getByTestId("stop")).toHaveCount(0);

  const kept = tl(page).locator('[data-testid="bubble-bot"][data-partial="stopped"]');
  const tryAgain = kept.getByTestId("bubble-regenerate");
  const cont = kept.getByTestId("bubble-continue");
  await expect(tryAgain).toHaveText("Try again");
  await expect(cont).toHaveText("Continue");
  await expect(cont).toBeEnabled();
  // Never auto-sends a follow-up after Stop
  await expect(tl(page).getByTestId("bubble-user")).toHaveCount(beforeUsers);

  // Clicking Continue sends the explicit continuation prompt
  await cont.click();
  await expect(tl(page).getByTestId("bubble-user")).toHaveCount(beforeUsers + 1);
  await expect(tl(page).getByTestId("bubble-user").last()).toContainText("Please continue from where you stopped without repeating what you already wrote.");
});

test("Stop says how many actions were approved and that they may already have gone out, and the card for each stays shown", async ({ page }) => {
  await open(page);
  await startManual(page);
  await emit(ev("approval.request", { request_id: "ts-1", title: "Post the sale to LINE", command: "line.post sale", choices: ["once", "deny"] }));
  await allowOnce(page, "ts-1");
  await page.getByTestId("stop").click();
  const line = tl(page).getByTestId("turn-stopped");
  await expect(line).toHaveText("You stopped this turn. You approved 1 action, and it may already have gone out.");
  await expect(line).toHaveAttribute("data-allowed", "1");
  await expect(line).not.toContainText("Nothing was sent");
  // the sent item is still shown: the card, settled, is the one grey line it is everywhere, and the stop line comes after it
  await expect(tl(page).getByText("Approved · line.post sale")).toBeVisible();
});

test("a message typed while the turn runs does not hide an approval: Stop still counts the approved action that came after it", async ({ page }) => {
  await open(page);
  await startManual(page);
  // the person types again while Kami works and asks it to wait (Cmd+Enter, as Enter adds it to the answer): the message is held in the
  // thread, and is in the list from that moment
  await page.getByTestId("composer").fill("and post it to the page too");
  await page.getByTestId("composer").press("ControlOrMeta+Enter");
  await expect(tl(page).getByTestId("queued-chip")).toBeVisible();
  // an action is asked, allowed and goes out after that message in the list, then the turn is stopped
  await emit(ev("approval.request", { request_id: "ts-q", title: "Post the sale to LINE", command: "line.post sale", choices: ["once", "deny"] }));
  await allowOnce(page, "ts-q");
  await page.getByTestId("stop").click();
  const line = tl(page).getByTestId("turn-stopped");
  await expect(line).toHaveText("You stopped this turn. You approved 1 action, and it may already have gone out.");
  await expect(line).toHaveAttribute("data-allowed", "1");
  await expect(line).not.toContainText("Nothing was sent");
  // and the screen reader is told the same line, once
  await expect(page.getByTestId("answer-said")).toHaveText("You stopped this turn. You approved 1 action, and it may already have gone out.");
});

test("a turn that fails halfway keeps what arrived and says why in red, and Try again is on the answer", async ({ page }) => {
  await open(page);
  await emit(ev("turn.start"), ev("delta", { text: "First the stock count.\nThen the" }));
  await expect(tl(page).getByTestId("bubble-streaming")).toContainText("First the stock count.");
  await emit(ev("turn.end", { outcome: "error", error: "provider 500" }));
  const line = tl(page).getByTestId("turn-failed");
  await expect(line).toHaveText("This answer stopped halfway: provider 500");
  const kept = tl(page).locator('[data-testid="bubble-bot"][data-partial="failed"]');
  await expect(kept).toContainText("First the stock count.");
  // a failure is not marked Stopped: the red line says why. Try again is the answer row's, so the line has none of its own
  await expect(kept.getByTestId("answer-stopped")).toHaveCount(0);
  await expect(kept.getByTestId("bubble-regenerate")).toHaveText("Try again");
  await expect(line.getByTestId("turn-retry")).toHaveCount(0);
  // red, on the error ground, in the danger colour
  const look = await line.evaluate((e) => ({ color: getComputedStyle(e).color, bg: getComputedStyle(e).backgroundColor }));
  expect(look.bg).not.toBe("rgba(0, 0, 0, 0)");
  await shot(page, "failed-halfway-light");
});

test("a turn that fails with nothing written says so, and Try again sends the last message again through the box's own send", async ({ page }) => {
  await open(page);
  const before = await tl(page).getByTestId("bubble-user").count();
  await emit(ev("turn.start"), ev("turn.end", { outcome: "error", error: "provider 500" }));
  const line = tl(page).getByTestId("turn-failed");
  await expect(line).toHaveText("No answer came: provider 500Try again");
  await expect(tl(page).locator('[data-testid="bubble-bot"][data-partial]')).toHaveCount(0);
  await shot(page, "failed-nothing-light");
  await line.getByTestId("turn-retry").click();
  // the message is in the thread once more, as a typed one is
  await expect(tl(page).getByTestId("bubble-user")).toHaveCount(before + 1);
});

test("Try again is a replay of words already in the chat: it neither carries the box's Reply there chip nor uses it up", async ({ page }) => {
  await open(page);
  // the person points their next message at a thread elsewhere, and has not typed it yet
  await page.getByTestId("places").click();
  const slack = page.getByTestId("details-panel").locator("[data-testid=where-row][data-session=slack-og-dev-502]");
  await slack.hover();
  await slack.getByTestId("where-reply").click();
  await expect(page.getByTestId("reply-chip")).toHaveText("#og-dev · thread");
  const before = await tl(page).getByTestId("bubble-user").count();
  await emit(ev("turn.start"), ev("turn.end", { outcome: "error", error: "provider 500" }));
  await tl(page).getByTestId("turn-failed").getByTestId("turn-retry").click();
  await expect(tl(page).getByTestId("bubble-user")).toHaveCount(before + 1);
  // the words went again as they were, with no reply target on them, and the chip is still there for the next message
  await expect(tl(page).getByTestId("bubble-user").last().getByTestId("bubble-reply")).toHaveCount(0);
  await expect(page.getByTestId("reply-chip")).toHaveText("#og-dev · thread");
});

test("a model that says nothing for ten seconds says it is slow, and for a minute offers Stop and a faster model", async ({ page }) => {
  await open(page);
  await startManual(page);
  await emit(ev("thinking"));
  const typing = tl(page).getByTestId("typing");
  await expect(typing).toBeVisible();
  // before ten seconds the working line stands alone
  await expect(typing.getByTestId("typing-slow")).toHaveCount(0);
  await expect(typing.getByTestId("typing-ways")).toHaveCount(0);

  await skew(page, 12_000);
  await expect(typing.getByTestId("typing-slow")).toHaveText("The model is slow right now");
  // one sentence; nothing blocks, nothing to press yet
  await expect(typing.getByTestId("typing-ways")).toHaveCount(0);
  // read once, in the capsule's own region, which stays the typing row's one status region
  await expect(typing.getByRole("status")).toHaveCount(1);
  await expect(typing.getByRole("status")).toContainText("The model is slow right now");
  await shot(page, "slow-10s-light");

  await skew(page, 61_000);
  await expect(typing.getByTestId("typing-stop")).toHaveText("Stop");
  await expect(typing.getByTestId("typing-faster")).toHaveText("Try a faster model");
  await shot(page, "slow-60s-light");

  // Try a faster model opens the box's model list; it changes no model by itself
  const model = await page.getByTestId("model-label").first().textContent();
  await typing.getByTestId("typing-faster").click();
  await expect(page.getByTestId("model-pop")).toBeVisible();
  await expect(page.getByTestId("model-search")).toBeVisible();
  await expect(page.getByTestId("model-label").first()).toHaveText(model ?? "");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("model-pop")).toHaveCount(0);

  // Stop is the box's own stop: the turn ends and the thread says so
  await typing.getByTestId("typing-stop").click();
  await expect(tl(page).getByTestId("turn-stopped")).toBeVisible();
  await expect(typing).toHaveCount(0);
});

test("a model that works through its tools is never called slow, and a running tool is not the model's silence", async ({ page }) => {
  await open(page);
  await emit(ev("turn.start"), ev("tool.start", { tool_id: "sl1", name: "terminal", detail: "pnpm test" }));
  await skew(page, 30_000);
  // a step is still running: the activity line says what it does, and the model is not called slow
  await expect(tl(page).getByTestId("typing")).toBeVisible();
  await expect(tl(page).getByTestId("typing-slow")).toHaveCount(0);
  // the step ends now, and the silence counts from here, not from the turn's start thirty seconds ago
  await emit(ev("tool.end", { tool_id: "sl1", name: "terminal", ok: true, ms: 10 }));
  await expect(tl(page).getByTestId("typing-slow")).toHaveCount(0);
});

test("the stopped and failed lines read in dark as well, and in a narrow window they wrap instead of running off", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 800 });
  await open(page, "dark");
  await startManual(page);
  await emit(ev("approval.request", { request_id: "ts-9", title: "Post the sale to LINE", command: "line.post sale", choices: ["once", "deny"] }));
  await allowOnce(page, "ts-9");
  await page.getByTestId("stop").click();
  const line = tl(page).getByTestId("turn-stopped");
  await expect(line).toBeVisible();
  const [box, col] = await Promise.all([line.boundingBox(), tl(page).boundingBox()]);
  expect(box!.x).toBeGreaterThanOrEqual(col!.x - 1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(col!.x + col!.width + 1);
  await shot(page, "stopped-narrow-dark");
});
