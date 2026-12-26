// Focused approval review dialog and accessible confirmation in Chromium (item #1152, UX B01):
// verifies Chat + Needs you review dialog metadata, revision-bumping edit invalidation (including Thai pickup text),
// cancelable hold-to-confirm (early release and pointer-exit cancel; deliberate hold + release inside confirms once),
// equivalent keyboard-only two-step confirmation with Escape disarm and trigger focus restoration, non-sending Decline,
// and Japanese locale parity with zero raw keys.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, needsStill, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const SHOTS = process.env.ACCESSIBLE_CONFIRM_SHOTS || "test-results";
const FIRST = "Your order ships tomorrow.";
const EDITED_TH = "รับของได้เวลา 17.30 น. ที่หน้าร้าน";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "ac1") res(msg);
    };
    ws.send(JSON.stringify({ id: "ac1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

const calls = async (op: string) => (await mock("mock.calls")).calls.filter((c: any) => c.op === op);

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(1270, 810);
  await page.screenshot({ path: join(SHOTS, name), animations: "disabled", caret: "initial" });
}

async function open(page: Page, theme: "light" | "dark" = "light") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await chatOpen(page);
  await startDone(page);
}

/** Opens Review from the waiting card in the chat, where it is in the card's menu (item 380b). */
async function reviewFromCard(page: Page): Promise<void> {
  const card = page.getByTestId("timeline").getByTestId("card-approval");
  await card.getByTestId("card-more").click();
  await card.getByTestId("card-review").click();
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

test.afterAll(async () => {
  await mock("mock.reset");
});

test("Chat Review shows full details, edit bumps revision and disarms, and hold-to-confirm cancels off-target before deliberate release confirms once", async ({ page }) => {
  await open(page, "light");
  await mock("mock.ask", { bot: "kami", kind: "reply" });

  const tl = page.getByTestId("timeline");
  const card = tl.getByTestId("card-approval");
  await expect(card).toContainText(FIRST);

  await reviewFromCard(page);

  const dialog = page.getByTestId("review-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h2")).toBeFocused();
  await expect(dialog.getByTestId("review-check-recipient")).toBeVisible();
  await expect(dialog.getByTestId("review-member")).not.toBeEmpty();
  await expect(dialog.getByTestId("review-source")).toBeVisible();
  await expect(dialog.getByTestId("review-effect")).toBeVisible();
  await expect(dialog.getByTestId("review-revision")).toHaveText("v1");
  await expect(dialog.getByTestId("review-words")).toHaveText(FIRST);

  await shot(page, "review-dialog-light.png");

  // Arm Step 1, then switch to Edit: editing disarms the prior confirmation and bumps revision on Save without sending.
  await dialog.getByTestId("review-confirm-step1").click();
  await expect(dialog.getByTestId("review-confirm-step2")).toBeVisible();

  await dialog.getByTestId("review-edit").click();
  await expect(dialog.getByTestId("review-confirm-step2")).toHaveCount(0);
  const box = dialog.getByTestId("review-edit-words");
  await expect(box).toBeFocused();
  await box.fill(EDITED_TH);
  await dialog.getByTestId("review-edit-save").click();

  await expect(dialog.getByTestId("review-revision")).toHaveText("v2");
  await expect(dialog.getByTestId("review-words")).toHaveText(EDITED_TH);
  await expect(dialog.getByTestId("review-words")).toHaveAttribute("lang", "th");
  await expect(dialog.getByTestId("review-confirm-step1")).toBeVisible();
  await expect(dialog.getByTestId("review-confirm-step2")).toHaveCount(0);
  expect(await calls("approval.respond")).toHaveLength(0);

  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "review-dialog-edited-dark.png");

  // 1) Early release on Hold cancels and sends nothing.
  const hold = dialog.getByTestId("review-confirm-hold");
  const holdBox = (await hold.boundingBox())!;
  expect(holdBox).not.toBeNull();
  const cx = holdBox.x + holdBox.width / 2;
  const cy = holdBox.y + holdBox.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
  await expect(hold).toHaveAttribute("data-phase", "idle");
  expect(await calls("approval.respond")).toHaveLength(0);

  // 2) Holding past threshold then sliding pointer off the target cancels and sends nothing.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await expect(hold).toHaveAttribute("data-phase", "held_ready");
  await page.mouse.move(holdBox.x - 40, holdBox.y - 40);
  await page.mouse.up();
  await expect(hold).toHaveAttribute("data-phase", "idle");
  expect(await calls("approval.respond")).toHaveLength(0);

  // 3) Deliberate hold completion followed by release inside target confirms strictly once at revision 2.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await expect(hold).toHaveAttribute("data-phase", "held_ready");
  await page.mouse.up();

  await expect(dialog.getByTestId("review-ended")).toBeVisible();
  const revised = await calls("approval.revise");
  expect(revised.map((c: any) => [c.params.revision, c.params.words])).toEqual([[1, EDITED_TH]]);
  const answered = await calls("approval.respond");
  expect(answered.map((c: any) => [c.params.choice, c.params.revision])).toEqual([["once", 2]]);
  await expect(tl.getByTestId("bubble-bot").last()).toContainText(EDITED_TH);
});

