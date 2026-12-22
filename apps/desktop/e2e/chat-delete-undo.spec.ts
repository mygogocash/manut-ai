// Delete a chat with 8-second Undo and stop-running-turn confirmation (item 368; docs/design/redesign/flows/chat.md).
// Runs the real in-process Connected HttpRuntime over a stubbed desktop shell so sidebar, ⌘K search, RemoveConversation,
// PendingDeleteManager, ToastShelf, and the approval-core removal routes are exercised together end-to-end.
import { expect, test, type Page } from "@playwright/test";

const PORT = Number(process.env.MANUT_PORT || 5307);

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

const OWNER_A = "mos1.pilot-shop-a";
const OWNER_B = "mos1.pilot-shop-b";
const CHAT_1 = "cht-000000001-abc-00000001";
const CHAT_2 = "cht-000000002-abc-00000002";
const CHAT_B = "cht-000000003-abc-00000003";

type Call = { method?: string; path?: string; bearer?: string | null; body?: unknown };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function stubShell(page: Page, opts: { twoShops?: boolean } = {}) {
  await page.addInitScript(
    ({ ownerA, ownerB, chat1, chat2, chatB, twoShops }) => {
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: Call[]; __removeFail?: { status: number; json: unknown } };
      w.__calls = [];
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const shopA = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
      const shopB = { id: "pilot:shop-b", name: "Harbor Bakery", ownerName: "Fon" };
      const shops = twoShops ? [shopA, shopB] : [shopA];

      type ThreadRec = { id: string; shop: string; title: string; createdAt: string; updatedAt: string; messages: { id: string; from: string; text: string; at: string }[] };
      const threads: ThreadRec[] = [
        {
          id: chat1,
          shop: shopA.id,
          title: "Weekly price check",
          createdAt: iso(now - 60_000),
          updatedAt: iso(now - 30_000),
          messages: [
            { id: "m1", from: "owner", text: "Weekly price check", at: iso(now - 60_000) },
            { id: "m2", from: "buddy", text: "All prices match the sheet.", at: iso(now - 30_000) },
          ],
        },
        {
          id: chat2,
          shop: shopA.id,
          title: "Holiday promo plan",
          createdAt: iso(now - 120_000),
          updatedAt: iso(now - 90_000),
          messages: [
            { id: "m1", from: "owner", text: "Holiday promo plan", at: iso(now - 120_000) },
            { id: "m2", from: "buddy", text: "Drafted three holiday ideas.", at: iso(now - 90_000) },
          ],
        },
        ...(twoShops
          ? [
              {
                id: chatB,
                shop: shopB.id,
                title: "Bakery flour order",
                createdAt: iso(now - 60_000),
                updatedAt: iso(now - 30_000),
                messages: [
                  { id: "m1", from: "owner", text: "Bakery flour order", at: iso(now - 60_000) },
                  { id: "m2", from: "buddy", text: "Ordered 20 bags.", at: iso(now - 30_000) },
                ],
              },
            ]
          : []),
      ];

      const view = (c: ThreadRec) => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messageCount: c.messages.length });
      const removals = new Map<string, { request: { id: string; kind: string; revision: number; createdAt: number; expiresAt: number; detail: { action: string; tenant: string; shopName: string; threadId: string; title: string }; options: { id: string; label: string; effect: string }[] }; approve?: boolean; consumed?: boolean }>();
      let seq = 0;

      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++seq,
        invoke: async (cmd: string, args: { url?: string; method?: string; bearer?: string | null; body?: string | null }) => {
          if (cmd === "windows_bootstrap") return { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
          if (cmd === "api_session_read") {
            return JSON.stringify({ v: 1, origin: "https://dev.manut.xyz", tenant: "apple:owner-1", deviceId: "device-1", accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: now + 3_600_000, signedInAt: now });
          }
          if (cmd === "shop_cache_write" || cmd === "shop_cache_read" || cmd === "shop_cache_clear") return null;
          if (cmd !== "api_request") return null;
          const url = new URL(String(args.url));
          const body = args.body ? JSON.parse(args.body) : null;
          w.__calls.push({ method: args.method, path: url.pathname, bearer: args.bearer ?? null, body });
          const key = `${args.method} ${url.pathname}`;

          if (key === "GET /v1/shops") return reply(200, { shops: shops.map((s) => ({ ...s, role: "owner" })) });
          if (key === "POST /v1/shops/session") {
            const match = shops.find((s) => s.id === body?.shop);
            if (!match) return reply(404, { error: "not_found" });
            const token = match.id === shopA.id ? ownerA : ownerB;
            return reply(200, { shop: match, role: "owner", account: { id: "owner-account-1" }, session: { accessToken: token, expiresAt: iso(now + 30 * 86_400_000) } });
          }

          const currentShop = args.bearer === ownerA ? shopA : args.bearer === ownerB ? shopB : null;
          if (!currentShop) return reply(404, { error: "not_found" });

          if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state"), approvals: [] });
          if (key === "GET /v1/tasks") return reply(200, { tasks: [], next: null });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") return reply(200, { tenant: currentShop.id, team: { paused: false, since: null, members: ["nam"] }, routines: [] });
          if (key === "GET /v1/budget") return reply(200, { month: "2026-12", capSatang: 30_000, spentSatang: 0, heldSatang: 0, remainingSatang: 30_000 });
          if (key === "GET /v1/chat/model") return reply(200, { model: "claude-haiku-5-5", models: [] });
          if (key === "GET /v1/chat/threads") return reply(200, { threads: threads.filter((t) => t.shop === currentShop.id).map(view) });

          if (key === "POST /v1/chat/threads/removal") {
            const c = threads.find((x) => x.id === body?.id && x.shop === currentShop.id);
            if (!c) return reply(404, { error: "thread_not_found" });
            const id = `removal-${removals.size + 1}`;
            const request = {
              id,
              kind: "command",
              revision: 1,
              createdAt: Date.now(),
              expiresAt: Date.now() + 600_000,
              detail: { action: "chat.thread.remove", tenant: currentShop.id, shopName: currentShop.name, threadId: c.id, title: c.title },
              options: [
                { id: "remove", label: "Remove chat", effect: "approve" },
                { id: "keep", label: "Cancel", effect: "decline" },
              ],
            };
            removals.set(id, { request });
            return reply(200, { request });
          }

          if (key === "POST /v1/chat/threads/removal/decision") {
            const stored = removals.get(body?.approval);
            if (!stored) return reply(404, { error: "approval_not_found" });
            if (stored.approve !== undefined) return reply(409, { error: "already_decided" });
            stored.approve = body.approve;
            return reply(200, { decision: { requestId: body.approval, seenRevision: body.seenRevision, optionId: body.approve ? "remove" : "keep", role: "owner", decidedBy: "owner-account-1", decidedAt: Date.now() } });
          }

          if (key === "POST /v1/chat/threads/remove") {
            if (w.__removeFail) return reply(w.__removeFail.status, w.__removeFail.json);
            const stored = removals.get(body?.approval);
            if (!stored || stored.approve !== true) return reply(409, { error: "approval_required" });
            const at = threads.findIndex((x) => x.id === body?.id && x.shop === currentShop.id);
            if (at < 0) return reply(404, { error: "thread_not_found" });
            stored.consumed = true;
            threads.splice(at, 1);
            return reply(200, { id: body.id });
          }

          const one = /^\/v1\/chat\/threads\/([^/]+)$/.exec(url.pathname);
          if (args.method === "GET" && one) {
            const c = threads.find((x) => x.id === decodeURIComponent(one[1]!) && x.shop === currentShop.id);
            if (!c) return reply(404, { error: "thread_not_found" });
            return reply(200, { thread: view(c), messages: c.messages, next: null });
          }

          return reply(404, { error: "not_found" });
        },
      };
    },
    { ownerA: OWNER_A, ownerB: OWNER_B, chat1: CHAT_1, chat2: CHAT_2, chatB: CHAT_B, twoShops: !!opts.twoShops },
  );
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: Call[] }).__calls);
const decisions = async (page: Page) => (await calls(page)).filter((c) => c.path === "/v1/chat/threads/removal/decision");
const removes = async (page: Page) => (await calls(page)).filter((c) => c.path === "/v1/chat/threads/remove");
const sidebarRow = (page: Page, title: string) => page.getByTestId("sidebar").locator(".rec-li").filter({ hasText: title });

