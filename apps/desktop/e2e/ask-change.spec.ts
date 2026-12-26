// Change and Ask again on an approval card (item 237n), in the browser against the mock bridge's reply ask (`mock.ask` kind `reply`):
// Change opens an editor of the words only, Save and send revises the ask and then answers it, and what is sent is the edited words;
// Esc cancels with the focus back on Change; an ask that timed out offers Ask again, which brings a new card and leaves the old one.
import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { chatOpen } from "./start";
import { MOCK_PORT } from "./mockPort";

const SHOTS = process.env.CARDS_SHOTS || "test-results";
const FIRST = "Your order ships tomorrow.";
const EDITED = "Your order ships on Friday morning.";

/** One request to the mock bridge over its own websocket. */
async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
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
const calls = async (op: string) => (await mock("mock.calls")).calls.filter((c: any) => c.op === op);

async function open(page: Page) {
  await page.goto("/");
  await chatOpen(page);
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

// Clear the final test's unanswered Ask-again card from the shared mock bridge so subsequent specs on the same shard worker start clean.
test.afterAll(async () => {
  await mock("mock.reset");
});

test("Change edits the words, Save and send sends the edited words once, and the first words are never sent", async ({ page }) => {
  await open(page);
  await mock("mock.ask", { bot: "kami", kind: "reply" });
  const tl = page.getByTestId("timeline");
  const card = tl.getByTestId("card-approval");
  await expect(card).toContainText(FIRST);
  const change = card.getByTestId("card-change");
  // the act, Change, Not now, and the menu that holds the rest (item 380b)
  expect(await card.getByRole("button").evaluateAll((bs) => bs.map((b) => b.textContent || b.getAttribute("aria-label")))).toEqual(["Send it", "Change", "Not now", "More choices"]);

  // keyboard only: Change opens the editor on the words, Esc closes it with nothing sent and the focus back on Change
  await change.focus();
  await page.keyboard.press("Enter");
  const box = card.getByTestId("card-change-words");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(FIRST);
  await expect(card.getByRole("button", { name: "Send it", exact: true })).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(box).not.toBeFocused();
  await box.focus();
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(change).toBeFocused();
  expect(await calls("approval.revise")).toHaveLength(0);

  // Change again, edit, and Save and send with ⌘Enter
  await page.keyboard.press("Enter");
  await expect(box).toBeFocused();
  await box.fill(EDITED);
  await page.screenshot({ path: join(SHOTS, "ask-change-editor.png") });
  await page.keyboard.press("Meta+Enter");
  const line = tl.getByTestId("card-line").filter({ hasText: "Approved" });
  await expect(line).toBeVisible();
  await expect(line).toContainText(EDITED);
  // the editor that held the focus is gone: the line takes it, so a keyboard user is not left on the page body (CodeRabbit on #846)
  await expect(line).toBeFocused();
  await expect(tl.getByTestId("bubble-bot").last()).toContainText(`Sent the reply "${EDITED}"`);
  const revised = await calls("approval.revise");
  expect(revised.map((c: any) => [c.params.revision, c.params.words])).toEqual([[1, EDITED]]);
  const answered = await calls("approval.respond");
  expect(answered.map((c: any) => [c.params.choice, c.params.revision])).toEqual([["once", 2]]);
  await expect(page.getByText(`Sent the reply "${FIRST}"`)).toHaveCount(0);
});

test("an answer key pressed from the editor's buttons answers nothing", async ({ page }) => {
  await open(page);
  await mock("mock.ask", { bot: "kami", kind: "reply" });
  const card = page.getByTestId("timeline").getByTestId("card-approval");
  await card.getByTestId("card-change").click();
  await card.getByTestId("card-change-words").fill(EDITED);
  await card.getByTestId("card-change-save").focus();
  // 2 is the act and 1 is Not now on the card's own buttons, which are hidden while the editor is open
  await page.keyboard.press("2");
  await page.keyboard.press("1");
  expect(await calls("approval.respond")).toHaveLength(0);
  expect(await calls("approval.revise")).toHaveLength(0);
  await expect(card.getByTestId("card-change-words")).toHaveValue(EDITED);
});

test("an ask that times out while its words are being edited keeps the edit and sends nothing", async ({ page }) => {
  await open(page);
  const { request_id } = await mock("mock.ask", { bot: "kami", kind: "reply", timeout_ms: "held" });
  const tl = page.getByTestId("timeline");
  await tl.getByTestId("card-change").click();
  await tl.getByTestId("card-change-words").fill(EDITED);
  expect((await mock("mock.expire", { request_id })).expired).toBe(true);
  await expect(tl.getByTestId("card-line").filter({ hasText: "Timed out" })).toBeVisible();
  await expect(tl.getByTestId("card-change-words")).toHaveValue(EDITED);
  await expect(tl.getByTestId("card-change-save")).toBeDisabled();
  expect(await calls("approval.revise")).toHaveLength(0);
});

test("a Change refused because the ask changed meanwhile keeps the words in the box and says so", async ({ page }) => {
  await open(page);
  const { request_id } = await mock("mock.ask", { bot: "kami", kind: "reply" });
  const card = page.getByTestId("timeline").getByTestId("card-approval");
  await card.getByTestId("card-change").click();
  const box = card.getByTestId("card-change-words");
  await box.fill(EDITED);
  // the ask's words are changed on the runtime with no event to this page, so the press goes out from revision 1 and the runtime is
  // the one to refuse it
  await mock("mock.reviseQuiet", { request_id, words: "Someone else's words." });
  await card.getByTestId("card-change-save").click();
  await expect(card.getByTestId("card-change-err")).toContainText("This ask changed while you were editing");
  await expect(box).toHaveValue(EDITED);
  // the focus is back in the words, which can be edited again
  await expect(box).toBeFocused();
  await expect(box).toBeEditable();
  expect(await calls("approval.respond")).toHaveLength(0);
});

test("an ask that timed out offers Ask again, which brings a new card and leaves the old one timed out", async ({ page }) => {
  await open(page);
  const { request_id } = await mock("mock.ask", { bot: "kami", kind: "reply", timeout_ms: "held" });
  const tl = page.getByTestId("timeline");
  await expect(tl.getByTestId("card-approval")).toBeVisible();
  expect((await mock("mock.expire", { request_id })).expired).toBe(true);
  const timedOut = tl.getByTestId("card-line").filter({ hasText: "Timed out" });
  await expect(timedOut).toBeVisible();
  const again = tl.getByTestId("card-ask-again");
  await expect(again).toHaveText("Ask again");
  await page.screenshot({ path: join(SHOTS, "ask-again.png") });
  // from the keyboard: the button holds the focus while the new card is made, and the "Asked again" line that replaces it takes it
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(tl.getByTestId("card-asked-again")).toHaveText("Asked again");
  await expect(tl.getByTestId("card-asked-again")).toBeFocused();
  const fresh = tl.getByTestId("card-approval");
  await expect(fresh).toHaveCount(1);
  await expect(fresh).toContainText(FIRST);
  await expect(timedOut).toBeVisible();
  const asked = await calls("approval.ask_again");
  expect(asked.map((c: any) => c.params.request_id)).toEqual([request_id]);
  await page.screenshot({ path: join(SHOTS, "ask-again-done.png") });
});
