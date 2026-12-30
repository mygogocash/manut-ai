// UX U03 (#1131): Find older messages on demand and keep the reply destination visible.
// Exercises the real Connected runtime against a stubbed desktop shell with paged conversations:
// 1. Finding a match before the first loaded page, showing incomplete-history status until all pages load.
// 2. Recovering from a failed older-page request via scoped Try again without clearing existing matches or breaking keys.
// 3. Switching chats mid-search so a late older page or error cannot mutate the active result.
// 4. Carrying a visible, removable reply destination chip from Find (and ./chat) into the composer without posting text
//    or mutating another thread's or workspace's draft, and restoring the previous destination on removal.
// 5. All four supported locales (en, ko, ja, zh) and both themes (dark and light), with screenshots when MANUT_SHOTS is set.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DICT, LANGS, loadLang } from "../src/i18n";
import { modKey } from "./term-find-helpers";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";
const NOW = new Date("2026-11-24T03:00:00Z");

test.use({
  timezoneId: "Asia/Bangkok",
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

interface StubOpts {
  failBefore?: Record<string, number>;
  holdBefore?: string | null;
  holdReject?: boolean;
  theme?: "dark" | "light";
  lang?: (typeof LANGS)[number];
}

interface StageWindow {
  __calls: { method: string; path: string; query: string; body?: unknown }[];
  __releaseHeldOlder?: () => void;
  __heldOlderReady?: boolean;
  __heldOlderSettled?: boolean;
}

async function stubConnectedShell(page: Page, opts: StubOpts = {}) {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(
    ({ failBefore, holdBefore, holdReject, theme, lang }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      if (theme) localStorage.setItem("manut.theme", theme);
      if (lang) localStorage.setItem("manut.lang", lang);

      const w = window as unknown as StageWindow;
      w.__calls = [];
      w.__heldOlderReady = false;
      w.__heldOlderSettled = false;
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const shopA = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
      const shopB = { id: "pilot:shop-b", name: "Harbor Bakery", ownerName: "Fon" };
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const cache = new Map<string, string>();

      type Msg = { id: string; from: "owner" | "buddy"; text: string; at: string };
      type ThreadRec = { id: string; title: string; createdAt: string; updatedAt: string; messages: Msg[] };

      // Long conversation in Workspace A: 120 messages across 3 pages (m1..m20, m21..m70, m71..m120).
      const longMessages: Msg[] = Array.from({ length: 120 }, (_, idx) => {
        const n = idx + 1;
        let text = `Routine check item ${n}.`;
        if (n === 12) text = "The vintage-clause applies to seasonal boxes.";
        else if (n === 45) text = "Deposit is 30% upfront for custom orders.";
        else if (n === 115) text = "Please double-check the deposit schedule before Friday.";
        return {
          id: `m${n}`,
          from: n % 2 === 1 ? "owner" : "buddy",
          text,
          at: iso(now - (130 - n) * 60_000),
        };
      });

      const otherMessages: Msg[] = [
        { id: "m1", from: "owner", text: "When does the courier pick up?", at: iso(now - 20 * 60_000) },
        { id: "m2", from: "buddy", text: "The courier arrives at 15:00 sharp.", at: iso(now - 19 * 60_000) },
      ];

      const shopBMessages: Msg[] = [
        { id: "m1", from: "owner", text: "Update bakery menu.", at: iso(now - 10 * 60_000) },
        { id: "m2", from: "buddy", text: "Updated the sourdough list.", at: iso(now - 9 * 60_000) },
      ];

      const threadsByShop: Record<string, ThreadRec[]> = {
        [shopA.id]: [
          {
            id: "cht-long",
            title: "Order Policy",
            createdAt: iso(now - 130 * 60_000),
            updatedAt: iso(now - 5 * 60_000),
            messages: longMessages,
          },
          {
            id: "cht-other",
            title: "Delivery Schedule",
            createdAt: iso(now - 20 * 60_000),
            updatedAt: iso(now - 15 * 60_000),
            messages: otherMessages,
          },
        ],
        [shopB.id]: [
          {
            id: "cht-bakery",
            title: "Bakery Menu",
            createdAt: iso(now - 10 * 60_000),
            updatedAt: iso(now - 9 * 60_000),
            messages: shopBMessages,
          },
        ],
      };

      const view = (c: ThreadRec) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messageCount: c.messages.length,
      });

      const failedCounts: Record<string, number> = {};
      const shopFromBearer = (bearer: string | null | undefined) =>
        bearer === "mos1.shop-b" ? shopB.id : shopA.id;

      let cbSeq = 0;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++cbSeq,
        invoke: async (
          cmd: string,
          args: { url?: string; method?: string; bearer?: string | null; body?: string | null; key?: string; text?: string },
        ) => {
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
          if (cmd === "shop_cache_write") return void cache.set(String(args.key), String(args.text));
          if (cmd === "shop_cache_read") return cache.get(String(args.key)) ?? null;
          if (cmd !== "api_request") return null;

          const url = new URL(String(args.url));
          const parsedBody = args.body ? JSON.parse(args.body) : undefined;
          w.__calls.push({ method: args.method ?? "GET", path: url.pathname, query: url.search, body: parsedBody });
          const shopId = shopFromBearer(args.bearer);

          if (args.method === "GET" && url.pathname === "/v1/shops") {
            return reply(200, {
              shops: [
                { ...shopA, role: "owner" },
                { ...shopB, role: "owner" },
              ],
            });
          }
          if (args.method === "POST" && url.pathname === "/v1/shops/session") {
            const targetShop = parsedBody?.shopId === shopB.id ? shopB : shopA;
            const tok = targetShop.id === shopB.id ? "mos1.shop-b" : "mos1.shop-a";
            return reply(200, {
              shop: targetShop,
              role: "owner",
              account: { id: "owner-account-1" },
              session: { accessToken: tok, expiresAt: iso(now + 30 * 86_400_000) },
            });
          }
          if (args.method === "GET" && url.pathname === "/v1/chat/threads") {
            return reply(200, { threads: (threadsByShop[shopId] ?? []).map(view) });
          }
          if (args.method === "GET" && url.pathname.startsWith("/v1/chat/threads/")) {
            const id = decodeURIComponent(url.pathname.slice("/v1/chat/threads/".length));
            const thread = (threadsByShop[shopId] ?? []).find((t) => t.id === id);
            if (!thread) return reply(404, { error: "thread_not_found" });
            const before = url.searchParams.get("before");
            const limit = Number(url.searchParams.get("limit") || 50);

            if (before && holdBefore === before && !w.__heldOlderReady) {
              w.__heldOlderReady = true;
              await new Promise<void>((resolve) => {
                w.__releaseHeldOlder = resolve;
              });
              w.__heldOlderSettled = true;
              if (holdReject) return reply(503, { error: "older_unavailable" });
            }

            if (before && (failBefore[before] ?? 0) > (failedCounts[before] ?? 0)) {
              failedCounts[before] = (failedCounts[before] ?? 0) + 1;
              return reply(503, { error: "older_unavailable" });
            }

            const earlier = thread.messages.filter((m) => before === null || Number(m.id.slice(1)) < Number(before.slice(1)));
            const shown = earlier.slice(-limit);
            const next = earlier.length > limit ? shown[0]!.id : null;
            return reply(200, { thread: view(thread), messages: shown, next });
          }
          if (args.method === "POST" && url.pathname === "/v1/chat/messages") {
            const threadId = String(parsedBody?.thread ?? "");
            const text = String(parsedBody?.text ?? "").trim();
            const list = threadsByShop[shopId] ?? [];
            let thread = list.find((t) => t.id === threadId);
            if (!thread) {
              thread = { id: `cht-new-${list.length + 1}`, title: text.slice(0, 40) || "New chat", createdAt: iso(now), updatedAt: iso(now), messages: [] };
              list.unshift(thread);
            }
            const userMsg: Msg = { id: `m${thread.messages.length + 1}`, from: "owner", text, at: iso(now) };
            const botMsg: Msg = { id: `m${thread.messages.length + 2}`, from: "buddy", text: `Noted: ${text.slice(0, 30)}`, at: iso(now) };
            thread.messages.push(userMsg, botMsg);
            return reply(200, { thread: view(thread), message: userMsg, answer: botMsg, costSatang: 2 });
          }
          if (args.method === "GET" && url.pathname === "/v1/approvals") return reply(200, { state: "open", approvals: [] });
          if (args.method === "GET" && url.pathname === "/v1/tasks") return reply(200, { tasks: [], next: null });
          if (args.method === "GET" && url.pathname === "/v1/schedules") return reply(200, { schedules: [] });
          if (args.method === "GET" && url.pathname === "/v1/inbound/attention") return reply(200, { items: [] });
          if (args.method === "GET" && url.pathname === "/v1/routines") {
            return reply(200, { tenant: shopId, team: { paused: false, since: null, members: ["nam"] }, routines: [] });
          }
          if (args.method === "GET" && url.pathname === "/v1/chat/model") {
            return reply(200, {
              model: "claude-haiku-5-5",
              models: [{ id: "claude-haiku-5-5", inputMicrosUsd: 100_000, outputMicrosUsd: 500_000, inputSatangPerMillion: 350, outputSatangPerMillion: 1750 }],
            });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    {
      failBefore: opts.failBefore ?? {},
      holdBefore: opts.holdBefore ?? null,
      holdReject: opts.holdReject ?? false,
      theme: opts.theme ?? "dark",
      lang: opts.lang ?? null,
    },
  );
}

async function openThread(page: Page, threadId: string) {
  await page.evaluate(async (id) => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { openThread(bot: string, thread: string | null): Promise<boolean> } };
    };
    await mod.getStore().actions.openThread("buddy", id);
  }, threadId);
  await expect(page.getByTestId("thread-chat")).toHaveAttribute("data-thread", threadId);
}

