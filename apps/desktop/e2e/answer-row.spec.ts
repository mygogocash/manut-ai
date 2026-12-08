// The answer in the flow's look (item 324, docs/design/redesign/flows/chat.md "Read and use an answer"), against the mock
// bridge. Under the chat's last answer, Copy, Regenerate and "cost not reported" are always shown. An earlier answer's
// row fades in on hover and goes at once when the pointer leaves. Each answer is an article named by its member, and with
// the focus in it C copies the answer and R regenerates it through the chat's normal send.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mock } from "./panel-max";
import { chatOpen } from "./start";

const FIRST = "Sales were ฿4,250 from 12 orders today.";
const SECOND = "Yesterday was ฿3,900 from 10 orders.";

test.beforeEach(async () => {
  await mock("mock.reset");
});

/** Kami's chat with two finished answers: FIRST to the first question, SECOND, the last, to the second. */
async function twoAnswers(page: Page): Promise<{ first: Locator; last: Locator }> {
  await mock("mock.answer", { bot: "kami", text: FIRST });
  await mock("mock.answer", { bot: "kami", text: SECOND });
  await page.goto("/");
  await chatOpen(page);
  const box = page.getByTestId("composer");
  for (const [ask, answer] of [
    ["How were sales today?", FIRST],
    ["And yesterday?", SECOND],
  ]) {
    await box.fill(ask);
    await box.press("Enter");
    await expect(page.getByTestId("bubble-bot").filter({ hasText: answer })).toBeVisible();
    // the turn is over (Send is back), so the next message is a new turn and not a steer
    await expect(page.getByTestId("stop")).toHaveCount(0);
  }
  return { first: page.getByTestId("bubble-bot").filter({ hasText: FIRST }), last: page.getByTestId("bubble-bot").filter({ hasText: SECOND }) };
}

const opacity = (l: Locator) => l.evaluate((el) => getComputedStyle(el).opacity);
const fade = (l: Locator) => l.evaluate((el) => getComputedStyle(el).transitionDuration);

test("the last answer's row is always shown: Copy, Regenerate and the cost the runtime did not report", async ({ page }) => {
  const { last } = await twoAnswers(page);
  const row = last.getByTestId("answer-acts");
  await expect(row).toHaveAttribute("role", "group");
  await expect(row).toHaveAttribute("aria-label", "Answer actions");
  await page.mouse.move(0, 0);
  await expect.poll(() => opacity(row)).toBe("1");
  await expect(row.getByTestId("copy-answer")).toHaveText("Copy");
  await expect(row.getByTestId("bubble-regenerate")).toHaveText("Regenerate");
  await expect(row.getByTestId("answer-cost")).toHaveText("cost not reported");
  // under the answer's words, lined up with them
  const words = (await last.locator(".b").boundingBox())!;
  const acts = (await row.boundingBox())!;
  expect(acts.y).toBeGreaterThanOrEqual(words.y + words.height - 1);
  // the answer's face is the kit's md, 32px
  const face = (await last.locator(".ui-av.msg-face").boundingBox())!;
  expect([face.width, face.height]).toEqual([32, 32]);
});

test("an earlier answer's row fades in on hover and goes at once when the pointer leaves, with no cost", async ({ page }) => {
  const { first } = await twoAnswers(page);
  const row = first.getByTestId("answer-acts");
  await expect(row.getByTestId("answer-cost")).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect.poll(() => opacity(row)).toBe("0");
  // at rest it has no fade, so leaving takes it away at once
  expect(await fade(row)).toBe("0s");
  await first.hover();
  await expect.poll(() => opacity(row)).toBe("1");
  expect(await fade(row)).not.toBe("0s");
  await page.mouse.move(0, 0);
  await expect.poll(() => opacity(row)).toBe("0");
});

test("each answer is an article named by its member; with the focus in it C copies it and R regenerates it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { last } = await twoAnswers(page);
  // every answer in the chat, the mock's earlier ones too, is an article named Kami
  const answers = await page.getByTestId("bubble-bot").count();
  expect(answers).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole("article", { name: "Kami" })).toHaveCount(answers);
  await expect(last).toHaveAttribute("role", "article");

  const copy = last.getByTestId("copy-answer");
  await last.getByTestId("bubble-regenerate").focus();
  await page.keyboard.press("c");
  await expect(copy).toHaveAttribute("aria-label", "Copied");
  await expect(copy).toHaveText("Copied");
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n")).toBe(SECOND);
  // the word goes back after the flow's 2 seconds
  await expect(copy).toHaveText("Copy", { timeout: 4_000 });

  // R sends the last message again through the chat's own send: the same words go as a new message, and a new turn runs
  await last.getByTestId("bubble-regenerate").focus();
  await page.keyboard.press("r");
  await expect(page.getByTestId("bubble-user").filter({ hasText: "And yesterday?" })).toHaveCount(2);
});

