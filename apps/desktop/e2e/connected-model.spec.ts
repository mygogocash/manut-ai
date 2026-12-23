// Buddy's model menu on the Connected runtime (item 238ib; the API is item 238i, `GET` and `POST /v1/chat/model`; docs/connected-writes.md, 7),
// over a stubbed desktop shell. The person owns Northlight Studio, so Manut's chat box has a model menu: the pill names the model the API holds (the
// cheap one until the owner picks), each model shows its price in baht from whole satang, and picking one sends exactly `{ model }` to
// `POST /v1/chat/model` with the owner session. The choice is the whole team's, so the menu has no reasoning control and says so. A
// refusal leaves the pill on what the API holds, with the reason. It runs on the app's own runtime (`__MANUT_IN_PROCESS__`).
// Shots: MANUT_SHOTS=<dir> -> connected-model-{menu,refused}.png
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openChat } from "./start";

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

const OWNER_MALI = "mos1.pilot-shop-a";
type Call = { method?: string; path?: string; bearer?: string | null; body?: unknown };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
  });
});

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `connected-model-${name}.png`) });
}

/** The desktop shell stood in the page, and an API that answers the model routes as apps/api does: the three models the gateway prices at 3,500
 *  satang to the dollar, the choice (Haiku until one is made), and a choice that must be one of them with exactly `{ model }`. The test sets
 *  `window.__modelRefusal` to the answer to give a change instead. Every request is kept on `window.__calls`. */
async function stubShell(page: Page) {
  await page.addInitScript(
    ({ owner }) => {
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: Call[]; __modelRefusal?: { status: number; json: unknown } };
      w.__calls = [];
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const mali = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
      const menu = [
        { id: "claude-haiku-5-5", inputMicrosUsd: 100_000, outputMicrosUsd: 500_000, inputSatangPerMillion: 350, outputSatangPerMillion: 1750 },
        { id: "claude-sonnet-5-5", inputMicrosUsd: 2_000_000, outputMicrosUsd: 10_000_000, inputSatangPerMillion: 7000, outputSatangPerMillion: 35000 },
        { id: "claude-opus-5-5", inputMicrosUsd: 4_000_000, outputMicrosUsd: 20_000_000, inputSatangPerMillion: 14000, outputSatangPerMillion: 70000 },
      ];
      let chosen = "claude-haiku-5-5";
      let n = 0;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => ++n,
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
          if (key === "GET /v1/shops") return reply(200, { shops: [{ ...mali, role: "owner" }] });
          if (key === "POST /v1/shops/session") {
            if (body?.shop !== mali.id) return reply(404, { error: "not_found" });
            return reply(200, { shop: mali, role: "owner", account: { id: "owner-account-1" }, session: { accessToken: owner, expiresAt: iso(now + 30 * 86_400_000) } });
          }
          if (args.bearer !== owner) return reply(404, { error: "not_found" });
          if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state"), approvals: [] });
          if (key === "GET /v1/tasks") return reply(200, { tasks: [], next: null });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") return reply(200, { tenant: mali.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          if (key === "GET /v1/chat/threads") return reply(200, { threads: [] });
          if (key === "GET /v1/chat/model") return reply(200, { model: chosen, models: menu });
          if (key === "POST /v1/chat/model") {
            if (w.__modelRefusal) return reply(w.__modelRefusal.status, w.__modelRefusal.json);
            if (!body || Object.keys(body).join() !== "model" || !menu.some((m) => m.id === body.model)) return reply(400, { error: "unknown_model" });
            chosen = body.model;
            return reply(200, { model: chosen });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    { owner: OWNER_MALI },
  );
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: Call[] }).__calls);

test("the owner's chat box names the model the API holds, lists each model with its price in baht, and a pick goes to the API with exactly { model }", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  // the cheap model is the choice until the owner picks, named before the menu is opened, and no line says a model is missing
  await expect(page.getByTestId("model-label")).toHaveText("claude-haiku-5-5");
  await expect(page.getByTestId("chat-no-model")).toHaveCount(0);

  await page.getByTestId("model-pill").click();
  await expect(page.getByTestId("model-opt")).toHaveCount(3);
  // each price is whole satang written as baht, per million tokens, and nothing in the words says shop
  await expect(page.getByTestId("model-price")).toHaveText([
    "฿3.50 in · ฿17.50 out per million tokens",
    "฿70 in · ฿350 out per million tokens",
    "฿140 in · ฿700 out per million tokens",
  ]);
  await expect(page.getByTestId("model-pop")).not.toContainText(/shop/i);
  // the choice is the whole team's: no reasoning control, and the footer says what a message costs against
  await expect(page.getByTestId("reasoning-seg")).toHaveCount(0);
  await expect(page.getByTestId("model-team-note")).toHaveText("Every chat with Manut on this team uses this model. Each message counts against your monthly limit.");
  await shot(page, "menu");

  await page.getByTestId("model-opt").filter({ hasText: "claude-sonnet-5-5" }).click();
  await expect(page.getByTestId("model-label")).toHaveText("claude-sonnet-5-5");
  const posts = (await calls(page)).filter((c) => c.method === "POST" && c.path === "/v1/chat/model");
  expect(posts.map((c) => [c.bearer, c.body])).toEqual([[OWNER_MALI, { model: "claude-sonnet-5-5" }]]);
  await expect(page.getByTestId("model-opt").filter({ hasText: "claude-sonnet-5-5" })).toHaveAttribute("aria-pressed", "true");
});

test("a refusal leaves the pill on the model the API holds, with the reason in words", async ({ page }) => {
  await stubShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");
  await expect(page.getByTestId("model-label")).toHaveText("claude-haiku-5-5");
  await page.evaluate(() => {
    (window as unknown as { __modelRefusal: { status: number; json: unknown } }).__modelRefusal = { status: 400, json: { error: "unknown_model" } };
  });
  await page.getByTestId("model-pill").click();
  await page.getByTestId("model-opt").filter({ hasText: "claude-opus-5-5" }).click();
  await expect(page.getByTestId("model-note")).toHaveText("Manut does not offer that model, so nothing changed.");
  await expect(page.getByTestId("model-label")).toHaveText("claude-haiku-5-5");
  await shot(page, "refused");
});
