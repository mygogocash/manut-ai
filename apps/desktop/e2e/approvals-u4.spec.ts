// U4 Approvals browser checks (NeedsYou, ApproveEdit, ApproveLong, ApprovePost, ApproveMoney, ApproveBatch,
// ApproveAfter, ApproveHelper) in light + dark, English + Thai, at desktop (1440x900) and narrow (390x844),
// plus data-text="largest" readability and concentric card/panel/pill verification.
// When PLAYWRIGHT_OUT_DIR or MANUT_SHOTS is set, writes visual review PNGs there.
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { MOCK_PORT } from "./mockPort";
import { resetMock } from "./resetMock";
import { chatOpen, needsStill, startDone } from "./start";

const MOCK = MOCK_PORT;
const SHOT_DIR = process.env.MANUT_SHOTS || process.env.PLAYWRIGHT_OUT_DIR || "";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<{ ok: boolean; result: unknown }>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "u4") res(msg);
    };
    ws.send(JSON.stringify({ id: "u4", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

async function openApp(page: Page, opts: { theme: "light" | "dark"; lang: "en" | "th"; text?: "medium" | "largest" }) {
  await page.addInitScript(
    ({ theme, lang, text }) => {
      localStorage.setItem("manut.theme", theme);
      localStorage.setItem("manut.lang", lang);
      localStorage.removeItem("manut.side.hidden");
      localStorage.setItem("manut.look", JSON.stringify({ font: "manut", text: text ?? "medium" }));
    },
    opts,
  );
  await page.goto("/");
  await chatOpen(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", opts.theme);
  await startDone(page);
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(250);
  const path = SHOT_DIR ? (mkdirSync(SHOT_DIR, { recursive: true }), join(SHOT_DIR, `u4-${name}.png`)) : testInfo.outputPath(`u4-${name}.png`);
  await page.screenshot({ path, animations: "disabled", caret: "hide" });
}

async function assertFactOrder(card: Locator) {
  const ordered = await card.evaluate((el) => {
    const head = el.querySelector(".card-head");
    const body = el.querySelector('[data-testid="card-message"], [data-testid="card-command"], .card-batch-list');
    const facts = el.querySelector('[data-testid="card-facts"]');
    const acts = el.querySelector(".card-acts");
    const after = (a: Element | null, b: Element | null) =>
      a && b ? (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 : false;
    return {
      headBeforeBody: after(head, body),
      bodyBeforeActs: after(body, acts),
      factsValid: facts ? after(body, facts) && after(facts, acts) : true,
    };
  });
  expect(ordered).toEqual({ headBeforeBody: true, bodyBeforeActs: true, factsValid: true });
}

test.beforeEach(resetMock);
test.afterAll(resetMock);

test("NeedsYou, ApproveMoney, ApprovePost, ApproveEdit, ApproveLong, ApproveHelper, and ApproveAfter render with U4 fact order and concentric surfaces (EN + TH, light + dark, 1440x900)", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, { theme: "light", lang: "en" });

  await mock("mock.emit", {
    events: [
      { event: "turn.start", bot: "kami" },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-money",
        title: "Send this quotation?",
        command: "Email quotation 0418 to Khun Somchai",
        how: "Email, exact words",
        words: "Hello Khun Somchai, attached is the quotation for 25 tote packs. Valid through 15 Feb.",
        revision: 1,
        choices: ["once", "deny"],
        kind: "money",
        amount_satang: 875_000,
        member: "Ton",
        recipient: "Khun Somchai (Operations)",
      },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-post",
        title: "Post this to Facebook?",
        command: "Public post on Facebook page",
        how: "Public post, anyone can see it",
        words: "Weekend roast sampler pack. ฿450.00 per pack, orders open until 12 Feb.",
        revision: 1,
        choices: ["once", "deny"],
        kind: "public_post",
        member: "Ploy",
        recipient: "Northlight Studio Page",
      },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-long",
        title: "Send this reply to Khun Tawan?",
        command: "Send on LINE",
        how: "LINE message, exact words",
        words: Array.from({ length: 12 }, (_, i) => `${i + 1}. Workshop booking detail line for 18 Feb schedule with pickup notes.`).join("\n"),
        revision: 1,
        choices: ["once", "deny"],
        kind: "reply",
        member: "Nam",
        recipient: "Khun Tawan",
      },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-helper",
        title: "Refund Khun Krit ฿375.00",
        command: "Refund ฿375.00 for order ORD-509",
        choices: [],
        kind: "money",
        amount_satang: 37_500,
        member: "Ton",
        recipient: "Khun Krit",
        shop: { id: "pilot:b", name: "Cedar Craft Room", owner: "Nalin", role: "helper" },
        pass_on: true,
      },
    ],
  });

  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  const cards = page.getByTestId("card-approval");
  await expect(cards).toHaveCount(4);

  // Check concentric radii (28px outer card, 16px inner panel, pill button) and strict fact ordering.
  const moneyCard = cards.filter({ hasText: "Send this quotation?" });
  await assertFactOrder(moneyCard);
  await expect(moneyCard.getByTestId("card-amount")).toHaveText("฿8,750.00");
  await expect(moneyCard.getByTestId("card-recipient")).toHaveText("Khun Somchai (Operations)");
  const radii = await moneyCard.evaluate((el) => ({
    outer: getComputedStyle(el).borderRadius,
    inner: getComputedStyle(el.querySelector('[data-testid="card-message"]')!).borderRadius,
    btn: getComputedStyle(el.querySelector('[data-choice="once"]')!).borderRadius,
  }));
  expect(radii).toEqual({ outer: "28px", inner: "16px", btn: "999px" });

  // Helper card shows Owner only pill tag and zero approval choices.
  const helperCard = cards.filter({ hasText: "Refund Khun Krit" });
  await expect(helperCard.getByTestId("card-owner-tag")).toHaveText("Owner only");
  await expect(helperCard.locator("[data-choice]")).toHaveCount(0);

  // Long message shows "Read it all" first (black button, never sending unread words).
  const longCard = cards.filter({ hasText: "Send this reply to Khun Tawan?" });
  await expect(longCard.locator('[data-choice="once"]')).toHaveText("Read it all");

  // Wait for the M2 post-mount hold to settle so buttons show full resting contrast in screenshots.
  await needsStill(page);
  await capture(page, testInfo, "needs-en-light-1440");

  // Dark mode capture in English.
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await capture(page, testInfo, "needs-en-dark-1440");

  // ApproveEdit: open inline Change editor on the quotation card.
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await moneyCard.getByTestId("card-change").click();
  await expect(moneyCard.getByTestId("card-change-words")).toBeFocused();
  await capture(page, testInfo, "edit-en-light-1440");
  await moneyCard.getByTestId("card-change-cancel").click();
  await expect(moneyCard.getByTestId("card-message")).toBeVisible();

  // ReviewDialog: open from the More choices menu and verify satang amount + Escape close.
  await moneyCard.getByTestId("card-more").click();
  await page.getByTestId("card-review").click();
  await expect(page.getByTestId("review-dialog")).toBeVisible();
  await expect(page.getByTestId("review-amount")).toHaveText("฿8,750.00");
  await capture(page, testInfo, "review-en-light-1440");
  // Restore focus inside the dialog after capture()'s blur before testing Escape close.
  await page.locator('[data-testid="review-dialog"] h2').focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("review-dialog")).toHaveCount(0);

  // No horizontal overflow at 1440x900.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("Thai 1440x900 light + dark, ApproveBatch (#1340 words), ApproveAfter receipt, and 390x844 + largest text fit cleanly", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page, { theme: "light", lang: "th" });

  await mock("mock.emit", {
    events: [
      { event: "turn.start", bot: "kami" },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-th-b1",
        title: "ตอบคุณธนา",
        command: "ส่งทาง LINE: “ชุดสมุดโน้ตลายใหม่ยังมี ชุดละ ฿245.00 รับกี่ชุดดี”",
        how: "ส่งทาง LINE",
        words: "ชุดสมุดโน้ตลายใหม่ยังมี ชุดละ ฿245.00 รับกี่ชุดดี",
        revision: 1,
        choices: ["once", "deny"],
        kind: "reply",
        member: "Nam",
        member_id: "nam",
        recipient: "คุณธนา",
        batch_id: "u4-batch-th",
      },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-th-b2",
        title: "ตอบคุณมีน",
        command: "ส่งทาง LINE: “ส่งเชียงใหม่ได้ ถึงภายใน 14 ก.พ. ค่าส่ง ฿55.00”",
        how: "ส่งทาง LINE",
        words: "ส่งเชียงใหม่ได้ ถึงภายใน 14 ก.พ. ค่าส่ง ฿55.00",
        revision: 1,
        choices: ["once", "deny"],
        kind: "reply",
        member: "Nam",
        member_id: "nam",
        recipient: "คุณมีน",
        batch_id: "u4-batch-th",
      },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-th-money",
        title: "ส่งใบเสนอราคาชุดนี้ไหม",
        command: "อีเมลใบเสนอราคา 0418 ถึงคุณสมชาย",
        how: "อีเมล ตามข้อความนี้",
        words: "สวัสดีคุณสมชาย แนบใบเสนอราคาชุดกระเป๋าผ้า 25 ชุด ราคานี้ถึง 15 ก.พ.",
        revision: 1,
        choices: ["once", "deny"],
        kind: "money",
        amount_satang: 875_000,
        member: "Ton",
        member_id: "ton",
        recipient: "คุณสมชาย ฝ่ายปฏิบัติการ",
      },
    ],
  });

  await page.getByTestId("menu-needs").click();
  const batchCard = page.getByTestId("card-grouped-reply");
  await expect(batchCard).toBeVisible();
  await assertFactOrder(batchCard);
  // Honor #1340 Thai words: "ส่งทั้งคู่" + per-reply "แก้ก่อน".
  await expect(batchCard.getByTestId("card-batch-send")).toHaveText("ส่งทั้งคู่");
  await expect(batchCard.getByTestId("card-batch-change")).toHaveCount(2);

  const moneyCard = page.getByTestId("card-approval");
  await expect(moneyCard.getByTestId("card-facts")).toContainText("ยอดรวม");
  await expect(moneyCard.getByTestId("card-amount")).toHaveText("฿8,750.00");

  await needsStill(page);
  await capture(page, testInfo, "needs-th-light-1440");

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await capture(page, testInfo, "needs-th-dark-1440");

  // Answer a live ask to inspect ApproveAfter settled receipt on Needs you.
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await mock("mock.ask", { bot: "friren", kind: "reply", words: "ชุดแก้วเซรามิกรับวันศุกร์นี้ ราคา ฿715.00" });
  const liveCard = page.getByTestId("card-approval").filter({ hasText: "ชุดแก้วเซรามิก" });
  await expect(liveCard).toBeVisible();
  await needsStill(page);
  await liveCard.locator('[data-choice="once"]').click();
  await expect(page.getByTestId("needs-ended").getByTestId("card-line")).toBeVisible();
  await needsStill(page);
  await capture(page, testInfo, "after-th-light-1440");

  // 390x844 mobile viewport in Thai (light + dark) with sidebar collapsed, scrolled cleanly to top.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("menu-hide").click();
  await page.evaluate(() => {
    const body = document.querySelector(".mpage-body");
    if (body) body.scrollTop = 0;
  });
  await expect(batchCard).toBeVisible();
  const overflowTh390 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflowTh390).toBeLessThanOrEqual(1);
  await needsStill(page);
  await capture(page, testInfo, "needs-th-light-390");

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await capture(page, testInfo, "needs-th-dark-390");

  // 390x844 English + data-text="largest" (125%) check (re-emit mock events after reload).
  await resetMock();
  await openApp(page, { theme: "dark", lang: "en", text: "largest" });
  await mock("mock.emit", {
    events: [
      { event: "turn.start", bot: "kami" },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-en-b1",
        title: "Reply to Khun Thana",
        command: "Send on LINE",
        how: "Send on LINE",
        words: "Notebook starter sets are ready at ฿245.00 each.",
        revision: 1,
        choices: ["once", "deny"],
        kind: "reply",
        member: "Nam",
        member_id: "nam",
        recipient: "Khun Thana",
        batch_id: "u4-batch-en",
      },
      {
        event: "approval.request",
        bot: "kami",
        request_id: "u4-en-b2",
        title: "Reply to Khun Meen",
        command: "Send on LINE",
        how: "Send on LINE",
        words: "Delivery to Chiang Mai arrives by 14 Feb. Shipping is ฿55.00.",
        revision: 1,
        choices: ["once", "deny"],
        kind: "reply",
        member: "Nam",
        member_id: "nam",
        recipient: "Khun Meen",
        batch_id: "u4-batch-en",
      },
    ],
  });
  await page.getByTestId("menu-needs").click();
  await page.getByTestId("menu-hide").click();
  await expect(page.getByTestId("card-grouped-reply")).toBeVisible();
  await expect(page.getByTestId("card-batch-send")).toHaveText("Send both");
  const overflowEnLargest = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflowEnLargest).toBeLessThanOrEqual(1);
  await needsStill(page);
  await capture(page, testInfo, "needs-en-dark-largest-390");
});
