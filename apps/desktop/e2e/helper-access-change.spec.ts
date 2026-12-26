// Helper mid-task access changes over a stubbed desktop shell (item #1134, UX U06):
// verifies single-notice transitions, fail-closed read-only recomputation, honest refresh-failure handling
// (never claiming removal and never allowing stale submits), keyboard-only return paths, owner view isolation,
// light/dark themes, and localized copy across ja/ko/zh.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { needsStill, settingsFromMenu } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.HELPER_ACCESS_SHOTS || "";
// 24 November 2026, 10:00 Bangkok (03:00 UTC): inside 09:00..17:00 and outside 18:00..22:00.
const FIXED_NOW = new Date("2026-11-24T03:00:00Z");

type MineScenario =
  | { mode: "ok"; hours: { from: string; to: string } | null; mayHours: boolean; sees?: { sales: boolean; chats: boolean } }
  | { mode: "removed" }
  | { mode: "offline" };

type Call = { method?: string; path?: string; query?: string; bearer?: string | null; body?: unknown };

test.use({
  colorScheme: "light",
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

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function stubConnectedHelperShell(
  page: Page,
  initialMine: MineScenario,
  opts: { lang?: string; helperOnly?: boolean } = {},
): Promise<void> {
  const lang = opts.lang ?? "en";
  const helperOnly = opts.helperOnly ?? false;
  await page.clock.setFixedTime(FIXED_NOW);
  await page.addInitScript(
    ({ startMine, startLang, singleHelper }: { startMine: MineScenario; startLang: string; singleHelper: boolean }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.setItem("manut.lang", startLang);
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: Call[]; __mine: MineScenario; __removedFromList: boolean };
      w.__calls = [];
      w.__mine = startMine;
      w.__removedFromList = false;

      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const mali = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
      const noi = { id: "pilot:shop-b", name: "Noi Photography", ownerName: "Noi" };
      const options = [
        { id: "approve", label: "Approve", effect: "approve" },
        { id: "decline", label: "Decline", effect: "decline" },
      ];
      const makeAsk = (id: string, kind: string, ago: number, detail: Record<string, unknown>) => ({
        taskId: `task-${id}`,
        record: { status: "pending", request: { id, kind, options, revision: 1, createdAt: now - ago, expiresAt: now + 86_400_000, detail } },
        standing: { state: "open", reason: "waiting" },
      });
      const noiWaiting = [
        makeAsk("reply-1", "reply", 600_000, {
          actionId: "reply-1",
          operationType: "line.message.push",
          targetResourceId: "bot-user-1",
          recipient: "U-customer",
          text: "We open at nine tomorrow.",
          payloadHash: "hash-reply",
        }),
        makeAsk("refund-1", "money", 300_000, {
          actionId: "refund-1",
          operationType: "shopee.refund",
          targetResourceId: "RP-118",
        }),
      ];
      const maliWaiting = [
        makeAsk("owner-money-1", "money", 120_000, {
          actionId: "owner-money-1",
          operationType: "shopee.refund",
          targetResourceId: "NL-204",
        }),
      ];
      const sessions = new Map<string, { shop: string; role: string }>();
      let cb = 0;

      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++cb,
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
          w.__calls.push({ method: args.method, path: url.pathname, query: url.search, bearer: args.bearer ?? null, body });
          const key = `${args.method} ${url.pathname}`;
          const shops = singleHelper
            ? w.__removedFromList
              ? []
              : [{ ...noi, role: "helper" }]
            : w.__removedFromList
              ? [{ ...mali, role: "owner" }]
              : [{ ...mali, role: "owner" }, { ...noi, role: "helper" }];

          if (key === "GET /v1/shops") return reply(200, { shops });
          if (key === "POST /v1/shops/session") {
            const shop = shops.find((s) => s.id === body?.shop);
            if (!shop) return reply(404, { error: "not_found" });
            const token = `${shop.role === "owner" ? "mos1" : "mhs1"}.${shop.id.replace(/[^a-z0-9]/g, "-")}`;
            sessions.set(token, { shop: shop.id, role: shop.role });
            return reply(200, {
              shop: { id: shop.id, name: shop.name, ownerName: shop.ownerName },
              role: shop.role,
              session: { accessToken: token, expiresAt: iso(now + 30 * 86_400_000) },
              ...(shop.role === "owner" ? { account: { id: "owner-account-1" } } : { helper: { id: "helper-1", name: "Mint" } }),
            });
          }

          const at = args.bearer ? sessions.get(args.bearer) : undefined;
          if (!at) return reply(404, { error: "not_found" });
          if (key === "POST /v1/feed/ticket") return reply(404, { error: "not_found" });

          if (key === "GET /v1/people/me") {
            if (at.role !== "helper") return reply(403, { error: "helper_only" });
            if (w.__mine.mode === "offline") return reply(503, { error: "people_unavailable" });
            if (w.__mine.mode === "removed") {
              w.__removedFromList = true;
              return reply(401, { error: "removed", removedAt: iso(now) });
            }
            return reply(200, {
              shop: at.shop,
              hours: w.__mine.hours,
              grants: { hours: w.__mine.mayHours },
              ...(w.__mine.sees ? { sees: w.__mine.sees } : {}),
            });
          }

          if (key === "GET /v1/approvals") {
            const state = url.searchParams.get("state");
            if (state === "recent") return reply(200, { state, approvals: [] });
            return reply(200, { state, approvals: at.shop === noi.id ? noiWaiting : maliWaiting });
          }

          if (at.role !== "owner") return reply(403, { error: "owner_only" });
          if (key === "GET /v1/people") {
            return reply(200, { shop: at.shop, owner: { name: "Fon", account: { devices: 1 } }, helpers: [], invites: [], away: null });
          }
          if (key === "GET /v1/tasks") return reply(200, { tasks: [] });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") return reply(200, { tenant: at.shop, team: { paused: false, since: null, members: ["nam"] }, routines: [] });
          return reply(404, { error: "not_found" });
        },
      };
    },
    { startMine: initialMine, startLang: lang, singleHelper: helperOnly },
  );
}