async function openMainChat(page: Page) {
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { openThread(bot: string, thread: string | null): Promise<boolean> } };
    };
    await mod.getStore().actions.openThread("buddy", null);
  });
  await expect(page.getByTestId("thread-chat")).toHaveCount(0);
  await expect(page.getByTestId("composer")).toBeVisible();
}

async function openFind(page: Page) {
  await page.keyboard.press(`${await modKey(page)}+f`);
  await expect(page.getByTestId("chat-find")).toBeVisible();
  await expect(page.getByTestId("chat-find-input")).toBeFocused();
}

async function switchWorkspace(page: Page, shopId: string) {
  await page.evaluate(async (id) => {
    const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
      getStore(): { actions: { switchShop(shopId: string): Promise<void> } };
    };
    await mod.getStore().actions.switchShop(id);
  }, shopId);
}

const postCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as StageWindow).__calls.filter((c) => c.method === "POST" && c.path === "/v1/chat/messages"));

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

async function waitForApp(page: Page) {
  await page.goto("/");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
          getStore(): { getState(): { shops: { current: string | null }; threads: Record<string, unknown[]> } };
        };
        const st = mod.getStore().getState();
        return Boolean(st.shops.current && (st.threads.buddy?.length ?? 0) > 0);
      }),
    )
    .toBe(true);
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished),
    ),
  );
  await page.screenshot({ path: join(SHOTS, name) });
}

