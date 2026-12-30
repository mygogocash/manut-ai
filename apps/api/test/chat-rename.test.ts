import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoute } from "../src/chat";
import { AUTO_TITLE_MAX_CHARS, cleanAutoTitle, MAX_TITLE_CHARS, TITLE_CLAIM_TTL_MS } from "../src/chat-store";
import worker, { type Env } from "../src/index";
import { ProviderError, type ModelProvider } from "../src/model-provider";
import { auditEntries, bindings, joinHelper, linkedOwner, setFlags, setupShop, shopConsents, stubLine } from "./people-fixtures";

// Rename a chat and one-time model-generated short title (item 366), through the real Worker and TenantObject in workerd.

const standIn = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Thread = { id: string; title: string; updatedAt: string; messageCount: number; companion?: true; titleCustom?: true };
type Sent = { thread: Thread };

async function send<T = Record<string, unknown>>(headers: Record<string, string>, method: string, path: string,
  body?: unknown): Promise<{ status: number; body: T }> {
  const request = new Request(`https://api.manut.test${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 250) + 1}` },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const context = createExecutionContext();
  const response = await worker.fetch(request, standIn, context);
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as T };
}

const message = (headers: Record<string, string>, body: unknown) => send<Sent>(headers, "POST", "/v1/chat/messages", body);
const rename = (headers: Record<string, string>, body: unknown) =>
  send<{ thread?: Thread; error?: string; maxChars?: number }>(headers, "POST", "/v1/chat/threads/rename", body);
const threads = async (headers: Record<string, string>) =>
  (await send<{ threads: Thread[] }>(headers, "GET", "/v1/chat/threads")).body.threads;
const readThread = (headers: Record<string, string>, id: string) =>
  send<{ thread: Thread }>(headers, "GET", `/v1/chat/threads/${id}`);

async function directTitle(headers: Record<string, string>, body: unknown,
  options: { provider: ModelProvider; env?: Env; buddyChat?: boolean; now?: () => number }) {
  const request = new Request("https://api.manut.test/v1/chat/threads/title", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const response = await chatRoute(request, new URL(request.url), options.env ?? standIn,
    async () => ({ buddyChat: options.buddyChat ?? true }), { provider: options.provider, ...(options.now ? { now: options.now } : {}) });
  return { status: response!.status, body: (await response!.json()) as { thread?: Thread; generated?: boolean; error?: string; costSatang?: number } };
}

async function chattingShop(name = "Northlight Studio") {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, owner };
}

const objectOf = (tenant: string) => bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));

