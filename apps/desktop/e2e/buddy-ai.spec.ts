// Settings › Manut's AI (items 304, 395, 396, 412; docs/buddy-ai.md) in a browser, over the stand-in shell:
// the hosted allowance shows as coming soon, the one box detects prefixes locally, refuses bad keys without keeping
// them, keeps valid keys in the shell, empties the field immediately, and never leaves a key on the page. Connected
// tests (item 412) also verify the month's spend by team member beside spend by feature, including a member who left
// and an old month.
// BUDDY_AI_SHOT=<file> keeps a picture of the Practice page; BUDDY_AI_MEMBER_SHOT=<file> keeps the Connected breakdown.
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./start";

const SHOT = process.env.BUDDY_AI_SHOT;
const MEMBER_SHOT = process.env.BUDDY_AI_MEMBER_SHOT;
// Made-up keys of OpenAI's shape; assembled at runtime so static secret scanners never mistake fixtures for live keys.
const KEY = ["sk", "proj", "madeup", "0".repeat(18)].join("-");
const BAD_KEY = ["sk", "proj", "bad", "0".repeat(21)].join("-");

test("a pasted key is detected locally, consented, kept by the shell, tested, and never left on the page", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");
  const view = page.getByTestId("buddy-ai-page");
  await expect(view).toBeVisible();
  await expect(page.getByTestId("bai-hosted-soon")).toHaveText("Coming soon");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("No key yet");
  await expect(page.getByTestId("one-key-box-note")).toHaveText("Use a key from your own account.");

  const field = page.getByTestId("one-key-box-input");
  await expect(field).toHaveAttribute("type", "password");

  // Refused key is not kept and field is emptied immediately.
  await field.fill(BAD_KEY);
  await expect(page.getByTestId("one-key-box-detected")).toContainText("OpenAI");
  await expect(page.getByTestId("one-key-consent")).toBeVisible();
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("one-key-box-status")).toContainText("refused this key");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("No key yet");
  await expect(field).toHaveValue("");

  // Valid key is kept and tested; consent was already recorded so button says Save key.
  await field.fill(KEY);
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("one-key-box-status")).toHaveText("The key works. Manut can answer through OpenAI.");
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");
  await expect(field).toHaveValue("");
  await page.getByTestId("bai-test-openai").click();
  await expect(page.getByTestId("bai-note-openai")).toHaveText("The key works. Manut can answer through OpenAI.");

  // The choice is kept, the key is not.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).toContain('{\\"runtime\\":\\"own\\",\\"provider\\":\\"openai\\"}');
  expect(stored).not.toContain(KEY);
  expect(await page.content()).not.toContain(KEY);
  if (SHOT) await view.screenshot({ path: SHOT });
});

test("per-key usage limits show the honest label, provider limit link, and save custom caps (item 395)", async ({ page }) => {
  await page.goto("/");
  await openSettings(page, "ai");
  await page.getByTestId("one-key-box-input").fill(KEY);
  await page.getByTestId("one-key-box-save").click();
  await expect(page.getByTestId("bai-kept-openai")).toHaveText("Key saved");

  const limits = page.getByTestId("bai-limits-openai");
  await expect(limits).toBeVisible();
  await expect(page.getByTestId("bai-limit-honest-openai")).toContainText("Counts only what Manut used");
  await expect(page.getByTestId("bai-limit-page-openai")).toBeVisible();

  await page.getByTestId("bai-limit-mode-openai").getByText("Custom cap").click();
  await page.getByTestId("bai-limit-day-openai").fill("15.50");
  await page.getByTestId("bai-limit-save-openai").click();
  await expect(page.getByTestId("bai-note-openai")).toHaveText("Usage limit saved.");

  // Reopen Settings to verify the custom baht cap persisted cleanly and separate own-key spend is shown.
  await page.keyboard.press("Escape");
  await openSettings(page, "ai");
  await expect(page.getByTestId("bai-limit-day-openai")).toHaveValue("15.50");
  await expect(page.getByTestId("bai-spend-by-key")).toBeVisible();
  await expect(page.getByTestId("bai-spend-separate-note")).toContainText("never added together");
});

interface HostedFixture {
  readonly allowanceSatang: number;
  readonly spentSatang: number;
  readonly byFeature: readonly { feature: string; spentSatang: number }[];
  readonly byMember: readonly { member: string; spentSatang: number }[];
}