test("finds matches before the first loaded page, shows incomplete history, and marks completion once all pages load", async ({ page }) => {
  await stubConnectedShell(page);
  await waitForApp(page);
  await openThread(page, "cht-long");
  await expect(page.getByTestId("bubble-user").first()).toBeVisible();

  await openFind(page);
  // Before typing, incomplete-history indicator is visible because older pages are not yet loaded.
  await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-incomplete", "true");
  await expect(page.getByTestId("chat-find-older-text")).toHaveText("Older messages are not loaded yet");

  // Search a term that exists on page 1 (m115) AND page 2 (m45).
  await page.getByTestId("chat-find-input").fill("deposit");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
  await expect(page.getByTestId("chat-find-older-text")).toHaveText("More matches may exist in older messages");

  // Clicking Search older loads page 2, finds m45, focuses it, and keeps incomplete-history status (page 3 remains).
  await page.getByTestId("chat-find-older-btn").click();
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 2");
  await expect(page.getByTestId("timeline")).toContainText("Deposit is 30% upfront for custom orders.");
  await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-incomplete", "true");

  // Search a term that only exists on page 3 (m12, oldest page): Enter triggers on-demand older search and finishes all pages.
  await page.getByTestId("chat-find-input").fill("vintage-clause");
  await expect(page.getByTestId("chat-find-count")).toHaveText("No matches");
  await expect(page.getByTestId("chat-find-older-text")).toHaveText("Older messages have not been searched yet");
  await page.getByTestId("chat-find-input").press("Enter");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
  await expect(page.getByTestId("timeline")).toContainText("The vintage-clause applies to seasonal boxes.");
  await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-incomplete", "false");
  await expect(page.getByTestId("chat-find-older-text")).toHaveText("All messages searched");
  await expect(page.getByTestId("chat-find-older-btn")).toHaveCount(0);

  // Single polite live region inside Find bar.
  await expect(page.getByTestId("chat-find").locator('[aria-live="polite"]')).toHaveCount(1);
  expect(await fits(page)).toBe(true);
});