async function objectWrite(tenant: string, path: string, body: Record<string, unknown>) {
  const response = await objectOf(tenant).fetch(`https://tenant${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chat": "1" },
    body: JSON.stringify({ tenant, ...body }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function exportChat(tenant: string) {
  const response = await objectOf(tenant).fetch(`https://tenant/chat/export?tenant=${encodeURIComponent(tenant)}`);
  return (await response.json()) as { threads: Thread[] };
}

describe("renaming a chat thread", () => {
  it("persists across list, read and export, preserves order, masks secrets, and audits by id only", async () => {
    const { shop, owner } = await chattingShop();
    const first = await message(owner.headers, { text: "Plan the October sale" });
    const second = await message(owner.headers, { text: "Draft the price list" });
    expect(first.status).toBe(200);
    const id = first.body.thread.id;
    const beforeUpdated = first.body.thread.updatedAt;

    const renamed = await rename(owner.headers, { id, title: "  October promo plan  ", expectedShop: shop.tenant });
    expect(renamed).toEqual({
      status: 200,
      body: { thread: expect.objectContaining({ id, title: "October promo plan", titleCustom: true, updatedAt: beforeUpdated }) },
    });

    // Order is unchanged: the second (newer) thread remains first.
    expect((await threads(owner.headers)).map((one) => [one.id, one.title, one.titleCustom ?? false]))
      .toEqual([[second.body.thread.id, "Draft the price list", false], [id, "October promo plan", true]]);
    expect((await readThread(owner.headers, id)).body.thread).toMatchObject({ id, title: "October promo plan", titleCustom: true });
    expect((await exportChat(shop.tenant)).threads.find((t) => t.id === id)).toMatchObject({ title: "October promo plan", titleCustom: true });

    // Re-sending the exact same custom title is idempotent and writes no second audit entry.
    expect((await rename(owner.headers, { id, title: "October promo plan" })).status).toBe(200);
    const entries = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "chat.thread_renamed");
    expect(entries.map((entry) => [entry.action, entry.subject])).toEqual([["chat.thread_renamed", { threadId: id }]]);
    // Audit log carries neither the old nor the new title.
    expect(JSON.stringify(entries)).not.toContain("October");

    // Secrets in a title are masked before cutting at MAX_TITLE_CHARS.
    const secret = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789";
    const masked = await rename(owner.headers, { id, title: `Deploy key ${secret}` });
    expect(masked.status).toBe(200);
    expect(masked.body.thread!.title).toContain("••••");
    expect(masked.body.thread!.title).not.toContain("ghp_");
    expect(masked.body.thread!.title).not.toContain("abcdef");

    // Redact before truncating when masking expands a short secret near the 80-char boundary.
    const nearLimit = `${"a".repeat(MAX_TITLE_CHARS - 7)}token=a`;
    expect([...nearLimit]).toHaveLength(MAX_TITLE_CHARS);
    const expanded = await rename(owner.headers, { id, title: nearLimit });
    expect(expanded.status).toBe(200);
    expect([...expanded.body.thread!.title].length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(expanded.body.thread!.title).not.toContain("token=a");
  });

  it("enforces validation bounds, method, exact keys, and companion refusal", async () => {
    const { shop, owner } = await chattingShop();
    const id = (await message(owner.headers, { text: "Plan the October sale" })).body.thread.id;

    // Limit exact vs limit + 1 (code points, including Thai/emoji).
    const exact = "ก".repeat(MAX_TITLE_CHARS);
    expect((await rename(owner.headers, { id, title: exact })).status).toBe(200);
    expect(await rename(owner.headers, { id, title: "ก".repeat(MAX_TITLE_CHARS + 1) }))
      .toEqual({ status: 400, body: { error: "title_too_long", maxChars: MAX_TITLE_CHARS } });

    // Empty, whitespace-only, control characters and line breaks are refused.
    for (const bad of ["", "   ", "Line 1\nLine 2", "Line 1\rLine 2", "Tab\there", "Null\u0000byte", "Sep\u2028here"]) {
      expect([bad, await rename(owner.headers, { id, title: bad })]).toEqual([bad, { status: 400, body: { error: "invalid_title" } }]);
    }

    // Extra keys, wrong types, query string, wrong HTTP method.
    for (const body of [{ id }, { title: "x" }, { id, title: "x", extra: 1 }, { id, title: 42 }, { id: 7, title: "x" }, "not json"]) {
      expect([body, (await rename(owner.headers, body)).status]).toEqual([body, 400]);
    }
    expect((await send(owner.headers, "POST", "/v1/chat/threads/rename?x=1", { id, title: "Ok" })).status).toBe(400);
    expect(await send(owner.headers, "GET", "/v1/chat/threads/rename")).toEqual({ status: 405, body: { error: "method_not_allowed" } });

    // Non-existent thread and companion segment.
    expect(await rename(owner.headers, { id: "cht-000000000-000-00000000", title: "Ok" }))
      .toEqual({ status: 404, body: { error: "thread_not_found" } });
    expect(await rename(owner.headers, { id: "companion", title: "Ok" }))
      .toEqual({ status: 404, body: { error: "thread_not_found" } });
    const comp = await message(owner.headers, { thread: "companion", text: "Good morning" });
    expect(await rename(owner.headers, { id: comp.body.thread.id, title: "Ok" }))
      .toEqual({ status: 409, body: { error: "not_renamable" } });

    // Works even with buddyChat feature flag off (spends no money).
    expect((await setFlags({ buddyChat: false })).status).toBe(200);
    expect((await rename(owner.headers, { id, title: "Works offline flag" })).status).toBe(200);
    expect((await objectWrite(shop.tenant, "/chat/rename", { thread: id, title: "No extra", extra: true })).status).toBe(400);
  });

  it("enforces owner-only role, session auth, workspace isolation, and DO x-chat guard", async () => {
    const { shop, owner } = await chattingShop();
    const id = (await message(owner.headers, { text: "Plan the October sale" })).body.thread.id;
    const helper = await joinHelper(shop);
    const other = await chattingShop("Khao Hom");

    expect(await rename(helper.headers, { id, title: "Helper edit" })).toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await rename({ authorization: "Bearer test-key" }, { id, title: "Op edit" })).status).toBe(401);
    expect((await rename({}, { id, title: "Anon" })).status).toBe(401);
    expect(await rename(other.owner.headers, { id, title: "Cross shop" })).toEqual({ status: 404, body: { error: "thread_not_found" } });
    // Mismatched expectedShop is refused before touching storage.
    expect(await rename(owner.headers, { id, title: "Wrong workspace", expectedShop: other.shop.tenant }))
      .toEqual({ status: 409, body: { error: "shop_mismatch" } });

    // Bare DO call without x-chat header is refused 403.
    const bare = await objectOf(shop.tenant).fetch("https://tenant/chat/rename", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenant: shop.tenant, thread: id, title: "Direct" }),
    });
    expect(bare.status).toBe(403);
    await bare.body?.cancel();

    expect((await threads(owner.headers))[0]!.title).toBe("Plan the October sale");
    expect((await auditEntries(shop.tenant)).filter((e) => e.action === "chat.thread_renamed")).toEqual([]);
  });
});

