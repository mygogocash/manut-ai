// Grouped reply approval card (item 383d; docs/design/team-first/README.md "383d", flows/approvals.md):
// up to three replies prepared together by one member for different customers share one approval card,
// each shown whole and settled individually through approval-core. Never groups two asks for the same
// customer, never exceeds three, never groups money/posts/commands, and never offers "Approve all".
//
// Shots: MANUT_SHOTS=<dir> -> grouped-replies-{2-chat,2-needs,partial,narrow-en,narrow-th}.png
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { inLanguage, LANGS, type Lang } from "./home-news";
import { openChat } from "./start";
import { tokenColor } from "./tokens";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

type Call = { method?: string; path?: string; body?: unknown };

interface StubAsk {
  id: string;
  kind?: string;
  recipient: string;
  text: string;
  batchId?: string;
  member?: string;
  outcome?: "ok" | "expired" | "changed";
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `grouped-replies-${name}.png`) });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function stubConnected(page: Page, asks: StubAsk[]) {
  await page.addInitScript(
    ({ asks }) => {
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: Call[] };
      w.__calls = [];
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const shop = { id: "pilot:shop-a", name: "Ban Khanom", ownerName: "Fon" };
      const options = [
        { id: "approve", label: "Approve", effect: "approve" },
        { id: "decline", label: "Decline", effect: "decline" },
      ];
      const task = {
        task: {
          id: "task-nam-1",
          title: "Reply to waiting customers",
          objective: "Draft replies to waiting LINE customers",
          state: "waitingForAuthorization",
          location: "cloud",
          funding: "cloudBYOK",
          criteria: [],
          createdAt: iso(now - 600_000),
          updatedAt: iso(now - 60_000),
          tenantId: shop.id,
        },
        events: [{ seq: 1, kind: "created", at: iso(now - 600_000), rev: 1, via: "put" }],
        actions: [],
        attempts: [
          {
            id: "att-nam-1",
            executorId: "nam",
            status: "done",
            outcome: "awaiting_owner",
            reason: "",
            claimedAt: iso(now - 300_000),
            finishedAt: iso(now - 60_000),
            deadline: null,
            leaseUntil: null,
            handedTo: null,
            costSatang: null,
            tokens: null,
            model: "",
            skippedAt: null,
          },
        ],
        attemptsTruncated: false,
        drafts: [],
      };
      const decided = new Set<string>();
      const approvalEntries = asks.map((a, idx) => ({
        taskId: "task-nam-1",
        record: {
          status: "pending",
          request: {
            id: a.id,
            kind: a.kind ?? "reply",
            attemptId: "att-nam-1",
            options,
            revision: 1,
            createdAt: now - (asks.length - idx) * 60_000,
            expiresAt: now + 86_400_000,
            detail: {
              actionId: a.id,
              operationType: (a.kind ?? "reply") === "reply" ? "line.message.push" : "shopee.refund",
              targetResourceId: "bot-user-1",
              recipient: a.recipient,
              text: a.text,
              ...(a.batchId ? { batchId: a.batchId } : {}),
            },
          },
        },
        standing: { state: "open", reason: "waiting" },
      }));

      let n = 0;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++n,
        invoke: async (cmd: string, args: { url?: string; method?: string; bearer?: string | null; body?: string | null }) => {
          if (cmd === "windows_bootstrap") {
            return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
          }
          if (cmd === "api_session_read") {
            return JSON.stringify({
              v: 1,
              origin: "https://dev.manut.xyz",
              tenant: "apple:owner-1",
              deviceId: "device-1",
              accessToken: "access-1",
              refreshToken: "refresh-1",
              accessExpiresAt: now + 3_600_000,
              signedInAt: now,
            });
          }
          if (cmd === "shop_cache_write" || cmd === "shop_cache_read" || cmd === "shop_cache_clear") return null;
          if (cmd !== "api_request") return null;
          const url = new URL(String(args.url));
          const body = args.body ? JSON.parse(args.body) : null;
          w.__calls.push({ method: args.method, path: url.pathname, body });
          const key = `${args.method} ${url.pathname}`;
          if (key === "GET /v1/shops") return reply(200, { shops: [{ ...shop, role: "owner" }] });
          if (key === "POST /v1/shops/session") {
            return reply(200, {
              shop,
              role: "owner",
              session: { accessToken: "mos1.shop-a", expiresAt: iso(now + 30 * 86_400_000) },
              account: { id: "owner-1" },
            });
          }
          if (key === "POST /v1/feed/ticket") return reply(404, { error: "not_found" });
          if (key === "GET /v1/tasks") return reply(200, { tasks: [task] });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") {
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          }
          if (key === "GET /v1/chat/threads") return reply(200, { threads: [] });
          if (key === "GET /v1/chat/models") return reply(200, { models: [], current: "" });
          if (key === "GET /v1/approvals") {
            const state = url.searchParams.get("state");
            if (state === "recent") return reply(200, { state, approvals: [] });
            return reply(200, { state, approvals: approvalEntries.filter((e) => !decided.has(e.record.request.id)) });
          }
          const dec = /^\/v1\/approvals\/([^/]+)\/decision$/.exec(url.pathname);
          if (args.method === "POST" && dec) {
            const id = decodeURIComponent(dec[1]);
            const spec = asks.find((x) => x.id === id);
            if (spec?.outcome === "expired") {
              decided.add(id);
              return reply(409, { error: "expired", result: { ok: false, refused: "expired", expiredAt: now - 1_000 } });
            }
            if (spec?.outcome === "changed") {
              return reply(409, { error: "changed", result: { ok: false, refused: "changed", currentRevision: 2 } });
            }
            decided.add(id);
            return reply(200, {
              result: {
                ok: true,
                decision: { requestId: id, optionId: body?.optionId, seenRevision: body?.seenRevision, decidedBy: "owner-1", role: "owner", decidedAt: Date.now() },
              },
              action: "confirmed",
            });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    { asks },
  );
}

const decisions = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __calls: Call[] }).__calls
      .filter((c) => c.method === "POST" && /^\/v1\/approvals\/[^/]+\/decision$/.test(c.path ?? ""))
      .map((c) => [c.path, c.body]),
  );

