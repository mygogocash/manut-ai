// Answering on Needs you (item 380d; docs/design/redesign/flows/approvals.md, "Needs you"): an ask is answered on the page by its own card, once,
// and closes there to one line that stays until the page is left; a press answers one ask, however fast the next card comes up; the focus and
// the keys go on to the next card; an ask that ends by itself does not move the page; words being changed keep their place and their caret
// while other asks come and go; and the cards fit a narrow window. needs-answer-webkit.spec.ts walks the presses and the focus in WebKit, the
// macOS window's engine.
//
// NEEDS_SHOTS=<dir> keeps the pictures; without it they go to Playwright's ignored test-results.
import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, needsStill } from "./start";
import { aPressAnswersOneAsk, askOf, cardOf, mock, openApp, openWith, over, settled, theFocusGoesOn, waiting } from "./needs-answer";
import { resetMock } from "./resetMock";

const SHOTS = process.env.NEEDS_SHOTS || "test-results";
const line = (page: Parameters<typeof over>[0]) => over(page).getByTestId("card-line");

test.beforeEach(resetMock);
test.afterAll(resetMock);

test("a reply is sent from the page, once, and its card closes there to a line that says whose it was, until the page is left", async ({ page }) => {
  await openApp(page);
  await openWith(page, [
    { bot: "kami", kind: "reply" },
    { bot: "friren", kind: "approval" },
  ]);
  await expect(page.getByTestId("needs-live")).toHaveText("2 waiting, oldest first");
  const card = askOf(page, "Kami").getByTestId("card-approval");
  // everything to decide by is there: what it does, to whom, and the words
  await expect(card.locator(".card-title")).toHaveText("Send a reply to a client");
  await expect(card).toContainText("Reply to Mali by email");
  await expect(card).toContainText("Your order ships tomorrow.");
  await card.locator('[data-choice="once"]').click();

  await expect(line(page)).toHaveText(/Approved · (?:[^·]+ )?\d{2}:\d{2} · Kami · Reply to Mali by email: "Your order ships tomorrow\."$/);
  await expect(waiting(page)).toHaveCount(1);
  await expect(page.getByTestId("needs-live")).toHaveText("1 waiting");
  await expect(page.getByTestId("menu-needs-count")).toHaveText("1");
  await expect(page.getByTestId("needs-answered")).toHaveText("You answered 1 today.");
  // the line stands where its card was, over the one that still waits
  await expect(page.locator("li[data-ask]").first().getByTestId("needs-ended")).toBeVisible();
  expect(await settled()).toEqual([["kami", "once"]]);

  // its chat has the same answer, and its member went on with it
  await page.getByTestId("menu-team").click();
  await page.getByTestId("menu-needs").click();
  await expect(waiting(page)).toHaveCount(1);
  await expect(over(page)).toHaveCount(0);
  await page.getByTestId("menu-team").click();
  await page.getByTestId("team-kami").click();
  await page.getByTestId("member-message").click();
  await chatOpen(page, "kami");
  await expect(page.getByTestId("timeline").getByTestId("card-approval")).toHaveCount(0);
  await expect(page.getByTestId("bubble-bot").filter({ hasText: 'Sent the reply "Your order ships tomorrow." (approved: once).' })).toBeVisible();
});

test("a press answers one ask, and the card that comes up under the pointer waits for a press of its own", async ({ page }) => {
  await aPressAnswersOneAsk(page);
});

test("the focus goes on to the next card as each ask is answered with the mouse, and from the last to its own line", async ({ page }) => {
  await theFocusGoesOn(page);
});

test("an ask that ends by itself hands the focus on without moving the page, and hands none on once it was let go of", async ({ page }) => {
  // height for about two of the four cards
  await page.setViewportSize({ width: 1280, height: 420 });
  await openApp(page);
  const [first, second] = await openWith(page, [
    { bot: "kami", kind: "reply", timeout_ms: "held" },
    { bot: "friren", kind: "clarify", timeout_ms: "held" },
    { bot: "omh-tui", kind: "reply" },
    { bot: "default", kind: "approval" },
  ]);
  const last = cardOf(askOf(page, "Hermes"));
  const stands = async () => Math.round((await last.boundingBox())!.y);
  // they are at the first card by the keys, and have read on to the last
  await page.keyboard.press("j");
  await expect(cardOf(askOf(page, "Kami"))).toBeFocused();
  await last.scrollIntoViewIfNeeded();
  const at = await stands();
  await mock("mock.expire", { request_id: first });
  await expect(over(page)).toHaveCount(1);
  await expect(cardOf(askOf(page, "Friren"))).toBeFocused();
  await expect(cardOf(askOf(page, "Friren"))).not.toBeInViewport();
  expect(await stands()).toBe(at);

  // a press where nothing can take the focus, such as a blank part of the side menu, takes it from the next card
  const blank = await page.evaluate(() => {
    for (let y = window.innerHeight - 5; y > 0; y -= 5)
      for (let x = 5; x < window.innerWidth; x += 5) {
        const el = document.elementFromPoint(x, y);
        if (el && !el.closest("[tabindex], button, a[href], input, textarea, select, summary, label, [contenteditable]")) return { x, y };
      }
    return null;
  });
  expect(blank, "a place that takes no focus").not.toBeNull();
  await page.mouse.click(blank!.x, blank!.y);
  const onNothing = () => page.evaluate(() => document.activeElement === document.body);
  expect(await onNothing()).toBe(true);
  await mock("mock.expire", { request_id: second });
  await expect(over(page)).toHaveCount(2);
  await needsStill(page);
  expect(await onNothing()).toBe(true);
  expect(await stands()).toBe(at);
});

