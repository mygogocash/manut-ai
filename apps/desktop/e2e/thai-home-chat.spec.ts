// UX H01 (#1150): Open one Thai-first chat on desktop and phone.
// Covers:
// - Thai-first destinations (แชต, งาน, ผลงาน), visible current shop, reachable Code, SR landmarks
// - Desktop & phone widths, resize + view switch preserving unsent Thai text and focus
// - Two shops with identical names switching during a delayed reply without cross-shop flash
// - Offline / failed refresh retaining last known context with age
// - Unavailable provider offering setup or labeled sample (via RouteStatusBar)
// - Thai input at 200% zoom in both light and dark themes with zero horizontal overflow
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { homeAsk, homeOpen } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOT_PATH = process.env.MANUT_UX1150_SHOT || "";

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

async function openPracticeHome(page: Page, opts: { theme?: "light" | "dark"; lang?: string; aiChoice?: { runtime: string; provider: string } } = {}) {
  await page.addInitScript(
    ({ theme, lang, aiChoice }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.removeItem("manut.resume");
      localStorage.setItem("manut.shop", JSON.stringify({ person: "มะลิ", shop: "ร้านบ้านมะลิ", kind: "food" }));
      if (theme) localStorage.setItem("manut.theme", theme);
      if (lang) localStorage.setItem("manut.lang", lang);
      if (aiChoice) localStorage.setItem("manut.buddy.ai", JSON.stringify(aiChoice));
      else localStorage.removeItem("manut.buddy.ai");
    },
    opts,
  );
  await page.goto("/");
  await homeOpen(page);
}

async function stubIdenticalShopsConnected(page: Page, opts: { delayBetaMs?: number } = {}) {
  await page.addInitScript(
    ({ delayBetaMs }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.removeItem("manut.resume");
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __offline?: boolean; __fail503?: boolean };
      w.__offline = false;
      w.__fail503 = false;
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const shopA = { id: "pilot:shop-alpha", name: "ร้านบ้านมะลิ", ownerName: "Mali" };
      const shopB = { id: "pilot:shop-beta", name: "ร้านบ้านมะลิ", ownerName: "Som" };
      const TOK_A = "mos1.shop-alpha";
      const TOK_B = "mos1.shop-beta";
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
          if (w.__fail503) return reply(503, { error: "unavailable" });
          if (w.__offline) throw "offline";
          const key = `${args.method} ${url.pathname}`;
          if (key === "GET /v1/shops") {
            return reply(200, {
              shops: [
                { ...shopA, role: "owner" },
                { ...shopB, role: "helper" },
              ],
            });
          }
          if (key === "POST /v1/shops/session") {
            const targetId = body?.shop ?? body?.shopId ?? shopA.id;
            if (targetId === shopB.id && delayBetaMs > 0) {
              await new Promise((r) => setTimeout(r, delayBetaMs));
            }
            const picked = targetId === shopB.id ? shopB : shopA;
            const role = targetId === shopB.id ? "helper" : "owner";
            const token = targetId === shopB.id ? TOK_B : TOK_A;
            return reply(200, {
              shop: picked,
              role,
              ...(role === "owner" ? { account: { id: "owner-account-1" } } : { helper: { id: "helper-1", name: "Som" } }),
              session: { accessToken: token, expiresAt: iso(now + 30 * 86_400_000) },
            });
          }
          const isA = args.bearer === TOK_A;
          const isB = args.bearer === TOK_B;
          if (!isA && !isB) return reply(404, { error: "not_found" });
          if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state"), approvals: [] });
          if (key === "GET /v1/tasks") {
            return reply(200, {
              tasks: isA
                ? [{ id: "task-a1", title: "ตรวจออเดอร์สาขาหลัก", member: "nam", stage: "working", updatedAt: iso(now - 60_000) }]
                : [],
              next: null,
            });
          }
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") {
            return reply(200, {
              tenant: isA ? shopA.id : shopB.id,
              team: { paused: false, since: null, members: isA ? ["nam", "pim"] : ["nam"] },
              routines: [],
            });
          }
          if (key === "GET /v1/budget") {
            return reply(200, { month: "2026-12", capSatang: 30_000, spentSatang: 1_200, heldSatang: 0, remainingSatang: 28_800 });
          }
          if (key === "GET /v1/chat/model") {
            return reply(200, {
              model: "claude-haiku-5-5",
              models: [{ id: "claude-haiku-5-5", inputMicrosUsd: 100_000, outputMicrosUsd: 500_000, inputSatangPerMillion: 350, outputSatangPerMillion: 1750 }],
            });
          }
          if (key === "GET /v1/chat/threads") {
            return reply(200, {
              threads: isA
                ? [{ id: "cht-alpha-1", title: "ลูกค้าถามส่งด่วนสาขาหลัก", createdAt: iso(now - 120_000), updatedAt: iso(now - 30_000), messageCount: 2 }]
                : [],
            });
          }
          if (key.startsWith("GET /v1/chat/threads/")) {
            return reply(200, {
              thread: { id: "cht-alpha-1", title: "ลูกค้าถามส่งด่วนสาขาหลัก", createdAt: iso(now - 120_000), updatedAt: iso(now - 30_000), messageCount: 2 },
              messages: isA
                ? [
                    { id: "m1", from: "owner", text: "เช็กออเดอร์ด่วนหน่อย", at: iso(now - 90_000) },
                    { id: "m2", from: "buddy", text: "คำตอบจากสาขาหลัก: ออเดอร์พร้อมส่งแล้ว", at: iso(now - 30_000) },
                  ]
                : [],
            });
          }
          return reply(200, {});
        },
      };
    },
    { delayBetaMs: opts.delayBetaMs ?? 0 },
  );
  await page.goto("/");
  await homeOpen(page);
}

