// Manut may suggest a job (item 383e; docs/design/team-first/README.md, "383e"; $HO/drawings/Manut.png):
// one suggestion at a time in Manut's main chat from dates and what the team already knows, waiting for the
// owner's word, keeping "Not yet" across reloads, opening accepted work in a persisted chat listed in Recents,
// showing real HttpRuntime refusals cleanly, never shown to helpers, black primary button (never Mangosteen),
// and zero overflow at 1280x880 and 900x600 across all five languages.
//
// Shots: MANUT_SHOTS=<dir> -> manut-suggestion-{season-en,accepted,narrow-en,narrow-th}.png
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

interface StubSuggestion {
  key: string;
  reason: "upcoming_date" | "yesterday_sales" | "waiting_customer";
  event?: string;
  daysUntil?: number;
  day?: string;
  waitingCount?: number;
  customerName?: string;
  job: { kind: "post" | "daily_summary" | "reply"; member: "pim" | "ton" | "nam" };
}

const SEASON_SUG: StubSuggestion = {
  key: "season:new_year:2027",
  reason: "upcoming_date",
  event: "new_year",
  daysUntil: 12,
  job: { kind: "post", member: "pim" },
};

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `manut-suggestion-${name}.png`) });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function stubConnected(
  page: Page,
  opts: {
    role?: "owner" | "helper";
    suggestion?: StubSuggestion | null;
    acceptErrors?: { status: number; json: Record<string, unknown> }[];
  } = {},
) {
  const role = opts.role ?? "owner";
  const suggestion = opts.suggestion === undefined ? SEASON_SUG : opts.suggestion;
  const acceptErrors = opts.acceptErrors ?? [];
  await page.addInitScript(
    ({ role, suggestion, acceptErrors }) => {
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: Call[] };
      w.__calls = [];
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const shop = { id: "pilot:shop-a", name: "Ban Khanom", ownerName: "Fon" };
      const STORAGE_KEY = "manut.e2e.suggestions.dismissed";
      const THREADS_KEY = "manut.e2e.suggestions.threads";
      const TASKS_KEY = "manut.e2e.suggestions.tasks";
      const readJson = <T,>(k: string, fallback: T): T => {
        try {
          const raw = sessionStorage.getItem(k);
          return raw ? (JSON.parse(raw) as T) : fallback;
        } catch {
          return fallback;
        }
      };
      const writeJson = (k: string, v: unknown) => sessionStorage.setItem(k, JSON.stringify(v));
      const readDismissed = () => readJson<Record<string, string>>(STORAGE_KEY, {});
      const markDismissed = (k: string, how: string) => {
        const cur = readDismissed();
        cur[k] = how;
        writeJson(STORAGE_KEY, cur);
      };
      let acceptIdx = 0;

      let n = 0;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++n,
        invoke: async (cmd: string, args: { url?: string; method?: string; body?: string | null }) => {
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
          if (key === "GET /v1/shops") return reply(200, { shops: [{ ...shop, role }] });
          if (key === "POST /v1/shops/session") {
            return reply(200, {
              shop,
              role,
              session: { accessToken: "mos1.shop-a", expiresAt: iso(now + 30 * 86_400_000) },
              account: { id: "owner-1" },
            });
          }
          if (key === "POST /v1/feed/ticket") return reply(404, { error: "not_found" });
          if (key === "GET /v1/tasks") return reply(200, { tasks: readJson<unknown[]>(TASKS_KEY, []) });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") {
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          }
          if (key === "GET /v1/chat/threads") {
            const threads = readJson<{ thread: Record<string, unknown>; messages: unknown[] }[]>(THREADS_KEY, []);
            return reply(200, { threads: threads.map((x) => x.thread) });
          }
          const oneThread = /^\/v1\/chat\/threads\/([^/]+)$/.exec(url.pathname);
          if (args.method === "GET" && oneThread) {
            const tid = decodeURIComponent(oneThread[1]!);
            const found = readJson<{ thread: { id: string }; messages: unknown[] }[]>(THREADS_KEY, []).find((x) => x.thread.id === tid);
            if (!found) return reply(404, { error: "thread_not_found" });
            return reply(200, { thread: found.thread, messages: found.messages, next: null });
          }
          if (key === "GET /v1/chat/models") return reply(200, { models: [], current: "" });
          if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state") || "open", approvals: [] });
          if (key === "GET /v1/chat/suggestions") {
            const dis = readDismissed();
            const live = suggestion && !dis[suggestion.key] ? suggestion : null;
            return reply(200, { suggestion: live });
          }
          if (key === "POST /v1/chat/suggestions/dismiss") {
            markDismissed(String(body?.key ?? ""), "not_yet");
            return reply(200, { ok: true, key: body?.key });
          }
          if (key === "POST /v1/chat/suggestions/accept") {
            if (acceptIdx < acceptErrors.length) {
              const err = acceptErrors[acceptIdx++]!;
              return reply(err.status, err.json);
            }
            const k = String(body?.key ?? "");
            markDismissed(k, "started");
            const taskId = "worker-task-sug-1";
            const tasks = readJson<unknown[]>(TASKS_KEY, []);
            tasks.push({
              task: {
                id: taskId,
                title: "Draft a post about New Year 2027",
                objective: "New Year 2027 post",
                state: "inProgress",
                location: "cloud",
                funding: "cloudBYOK",
                criteria: [],
                updatedAt: iso(Date.now()),
                tenantId: shop.id,
              },
              events: [{ seq: 1, kind: "created", at: iso(Date.now()), rev: 1, via: "put" }],
              actions: [],
              attempts: [{ id: "att-1", executorId: "pim", status: "active", outcome: null, reason: "", finishedAt: null, deadline: null, leaseUntil: null, skippedAt: null }],
              attemptsTruncated: false,
              drafts: [],
            });
            writeJson(TASKS_KEY, tasks);

            const createdAt = iso(Date.now());
            const thread = { id: "t-sug-1", title: "New Year 2027 post", messageCount: 2, createdAt, updatedAt: createdAt };
            const message = { id: "m-1", from: "owner", text: "New Year 2027 post", at: createdAt };
            const answer = { id: "m-2", from: "buddy", text: "", at: createdAt, job: { kind: "post", member: "pim", taskId } };
            const threads = readJson<{ thread: Record<string, unknown>; messages: unknown[] }[]>(THREADS_KEY, []);
            threads.unshift({ thread, messages: [message, answer] });
            writeJson(THREADS_KEY, threads);

            return reply(200, {
              job: suggestion?.job ?? { kind: "post", member: "pim" },
              taskId,
              thread,
              message,
              answer,
            });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    { role, suggestion, acceptErrors },
  );
}

const callsOf = (page: Page, path: string) =>
  page.evaluate((p) => ((window as unknown as { __calls?: Call[] }).__calls ?? []).filter((c) => c.path === p), path);

test("shows one suggestion in Manut's chat with black primary button, persists Not yet across reload, and returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await stubConnected(page);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await openChat(page, "buddy", "Manut");

  const block = page.getByTestId("manut-suggestion");
  await expect(block).toBeVisible();
  await expect(page.getByTestId("manut-suggestion-text")).toContainText("New Year is 12 days away. Shall I ask Pim to prepare a post?");
  const yes = page.getByTestId("manut-suggestion-yes");
  const notYet = page.getByTestId("manut-suggestion-not-yet");
  await expect(yes).toContainText("Yes, ask Pim to prepare it");
  await expect(notYet).toContainText("Not yet");

  // Primary button must be black (--aui-primary), NEVER Mangosteen (--aui-yes).
  const [yesBg, primaryCol, mangosteenCol] = await Promise.all([
    yes.evaluate((el) => getComputedStyle(el).backgroundColor),
    tokenColor(page, "--aui-primary"),
    tokenColor(page, "--aui-yes"),
  ]);
  expect(yesBg).toBe(primaryCol);
  expect(yesBg).not.toBe(mangosteenCol);
  await shot(page, "season-en");

  // Keyboard activation of "Not yet" dismisses and hands focus cleanly to the composer.
  await notYet.focus();
  await page.keyboard.press("Enter");
  await expect(block).toBeHidden();
  await expect(page.locator('.pane[data-pane="buddy"] textarea')).toBeFocused();

  const dismissals = await callsOf(page, "/v1/chat/suggestions/dismiss");
  expect(dismissals).toHaveLength(1);
  expect(dismissals[0]?.body).toEqual({ key: "season:new_year:2027", expectedShop: "pilot:shop-a" });

  // Reloading Manut's chat keeps "Not yet" dismissed.
  await page.reload();
  await openChat(page, "buddy", "Manut");
  await expect(page.locator('.pane[data-pane="buddy"] textarea')).toBeVisible();
  await expect(block).toHaveCount(0);
});

