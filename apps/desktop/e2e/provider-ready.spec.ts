// UX G03 (#1112): show who will answer, whether the selected provider is ready, and its known usage source before sending. Since item 382d
// that line stands only while something is wrong or worth knowing. While all is well a screen reader still hears it (`route-live`), and the
// menu of the button beside Send says who answers and on whose account.
// Covers Practice (sample, own key, coding agent, missing credentials, changed provider, keyboard switch retaining draft,
// zero provider calls on sample), Connected (workspace badge, known budget, preserved /v1/chat/messages route, disconnected
// service retaining draft), locales and both light and dark themes.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { homeOpen, openChat, openSettings } from "./start";

const PORT = Number(process.env.MANUT_PORT || 5307);
const SHOTS = process.env.MANUT_SHOTS || "";
const KEY = "sk-made-up-0000000000000000000000";
const OWNER_MALI = "mos1.pilot-shop-a";
const CHAT_ID = "cht-000000001-ux1112-00000001";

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

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `provider-ready-${name}.png`) });
}

type SessionCall = { op: string };
const sessionCalls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutSessionCalls?: SessionCall[] }).__manutSessionCalls ?? []));

async function practicePage(page: Page, init: { choice?: { runtime: string; provider: string }; lang?: string; theme?: "light" | "dark" } = {}) {
  await page.addInitScript(
    ({ choice, lang, theme }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.removeItem("manut.resume");
      if (choice) localStorage.setItem("manut.buddy.ai", JSON.stringify(choice));
      else localStorage.removeItem("manut.buddy.ai");
      if (lang) localStorage.setItem("manut.lang", lang);
      if (theme) localStorage.setItem("manut.theme", theme);
    },
    init,
  );
  await page.goto("/");
  await homeOpen(page);
}

type ApiCall = { method?: string; path?: string; bearer?: string | null; body?: unknown };

async function stubConnectedShell(page: Page, opts: { offline?: boolean; trouble?: boolean } = {}) {
  await page.addInitScript(
    ({ owner, chatId, offline, trouble }) => {
      (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
      localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
      const w = window as unknown as { __calls: ApiCall[]; __offline: boolean };
      w.__calls = [];
      w.__offline = !!offline;
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
      const mali = { id: "pilot:shop-a", name: "Northlight Studio", ownerName: "Fon" };
      const threads: { id: string; title: string; createdAt: string; updatedAt: string; messages: { id: string; from: string; text: string; at: string }[] }[] = [];
      const view = (c: (typeof threads)[number]) => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messageCount: c.messages.length });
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
          if (w.__offline && trouble) return reply(503, { error: "unavailable" });
          if (w.__offline) throw "offline";
          const key = `${args.method} ${url.pathname}`;
          if (key === "GET /v1/shops") return reply(200, { shops: [{ ...mali, role: "owner" }] });
          if (key === "POST /v1/shops/session") {
            return reply(200, { shop: mali, role: "owner", account: { id: "owner-account-1" }, session: { accessToken: owner, expiresAt: iso(now + 30 * 86_400_000) } });
          }
          if (args.bearer !== owner) return reply(404, { error: "not_found" });
          if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state"), approvals: [] });
          if (key === "GET /v1/tasks") return reply(200, { tasks: [], next: null });
          if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
          if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
          if (key === "GET /v1/routines") return reply(200, { tenant: mali.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] });
          if (key === "GET /v1/budget") return reply(200, { month: "2026-12", capSatang: 30_000, spentSatang: 18_600, heldSatang: 0, remainingSatang: 11_400 });
          if (key === "GET /v1/chat/model") {
            return reply(200, { model: "claude-haiku-5-5", models: [{ id: "claude-haiku-5-5", inputMicrosUsd: 100_000, outputMicrosUsd: 500_000, inputSatangPerMillion: 350, outputSatangPerMillion: 1750 }] });
          }
          if (key === "GET /v1/chat/threads") return reply(200, { threads: threads.map(view) });
          if (key === "POST /v1/chat/messages") {
            const text = String(body?.text ?? "").trim();
            let c = threads.find((x) => x.id === body?.thread);
            if (!c) {
              c = { id: chatId, title: text.slice(0, 60), createdAt: iso(Date.now()), updatedAt: iso(Date.now()), messages: [] };
              threads.push(c);
            }
            const at = iso(Date.now());
            const message = { id: `m${c.messages.length + 1}`, from: "owner", text, at };
            const answer = { id: `m${c.messages.length + 2}`, from: "buddy", text: "Connected workspace reply.", at, stopReason: "end_turn" };
            c.messages.push(message, answer);
            return reply(200, { thread: view(c), message, answer, costSatang: 3 });
          }
          return reply(404, { error: "not_found" });
        },
      };
    },
    { owner: OWNER_MALI, chatId: CHAT_ID, offline: !!opts.offline, trouble: !!opts.trouble },
  );
}

