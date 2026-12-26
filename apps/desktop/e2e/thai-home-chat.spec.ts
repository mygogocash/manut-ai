// UX H01 (#1150): Home in Thai, on a wide window and a narrow one. Its row of tabs and the card under them went with item 382a, whose
// sentence home-news.spec.ts walks; what those checks held of Home itself is still held here.
// Covers:
// - Home's news in Thai, and unsent Thai text kept through a phone's width and a page change
// - Home in English without a Thai word of the app's own
// - Two workspaces with one name told apart, and nothing of the first said on the second's Home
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

/** A person signed in to two workspaces of one name: their own, where Nam is on a job, and Som's, where they help. */
async function stubIdenticalShopsConnected(page: Page) {
  await page.addInitScript(
    () => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.removeItem("manut.resume");
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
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
            // A job Nam has been on for a minute, as apps/api lists one (task-list.ts): an attempt that is claimed and still held.
            const at = now - 60_000;
            const job = {
              task: { id: "task-a1", title: "ตรวจออเดอร์สาขาหลัก", objective: "ตรวจออเดอร์", state: "draft", location: "cloud", funding: "cloudBYOK", criteria: [], updatedAt: iso(at), tenantId: shopA.id, schema: 1, rev: 2 },
              events: [
                { seq: 1, kind: "created", at: iso(at - 1_000), rev: 1, via: "put" },
                { seq: 2, kind: "updated", at: iso(at), rev: 2, via: "attempt:claim:task-a1-1" },
              ],
              actions: [],
              attempts: [{ id: "task-a1-1", executorId: "nam", status: "active", deadline: (now + 1_200_000) / 1000, leaseUntil: (now + 300_000) / 1000 }],
              attemptsTruncated: false,
              drafts: [],
            };
            return reply(200, { tasks: isA ? [job] : [], next: null });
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
  );
  await page.goto("/");
  await homeOpen(page);
}

/** How far the page is wider than the window. */
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("UX H01 (#1150): Home in Thai on a wide window and a narrow one", () => {
  test("tells the team's news in Thai, and keeps unsent Thai text through a phone's width and a page change", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openPracticeHome(page, { theme: "light", lang: "th" });
    await expect(page.getByTestId("shop-switch")).toContainText("ร้านบ้านมะลิ");
    await expect(page.getByTestId("home-news")).toHaveText("Nam และ Pim กำลังทำงานอยู่ Ton เตรียม “A price list” ไว้ให้แล้ว ไม่มีอะไรรอคุณอนุมัติ");

    if (SHOT_PATH) {
      mkdirSync(dirname(SHOT_PATH), { recursive: true });
      await page.screenshot({ path: SHOT_PATH, fullPage: false });
    }

    const box = homeAsk(page);
    await box.fill("ช่วยเตรียมสรุปออเดอร์ลูกค้าประจำวันนี้");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(box).toHaveValue("ช่วยเตรียมสรุปออเดอร์ลูกค้าประจำวันนี้");
    expect(await overflow(page)).toBeLessThanOrEqual(2);

    // A name in the sentence leads away from Home, and New chat back to it.
    await page.getByTestId("news-member-nam").click();
    await expect(page.getByTestId("page-home")).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    // Unsent Thai text moved cleanly into Home Drafts when leaving Home so nothing is lost.
    await expect(page.getByTestId("home-drafts")).toContainText("ช่วยเตรียมสรุปออเดอร์ลูกค้าประจำวันนี้");
  });

  test("says nothing in Thai to a person whose app is in English, but for their own name", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openPracticeHome(page, { theme: "light", lang: "en" });
    await expect(page.getByTestId("home-news")).toContainText("Nam and Pim are working.");
    const words = (await page.getByTestId("page-home").innerText()).replaceAll("มะลิ", "");
    expect(words).not.toMatch(/[\u0E00-\u0E7F]/);
  });

  test("handles Thai input at 200% zoom cleanly in both light and dark themes", async ({ page }) => {
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width: 1280, height: 820 });
      await openPracticeHome(page, { theme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      await page.evaluate(() => {
        document.documentElement.style.zoom = "2";
      });
      await expect(page.getByTestId("home-news")).toBeVisible();
      const box = homeAsk(page);
      await box.fill("สรุปยอดขายขึ้นชั้นที่ ๑ ปรับปรุงเนื้อหาแล้ว");
      await expect(box).toHaveValue("สรุปยอดขายขึ้นชั้นที่ ๑ ปรับปรุงเนื้อหาแล้ว");

      expect(await overflow(page), `${theme} 200% zoom overflow`).toBeLessThanOrEqual(2);
    }
  });

  test("offers Setup or labeled sample when the chosen provider is unavailable", async ({ page }) => {
    await openPracticeHome(page, { aiChoice: { runtime: "own", provider: "openai" } });
    await expect(page.getByTestId("route-status")).toBeVisible();
    await expect(page.getByTestId("route-act-setup-ai")).toBeVisible();
    await expect(page.getByTestId("route-act-use-sample")).toBeVisible();
  });

  test("tells two workspaces of one name apart, and says nothing of the first on the second's Home", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await stubIdenticalShopsConnected(page);
    await expect(page.getByTestId("shop-switch")).toContainText("ร้านบ้านมะลิ");
    await expect(page.getByTestId("acct-role")).toHaveText("Owner · Mali");
    await expect(page.getByTestId("home-news")).toContainText("Nam is working on “ตรวจออเดอร์สาขาหลัก”.");

    await page.getByTestId("shop-switch").click();
    const shops = page.getByTestId("shop-menu").getByRole("menuitemradio");
    await expect(shops).toHaveCount(2);
    await shops.nth(1).click();
    await expect(page.getByTestId("shop-switch")).toContainText("ร้านบ้านมะลิ");
    await expect(page.getByTestId("acct-role")).toHaveText("Helper · Som");

    // Every line the second one's Home draws, from its first: a line of the other one that came and went would be seen.
    await page.evaluate(() => {
      const w = window as unknown as { __lines: string[] };
      w.__lines = [];
      new MutationObserver(() => {
        const say = document.querySelector(".nc-say");
        if (say) w.__lines.push(say.textContent ?? "");
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.getByTestId("menu-new").click();
    await homeOpen(page);
    // A person who only helps there is told what waits for them, and nothing does.
    await expect(page.getByTestId("home-news")).toHaveText("");
    const lines = await page.evaluate(() => (window as unknown as { __lines: string[] }).__lines);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => line.includes("ตรวจออเดอร์สาขาหลัก"))).toEqual([]);
  });
});
