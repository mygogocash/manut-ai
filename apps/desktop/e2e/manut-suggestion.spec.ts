// Manut may suggest a job (item 383e; docs/design/team-first/README.md, "383e"; $HO/drawings/Manut.png):
// one suggestion at a time in Manut's main chat from dates and what the team already knows, waiting for the
// owner's word, keeping "Not yet" across reloads, never shown to helpers, black primary button (never Mangosteen),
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

async function stubConnected(page: Page, opts: { role?: "owner" | "helper"; suggestion?: StubSuggestion | null } = {}) {
  const role = opts.role ?? "owner";
  const suggestion = opts.suggestion === undefined ? SEASON_SUG : opts.suggestion;
  await page.addInitScript(
    ({ role, suggestion }) => {
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: Call[] };
      w.__calls = [];
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const shop = { id: "pilot:shop-a", name: "Ban Khanom", ownerName: "Fon" };
      const STORAGE_KEY = "manut.e2e.suggestions.dismissed";
      const readDismissed = (): Record<string, string> => {
        try {
          return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "{}") as Record<string, string>;
        } catch {
          return {};
        }
      };
      const markDismissed = (k: string, how: string) => {
        const cur = readDismissed();
        cur[k] = how;
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(cur));
      };
      const tasks: unknown[] = [];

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
          if (key === "GET /v1/tasks") return reply(200, { tasks });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") {
            return reply(200, { tenant: shop.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          }
          if (key === "GET /v1/chat/threads") return reply(200, { threads: [] });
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
            const k = String(body?.key ?? "");
            markDismissed(k, "started");
            const taskId = "worker-task-sug-1";
            tasks.push({
              task: {
                id: taskId,
                title: "Draft a post about New Year 2027",
                objective: "Prepare a New Year 2027 post",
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
            return reply(200, {
              job: suggestion?.job ?? { kind: "post", member: "pim" },
              taskId,
              thread: { id: "t-comp-1", companion: true, title: "Manut", messageCount: 2, createdAt: iso(now), updatedAt: iso(Date.now()) },
              message: { id: "m-1", from: "owner", text: "Prepare a New Year 2027 post", at: iso(Date.now()) },
              answer: { id: "m-2", from: "buddy", text: "", at: iso(Date.now()), job: { kind: "post", member: "pim", taskId } },
            });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    { role, suggestion },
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

test("accepting starts the job once with only { key, requestId, expectedShop } and shows the given-work line in Manut's chat", async ({ page }) => {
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

  // Given-work row appears right in Manut's main chat and focus moves to composer.
  await expect(page.getByTestId("given-line")).toBeVisible();
  await expect(page.getByTestId("given-to")).toContainText("Manut gave this to Pim");
  await expect(page.locator('.pane[data-pane="buddy"] textarea')).toBeFocused();
  await shot(page, "accepted");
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