test("Practice shows responder, readiness and unknown cost before send, retains draft on missing-key switch to sample, and contacts zero providers for sample", async ({ page }) => {
  await practicePage(page, { choice: { runtime: "own", provider: "openai" }, theme: "light" });

  // Home box shows Practice workspace badge, selected OpenAI own-key route, Setup needed, and unknown cost (never free).
  const homeStatus = page.getByTestId("route-status");
  await expect(homeStatus).toBeVisible();
  await expect(homeStatus.getByTestId("route-workspace")).toHaveText("Practice");
  await expect(homeStatus.getByTestId("route-responder")).toContainText("OpenAI (your key)");
  await expect(homeStatus.getByTestId("route-readiness")).toHaveText("Setup needed");
  await expect(homeStatus.getByTestId("route-usage")).toContainText("cost unknown before sending");
  await shot(page, "practice-missing-light");

  // Open Manut chat and type an unsent draft before switching routes.
  await openChat(page, "buddy", "Manut");
  await expect(page.getByTestId("head-workspace-mode")).toHaveText("Practice");
  const composer = page.getByTestId("composer");
  const draft = "Draft message retained across route switch";
  await composer.fill(draft);

  // Switch via keyboard (focus + Enter) from unavailable OpenAI key to Practice sample: draft stays intact and focus returns to composer.
  const useSample = page.getByTestId("route-act-use-sample");
  await expect(useSample).toBeVisible();
  await useSample.focus();
  await page.keyboard.press("Enter");

  // all is well again: the line goes, a screen reader hears who answers, and the button beside Send names it
  await expect(page.getByTestId("route-live")).toHaveText("Practice sample is selected. Ready.");
  await expect(page.getByTestId("route-status")).toHaveCount(0);
  await expect(composer).toHaveValue(draft);
  await expect(composer).toBeFocused();
  await expect(page.getByTestId("model-label")).toHaveText("Practice sample");
  await page.getByTestId("model-pill").click();
  await expect(page.getByTestId("model-answers")).toHaveText("Answers via Practice sample");
  await expect(page.getByTestId("model-usage")).toHaveText("Sample only · no provider contacted");
  await shot(page, "practice-sample-light");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("model-pop")).toHaveCount(0);

  // Send the retained draft on Practice sample: answers locally with zero provider/agent session calls.
  const callsBefore = (await sessionCalls(page)).filter((c) => c.op === "buddy.start" || c.op === "buddy.input" || c.op === "own_key_chat").length;
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Practice sample reply" })).toBeVisible();
  const callsAfter = (await sessionCalls(page)).filter((c) => c.op === "buddy.start" || c.op === "buddy.input" || c.op === "own_key_chat").length;
  expect(callsAfter).toBe(callsBefore);
});

test("Retry returns keyboard focus to the composer even when the keychain stays locked", async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { __manutOwnKeyLocked: boolean }).__manutOwnKeyLocked = true; });
  await practicePage(page, { choice: { runtime: "own", provider: "openai" } });
  const retry = page.getByTestId("route-act-retry");
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(retry).toBeVisible();
  await expect(page.getByTestId("composer")).toBeFocused();
});

test("changed provider retains draft without silently switching back to the previously saved key", async ({ page }) => {
  await practicePage(page, { theme: "dark" });

  // Save an OpenAI key in Settings › Manut's AI, then explicitly switch provider to Anthropic (which has no key).
  await openSettings(page, "ai");
  await page.getByTestId("one-key-box-input").fill(KEY);
  await page.getByTestId("one-key-pick-openai").click();
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");
  await page.getByTestId("bai-road").getByText("Your own AI key").click();
  await page.keyboard.press("Escape");
  await openChat(page, "buddy", "Manut");
  await page.getByTestId("composer").fill("Use the saved key");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "through your OpenAI key" })).toBeVisible();
  await openSettings(page, "ai");
  await page.getByTestId("bai-provider").getByText("Anthropic").click();
  await page.keyboard.press("Escape");

  await openChat(page, "buddy", "Manut");
  const composer = page.getByTestId("composer");
  const draft = "Draft kept during provider change";
  await composer.fill(draft);

  await expect(page.getByTestId("route-readiness")).toHaveText("Provider changed");
  await expect(page.getByTestId("route-responder")).toContainText("Anthropic (your key)");
  await shot(page, "practice-changed-dark");

  // Explicitly switch back to saved OpenAI key: draft stays intact.
  await page.getByTestId("route-act-use-openai").click();
  await expect(page.getByTestId("route-live")).toHaveText("OpenAI (your key) is selected. Ready.");
  await expect(page.getByTestId("route-status")).toHaveCount(0);
  await expect(page.getByTestId("model-label")).toHaveText("OpenAI (your key)");
  await expect(composer).toHaveValue(draft);

  // The last send used OpenAI. Change the setting outside the bar and come back with both keys saved.
  await openSettings(page, "ai");
  await page.getByTestId("one-key-box-input").fill("sk-ant-made-up-0000000000000000000000");
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("bai-kept-anthropic")).toHaveText("Key saved");
  await page.getByTestId("bai-provider").getByText("Anthropic").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("route-readiness")).toHaveText("Ready");
  await expect(page.getByTestId("route-detail")).toContainText("Responder changed from OpenAI (your key) to Anthropic (your key)");
  await expect(composer).toHaveValue(draft);
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "through your Anthropic key" })).toBeVisible();
  // the change was said once: the next message goes the same way, so the line has nothing left to say
  await expect(page.getByTestId("route-status")).toHaveCount(0);
});