async function stubConnectedHosted(page: Page, hosted: HostedFixture) {
  await page.addInitScript((fixture: HostedFixture) => {
    (window as unknown as { __MANUT_IN_PROCESS__: boolean }).__MANUT_IN_PROCESS__ = true;
    localStorage.setItem("manut.onboarded", "1");
    localStorage.setItem("manut.lang", "en");
    localStorage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: "https://dev.manut.xyz" }));
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const reply = (status: number, json: unknown) => ({ status, body: JSON.stringify(json) });
    const shop = { id: "pilot:shop-spend", name: "Northlight Studio", ownerName: "Fon" };
    const owner = "mos1.pilot-shop-spend";
    // Active team has Pim and Ton only: Nam left the team.
    const team = { paused: false, since: null, members: ["pim", "ton"], names: { pim: "Pimmy" } };
    // One active custom character ("Writer"); `ch-gone-9999bbbb` was deleted (left the team).
    const characters = [
      {
        id: "ch-writer-1111aaaa",
        name: "Writer",
        role: "Notes",
        look: { colour: "mint", accessory: "none" },
        soul: { persona: "Clear", tone: "friendly", length: "normal", boundaries: "", starterPrompts: [] },
        skills: [],
        connectors: [],
        powers: { externalWrites: "ask", shellCommands: "ask", spendMoney: "never" },
        updatedAt: now,
      },
    ];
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
            tenant: "apple:owner-spend",
            deviceId: "device-spend",
            accessToken: "access-spend",
            refreshToken: "refresh-spend",
            accessExpiresAt: now + 3_600_000,
            signedInAt: now,
          });
        }
        if (cmd === "shop_cache_write" || cmd === "shop_cache_read" || cmd === "shop_cache_clear") return null;
        // Local disk has no characters: Connected mode must resolve active custom character names from GET /v1/team/characters.
        if (cmd === "characters_list") return [];
        if (cmd === "own_key_status") return { openai: false, anthropic: false, gemini: false, deepseek: false, openrouter: false };
        if (cmd === "own_key_connections" || cmd === "own_key_consents" || cmd === "own_key_usage") return [];
        if (cmd === "own_key_local_scan") return { memoryGb: 16, recommendation: { tier: "small", suggestedModels: [] }, servers: [] };
        if (cmd !== "api_request") return null;
        const url = new URL(String(args.url));
        const body = args.body ? JSON.parse(args.body) : null;
        const key = `${args.method} ${url.pathname}`;
        if (key === "GET /v1/shops") return reply(200, { shops: [{ ...shop, role: "owner" }] });
        if (key === "POST /v1/shops/session") {
          if (body?.shop !== shop.id) return reply(404, { error: "not_found" });
          return reply(200, {
            shop,
            role: "owner",
            account: { id: "owner-account-spend" },
            session: { accessToken: owner, expiresAt: iso(now + 30 * 86_400_000) },
          });
        }
        if (args.bearer !== owner) return reply(404, { error: "not_found" });
        if (key === "GET /v1/approvals") return reply(200, { state: url.searchParams.get("state"), approvals: [] });
        if (key === "GET /v1/tasks") return reply(200, { tasks: [], next: null });
        if (key === "GET /v1/schedules") return reply(200, { schedules: [] });
        if (key === "GET /v1/inbound/attention") return reply(200, { items: [] });
        if (key === "GET /v1/routines") return reply(200, { tenant: shop.id, team, routines: [] });
        if (key === "GET /v1/team/characters") return reply(200, { characters });
        if (key === "GET /v1/chat/threads") return reply(200, { threads: [] });
        if (key === "GET /v1/chat/companion") return reply(200, { current: null, earlier: [], canSend: true });
        if (key === "GET /v1/budget") {
          return reply(200, { month: "2026-12", capSatang: 20_000, spentSatang: fixture.spentSatang, heldSatang: 0, remainingSatang: 20_000 - fixture.spentSatang });
        }
        if (key === "GET /v1/buddy/hosted") {
          return reply(200, {
            on: true,
            allowanceSatang: fixture.allowanceSatang,
            spentSatang: fixture.spentSatang,
            byFeature: fixture.byFeature,
            byMember: fixture.byMember,
          });
        }
        return reply(404, { error: "not_found" });
      },
    };
  }, hosted);
}

test("Settings shows this month's spend by team member beside spend by feature, including members who left", async ({ page }) => {
  await stubConnectedHosted(page, {
    allowanceSatang: 5000,
    spentSatang: 850,
    byFeature: [
      { feature: "manut_chat", spentSatang: 350 },
      { feature: "team_work", spentSatang: 500 },
    ],
    byMember: [
      { member: "manut", spentSatang: 150 },
      { member: "nam", spentSatang: 200 },
      { member: "pim", spentSatang: 300 },
      { member: "ch-gone-9999bbbb", spentSatang: 50 },
      { member: "ch-writer-1111aaaa", spentSatang: 100 },
      { member: "no_member", spentSatang: 50 },
    ],
  });
  await page.goto("/");
  await openSettings(page, "ai");

  const view = page.getByTestId("buddy-ai-page");
  const byFeature = page.getByTestId("bai-by-feature");
  const byMember = page.getByTestId("bai-by-member");
  await expect(byFeature).toHaveAttribute("data-state", "read");
  await expect(byMember).toHaveAttribute("data-state", "read");

  await expect(byFeature.locator("li")).toHaveText(["Chat with Manut: ฿3.50", "Team jobs: ฿5"]);
  // Nam (left roster) keeps her roster name; Pim (active, renamed) shows Pimmy; active character shows Writer;
  // deleted character shows a neutral label and never leaks its raw id; no_member shows an honest label.
  await expect(byMember.locator("li")).toHaveText([
    "Manut: ฿1.50",
    "Nam: ฿2",
    "Pimmy: ฿3",
    "Former team member: ฿0.50",
    "Writer: ฿1",
    "App tasks (no team member): ฿0.50",
  ]);
  await expect(byMember).not.toContainText("ch-gone-9999bbbb");
  if (MEMBER_SHOT) await view.screenshot({ path: MEMBER_SHOT });
});

test("Settings shows an old month written before per-member metering as before_members beside features", async ({ page }) => {
  await stubConnectedHosted(page, {
    allowanceSatang: 5000,
    spentSatang: 800,
    byFeature: [{ feature: "manut_chat", spentSatang: 800 }],
    byMember: [{ member: "before_members", spentSatang: 800 }],
  });
  await page.goto("/");
  await openSettings(page, "ai");

  const byFeature = page.getByTestId("bai-by-feature");
  const byMember = page.getByTestId("bai-by-member");
  await expect(byFeature).toHaveAttribute("data-state", "read");
  await expect(byMember).toHaveAttribute("data-state", "read");
  await expect(byFeature.locator("li")).toHaveText(["Chat with Manut: ฿8"]);
  await expect(byMember.locator("li")).toHaveText(["Before spend was counted by member: ฿8"]);
});