test("groups 2 replies on chat and Needs you with Mangosteen Send both, settling each individually", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await stubConnected(page, [
    { id: "rep-1", recipient: "Khun Anong", text: "Yes, we do. It takes 2 days and costs 60 baht.", batchId: "batch-nam-1" },
    { id: "rep-2", recipient: "Khun Beam", text: "We open at 8:00 tomorrow. Shall I keep a box for you?", batchId: "batch-nam-1" },
  ]);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();

  // Needs you renders the grouped card as well.
  await page.getByTestId("menu-needs").click();
  const needsCard = page.getByTestId("card-grouped-reply");
  await expect(needsCard).toBeVisible();
  await expect(needsCard).toContainText("Send these 2 replies on LINE?");
  await expect(needsCard).not.toContainText("Approve all");
  await expect(needsCard.getByTestId("card-batch-send")).toHaveText("Send both");
  await shot(page, "2-needs");

  // Open Manut's chat and verify Mangosteen color + settle both individually.
  await openChat(page, "buddy", "Manut");
  const card = page.getByTestId("timeline").getByTestId("card-grouped-reply");
  await expect(card).toBeVisible();
  const sendBtn = card.getByTestId("card-batch-send");
  await expect(sendBtn).toHaveText("Send both");
  const bg = await sendBtn.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).toBe(await tokenColor(page, "--aui-yes"));
  await shot(page, "2-chat");

  await sendBtn.click();
  const summary = page.getByTestId("timeline").getByTestId("card-batch-summary");
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("All 2 sent");
  await expect(summary).toContainText("Khun Anong");
  await expect(summary).toContainText("Khun Beam");
  expect(await decisions(page)).toEqual([
    ["/v1/approvals/rep-1/decision", { optionId: "approve", seenRevision: 1 }],
    ["/v1/approvals/rep-2/decision", { optionId: "approve", seenRevision: 1 }],
  ]);
});

test("gates a clipped reply behind Read it all + 700ms hold, excludes an expired reply, and reports '2 of 3 sent'", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  const longReply = Array.from({ length: 10 }, (_, i) => `Line ${i + 1} of the delivery details for Khun Anong.`).join("\n");
  await stubConnected(page, [
    { id: "rep-1", recipient: "Khun Anong", text: longReply, batchId: "batch-nam-2" },
    { id: "rep-2", recipient: "Khun Beam", text: "We open at 8:00 tomorrow.", batchId: "batch-nam-2", outcome: "expired" },
    { id: "rep-3", recipient: "Khun Mali", text: "200 baht for two boxes.", batchId: "batch-nam-2" },
  ]);
  await page.goto("/");
  await openChat(page, "buddy", "Manut");
  const card = page.getByTestId("timeline").getByTestId("card-grouped-reply");
  const sendBtn = card.getByTestId("card-batch-send");
  await expect(sendBtn).toHaveText("Read it all");
  await expect(sendBtn).toHaveAttribute("aria-expanded", "false");
  const readBg = await sendBtn.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(readBg).not.toBe(await tokenColor(page, "--aui-yes"));

  // Freeze the browser clock right before expanding so the 700ms hold is measured cleanly to the millisecond.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await sendBtn.click({ force: true });
  await expect(sendBtn).toHaveText("Send 3 replies");
  await expect(sendBtn).toHaveAttribute("aria-disabled", "true");
  await page.clock.runFor(699);
  await expect(sendBtn).toHaveAttribute("aria-disabled", "true");
  await sendBtn.click({ force: true });
  await card.focus();
  await page.keyboard.press("2");
  expect(await decisions(page)).toEqual([]);

  // At 700ms the hold lifts and keyboard 2 settles all 3; r2 expired so card reports 2 of 3 sent.
  await page.clock.runFor(1);
  await page.clock.resume();
  await expect(sendBtn).not.toHaveAttribute("aria-disabled", "true");
  await card.focus();
  await page.keyboard.press("2");
  const summary = page.getByTestId("timeline").getByTestId("card-batch-summary");
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("2 of 3 sent");
  await expect(summary).toContainText("Khun Beam");
  await expect(summary).toContainText("Expired · Not sent");
  await shot(page, "partial");
});

