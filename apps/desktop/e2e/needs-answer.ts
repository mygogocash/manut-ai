// Answering on Needs you (item 380d), as needs-answer.spec.ts walks it in Chromium and needs-answer-webkit.spec.ts in WebKit, the engine of the
// macOS window, which does not give a button the focus when the mouse presses it. What is checked here needs cards with a place on the screen
// and a browser that moves the focus: which card a press lands on once the one above it has closed, and where the focus is after each answer.
// The rules without a layout are in src/pages/NeedsPage.answer.test.tsx.
import { expect, type Locator, type Page } from "@playwright/test";
import { chatOpen, needsStill, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

/** How long the bridge has to take a request and answer it. It runs beside the browser and answers at once, so past this it is gone. */
const MOCK_MS = 5_000;

export async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await new Promise<any>((res, rej) => {
      late = setTimeout(() => rej(new Error(`the mock bridge did not answer ${op} in ${MOCK_MS} ms`)), MOCK_MS);
      ws.onerror = () => rej(new Error(`the mock bridge could not be asked ${op}`));
      ws.onclose = () => rej(new Error(`the mock bridge closed before it answered ${op}`));
      ws.onopen = () => ws.send(JSON.stringify({ id: "na1", op, ...params }));
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data));
        if (msg.id === "na1") res(msg);
      };
    });
    expect(reply.ok, JSON.stringify(reply)).toBe(true);
    return reply.result;
  } finally {
    clearTimeout(late);
    ws.close();
  }
}

/** What the bridge was asked to settle, in order: who asked, and the answer. */
export async function settled(): Promise<[string, unknown][]> {
  const all = (await mock("mock.calls")).calls as { op: string; params: Record<string, unknown> }[];
  return all.filter((c) => c.op === "approval.respond" || c.op === "clarify.respond").map((c) => [String(c.params.bot), c.params.choice ?? c.params.answer]);
}

export async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await chatOpen(page);
  await startDone(page);
}

export const waiting = (page: Page) => page.getByTestId("needs-row");
export const over = (page: Page) => page.getByTestId("needs-ended");
/** The row of `who`'s ask that waits. */
export const askOf = (page: Page, who: string): Locator => waiting(page).filter({ has: page.getByTestId("card-since").filter({ hasText: who }) });
/** The card itself: what J stops at, and what a number key answers. */
export const cardOf = (row: Locator): Locator => row.locator("[data-need-stop]");

/** Asks each of `asks` in turn, so that they wait in this order, and opens the page once it has them all and they have stopped moving. Gives the
 *  request each made. */
export async function openWith(page: Page, asks: readonly { bot: string; kind: string; words?: string; timeout_ms?: number | "held" }[]): Promise<string[]> {
  const ids: string[] = [];
  for (const a of asks) ids.push((await mock("mock.ask", { ...a })).request_id);
  await expect(page.getByTestId("menu-needs-count")).toHaveText(String(asks.length));
  await page.getByTestId("menu-needs").click();
  await expect(waiting(page)).toHaveCount(asks.length);
  await needsStill(page);
  return ids;
}

/** Whose card is drawn at a place on the screen, as the line under its title says. */
const whoseAt = (page: Page, at: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    const what = el?.closest("button")?.getAttribute("data-choice") ?? "";
    return `${what} ${el?.closest("li[data-ask]")?.querySelector('[data-testid="card-since"]')?.textContent ?? ""}`.trim();
  }, at);

/** Two replies wait, the first longer by the height its closing frees, so the second one's Send it comes up to where the first one's was. A
 *  double press there answers the first alone, and so does one more press as the cards move. Once they have been still, the same press answers
 *  the second. The page's clock is held, so how fast the machine is never decides which it was. */
export async function aPressAnswersOneAsk(page: Page): Promise<void> {
  await page.clock.install();
  await openApp(page);
  await openWith(page, [
    { bot: "kami", kind: "reply", words: "Your order left us this morning.\nIt should reach you on Tuesday.\nThank you for waiting." },
    { bot: "friren", kind: "reply", words: "We open at nine tomorrow." },
  ]);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  const send = (await askOf(page, "Kami").locator('[data-choice="once"]').boundingBox())!;
  const at = { x: send.x + send.width / 2, y: send.y + send.height / 2 };
  expect(await whoseAt(page, at)).toMatch(/^once Kami/);

  await page.mouse.dblclick(at.x, at.y);
  await expect(over(page)).toHaveCount(1);
  await expect(waiting(page)).toHaveCount(1);
  const moved = page.locator("li[data-moved]").filter({ has: waiting(page) });
  await expect(moved).toHaveCount(1);
  // A click while the next card is sliding up still answers nothing.
  await page.mouse.click(at.x, at.y);
  // Once the 360 ms upward glide finishes, the next card's own Send it sits under the pointer, still held for the full
  // 700 ms post-slide press guard because nobody has read its words yet.
  await expect
    .poll(() =>
      page.evaluate(() =>
        typeof document.getAnimations === "function"
          ? document.getAnimations().filter((a) => a.id === "needs-card-slide" && a.playState === "running").length
          : 0,
      ),
    )
    .toBe(0);
  expect(await whoseAt(page, at)).toMatch(/^once Friren/);
  await expect(moved).toHaveCount(1);
  await page.mouse.click(at.x, at.y);
  // 699 ms after the slide ended, the hold is still active and only the first ask is answered.
  await page.clock.runFor(699);
  await expect(moved).toHaveCount(1);
  await page.mouse.click(at.x, at.y);
  expect(await settled()).toEqual([["kami", "once"]]);
  // Past the 700 ms post-slide hold (plus slide-timer grace if settled via timer fallback), the card unlocks cleanly.
  await page.clock.runFor(421);
  await needsStill(page);
  await expect(waiting(page)).toHaveCount(1);
  expect(await settled()).toEqual([["kami", "once"]]);

  await page.mouse.click(at.x, at.y);
  await expect(waiting(page)).toHaveCount(0);
  expect(await settled()).toEqual([
    ["kami", "once"],
    ["friren", "once"],
  ]);
}

/** Four asks wait in a window that holds about one, and each is answered with the mouse. The focus then goes to the next card, which is brought
 *  into view, so the keys go on from there, and after the last one it is on that one's own line. */
export async function theFocusGoesOn(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1000, height: 420 });
  await openApp(page);
  await openWith(page, [
    { bot: "kami", kind: "reply" },
    { bot: "friren", kind: "clarify" },
    { bot: "default", kind: "approval" },
    { bot: "omh-tui", kind: "reply" },
  ]);
  const answers = [
    { who: "Kami", press: "Send it" },
    { who: "Friren", press: "staging" },
    { who: "Hermes", press: /^Approve/ },
    { who: "OMH TUI", press: "Send it" },
  ];
  for (const [i, { who, press }] of answers.entries()) {
    await askOf(page, who).getByRole("button", { name: press }).click();
    await expect(over(page)).toHaveCount(i + 1);
    const next = answers[i + 1];
    const to = next ? cardOf(askOf(page, next.who)) : over(page).last().getByTestId("card-line");
    await expect(to).toBeFocused();
    await expect(to).toBeInViewport();
    if (next) await needsStill(page);
  }
  await expect(page.getByTestId("needs-empty")).toBeVisible();
  expect(await settled()).toEqual([
    ["kami", "once"],
    ["friren", "staging"],
    ["default", "once"],
    ["omh-tui", "once"],
  ]);
}