test("recovers from a failed older-page request with Try again while keeping existing matches and keyboard navigation", async ({ page }) => {
  await stubConnectedShell(page, { failBefore: { m71: 1 } });
  await waitForApp(page);
  await openThread(page, "cht-long");

  await openFind(page);
  await page.getByTestId("chat-find-input").fill("deposit");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");

  // First older-page request fails with 503: error and Try again appear, existing match stays navigable.
  await page.getByTestId("chat-find-older-btn").click();
  await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-state", "error");
  await expect(page.getByTestId("chat-find-retry")).toBeVisible();
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
  await expect(page.getByTestId("chat-find-next")).toBeEnabled();

  // Keyboard navigation on already-found matches still works during error state.
  await page.getByTestId("chat-find-input").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");

  // Triggering Try again via keyboard recovers cleanly and moves focus back to Find input before unmounting Retry.
  await page.getByTestId("chat-find-retry").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 2");
  await expect(page.getByTestId("chat-find-retry")).toHaveCount(0);
  await expect(page.getByTestId("chat-find-input")).toBeFocused();
});

test("switching chats mid-search invalidates the in-flight older page so a stale response cannot change the active result", async ({ page }) => {
  await stubConnectedShell(page, { holdBefore: "m71", holdReject: true });
  await waitForApp(page);
  await openThread(page, "cht-long");

  await openFind(page);
  await page.getByTestId("chat-find-input").fill("vintage-clause");
  await page.getByTestId("chat-find-older-btn").click();
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as StageWindow).__heldOlderReady))).toBe(true);
  await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-state", "loading");

  // Switch chats mid-search: Find closes for cht-long.
  await openThread(page, "cht-other");
  await expect(page.getByTestId("chat-find")).toHaveCount(0);

  // Open Find in cht-other and search for its own content.
  await openFind(page);
  await page.getByTestId("chat-find-input").fill("courier");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 2");

  // Release the stale in-flight failure from cht-long and wait on the deterministic stub signal (no sleep):
  // cht-other's active result stays completely untouched.
  await page.evaluate(() => (window as unknown as StageWindow).__releaseHeldOlder?.());
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as StageWindow).__heldOlderSettled))).toBe(true);
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 2");
  await expect(page.getByTestId("chat-find-older")).toHaveCount(0);
  await expect(page.getByTestId("chat-find-retry")).toHaveCount(0);
});

test("changing query while an older page is in flight inside the same Find bar keeps the active match from jumping", async ({ page }) => {
  await stubConnectedShell(page, { holdBefore: "m71", holdReject: false });
  await waitForApp(page);
  await openThread(page, "cht-long");

  await openFind(page);
  await page.getByTestId("chat-find-input").fill("vintage-clause");
  await page.getByTestId("chat-find-older-btn").click();
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as StageWindow).__heldOlderReady))).toBe(true);
  await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-state", "loading");

  // Change query in the same mounted Find bar before the older page resolves.
  await page.getByTestId("chat-find-input").fill("deposit");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
  await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-state", "idle");

  // Release the held older page (which ALSO contains "Deposit" on m45): the total count updates via DOM refresh,
  // but the active match stays on the page-1 match ("2 of 2") and does NOT jump to the older match ("1 of 2").
  await page.evaluate(() => (window as unknown as StageWindow).__releaseHeldOlder?.());
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as StageWindow).__heldOlderSettled))).toBe(true);
  await expect(page.getByTestId("timeline")).toContainText("Deposit is 30% upfront for custom orders.");
  await expect(page.getByTestId("chat-find-count")).toHaveText("2 of 2");
});