test("excludes a reply that changed on the server and reports which one changed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await stubConnected(page, [
    { id: "rep-1", recipient: "Khun Anong", text: "Reply one.", batchId: "batch-nam-3" },
    { id: "rep-2", recipient: "Khun Beam", text: "Reply two.", batchId: "batch-nam-3", outcome: "changed" },
    { id: "rep-3", recipient: "Khun Mali", text: "Reply three.", batchId: "batch-nam-3" },
  ]);
  await page.goto("/");
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("timeline").getByTestId("card-batch-send").click();
  const summary = page.getByTestId("timeline").getByTestId("card-batch-summary");
  await expect(summary).toContainText("2 of 3 sent");
  await expect(summary).toContainText("Khun Beam");
  await expect(summary).toContainText("Changed since you saw it · Not sent");
});

test("never merges two replies for the same customer, caps batches at 3, and leaves money standalone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await stubConnected(page, [
    // Duplicate customer in batch-dup -> both stay standalone.
    { id: "dup-1", recipient: "Khun Anong", text: "First to Anong.", batchId: "batch-dup" },
    { id: "dup-2", recipient: "khun anong", text: "Second to Anong.", batchId: "batch-dup" },
    // 4 replies for distinct customers in batch-four -> 3 grouped + 1 standalone.
    { id: "f-1", recipient: "Khun A", text: "One.", batchId: "batch-four" },
    { id: "f-2", recipient: "Khun B", text: "Two.", batchId: "batch-four" },
    { id: "f-3", recipient: "Khun C", text: "Three.", batchId: "batch-four" },
    { id: "f-4", recipient: "Khun D", text: "Four.", batchId: "batch-four" },
    // Money ask with same batchId -> stays standalone.
    { id: "m-1", kind: "money", recipient: "Order #104", text: "Refund", batchId: "batch-four" },
  ]);
  await page.goto("/");
  await openChat(page, "buddy", "Manut");
  const tl = page.getByTestId("timeline");
  await expect(tl.getByTestId("card-grouped-reply")).toHaveCount(1);
  await expect(tl.getByTestId("card-grouped-reply").getByTestId("card-batch-item")).toHaveCount(3);
  // 2 dup + 1 overflow (f-4) + 1 money (m-1) = 4 standalone approval cards.
  await expect(tl.getByTestId("card-approval")).toHaveCount(4);
});

test("fits cleanly at 900x600 with no overflow across all 5 languages", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await stubConnected(page, [
    { id: "rep-1", recipient: "Khun Anong Srisuk", text: "Yes, we deliver to Chiang Mai in 2 days.", batchId: "batch-lang" },
    { id: "rep-2", recipient: "Khun Beam Wongsawat", text: "We open at 8:00 tomorrow morning.", batchId: "batch-lang" },
  ]);
  await page.goto("/");
  await openChat(page, "buddy", "Manut");
  for (const lang of Object.keys(LANGS) as Lang[]) {
    await inLanguage(page, lang);
    const card = page.getByTestId("timeline").getByTestId("card-grouped-reply");
    await expect(card).toBeVisible();
    const fit = await card.evaluate((el) => {
      const cardRect = el.getBoundingClientRect();
      const buttons = [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
      const outOfBounds = buttons.some((r) => r.right > cardRect.right + 1 || r.left < cardRect.left - 1);
      return { overflow: el.scrollWidth - el.clientWidth, outOfBounds };
    });
    expect(fit.overflow, `${lang} horizontal overflow`).toBeLessThanOrEqual(1);
    expect(fit.outOfBounds, `${lang} button outside card`).toBe(false);
    if (lang === "en" || lang === "th") await shot(page, `narrow-${lang}`);
  }
});