test("Connected shows Connected badge, Manut AI service responder and budget, preserves /v1/chat/messages, and keeps draft when disconnected", async ({ page }) => {
  await page.clock.install();
  await stubConnectedShell(page);
  await page.goto("/");
  await expect(page.getByTestId("page-home")).toBeVisible();
  await openChat(page, "buddy", "Manut");

  await expect(page.getByTestId("head-workspace-mode")).toHaveText("Connected");
  await expect(page.getByTestId("head-workspace-mode")).toHaveAttribute("data-tone", "idle");
  // no line while the workspace answers (item 382d): the month's budget is in the side menu, and the model on the button beside Send
  await expect(page.getByTestId("route-live")).toHaveText("Manut AI (dev.manut.xyz · claude-haiku-5-5) is selected. Ready.");
  await expect(page.getByTestId("route-status")).toHaveCount(0);
  await expect(page.getByTestId("menu-budget")).toHaveText("฿186 of ฿300");
  await expect(page.getByTestId("model-label")).toHaveText("claude-haiku-5-5");
  await shot(page, "connected-ready-light");

  // Preserves the Connected history route (/v1/chat/messages).
  await page.getByTestId("composer").fill("Check Connected route");
  await page.getByTestId("send").click();
  await expect(page.getByTestId("bubble-bot").filter({ hasText: "Connected workspace reply." })).toBeVisible();
  const sent = await page.evaluate(() => ((window as unknown as { __calls: ApiCall[] }).__calls ?? []).filter((c) => c.method === "POST" && c.path === "/v1/chat/messages"));
  expect(sent).toHaveLength(1);

  const draft = "Keep this during service trouble";
  await page.getByTestId("composer").fill(draft);
  await page.evaluate(() => { (window as unknown as { __offline: boolean }).__offline = true; });
  // Advance the workspace poll without making the test wait a minute.
  await page.clock.fastForward(61_000);
  await expect(page.getByTestId("route-readiness")).toHaveText("Service disconnected");
  await expect(page.getByTestId("route-workspace")).toHaveText("Connected");
  await expect(page.getByTestId("route-workspace")).toHaveAttribute("data-tone", "idle");
  await expect(page.getByTestId("route-responder")).toContainText("Manut AI (dev.manut.xyz · claude-haiku-5-5)");
  await expect(page.getByTestId("route-usage")).toContainText("฿186 of ฿300");
  await expect(page.getByTestId("composer")).toHaveValue(draft);
  await expect(page.getByTestId("route-live")).toBeEmpty();
  await expect(page.getByTestId("composer-away")).toHaveAttribute("role", "status");
  await expect(page.getByTestId("chat-trouble")).toHaveCount(0);
});

test("only the banner announces service trouble with a draft", async ({ page }) => {
  await stubConnectedShell(page, { offline: true, trouble: true });
  await page.goto("/");
  await expect(page.getByTestId("chat-trouble")).toBeVisible();
  await page.getByTestId("menu-new").click();
  await page.getByTestId("composer").fill("Keep my draft");
  await expect(page.getByTestId("nc-trouble").getByRole("status")).not.toBeEmpty();
  await expect(page.getByTestId("route-live")).toBeEmpty();
  await expect(page.getByTestId("composer-away")).toBeVisible();
  await expect(page.getByTestId("composer-away")).not.toHaveAttribute("role", "status");
});

test("localized route bar renders cleanly in Chinese without overflow and keeps button targets >= 24px", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 820 });
  await practicePage(page, { choice: { runtime: "own", provider: "openai" }, lang: "zh", theme: "dark" });

  const bar = page.getByTestId("route-status");
  await expect(bar.getByTestId("route-workspace")).toHaveText("练习");
  await expect(bar.getByTestId("route-readiness")).toHaveText("需要设置");
  await expect(bar.getByTestId("route-usage")).toContainText("发送前费用未知");

  const check = await bar.evaluate((el) => {
    const overflow = el.scrollWidth > el.clientWidth + 1;
    const smallButtons = [...el.querySelectorAll<HTMLButtonElement>("button")]
      .map((b) => ({ text: b.textContent?.trim(), h: b.getBoundingClientRect().height }))
      .filter((b) => b.h > 0 && b.h < 24);
    return { overflow, smallButtons };
  });
  expect(check.overflow).toBe(false);
  expect(check.smallButtons).toEqual([]);
});