test("destination chip stays visible and removable until send, restores prior destination, and never leaks drafts across threads or workspaces", async ({ page }) => {
  await stubConnectedShell(page);
  await waitForApp(page);

  // Leave a private draft in Delivery Schedule (cht-other).
  await openThread(page, "cht-other");
  await page.getByTestId("composer").fill("Delivery draft stays private");

  // Switch to Order Policy (cht-long) and find an older message on page 2.
  await openThread(page, "cht-long");
  await openFind(page);
  await page.getByTestId("chat-find-input").fill("Deposit is 30%");
  await page.getByTestId("chat-find-older-btn").click();
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");

  // Closing Find without clicking Reply never sends anything and never adds a chip.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("chat-find")).toHaveCount(0);
  await expect(page.getByTestId("reply-dest-chip")).toHaveCount(0);
  expect(await postCalls(page)).toHaveLength(0);

  // Re-open Find, locate the older match, and choose Reply to carry the destination chip into the composer.
  await openFind(page);
  await page.getByTestId("chat-find-input").fill("Deposit is 30%");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
  await page.getByTestId("chat-find-reply").click();

  // Find closes, composer focuses, destination chip is visible and removable, and nothing was posted.
  await expect(page.getByTestId("chat-find")).toHaveCount(0);
  await expect(page.getByTestId("composer")).toBeFocused();
  await expect(page.getByTestId("reply-dest-chip")).toBeVisible();
  await expect(page.getByTestId("reply-dest-chip")).toContainText("Replying in Order Policy");
  await expect(page.getByTestId("reply-dest-excerpt")).toContainText("Deposit is 30% upfront for custom orders.");
  await expect(page.getByTestId("composer")).toHaveAttribute("placeholder", "Reply in Order Policy");
  expect(await postCalls(page)).toHaveLength(0);

  // Type a private draft in Order Policy.
  await page.getByTestId("composer").fill("Confirmed, keep 30% upfront.");
  expect(await postCalls(page)).toHaveLength(0);

  // Switch to Workspace B: Workspace A's destination chip and draft never appear in Workspace B,
  // including on the shared main chat key `buddy` present in both workspaces.
  await openMainChat(page);
  await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/chat/box/replyDestination.ts" as string)) as {
      setReplyDestination(key: string, input: { destination: string; targetChat: string; excerpt: string }): void;
    };
    mod.setReplyDestination("buddy", { destination: "Manut", targetChat: "buddy", excerpt: "Workspace A main match" });
  });
  await page.getByTestId("composer").fill("Workspace A main draft");
  await expect(page.getByTestId("reply-dest-chip")).toContainText("Workspace A main match");

  await switchWorkspace(page, "pilot:shop-b");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
          getStore(): { getState(): { shops: { current: string | null } } };
        };
        return mod.getStore().getState().shops.current;
      }),
    )
    .toBe("pilot:shop-b");
  await openMainChat(page);
  await expect(page.getByTestId("reply-dest-chip")).toHaveCount(0);
  await expect(page.getByTestId("composer")).toHaveValue("");

  // Switch back to Workspace A: both the shared `buddy` chat and Order Policy kept their Workspace A chips and drafts.
  await switchWorkspace(page, "pilot:shop-a");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
          getStore(): { getState(): { shops: { current: string | null }; threads: Record<string, unknown[]> } };
        };
        const st = mod.getStore().getState();
        return st.shops.current === "pilot:shop-a" && (st.threads.buddy?.length ?? 0) > 0;
      }),
    )
    .toBe(true);
  await openMainChat(page);
  await expect(page.getByTestId("reply-dest-chip")).toContainText("Workspace A main match");
  await expect(page.getByTestId("composer")).toHaveValue("Workspace A main draft");
  await page.getByTestId("reply-dest-remove").click();
  await expect(page.getByTestId("reply-dest-chip")).toHaveCount(0);

  await openThread(page, "cht-long");
  await expect(page.getByTestId("reply-dest-chip")).toContainText("Replying in Order Policy");
  await expect(page.getByTestId("composer")).toHaveValue("Confirmed, keep 30% upfront.");

  // Clearing the chip restores the previous destination, preserves composer focus and draft, and posts nothing.
  await page.getByTestId("reply-dest-remove").click();
  await expect(page.getByTestId("reply-dest-chip")).toHaveCount(0);
  await expect(page.getByTestId("composer")).toBeFocused();
  await expect(page.getByTestId("composer")).toHaveAttribute("placeholder", "Message Manut");
  await expect(page.getByTestId("composer")).toHaveValue("Confirmed, keep 30% upfront.");
  expect(await postCalls(page)).toHaveLength(0);

  // Delivery Schedule's draft was never touched or overwritten.
  await openThread(page, "cht-other");
  await expect(page.getByTestId("composer")).toHaveValue("Delivery draft stays private");

  // Explicit send WITH destination chip carries the quoted excerpt and clears the chip once sent.
  // Workspace switch reloaded page 1 only, so load page 2 again via Enter before choosing Reply.
  await openThread(page, "cht-long");
  await openFind(page);
  await page.getByTestId("chat-find-input").fill("Deposit is 30%");
  await page.getByTestId("chat-find-input").press("Enter");
  await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
  await page.getByTestId("chat-find-reply").click();
  await page.getByTestId("send").click();
  await expect.poll(async () => (await postCalls(page)).length).toBe(1);
  const sent = (await postCalls(page))[0]!.body as { thread?: string; text?: string };
  expect(sent.thread).toBe("cht-long");
  expect(sent.text).toBe("> Deposit is 30% upfront for custom orders.\n\nConfirmed, keep 30% upfront.");
  await expect(page.getByTestId("reply-dest-chip")).toHaveCount(0);

  // ThreadPicker (./chat) in main chat also surfaces a removable destination chip; removing restores current chat.
  await openMainChat(page);
  await page.getByTestId("composer").fill("./chat Follow up on policy");
  await expect(page.getByTestId("reply-dest-chip")).toHaveAttribute("data-kind", "new-thread");
  await expect(page.getByTestId("reply-dest-chip")).toContainText("New chat with Manut");
  await page.getByTestId("reply-dest-remove").click();
  await expect(page.getByTestId("reply-dest-chip")).toHaveCount(0);
  await expect(page.getByTestId("composer")).toBeFocused();
  await expect(page.getByTestId("composer")).toHaveValue("Follow up on policy");
});