async function openDeleteDialog(page: Page, title: string) {
  const row = sidebarRow(page, title);
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByTestId("row-more").click();
  await page.getByTestId("row-menu").getByTestId("row-remove").click();
  const ask = page.getByTestId("remove-conversation");
  await expect(ask).toBeVisible();
  return ask;
}

test("hides chat from sidebar and ⌘K on confirm, and Undo within 8s restores it and declines approval", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(sidebarRow(page, "Weekly price check")).toBeVisible();
  await expect(sidebarRow(page, "Holiday promo plan")).toBeVisible();

  const ask = await openDeleteDialog(page, "Weekly price check");
  await expect(ask.getByTestId("remove-cancel")).toBeFocused();
  await ask.getByTestId("remove-yes").click();
  await expect(ask).toHaveCount(0);

  // Immediately hidden from sidebar, Undo toast visible, zero server deletion yet.
  await expect(sidebarRow(page, "Weekly price check")).toHaveCount(0);
  const toasts = page.getByTestId("toasts");
  await expect(toasts).toContainText("Chat deleted");
  await expect(toasts.locator("button.k-toast-act")).toHaveText("Undo");
  expect(await removes(page)).toEqual([]);
  expect(await decisions(page)).toEqual([]);

  // Hidden from ⌘K search immediately as well.
  await page.getByTestId("menu-search").click();
  const pal = page.getByTestId("palette");
  await expect(pal).toBeVisible();
  await pal.locator("input").fill("Weekly price");
  await expect(pal).not.toContainText("Weekly price check");
  await page.keyboard.press("Escape");
  await expect(pal).toHaveCount(0);

  // Clicking Undo restores the row in place, withdraws the toast, and declines the approval.
  await toasts.locator("button.k-toast-act").click();
  await expect(sidebarRow(page, "Weekly price check")).toBeVisible();
  const titles = await page.getByTestId("sidebar").locator(".sb-recent .rec-li .rec-t").allTextContents();
  expect(titles.slice(0, 2)).toEqual(["Weekly price check", "Holiday promo plan"]);
  await expect.poll(async () => (await decisions(page)).map((c) => c.body)).toEqual([
    { approval: "removal-1", seenRevision: 1, approve: false },
  ]);
  expect(await removes(page)).toEqual([]);

  // Restored chat is searchable in ⌘K again.
  await page.getByTestId("menu-search").click();
  await expect(pal).toBeVisible();
  await pal.locator("input").fill("Weekly price");
  await expect(pal).toContainText("Weekly price check");
});