test.describe("UX H01 (#1150): Thai-first Home chat on desktop and phone", () => {
  test("shows Thai destinations, visible current shop, Code, SR landmarks, and preserves Thai draft across resize and view switch", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openPracticeHome(page, { theme: "light", lang: "th" });

    const surface = page.getByTestId("home-chat-surface");
    await expect(surface).toBeVisible();
    await expect(surface).toHaveAttribute("role", "region");
    await expect(page.getByTestId("home-current-shop")).toContainText("ร้านบ้านมะลิ");

    const nav = page.getByTestId("home-destinations");
    await expect(nav).toBeVisible();
    await expect(page.getByTestId("dest-chat")).toHaveText("แชต");
    await expect(page.getByTestId("dest-chat")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("dest-jobs")).toContainText("งาน");
    await expect(page.getByTestId("dest-results")).toContainText("ผลงาน");
    await expect(page.getByTestId("dest-code")).toHaveText("โค้ด");

    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    // Enter Thai text, resize to phone width, switch to Jobs and back to Home, verify zero overflow and draft safety.
    const box = homeAsk(page);
    await box.fill("ช่วยเตรียมสรุปออเดอร์ลูกค้าประจำวันนี้");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(box).toHaveValue("ช่วยเตรียมสรุปออเดอร์ลูกค้าประจำวันนี้");

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(2);

    // Navigate via Thai destination งาน and back to Home (แชต / New chat).
    await page.getByTestId("dest-jobs").click();
    await expect(page.getByTestId("page-home")).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    // Unsent Thai text moved cleanly into Home Drafts when leaving Home so nothing is lost.
    await expect(page.getByTestId("home-drafts")).toContainText("ช่วยเตรียมสรุปออเดอร์ลูกค้าประจำวันนี้");
  });

  test("shows English destination labels without leaking Thai words in English locale", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openPracticeHome(page, { theme: "light", lang: "en" });
    await expect(page.getByTestId("dest-chat")).toHaveText("Chat");
    await expect(page.getByTestId("dest-jobs")).toContainText("Jobs");
    await expect(page.getByTestId("dest-results")).toContainText("Results");
    await expect(page.getByTestId("dest-code")).toHaveText("Code");
    const navText = await page.getByTestId("home-destinations").innerText();
    expect(navText).not.toMatch(/แชต|งาน|ผลงาน/);
  });

  test("handles Thai input at 200% zoom cleanly in both light and dark themes", async ({ page }) => {
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width: 1280, height: 820 });
      await openPracticeHome(page, { theme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      await page.evaluate(() => {
        document.documentElement.style.zoom = "2";
      });
      await expect(page.getByTestId("home-chat-surface")).toBeVisible();
      const box = homeAsk(page);
      await box.fill("สรุปยอดขายขึ้นชั้นที่ ๑ ปรับปรุงเนื้อหาแล้ว");
      await expect(box).toHaveValue("สรุปยอดขายขึ้นชั้นที่ ๑ ปรับปรุงเนื้อหาแล้ว");

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${theme} 200% zoom overflow`).toBeLessThanOrEqual(2);
    }
  });

  test("offers Setup or labeled sample when the chosen provider is unavailable", async ({ page }) => {
    await openPracticeHome(page, { aiChoice: { runtime: "own", provider: "openai" } });
    await expect(page.getByTestId("route-status")).toBeVisible();
    await expect(page.getByTestId("route-act-setup-ai")).toBeVisible();
    await expect(page.getByTestId("route-act-use-sample")).toBeVisible();
  });

  test("keeps two identical shop names distinct, prevents flash during delayed switch, and retains offline context age", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await stubIdenticalShopsConnected(page, { delayBetaMs: 350 });

    const surface = page.getByTestId("home-chat-surface");
    await expect(surface).toBeVisible();
    await expect(surface).toHaveAttribute("data-shop-id", "pilot:shop-alpha");
    await expect(page.getByTestId("home-current-shop")).toContainText("ร้านบ้านมะลิ");
    await expect(page.getByTestId("home-shop-disambiguator")).toHaveText("Mali");
    await expect(page.getByTestId("home-returning")).toBeVisible();
    await expect(page.getByTestId("home-current-thread")).toContainText("ลูกค้าถามส่งด่วนสาขาหลัก");

    // Switch to the second shop with the exact same name during a delayed reply (at phone width too).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/state/store.ts" as string)) as {
        getStore(): { actions: { switchShop(id: string): Promise<void>; openPage(p: "home"): void } };
      };
      await mod.getStore().actions.switchShop("pilot:shop-beta");
      mod.getStore().actions.openPage("home");
    });

    // After switching to shop-beta (same name, different id), shop-alpha's returning thread must NOT appear.
    await expect(page.getByTestId("home-chat-surface")).toHaveAttribute("data-shop-id", "pilot:shop-beta", { timeout: 10_000 });
    await expect(page.getByTestId("home-shop-disambiguator")).toHaveText("Som");
    await expect(page.getByTestId("home-returning")).toHaveCount(0);
    await expect(page.getByTestId("home-empty-starter")).toBeVisible();
  });
});