test.describe("supports all locales without horizontal overflow", () => {
  for (const lang of LANGS) {
    test(`renders find-older states and destination chip cleanly in ${lang}`, async ({ page }) => {
      await loadLang(lang);
      await stubConnectedShell(page, { lang, failBefore: { m71: 1 } });
      await waitForApp(page);
      await openThread(page, "cht-long");
      await openFind(page);
      await page.getByTestId("chat-find-input").fill("deposit");
      await expect(page.getByTestId("chat-find-older-text"), lang).toHaveText(DICT[lang]["find.olderMayExist"]);
      await expect(page.getByTestId("chat-find-older-btn"), lang).toHaveAccessibleName(DICT[lang]["find.searchOlder"]);
      expect(await fits(page), `${lang}-incomplete`).toBe(true);

      await page.getByTestId("chat-find-older-btn").click();
      await expect(page.getByTestId("chat-find-retry"), lang).toHaveText(DICT[lang]["find.olderRetry"]);
      expect(await fits(page), `${lang}-error`).toBe(true);

      await page.getByTestId("chat-find-reply").click();
      await expect(page.getByTestId("reply-dest-chip"), lang).toContainText(DICT[lang]["cmp.replyDest"].replace("{place}", "Order Policy"));
      expect(await fits(page), `${lang}-chip`).toBe(true);
    });
  }
});

test.describe("screenshots (dark and light)", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  for (const theme of ["dark", "light"] as const) {
    test(`captures find-older states and destination chip in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 840 });
      await page.emulateMedia({ colorScheme: theme });
      await stubConnectedShell(page, { theme, failBefore: { m71: 1 } });
      await waitForApp(page);
      await openThread(page, "cht-long");

      // 1. Incomplete-history indicator on page 1 match.
      await openFind(page);
      await page.getByTestId("chat-find-input").fill("deposit");
      await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 1");
      await expect(page.getByTestId("chat-find-older")).toHaveAttribute("data-incomplete", "true");
      await shot(page, `ux-1131-incomplete-${theme}.png`);

      // 2. Failed older-page error with scoped Try again button.
      await page.getByTestId("chat-find-older-btn").click();
      await expect(page.getByTestId("chat-find-retry")).toBeVisible();
      await shot(page, `ux-1131-retry-${theme}.png`);

      // 3. Match found before the first loaded page after retry.
      await page.getByTestId("chat-find-retry").click();
      await expect(page.getByTestId("chat-find-count")).toHaveText("1 of 2");
      await shot(page, `ux-1131-older-match-${theme}.png`);

      // 4. Visible, removable reply destination chip in the composer.
      await page.getByTestId("chat-find-reply").click();
      await expect(page.getByTestId("reply-dest-chip")).toBeVisible();
      await page.getByTestId("composer").fill("Confirmed, keep 30% upfront.");
      await shot(page, `ux-1131-dest-chip-${theme}.png`);
    });
  }
});