test("the keys alone answer the page: J to a card, its number, and on from the next, never by a number held down", async ({ page }) => {
  await openApp(page);
  await openWith(page, [
    { bot: "kami", kind: "reply" },
    { bot: "friren", kind: "approval" },
    { bot: "default", kind: "clarify" },
  ]);
  await page.keyboard.press("j");
  await expect(cardOf(askOf(page, "Kami"))).toBeFocused();
  // 2 is the card's yes, as its chat has it. Held down, the key repeats on the card the focus went to, which is not answered by it.
  await page.keyboard.down("2");
  await expect(cardOf(askOf(page, "Friren"))).toBeFocused();
  for (let i = 0; i < 5; i += 1) await page.keyboard.down("2");
  await needsStill(page);
  for (let i = 0; i < 5; i += 1) await page.keyboard.down("2");
  await page.keyboard.up("2");
  await expect(waiting(page)).toHaveCount(2);
  expect(await settled()).toEqual([["kami", "once"]]);

  await page.keyboard.press("1");
  await expect(cardOf(askOf(page, "Hermes"))).toBeFocused();
  await needsStill(page);
  await page.keyboard.press("2");
  await expect(page.getByTestId("needs-empty")).toBeVisible();
  await expect(line(page)).toHaveCount(3);
  await expect(line(page).last()).toBeFocused();
  expect(await settled()).toEqual([
    ["kami", "once"],
    ["friren", "deny"],
    ["default", "production"],
  ]);
});

test("words being changed keep their place, their focus and their caret while other asks end and come, and are sent as they were written", async ({ page }) => {
  await openApp(page);
  const [first] = await openWith(page, [
    { bot: "kami", kind: "reply", timeout_ms: "held" },
    { bot: "friren", kind: "reply", words: "We open at nine tomorrow." },
  ]);
  const card = askOf(page, "Friren");
  await card.getByTestId("card-change").click();
  const box = card.getByTestId("card-change-words");
  await expect(box).toBeFocused();
  await box.fill("We open at ten tomorrow.");
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(8, 8));

  // the ask above it gives up, and another comes under it
  await mock("mock.expire", { request_id: first });
  await expect(line(page)).toHaveText(/Timed out/);
  await mock("mock.ask", { bot: "default", kind: "approval" });
  await expect(waiting(page)).toHaveCount(2);

  await expect(box).toBeFocused();
  await expect(box).toHaveValue("We open at ten tomorrow.");
  expect(await box.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([8, 8]);
  await page.keyboard.type("half past ");
  await expect(box).toHaveValue("We open half past at ten tomorrow.");
  await needsStill(page);
  await card.getByRole("button", { name: "Save and send" }).click();
  await expect(waiting(page)).toHaveCount(1);
  const revised = (await mock("mock.calls")).calls.filter((c: { op: string }) => c.op === "approval.revise");
  expect(revised.map((c: any) => [c.params.revision, c.params.words])).toEqual([[1, "We open half past at ten tomorrow."]]);
  expect(await settled()).toEqual([["friren", "once"]]);
});

for (const [name, width, height, theme] of [
  ["a small window", 900, 700, "dark"],
  ["200% zoom", 640, 480, "light"],
] as const) {
  test(`in ${name} every card fits, with its buttons inside it, and an ended ask's line wraps, three lines at most`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    await openApp(page);
    await openWith(page, [
      { bot: "kami", kind: "reply", words: "Thank you for waiting. Your parcel left our shop this morning and should reach you on Tuesday." },
      { bot: "friren", kind: "approval" },
      { bot: "default", kind: "interview" },
    ]);
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "the page").toBeLessThanOrEqual(0);
      const past = await page.getByTestId("page-needs").evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>("li[data-ask]")].flatMap((li) => {
          const r = li.getBoundingClientRect();
          return [...li.querySelectorAll<HTMLElement>("button, .card-title, .card-since, .card-line, .line-t")]
            .filter((el) => {
              const b = el.getBoundingClientRect();
              return b.width > 0 && (b.left < r.left - 0.5 || b.right > r.right + 0.5);
            })
            .map((el) => el.dataset.testid ?? el.className);
        }),
      );
      expect(past, "what reaches past its card").toEqual([]);
    };
    await fits();
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `needs-answer-${width}.png`), animations: "disabled" });

    await askOf(page, "Kami").locator('[data-choice="once"]').click();
    await expect(line(page)).toHaveCount(1);
    await fits();
    // the line wraps without horizontal overflow; at 900px it fits unclipped in 2 lines, while at 200% zoom (640px)
    // the 3-line clamp may ellipsize vertically with the full receipt preserved in the tooltip
    const drawn = () =>
      line(page).locator(".line-t").last().evaluate((el) => ({
        lines: Math.round(el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight)),
        cutX: el.scrollWidth > el.clientWidth + 1,
        cutY: el.scrollHeight > el.clientHeight + 1,
      }));
    const firstLine = await drawn();
    expect(firstLine.lines).toBe(name === "200% zoom" ? 3 : 2);
    expect(firstLine.cutX).toBe(false);
    if (name !== "200% zoom") expect(firstLine.cutY).toBe(false);
    await expect(line(page).last()).toHaveAttribute("title", /Thank you for waiting/);

    // a message of close to the greatest length ends after three lines
    await mock("mock.ask", { bot: "omh-tui", kind: "reply", words: "Your parcel is on its way. ".repeat(74).trim() });
    const long = askOf(page, "OMH TUI");
    await expect(long).toBeVisible();
    await needsStill(page);
    await long.getByRole("button", { name: "Not now" }).click();
    await expect(line(page)).toHaveCount(2);
    expect(await drawn()).toEqual({ lines: 3, cutX: false, cutY: true });
    await fits();
  });
}
