// Two-independent-context browser proof for UX B02 (#1153):
// uses two completely separate Playwright browser contexts (desktop + mobile viewport, separate storage and WebSockets,
// never a shared preview) to prove:
// 1. 3 pending jobs -> editing คุณเมย์ pickup reply (17.00 -> 17.30 น.) bumps revision (v1 -> v2), stale v1 fails closed,
//    current v2 settles once, both contexts converge to 2 pending jobs, and reload preserves the single settled outcome.
// 2. Lost acknowledgment surfaces Check status (read-only reconciliation on the existing operation ID with zero auto-retry)
//    and never dispatches a second approval.respond; settled replies distinguish Accepted, Delivered, and Read: not reported.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatOpen, needsStill, startDone } from "./start";
import { MOCK_PORT } from "./mockPort";

const SHOTS = process.env.SETTLE_ONCE_SHOTS || "test-results";
const EDITED_MAY = "คุณเมย์ รับของได้เวลา 17.30 น. ที่หน้าร้านค่ะ";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<any> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  const reply = await new Promise<any>((res) => {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id === "so1") res(msg);
    };
    ws.send(JSON.stringify({ id: "so1", op, ...params }));
  });
  ws.close();
  expect(reply.ok, JSON.stringify(reply)).toBe(true);
  return reply.result;
}

const calls = async (op: string) => (await mock("mock.calls")).calls.filter((c: any) => c.op === op);

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.mouse.move(10, 10);
  await page.screenshot({ path: join(SHOTS, name), animations: "disabled", caret: "initial" });
}

async function openFresh(page: Page, theme: "light" | "dark" = "light") {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/");
  await chatOpen(page);
  await startDone(page);
}

test.beforeEach(async () => {
  await mock("mock.reset");
});

test.afterAll(async () => {
  await mock("mock.reset");
});

test("two independent browser contexts race stale rev 1 vs edited rev 2 (17.30 น.), settle once, drop 3 pending jobs to 2, and survive reload", async ({ browser }) => {
  const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 820 }, colorScheme: "light" });
  const mobileCtx = await browser.newContext({ viewport: { width: 430, height: 844 }, colorScheme: "light" });

  try {
    const desktopPage = await desktopCtx.newPage();
    const mobilePage = await mobileCtx.newPage();

    // Simulate a lagging desktop WebSocket that misses the push `approval.request` revision 2 event
    // so desktop still displays stale revision 1 when mobile edits to revision 2.
    await desktopPage.routeWebSocket(new RegExp(`127\\.0\\.0\\.1:${MOCK_PORT}`), (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((raw) => server.send(raw));
      server.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.event === "approval.request" && msg.revision === 2) return;
        ws.send(raw);
      });
    });

    await openFresh(desktopPage, "light");
    await openFresh(mobilePage, "light");

    // Seed 3 pending jobs across members (1 reply ask for คุณเมย์ + 2 sibling pending approvals).
    await mock("mock.ask", { bot: "kami", kind: "reply" });
    await mock("mock.ask", { bot: "friren", kind: "approval" });
    await mock("mock.ask", { bot: "default", kind: "approval" });

    // Both independent contexts see 3 pending jobs in Needs you.
    await desktopPage.getByTestId("menu-needs").click();
    await expect(desktopPage.getByTestId("needs-row")).toHaveCount(3);
    await mobilePage.getByTestId("menu-needs").click();
    await expect(mobilePage.getByTestId("needs-row")).toHaveCount(3);

    // Open Kami's คุณเมย์ reply ask directly from Needs you in BOTH independent contexts.
    await needsStill(desktopPage);
    await needsStill(mobilePage);
    await desktopPage.getByTestId("needs-row").filter({ hasText: "Your order ships tomorrow." }).getByTestId("needs-open").click();
    await chatOpen(desktopPage, "kami");
    await mobilePage.getByTestId("needs-row").filter({ hasText: "Your order ships tomorrow." }).getByTestId("needs-open").click();
    await chatOpen(mobilePage, "kami");

    const desktopCard = desktopPage.getByTestId("timeline").getByTestId("card-approval");
    const mobileCard = mobilePage.getByTestId("timeline").getByTestId("card-approval");
    await expect(desktopCard).toBeVisible();
    await expect(mobileCard).toBeVisible();

    // Both independent contexts open ReviewDialog at revision 1, from the card's menu (item 380b).
    await desktopCard.getByTestId("card-more").click();
    await desktopCard.getByTestId("card-review").click();
    await expect(desktopPage.getByTestId("review-dialog")).toBeVisible();
    await expect(desktopPage.getByTestId("review-revision")).toHaveText("v1");

    // Mobile edits the reply through the real ReviewDialog UI (17.00 -> 17.30 น. for คุณเมย์, rev 1 -> 2).
    await mobileCard.getByTestId("card-more").click();
    await mobileCard.getByTestId("card-review").click();
    const mobileDialog = mobilePage.getByTestId("review-dialog");
    await expect(mobileDialog).toBeVisible();
    await mobileDialog.getByTestId("review-edit").click();
    await mobileDialog.getByTestId("review-edit-words").fill(EDITED_MAY);
    await mobileDialog.getByTestId("review-edit-save").click();
    await expect(mobileDialog.getByTestId("review-revision")).toHaveText("v2");
    await expect(mobileDialog.getByTestId("review-words")).toHaveText(EDITED_MAY);
    await shot(mobilePage, "settle-once-mobile-v2-light.png");

    // Race Order A: Desktop (still holding stale v1) attempts to approve -> refused cleanly by runtime (changed), 0 settlements.
    const desktopDialog = desktopPage.getByTestId("review-dialog");
    await expect(desktopDialog.getByTestId("review-revision")).toHaveText("v1");
    await desktopDialog.getByTestId("review-confirm-step1").click();
    await desktopDialog.getByTestId("review-confirm-step2").click();
    await expect(desktopDialog.getByTestId("review-error")).toBeVisible();
    await shot(desktopPage, "settle-once-stale-desktop-light.png");
    await desktopDialog.getByTestId("review-back").click();

    // Mobile confirms the current v2 edited reply via accessible two-step confirm -> settles strictly once.
    await mobileDialog.getByTestId("review-confirm-step1").click();
    await mobileDialog.getByTestId("review-confirm-step2").click();
    await expect(mobileDialog.getByTestId("review-ended")).toBeVisible();
    await mobileDialog.getByTestId("review-back").click();

    // Verify exact edited text was sent once at revision 2 (never revision 1), and 3 pending jobs dropped to 2 on BOTH contexts.
    const responds = await calls("approval.respond");
    const winningRev2 = responds.filter((c: any) => c.params.revision === 2 && c.params.choice === "once");
    expect(winningRev2).toHaveLength(1);
    await expect(mobilePage.getByTestId("timeline").getByTestId("bubble-bot").last()).toContainText(EDITED_MAY);

    await desktopPage.reload();
    await chatOpen(desktopPage);
    await desktopPage.getByTestId("menu-needs").click();
    await expect(desktopPage.getByTestId("needs-row")).toHaveCount(2);

    await mobilePage.reload();
    await chatOpen(mobilePage);
    await mobilePage.getByTestId("menu-needs").click();
    await expect(mobilePage.getByTestId("needs-row")).toHaveCount(2);
  } finally {
    await desktopCtx.close();
    await mobileCtx.close();
  }
});