test("Needs you opens Review via keyboard, Escape restores focus, two-step keyboard confirms once, Decline sends deny, and Japanese renders cleanly", async ({ page }) => {
  await open(page, "light");
  await mock("mock.ask", { bot: "friren", kind: "reply" });

  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  await needsStill(page);

  // Review is in the card's menu there too (item 380b), reached by keys alone.
  const more = page.getByTestId("needs-row").getByTestId("card-more");
  const review = async () => {
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("card-review")).toBeVisible();
    await page.getByTestId("card-review").focus();
    await page.keyboard.press("Enter");
  };
  await review();

  const dialog = page.getByTestId("review-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h2")).toBeFocused();

  // Escape closes the dialog without sending and restores focus to the button that opened the menu.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(await calls("approval.respond")).toHaveLength(0);

  // Reopen, arm Step 1 via keyboard, disarm Step 2 via Escape (keeping dialog open), then confirm via keyboard two-step.
  await review();
  await expect(dialog).toBeVisible();
  const step1 = dialog.getByTestId("review-confirm-step1");
  await step1.focus();
  await page.keyboard.press("Enter");

  const step2 = dialog.getByTestId("review-confirm-step2");
  await expect(step2).toBeVisible();
  await expect(step2).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(step2).toHaveCount(0);
  await expect(step1).toBeFocused();
  expect(await calls("approval.respond")).toHaveLength(0);

  await page.keyboard.press("Enter");
  await expect(step2).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(dialog.getByTestId("review-ended")).toBeVisible();
  const answered = await calls("approval.respond");
  expect(answered.map((c: any) => [c.params.choice, c.params.revision])).toEqual([["once", 1]]);

  await dialog.getByTestId("review-back").click();
  await expect(dialog).toHaveCount(0);
  // the ask is over, and its card is the page's one line of it
  await expect(page.getByTestId("needs-ended")).toHaveCount(1);
  await expect(page.getByTestId("needs-row")).toHaveCount(0);

  // Decline sends deny and never approves.
  await mock("mock.reset");
  await open(page, "light");
  await mock("mock.ask", { bot: "kami", kind: "reply" });
  await reviewFromCard(page);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("review-decline").click();
  await expect(dialog.getByTestId("review-ended")).toBeVisible();
  const denied = await calls("approval.respond");
  expect(denied.map((c: any) => c.params.choice)).toEqual(["deny"]);

  // Japanese locale renders localized review labels with zero raw card.review.* keys.
  await mock("mock.reset");
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ja"));
  await open(page, "light");
  await mock("mock.ask", { bot: "kami", kind: "reply" });
  await reviewFromCard(page);
  await expect(dialog).toBeVisible();
  const body = await dialog.innerText();
  expect(body).not.toContain("card.review.");
  await shot(page, "review-dialog-ja.png");
});