test("Regenerate is a replay of words already in the chat: it neither carries the box's Reply there chip nor uses it up", async ({ page }) => {
  const { last } = await twoAnswers(page);
  // the person points their next message at a thread elsewhere, and has not typed it yet
  await page.getByTestId("places").click();
  const slack = page.getByTestId("details-panel").locator("[data-testid=where-row][data-session=slack-og-dev-502]");
  await slack.hover();
  await slack.getByTestId("where-reply").click();
  await expect(page.getByTestId("reply-chip")).toHaveText("#og-dev · thread");

  await mock("mock.answer", { bot: "kami", text: "Once more: sales were ฿4,250." });
  await last.getByTestId("bubble-regenerate").click();
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Once more:" })).toBeVisible();
  // the words went again as they were, with no reply target on them, and the chip is still there for the next message. The new answer
  // replaced the old one in the column (item 324b): one message of those words, one answer, and a flip back to the first
  await expect(page.getByTestId("bubble-user").filter({ hasText: "And yesterday?" })).toHaveCount(1);
  await expect(page.getByTestId("bubble-user").last().getByTestId("bubble-reply")).toHaveCount(0);
  await expect(page.getByTestId("answer-flip-at")).toHaveText("2 / 2");
  await page.getByTestId("answer-flip-prev").click();
  await expect(page.getByTestId("answer-flip-at")).toHaveText("1 / 2");
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Once more:" })).toHaveCount(0);
  await expect(page.getByTestId("bubble-bot").filter({ hasText: SECOND })).toBeVisible();
  await expect(page.getByTestId("reply-chip")).toHaveText("#og-dev · thread");
});

test("Copy says Copied on its button for 2 seconds and in a toast over the box for 4 (the flow's Copy)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { last } = await twoAnswers(page);
  const copy = last.getByTestId("copy-answer");
  const shelf = page.getByTestId("composer-toasts");
  const toast = shelf.locator(".k-toast");
  await expect(toast).toHaveCount(0);

  await copy.click();
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n")).toBe(SECOND);
  await expect(copy).toHaveText("Copied");
  await expect(toast).toHaveText("Copied");
  // a screen reader hears it once, politely, from the shelf's own live region
  await expect(shelf.locator("[role=status]")).toHaveText("Copied");
  // it rises just above the box, as every toast of the box does
  const t = (await toast.boundingBox())!;
  const box = (await page.getByTestId("composer-box").boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(box.y + 0.5);

  // the button's word goes back after 2 seconds; the toast is still up then, and goes of itself after 4
  await expect(copy).toHaveText("Copy", { timeout: 4_000 });
  await expect(toast).toHaveText("Copied");
  await expect(toast).toHaveCount(0, { timeout: 6_000 });
});

test("the person's own message copies with Copied on its button only: the box's toast is the answer row's", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await twoAnswers(page);
  const prompt = page.getByTestId("bubble-user").filter({ hasText: "And yesterday?" });
  const copy = prompt.getByTestId("copy-prompt");
  await prompt.hover();
  await expect.poll(() => copy.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  await copy.click();
  await expect(copy).toHaveAttribute("aria-label", "Copied");
  await expect(page.getByTestId("composer-toasts").locator(".k-toast")).toHaveCount(0);
});

test("the finished answer is said politely once its turn is over, and the history a chat opens with is not", async ({ page }) => {
  await twoAnswers(page);
  const said = page.getByTestId("answer-said");
  await expect(said).toHaveAttribute("role", "status");
  await expect(said).toHaveText("Kami answered");
  await page.reload();
  await chatOpen(page);
  await expect(page.getByTestId("bubble-bot").filter({ hasText: SECOND })).toBeVisible();
  await expect(said).toHaveText("");
});

test("a letter typed in the box is only a letter: C and R work only with the focus in an answer", async ({ page }) => {
  await twoAnswers(page);
  const box = page.getByTestId("composer");
  await box.focus();
  await page.keyboard.type("cr");
  await expect(box).toHaveValue("cr");
  await expect(page.getByTestId("bubble-user").filter({ hasText: "And yesterday?" })).toHaveCount(1);
});