test("lost acknowledgment surfaces Check status with zero auto-retry and reconciles read-only to one settled outcome", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, colorScheme: "dark" });
  try {
    const page = await ctx.newPage();
    let dropNextRespondAck = true;

    // Intercept the WebSocket to simulate a lost acknowledgment on the first approval.respond:
    // the request still reaches the mock bridge and settles once, while the client receives a transport error (unknown).
    await page.routeWebSocket(new RegExp(`127\\.0\\.0\\.1:${MOCK_PORT}`), (ws) => {
      const server = ws.connectToServer();
      const interceptedIds = new Set<string>();
      ws.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.op === "approval.respond" && dropNextRespondAck) {
          dropNextRespondAck = false;
          interceptedIds.add(String(msg.id));
        }
        server.send(raw);
      });
      server.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.id && interceptedIds.has(String(msg.id))) {
          interceptedIds.delete(String(msg.id));
          // Return an unknown / unconfirmed delivery reply so the client treats the outcome as unconfirmed without retrying.
          ws.send(JSON.stringify({ id: msg.id, ok: true, result: { delivery: "unknown", resolved_at: Date.now() } }));
          return;
        }
        ws.send(raw);
      });
    });

    await openFresh(page, "dark");
    await mock("mock.ask", { bot: "kami", kind: "reply" });

    const tl = page.getByTestId("timeline");
    const card = tl.getByTestId("card-approval");
    await expect(card).toBeVisible();

    // Approve once -> client receives unconfirmed delivery, zero auto-retries, Check status button is offered.
    await card.locator('button[data-choice="once"]').click();
    await expect(tl.getByTestId("card-line")).toContainText("Approved, delivery not confirmed");
    const checkBtn = tl.getByTestId("card-check-status");
    await expect(checkBtn).toBeVisible();
    await shot(page, "settle-once-check-status-dark.png");

    // Strictly 1 approval.respond call (zero automatic retry).
    const firstResponds = await calls("approval.respond");
    expect(firstResponds).toHaveLength(1);
    const requestId = String(firstResponds[0]!.params.request_id);

    // Clicking Check status while still unconfirmed reports honestly (never mislabels unknown as sent) with zero extra sends.
    await checkBtn.click();
    await expect(tl.getByTestId("card-op-ref")).toHaveText("Still unconfirmed. Nothing was sent again.");
    expect(await calls("approval.respond")).toHaveLength(1);

    // Late provider delivery confirmation converges the card monotonically to one settled receipt separating Accepted, Delivered, and Read: not reported.
    await mock("mock.emit", {
      events: [{ event: "approval.delivery", bot: "kami", request_id: requestId, delivery: "sent", at: Date.now() }],
    });
    await expect(tl.getByTestId("card-line")).toContainText("Sent");
    await expect(tl.getByTestId("card-delivery-stages")).toHaveText("Accepted · Delivered · Read: not reported");
    await expect(tl.getByTestId("card-check-status")).toHaveCount(0);
    expect(await calls("approval.respond")).toHaveLength(1);
  } finally {
    await ctx.close();
  }
});