test("commits permanent deletion after 8 seconds when Undo is not pressed", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(sidebarRow(page, "Weekly price check")).toBeVisible();

  const ask = await openDeleteDialog(page, "Weekly price check");
  await ask.getByTestId("remove-yes").click();
  await expect(ask).toHaveCount(0);
  await expect(sidebarRow(page, "Weekly price check")).toHaveCount(0);
  expect(await removes(page)).toEqual([]);

  // Wait for the 8-second Undo window to expire and commit.
  await expect.poll(async () => (await removes(page)).length, { timeout: 12_000 }).toBe(1);
  expect((await decisions(page)).map((c) => c.body)).toEqual([{ approval: "removal-1", seenRevision: 1, approve: true }]);
  expect((await removes(page)).map((c) => c.body)).toEqual([{ id: CHAT_1, approval: "removal-1" }]);
  await expect(sidebarRow(page, "Weekly price check")).toHaveCount(0);
});

test("restores row in place and shows error toast if commit fails after 8 seconds", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(sidebarRow(page, "Weekly price check")).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __removeFail: unknown }).__removeFail = { status: 500, json: { error: "server_error" } };
  });

  const ask = await openDeleteDialog(page, "Weekly price check");
  await ask.getByTestId("remove-yes").click();
  await expect(ask).toHaveCount(0);
  await expect(sidebarRow(page, "Weekly price check")).toHaveCount(0);

  await expect.poll(async () => (await removes(page)).length, { timeout: 12_000 }).toBe(1);
  await expect(sidebarRow(page, "Weekly price check")).toBeVisible();
  await expect(page.getByTestId("toasts")).toContainText("Couldn't delete. Try again.");
});