test("accepting starts the job once with only { key, requestId, expectedShop }, opens its own chat, and preserves the given-work line across reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await stubConnected(page);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await openChat(page, "buddy", "Manut");

  const block = page.getByTestId("manut-suggestion");
  await expect(block).toBeVisible();
  await page.getByTestId("manut-suggestion-yes").click();
  await expect(block).toBeHidden();

  const accepts = await callsOf(page, "/v1/chat/suggestions/accept");
  expect(accepts).toHaveLength(1);
  const body = accepts[0]?.body as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["expectedShop", "key", "requestId"]);
  expect(body.key).toBe("season:new_year:2027");
  expect(body.expectedShop).toBe("pilot:shop-a");
  expect(typeof body.requestId).toBe("string");

  // Opens the created chat of its own with the given-work row, listed in Recents.
  await expect(page.getByTestId("thread-title")).toContainText("New Year 2027 post");
  await expect(page.getByTestId("given-line")).toBeVisible();
  await expect(page.getByTestId("given-to")).toContainText("Manut gave this to Pim");
  await shot(page, "accepted");

  // Reloading keeps the chat and its given-work line intact!
  await page.reload();
  await expect(page.getByTestId("given-line")).toBeVisible();
  await expect(page.getByTestId("given-to")).toContainText("Manut gave this to Pim");
});