describe("one-time auto-generated short title", () => {
  it("writes a short title once in place of initial first words, never runs twice, and respects gateway budget", async () => {
    const { shop, owner } = await chattingShop();
    const created = await message(owner.headers, { text: "Help me plan the October flash sale discounts and LINE broadcast copy" });
    const id = created.body.thread.id;

    let calls = 0;
    const provider: ModelProvider = {
      id: "title-test",
      missing: null,
      async complete() {
        calls += 1;
        return { text: '"October Flash Sale Plan."', stopReason: "end_turn", usage: { inputTokens: 80, outputTokens: 8 } };
      },
    };

    const first = await directTitle(owner.headers, { id, expectedShop: shop.tenant }, { provider });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      generated: true,
      thread: expect.objectContaining({ id, title: "October Flash Sale Plan" }),
    });
    expect(calls).toBe(1);
    expect((await readThread(owner.headers, id)).body.thread.title).toBe("October Flash Sale Plan");

    // Second delivery does nothing and makes zero model calls.
    const second = await directTitle(owner.headers, { id }, { provider });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ generated: false, thread: expect.objectContaining({ id, title: "October Flash Sale Plan" }) });
    expect(calls).toBe(1);

    // Budget cap refusal returns 402 and keeps initial first-words title intact.
    const another = await message(owner.headers, { text: "Check stock levels for next week" });
    const zeroCapEnv = { ...standIn, MODEL_DEFAULT_CAP_SATANG: 0 } as Env;
    const refused = await directTitle(owner.headers, { id: another.body.thread.id }, { provider, env: zeroCapEnv });
    expect(refused.status).toBe(402);
    expect(refused.body.error).toBe("budget_exceeded");
    expect((await readThread(owner.headers, another.body.thread.id)).body.thread.title).toBe("Check stock levels for next week");
  });

  it("never overwrites a manually renamed chat, even when the manual rename races during the model call", async () => {
    const { shop, owner } = await chattingShop();
    // Case 1: manually renamed BEFORE auto-title runs -> zero model calls.
    const first = await message(owner.headers, { text: "Draft a menu update" });
    const id1 = first.body.thread.id;
    expect((await rename(owner.headers, { id: id1, title: "Winter Menu" })).status).toBe(200);
    let calls = 0;
    const counting: ModelProvider = {
      id: "counting",
      missing: null,
      async complete() {
        calls += 1;
        return { text: "Auto Menu", stopReason: "end_turn", usage: { inputTokens: 50, outputTokens: 5 } };
      },
    };
    const skipped = await directTitle(owner.headers, { id: id1 }, { provider: counting });
    expect(skipped.status).toBe(200);
    expect(skipped.body).toMatchObject({ generated: false, thread: expect.objectContaining({ title: "Winter Menu", titleCustom: true }) });
    expect(calls).toBe(0);

    // Case 2: manually renamed WHILE the model call is in flight -> late auto-title is dropped!
    const second = await message(owner.headers, { text: "Draft shipping notice" });
    const id2 = second.body.thread.id;
    let release!: () => void;
    let started!: () => void;
    const inFlight = new Promise<void>((r) => (started = r));
    const slow: ModelProvider = {
      id: "slow",
      missing: null,
      async complete() {
        started();
        await new Promise<void>((r) => (release = r));
        return { text: "Late Model Title", stopReason: "end_turn", usage: { inputTokens: 50, outputTokens: 5 } };
      },
    };
    const pendingTitle = directTitle(owner.headers, { id: id2, expectedShop: shop.tenant }, { provider: slow });
    await inFlight;
    expect((await rename(owner.headers, { id: id2, title: "My Exact Shipping Name" })).status).toBe(200);
    release();
    const raced = await pendingTitle;
    expect(raced.status).toBe(200);
    expect(raced.body).toMatchObject({
      generated: false,
      thread: expect.objectContaining({ id: id2, title: "My Exact Shipping Name", titleCustom: true }),
    });
    expect((await readThread(owner.headers, id2)).body.thread.title).toBe("My Exact Shipping Name");
  });

  it("cleans hostile model output and falls back gracefully on provider error or empty output", async () => {
    const { owner } = await chattingShop();
    const a = await message(owner.headers, { text: "Help with receipts" });
    const failing: ModelProvider = {
      id: "fail",
      missing: null,
      async complete() {
        throw new ProviderError({ status: 503, retryable: true });
      },
    };
    expect((await directTitle(owner.headers, { id: a.body.thread.id }, { provider: failing })).status).toBe(503);
    expect((await readThread(owner.headers, a.body.thread.id)).body.thread.title).toBe("Help with receipts");

    // Empty/invisible-only answer keeps initial first words.
    const empty: ModelProvider = {
      id: "empty",
      missing: null,
      async complete() {
        return { text: "  \u200B\uFEFF  ", stopReason: "end_turn", usage: { inputTokens: 50, outputTokens: 2 } };
      },
    };
    const res = await directTitle(owner.headers, { id: a.body.thread.id }, { provider: empty });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ generated: false, thread: expect.objectContaining({ title: "Help with receipts" }) });

    // Unit check of cleanAutoTitle: strips HTML, Markdown links/images, URLs, invisible marks, masks secrets, clips to 60.
    const hostile = `# Fix <b>login</b> ![](https://evil.test/x) https://evil.test/y ${"ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789"}.`;
    const cleaned = cleanAutoTitle(hostile);
    expect(cleaned).not.toContain("evil.test");
    expect(cleaned).not.toContain("<b>");
    expect(cleaned).not.toContain("ghp_");
    expect(cleaned).toContain("Fix login");
    expect([...cleanAutoTitle("x".repeat(200))]).toHaveLength(AUTO_TITLE_MAX_CHARS);
  });

  it("enforces workspace isolation, role, feature flag, and companion refusal on /v1/chat/threads/title", async () => {
    const { shop, owner } = await chattingShop();
    const other = await chattingShop("Khao Hom");
    const helper = await joinHelper(shop);
    const id = (await message(owner.headers, { text: "Plan stock" })).body.thread.id;
    const comp = await message(owner.headers, { thread: "companion", text: "Hello" });
    const okProvider: ModelProvider = {
      id: "ok",
      missing: null,
      async complete() {
        return { text: "Stock Plan", stopReason: "end_turn", usage: { inputTokens: 40, outputTokens: 4 } };
      },
    };

    expect((await directTitle(helper.headers, { id }, { provider: okProvider })).status).toBe(403);
    expect((await directTitle(other.owner.headers, { id }, { provider: okProvider })).status).toBe(404);
    expect((await directTitle(owner.headers, { id, expectedShop: other.shop.tenant }, { provider: okProvider })).status).toBe(409);
    expect((await directTitle(owner.headers, { id }, { provider: okProvider, buddyChat: false })).status).toBe(403);
    expect((await directTitle(owner.headers, { id: comp.body.thread.id }, { provider: okProvider })).status).toBe(409);
    expect((await runInDurableObject(objectOf(shop.tenant), async (_i, s) => s.storage.get(`chat-thread:${encodeURIComponent(shop.tenant)}:${id}`)))).toBeTruthy();
    expect((await runInDurableObject(objectOf(shop.tenant), async (_i, s) => s.storage.get(`chat-meta:${encodeURIComponent(shop.tenant)}`)))).toBeTruthy();
  });

  it("claims a thread in-flight before calling the model so two concurrent auto-title calls pay for exactly one provider call", async () => {
    const { shop, owner } = await chattingShop();
    const id = (await message(owner.headers, { text: "Prepare Songkran shipping schedule" })).body.thread.id;

    let providerCalls = 0;
    let release!: () => void;
    let entered!: () => void;
    const inFlight = new Promise<void>((r) => (entered = r));
    const slow: ModelProvider = {
      id: "concurrent-once",
      missing: null,
      async complete() {
        providerCalls += 1;
        entered();
        await new Promise<void>((r) => (release = r));
        return { text: "Songkran Shipping", stopReason: "end_turn", usage: { inputTokens: 60, outputTokens: 5 } };
      },
    };

    const t0 = 1_760_000_000_000;
    const first = directTitle(owner.headers, { id, expectedShop: shop.tenant }, { provider: slow, now: () => t0 });
    await inFlight;
    // Concurrent second call arrives while first is in flight: admitted as ready: false with zero second provider call.
    const second = await directTitle(owner.headers, { id, expectedShop: shop.tenant }, { provider: slow, now: () => t0 + 5_000 });
    expect(second).toEqual({
      status: 200,
      body: { generated: false, thread: expect.objectContaining({ id, title: "Prepare Songkran shipping schedule" }) },
    });
    expect(providerCalls).toBe(1);

    release();
    const settled = await first;
    expect(settled.status).toBe(200);
    expect(settled.body).toMatchObject({ generated: true, thread: expect.objectContaining({ id, title: "Songkran Shipping" }) });
    expect(providerCalls).toBe(1);

    // Expired claim can be taken over by a newer caller, and a stale nonce apply is dropped without touching the new title.
    const id2 = (await message(owner.headers, { text: "Check packaging inventory" })).body.thread.id;
    const oldAdmit = await objectWrite(shop.tenant, "/chat/title/admit", { thread: id2, nowMs: t0 });
    expect(oldAdmit.status).toBe(200);
    expect(oldAdmit.body.ready).toBe(true);
    const oldClaim = String(oldAdmit.body.claim);
    // Still live before TTL: second admit answers ready: false.
    expect((await objectWrite(shop.tenant, "/chat/title/admit", { thread: id2, nowMs: t0 + TITLE_CLAIM_TTL_MS - 1 })).body.ready).toBe(false);
    // Past TTL: new admit replaces the claim nonce.
    const newAdmit = await objectWrite(shop.tenant, "/chat/title/admit", { thread: id2, nowMs: t0 + TITLE_CLAIM_TTL_MS });
    expect(newAdmit.body.ready).toBe(true);
    const newClaim = String(newAdmit.body.claim);
    expect(newClaim).not.toBe(oldClaim);
    // Late apply from oldClaim is ignored.
    const staleApply = await objectWrite(shop.tenant, "/chat/title/apply", { thread: id2, claim: oldClaim, title: "Stale Title" });
    expect(staleApply.body).toMatchObject({ generated: false, thread: expect.objectContaining({ title: "Check packaging inventory" }) });
    // Matching newClaim succeeds.
    const goodApply = await objectWrite(shop.tenant, "/chat/title/apply", { thread: id2, claim: newClaim, title: "Packaging Inventory" });
    expect(goodApply.body).toMatchObject({ generated: true, thread: expect.objectContaining({ title: "Packaging Inventory" }) });

    // A live claim stays intact even when a second exchange pushes messageCount past 2 before retry arrives.
    const id3 = (await message(owner.headers, { text: "Draft welcome email" })).body.thread.id;
    const liveAdmit = await objectWrite(shop.tenant, "/chat/title/admit", { thread: id3, nowMs: t0 });
    expect(liveAdmit.body.ready).toBe(true);
    const liveClaim = String(liveAdmit.body.claim);
    expect((await message(owner.headers, { thread: id3, text: "Make it shorter" })).status).toBe(200);
    const retryDuringClaim = await objectWrite(shop.tenant, "/chat/title/admit", { thread: id3, nowMs: t0 + 5_000 });
    expect(retryDuringClaim.body).toMatchObject({ ready: false, thread: expect.objectContaining({ messageCount: 4 }) });
    const liveApply = await objectWrite(shop.tenant, "/chat/title/apply", { thread: id3, claim: liveClaim, title: "Welcome Email" });
    expect(liveApply.body).toMatchObject({ generated: true, thread: expect.objectContaining({ title: "Welcome Email" }) });
  });

  it("never renames or bills an existing chat with count > 2 and drops titles cut off by max_tokens", async () => {
    const { shop, owner } = await chattingShop();
    // Existing chat with 2 exchanges (messageCount = 4 > 2) settles without calling the provider.
    const first = await message(owner.headers, { text: "Old conversation first message" });
    const oldId = first.body.thread.id;
    expect((await message(owner.headers, { thread: oldId, text: "Second turn on existing chat" })).status).toBe(200);

    let calls = 0;
    const counting: ModelProvider = {
      id: "count-check",
      missing: null,
      async complete() {
        calls += 1;
        return { text: "Should Not Run", stopReason: "end_turn", usage: { inputTokens: 40, outputTokens: 4 } };
      },
    };
    const skipped = await directTitle(owner.headers, { id: oldId, expectedShop: shop.tenant }, { provider: counting });
    expect(skipped.status).toBe(200);
    expect(skipped.body).toMatchObject({
      generated: false,
      thread: expect.objectContaining({ id: oldId, title: "Old conversation first message", messageCount: 4 }),
    });
    expect(calls).toBe(0);

    // A title truncated by stopReason === "max_tokens" keeps the initial first-words title and settles once.
    const freshId = (await message(owner.headers, { text: "วางแผนโปรโมชันเดือนตุลาคมสำหรับลูกค้าเก่า" })).body.thread.id;
    let maxTokenCalls = 0;
    const truncated: ModelProvider = {
      id: "max-tokens",
      missing: null,
      async complete(req) {
        maxTokenCalls += 1;
        expect(req.maxOutputTokens).toBeGreaterThanOrEqual(64);
        return { text: "โปรโมชันเดือนตุลา", stopReason: "max_tokens", usage: { inputTokens: 60, outputTokens: 64 } };
      },
    };
    const cut = await directTitle(owner.headers, { id: freshId, expectedShop: shop.tenant }, { provider: truncated });
    expect(cut.status).toBe(200);
    expect(cut.body).toMatchObject({
      generated: false,
      thread: expect.objectContaining({ id: freshId, title: "วางแผนโปรโมชันเดือนตุลาคมสำหรับลูกค้าเก่า" }),
    });
    expect(maxTokenCalls).toBe(1);
    // Settled after max_tokens so a retry does not pay again.
    const retry = await directTitle(owner.headers, { id: freshId, expectedShop: shop.tenant }, { provider: truncated });
    expect(retry.body).toMatchObject({ generated: false });
    expect(maxTokenCalls).toBe(1);
  });
});