test("asks to stop a running turn first before hiding and starting Undo", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(sidebarRow(page, "Weekly price check")).toBeVisible();

  // Put Weekly price check into an active running turn via the store so live running detection and stop trigger end-to-end.
  await page.evaluate(async (threadId) => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): {
        dispatch(a: unknown): void;
        actions: { stopThread(bot: string, thread: string): Promise<void> };
      };
    };
    const store = mod.getStore();
    const w = window as unknown as { __stopped: string[] };
    w.__stopped = [];
    const orig = store.actions.stopThread;
    store.actions.stopThread = async (bot: string, thread: string) => {
      w.__stopped.push(`${bot}:${thread}`);
      return orig(bot, thread);
    };
    store.dispatch({ type: "event", now: Date.now(), ev: { event: "turn.start", bot: "buddy", session: threadId } });
  }, CHAT_1);

  const ask = await openDeleteDialog(page, "Weekly price check");
  await expect(ask.getByTestId("remove-title")).toHaveText("Stop and remove this chat?");
  await expect(ask.getByTestId("remove-body")).toContainText("still working");
  await expect(ask.getByTestId("remove-cancel")).toBeFocused();
  await expect(ask.getByTestId("remove-yes")).toHaveText("Stop and remove");

  await ask.getByTestId("remove-yes").click();
  await expect(ask).toHaveCount(0);
  await expect(sidebarRow(page, "Weekly price check")).toHaveCount(0);
  await expect(page.getByTestId("toasts")).toContainText("Chat deleted");

  const stopped = await page.evaluate(() => (window as unknown as { __stopped: string[] }).__stopped);
  expect(stopped).toEqual([`buddy:${CHAT_1}`]);
  expect(await removes(page)).toEqual([]);
});

test("workspace switch during 8-second Undo withdraws toast cleanly with no cross-shop leak", async ({ page }) => {
  await stubShell(page, { twoShops: true });
  await page.goto("/");
  await expect(sidebarRow(page, "Weekly price check")).toBeVisible();

  const ask = await openDeleteDialog(page, "Weekly price check");
  await ask.getByTestId("remove-yes").click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId("toasts")).toContainText("Chat deleted");

  // Switch workspace to Harbor Bakery before 8s elapses.
  await page.getByTestId("shop-switch").click();
  await page.getByRole("menuitemradio", { name: /Harbor Bakery/ }).click();

  await expect(sidebarRow(page, "Bakery flour order")).toBeVisible();
  await expect(page.getByTestId("toasts")).not.toContainText("Chat deleted");
  await expect(sidebarRow(page, "Weekly price check")).toHaveCount(0);

  // The outgoing shop's approval was declined and permanent removal was never sent.
  await expect.poll(async () => (await decisions(page)).map((c) => c.body)).toEqual([
    { approval: "removal-1", seenRevision: 1, approve: false },
  ]);
  expect(await removes(page)).toEqual([]);
});