test("shows real HttpRuntime refusal messages for paused team and stale suggestion, keeping focus on refusal", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await stubConnected(page, {
    acceptErrors: [
      { status: 409, json: { error: "team_paused", job: { kind: "post", member: "pim" } } },
      { status: 409, json: { error: "suggestion_stale" } },
    ],
  });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await openChat(page, "buddy", "Manut");

  const yes = page.getByTestId("manut-suggestion-yes");
  await expect(yes).toBeVisible();
  await yes.focus();
  await page.keyboard.press("Enter");

  // Must show the real paused-team message (NOT generic API unavailable) and keep keyboard focus on Yes.
  const err = page.getByTestId("manut-suggestion-error");
  await expect(err).toBeVisible();
  await expect(err).toContainText(/paused/i);
  await expect(err).not.toContainText("not answering right now");
  await expect(yes).toBeFocused();

  // Second press hits suggestion_stale -> shows stale message and removes Yes while keeping Not yet.
  await page.keyboard.press("Enter");
  await expect(err).toContainText("This suggestion is no longer current.");
  await expect(yes).toHaveCount(0);
  await expect(page.getByTestId("manut-suggestion-not-yet")).toBeVisible();
});

test("helpers never see or fetch suggestions", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await stubConnected(page, { role: "helper" });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.getByTestId("menu-manut").click();

  await expect(page.locator('.pane[data-pane="buddy"] textarea')).toBeVisible();
  await expect(page.getByTestId("manut-suggestion")).toHaveCount(0);
  expect(await callsOf(page, "/v1/chat/suggestions")).toEqual([]);
});

test("no overflow at 900x600 across all five languages", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await stubConnected(page, {
    suggestion: {
      key: "reply:msg-long",
      reason: "waiting_customer",
      waitingCount: 3,
      customerName: "Khun Somchai Rattanakosin",
      job: { kind: "reply", member: "nam" },
    },
  });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await openChat(page, "buddy", "Manut");

  const block = page.getByTestId("manut-suggestion");
  for (const lang of Object.keys(LANGS) as Lang[]) {
    await inLanguage(page, lang);
    await expect(block).toBeVisible();
    await block.scrollIntoViewIfNeeded();
    const overflow = await block.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const pane = el.closest(".thread")?.getBoundingClientRect();
      const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const buttons = [...el.querySelectorAll("button")].map((b) => {
        const r = b.getBoundingClientRect();
        return { right: r.right, h: r.height };
      });
      return {
        docOverflow,
        rightOverflow: pane ? box.right > pane.right + 1 : false,
        btnOverflow: pane ? buttons.some((b) => b.right > pane.right + 1) : false,
        shortBtn: buttons.some((b) => b.h < 43),
      };
    });
    expect(overflow, `overflow in ${lang}`).toEqual({
      docOverflow: false,
      rightOverflow: false,
      btnOverflow: false,
      shortBtn: false,
    });
    if (lang === "en") await shot(page, "narrow-en");
    if (lang === "th") await shot(page, "narrow-th");
  }
});