async function setMineScenario(page: Page, next: MineScenario): Promise<void> {
  await page.evaluate((scenario) => {
    (window as unknown as { __mine: MineScenario }).__mine = scenario;
  }, next);
}

async function switchToNoi(page: Page): Promise<void> {
  await page.getByTestId("shop-switch").click();
  await page.getByTestId("shop-menu").getByRole("menuitemradio").nth(1).click();
  await expect(page.getByTestId("shop-switch")).toContainText("Noi Photography");
}

test("People page stays honest on failed refresh, notifies once on hours revocation, and returns safely on removal (light + dark, keyboard)", async ({ page }) => {
  await stubConnectedHelperShell(
    page,
    {
      mode: "ok",
      hours: { from: "09:00", to: "17:00" },
      mayHours: true,
      sees: { sales: true, chats: true },
    },
    { helperOnly: true },
  );
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();

  await settingsFromMenu(page);
  await page.getByTestId("settings-nav-people").click();
  await expect(page.getByTestId("people-mine-form")).toBeVisible();
  await page.getByTestId("people-mine-from").fill("10:00");

  // 1. Honest refresh failure: shows Retry banner, never claims removal, disables Save and Clear.
  await setMineScenario(page, { mode: "offline" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const failedBanner = page.getByTestId("access-refresh-failed");
  await expect(failedBanner).toBeVisible();
  await expect(failedBanner).toContainText("Couldn't check your workspace access");
  await expect(failedBanner).not.toContainText("no longer help");
  await expect(page.getByTestId("people-mine-save")).toBeDisabled();
  await expect(page.getByTestId("people-mine-clear")).toBeDisabled();
  await shot(page, "people-refresh-failed-light");

  // 2. Mid-task hours grant revocation via keyboard Retry: notifies once, cancels dirty form, hides form.
  await setMineScenario(page, { mode: "ok", hours: null, mayHours: false, sees: { sales: true, chats: true } });
  const retryBtn = page.getByTestId("access-refresh-retry");
  await retryBtn.focus();
  await page.keyboard.press("Enter");
  const changedBanner = page.getByTestId("access-changed-notice");
  await expect(changedBanner).toBeVisible();
  await expect(changedBanner).toContainText("Noi turned off setting your usual hours");
  await expect(page.getByTestId("people-mine-form")).toHaveCount(0);
  await expect(page.getByTestId("people-mine-not-allowed")).toBeVisible();
  await shot(page, "people-hours-revoked-light");

  // 3. Mid-task read-visibility narrowing in dark theme: explains sees_reduced and returns safely to Needs you via keyboard Enter.
  await page.emulateMedia({ colorScheme: "dark" });
  await setMineScenario(page, { mode: "ok", hours: null, mayHours: false, sees: { sales: false, chats: false } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(changedBanner).toBeVisible();
  await expect(changedBanner).toContainText("Noi turned off viewing customer chats and sales");
  await shot(page, "people-sees-reduced-dark");

  const returnBtn = page.getByTestId("access-changed-return");
  await returnBtn.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("settings-window")).toHaveCount(0);
  await expect(page.getByTestId("page-needs")).toBeVisible();

  // 4. Removal from the helper's only workspace: departs cleanly and shows the single departure status notice.
  await setMineScenario(page, { mode: "removed" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("status").filter({ hasText: "Noi Photography" }).first()).toBeVisible();
  await shot(page, "people-removed-dark");
});

test("Needs you leaves owner view unaffected, restricts helper cards fail-closed outside hours, and safely switches workspace on removal", async ({ page }) => {
  await stubConnectedHelperShell(page, {
    mode: "ok",
    hours: { from: "09:00", to: "17:00" },
    mayHours: true,
    sees: { sales: true, chats: true },
  });
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();

  // Owner view on Northlight Studio: unaffected, no access notices, no restricted cards.
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("access-changed-notice")).toHaveCount(0);
  await expect(page.getByTestId("access-refresh-failed")).toHaveCount(0);
  await expect(page.getByTestId("needs-restricted")).toHaveCount(0);
  await expect(page.getByTestId("needs-row").filter({ hasText: "NL-204" }).getByTestId("needs-open")).toBeVisible();

  // Switch to helper workspace Noi Photography, reopen Needs you, and load initial confirmed helper hours via focus refresh.
  await switchToNoi(page);
  await page.getByTestId("menu-needs").click();
  await expect(page.getByTestId("page-needs")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("access-changed-notice")).toHaveCount(0);
  await expect(page.getByTestId("needs-row").filter({ hasText: "We open at nine tomorrow." }).getByTestId("needs-open")).toBeVisible();

  // A Review that is open goes by the same check: while it fails, Review has no way to answer and says why; once it works, it can answer again.
  await needsStill(page);
  await page.getByTestId("needs-row").filter({ hasText: "We open at nine tomorrow." }).getByTestId("card-more").click();
  await page.getByTestId("card-review").click();
  const review = page.getByTestId("review-dialog");
  await expect(review.getByTestId("review-confirm-step1")).toBeVisible();
  await setMineScenario(page, { mode: "offline" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(review.getByTestId("review-blocked")).toContainText("Confirm your access before acting.");
  for (const id of ["review-confirm-step1", "review-confirm-hold", "review-decline", "review-edit"]) await expect(review.getByTestId(id)).toHaveCount(0);
  await shot(page, "needs-review-refresh-failed-light");
  await setMineScenario(page, { mode: "ok", hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: true, chats: true } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(review.getByTestId("review-confirm-step1")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);

  // Owner narrows helper hours to 18:00..22:00 (fixed clock is 10:00 Bangkok -> outside hours).
  await setMineScenario(page, { mode: "ok", hours: { from: "18:00", to: "22:00" }, mayHours: true, sees: { sales: true, chats: true } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const notice = page.getByTestId("access-changed-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("18:00");
  await expect(notice).toContainText("22:00");
  await expect(page.getByTestId("needs-row").filter({ hasText: "We open at nine tomorrow." }).getByTestId("needs-restricted")).toBeVisible();
  await expect(page.getByTestId("needs-row").filter({ hasText: "We open at nine tomorrow." }).getByTestId("needs-open")).toHaveCount(0);
  await shot(page, "needs-outside-hours-light");

  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "needs-outside-hours-dark");
  await page.emulateMedia({ colorScheme: "light" });

  // Failed refresh on Needs you stays honest without claiming removal and keeps cards restricted.
  await setMineScenario(page, { mode: "offline" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("access-refresh-failed")).toBeVisible();
  await expect(page.getByTestId("access-refresh-failed")).not.toContainText("no longer help");
  await expect(page.getByTestId("needs-row").filter({ hasText: "We open at nine tomorrow." }).getByTestId("needs-restricted")).toBeVisible();

  // Retry confirms removal -> app departs Noi Photography safely to Northlight Studio, cancels Noi's asks, and shows single departure notice.
  await setMineScenario(page, { mode: "removed" });
  await page.getByTestId("access-refresh-retry").click();
  await expect(page.getByTestId("shop-switch")).toContainText("Northlight Studio");
  await expect(page.getByRole("status").filter({ hasText: "Noi Photography" }).first()).toBeVisible();
  await expect(page.getByTestId("access-refresh-failed")).toHaveCount(0);

  // No approval decision was ever sent while restricted.
  const decisions = await page.evaluate(() =>
    (window as unknown as { __calls: Call[] }).__calls.filter((c) => c.method === "POST" && /\/decision$/.test(c.path ?? "")),
  );
  expect(decisions).toEqual([]);
});

for (const lang of ["ja", "ko", "zh"] as const) {
  test(`renders localized access-change notice cleanly in ${lang} with zero raw keys`, async ({ page }) => {
    await stubConnectedHelperShell(page, { mode: "ok", hours: { from: "09:00", to: "17:00" }, mayHours: true }, { lang, helperOnly: true });
    await page.goto("/");
    await expect(page.getByTestId("page-home")).toBeVisible();
    await settingsFromMenu(page);
    await page.getByTestId("settings-nav-people").click();
    await expect(page.getByTestId("people-mine-form")).toBeVisible();

    await setMineScenario(page, { mode: "ok", hours: null, mayHours: false });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const notice = page.getByTestId("access-changed-notice");
    await expect(notice).toBeVisible();
    const text = (await notice.textContent()) ?? "";
    expect(text).not.toMatch(/people\.|\{/);
    expect(text).toContain("Noi");
    if (lang === "ja") await shot(page, "people-hours-revoked-ja");

    await setMineScenario(page, { mode: "removed" });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const departed = page.getByRole("status").filter({ hasText: "Noi Photography" }).first();
    await expect(departed).toBeVisible();
    const departedText = (await departed.textContent()) ?? "";
    expect(departedText).not.toMatch(/people\.|shops\.|\{/);
  });
}
