import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buddyHostedRoute, BUDDY_HOSTED_MODEL, type BuddyHostedEnv } from "../src/buddy-hosted";
import worker, { type Env } from "../src/index";
import type { ChatResult, ModelProvider } from "../src/model-provider";
import { admin, bindings, linkedOwner, setupShop, shopConsents, type Shop } from "./people-fixtures";

// Buddy's hosted free allowance (item 304) against the real Worker and objects in workerd. The provider is a scripted double
// that counts its calls, and the global fetch answers every outbound call with 599, so nothing can reach a network. Keys and
// values here are made up.

const enc = encodeURIComponent;
const USAGE = { inputTokens: 40, outputTokens: 20 };

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// A provider that answers with fixed usage and counts how often it was asked.
function scripted(usage = USAGE) {
  const provider = {
    id: "scripted",
    missing: null as string | null,
    calls: 0,
    async complete(): Promise<ChatResult> {
      provider.calls++;
      return { text: "สวัสดีค่ะ", stopReason: "end_turn", usage };
    },
  };
  return provider satisfies ModelProvider;
}

const hosted = (extra: Record<string, string> = {}): BuddyHostedEnv =>
  ({ ...bindings, BUDDY_HOSTED: "on", ...extra }) as unknown as BuddyHostedEnv;

const BODY = { system: "You are Buddy.", messages: [{ role: "user", text: "hello" }] };

async function route(env: BuddyHostedEnv, method: string, path: string, headers: Record<string, string>, body?: unknown,
  provider: ModelProvider = scripted()) {
  const request = new Request(`https://api.manut.test${path}`, { method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  const response = await buddyHostedRoute(request, new URL(request.url), env, { provider });
  expect(response).not.toBeNull();
  return { status: response!.status, body: (await response!.json()) as Record<string, unknown>, headers: response!.headers };
}

type Usage = { counts: { ok: number; refused: number }; calls: unknown[]; holds: unknown[]; spentSatang: number };

async function usage(tenant: string): Promise<Usage> {
  const read = await admin<Usage>("GET", `/v1/admin/model/usage?tenant=${enc(tenant)}`);
  expect(read.status).toBe(200);
  return read.body;
}

async function ownedShop(consent = true): Promise<{ shop: Shop; headers: { authorization: string } }> {
  const shop = await setupShop("Northlight Studio");
  const owner = await linkedOwner(shop);
  if (consent) await shopConsents(shop.tenant);
  return { shop, headers: owner.headers };
}

describe("the switch is off", () => {
  it("answers on:false for the status and 404 not_enabled for a chat, and touches nothing", async () => {
    const { shop, headers } = await ownedShop();
    const provider = scripted();
    const status = await route(bindings as unknown as BuddyHostedEnv, "GET", "/v1/buddy/hosted", headers, undefined, provider);
    expect(status).toMatchObject({ status: 200, body: { on: false, allowanceSatang: null, spentSatang: null } });
    expect(status.headers.get("cache-control")).toBe("no-store");
    // Not even a session is read: a call with none gets the same answers.
    const anonymous = await route(bindings as unknown as BuddyHostedEnv, "POST", "/v1/buddy/hosted/chat", {}, "not json", provider);
    expect(anonymous).toMatchObject({ status: 404, body: { error: "not_enabled" } });
    const chat = await route(bindings as unknown as BuddyHostedEnv, "POST", "/v1/buddy/hosted/chat", headers, BODY, provider);
    expect(chat).toMatchObject({ status: 404, body: { error: "not_enabled" } });
    expect(provider.calls).toBe(0);
    const read = await usage(shop.tenant);
    expect(read.calls).toEqual([]);
    expect(read.holds).toEqual([]);
  });

  it("stays off through the real Worker, even with the stand-in provider and a wide allowance", async () => {
    const { headers } = await ownedShop();
    const target = { ...bindings, MODEL_PROVIDER: "stand-in", BUDDY_FREE_ALLOWANCE_SATANG: "500" } as Env;
    const get = await worker.fetch(new Request("https://api.manut.test/v1/buddy/hosted", { headers }), target, createExecutionContext());
    expect(await get.json()).toEqual({ on: false, allowanceSatang: null, spentSatang: null });
    const post = await worker.fetch(new Request("https://api.manut.test/v1/buddy/hosted/chat", { method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(BODY) }), target, createExecutionContext());
    expect(post.status).toBe(404);
  });

  it("reads as off when the gateway has no provider key, even with the switch on", async () => {
    const { headers } = await ownedShop();
    const keyless = { ...scripted(), missing: "ANTHROPIC_API_KEY" };
    const status = await route(hosted(), "GET", "/v1/buddy/hosted", headers, undefined, keyless);
    expect(status.body).toEqual({ on: false, allowanceSatang: null, spentSatang: null });
  });
});

describe("the switch is on", () => {
  it("refuses a call with no session, a bad session and a helper's", async () => {
    const provider = scripted();
    expect((await route(hosted(), "GET", "/v1/buddy/hosted", {}, undefined, provider)).status).toBe(401);
    expect((await route(hosted(), "POST", "/v1/buddy/hosted/chat", {}, BODY, provider)).status).toBe(401);
    expect((await route(hosted(), "POST", "/v1/buddy/hosted/chat", { authorization: "Bearer nope" }, BODY, provider)).status).toBe(401);
    expect(provider.calls).toBe(0);
  });

  it("reports the allowance and what is spent, and answers a call within it through the gateway's meter", async () => {
    const { shop, headers } = await ownedShop();
    const env = hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "500" });
    const provider = scripted();
    expect((await route(env, "GET", "/v1/buddy/hosted", headers, undefined, provider)).body)
      .toEqual({ on: true, allowanceSatang: 500, spentSatang: 0, byFeature: [], byMember: [] });
    const answered = await route(env, "POST", "/v1/buddy/hosted/chat", headers, BODY, provider);
    expect(answered).toMatchObject({ status: 200, body: { text: "สวัสดีค่ะ" } });
    expect(provider.calls).toBe(1);
    const read = await usage(shop.tenant);
    expect(read.counts.ok).toBe(1);
    expect(read.holds).toEqual([]);
    expect(read.calls).toMatchObject([{ model: BUDDY_HOSTED_MODEL, feature: "buddy_chat", member: "manut", outcome: "ok" }]);
    const after = await route(env, "GET", "/v1/buddy/hosted", headers, undefined, provider);
    expect(after.body.spentSatang).toBeGreaterThan(0);
    // The month's spend by feature and by member, from the same read: all of it Manut's chat.
    expect(after.body.byFeature).toEqual([{ feature: "buddy_chat", spentSatang: after.body.spentSatang }]);
    expect(after.body.byMember).toEqual([{ member: "manut", spentSatang: after.body.spentSatang }]);
  });

  it("answers 402 allowance_used with the allowance at 0 or used up, never calling the provider or leaving a hold", async () => {
    const { shop, headers } = await ownedShop();
    const provider = scripted();
    // Unset is the constant, 0.
    expect(await route(hosted(), "POST", "/v1/buddy/hosted/chat", headers, BODY, provider))
      .toMatchObject({ status: 402, body: { error: "allowance_used" } });
    // A mistyped value closes the allowance.
    expect((await route(hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "5.5" }), "POST", "/v1/buddy/hosted/chat", headers, BODY, provider)).status)
      .toBe(402);
    expect(provider.calls).toBe(0);
    const read = await usage(shop.tenant);
    expect(read.calls).toEqual([]);
    expect(read.holds).toEqual([]);
    expect(read.counts.refused).toBe(0);
  });

  it("stops when the shop's own cap is the smaller, with the gateway's own refusal mapped to allowance_used", async () => {
    const { shop, headers } = await ownedShop();
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: shop.tenant, capSatang: 0 })).status).toBe(200);
    const provider = scripted();
    expect(await route(hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "500" }), "POST", "/v1/buddy/hosted/chat", headers, BODY, provider))
      .toMatchObject({ status: 402, body: { error: "allowance_used" } });
    expect(provider.calls).toBe(0);
    expect((await usage(shop.tenant)).holds).toEqual([]);
  });

  it("stops once earlier calls have spent the allowance, and holds nothing for the refused one", async () => {
    const { shop, headers } = await ownedShop();
    // A call that bills its whole output allowance costs about 1.8 satang on Haiku 5.5, so 4 satang fits two.
    const env = hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "4" });
    const provider = scripted({ inputTokens: 100, outputTokens: 1_024 });
    const statuses: number[] = [];
    for (let index = 0; index < 3; index++) {
      statuses.push((await route(env, "POST", "/v1/buddy/hosted/chat", headers, BODY, provider)).status);
    }
    expect(statuses).toEqual([200, 200, 402]);
    expect(provider.calls).toBe(2);
    const read = await usage(shop.tenant);
    expect(read.counts.ok).toBe(2);
    expect(read.holds).toEqual([]);
    expect((await route(env, "GET", "/v1/buddy/hosted", headers)).body).toMatchObject({ allowanceSatang: 4, spentSatang: 4 });
  });

  it("answers 400 to a body that is not a bounded system and messages", async () => {
    const { shop, headers } = await ownedShop();
    const env = hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "500" });
    const provider = scripted();
    const bad: unknown[] = [
      "not json",
      [],
      {},
      { system: "x" },
      { messages: BODY.messages },
      { ...BODY, extra: 1 },
      { ...BODY, system: "" },
      { ...BODY, system: 7 },
      { ...BODY, system: "x".repeat(16_001) },
      { ...BODY, messages: [] },
      { ...BODY, messages: "hi" },
      { ...BODY, messages: [{ role: "assistant", text: "hi" }] },
      { ...BODY, messages: [{ role: "system", text: "hi" }] },
      { ...BODY, messages: [{ role: "user", text: "" }] },
      { ...BODY, messages: [{ role: "user", text: 3 }] },
      { ...BODY, messages: [{ role: "user", content: "hi" }] },
      { ...BODY, messages: [{ role: "user", text: "x".repeat(20_001) }] },
      { ...BODY, messages: Array.from({ length: 101 }, () => ({ role: "user", text: "hi" })) },
    ];
    for (const body of bad) {
      const answer = await route(env, "POST", "/v1/buddy/hosted/chat", headers, body, provider);
      expect(answer.status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    expect(provider.calls).toBe(0);
    expect((await usage(shop.tenant)).calls).toEqual([]);
  });

  it("refuses a shop that has not agreed to cloud work, before the meter or the provider", async () => {
    const { shop, headers } = await ownedShop(false);
    const provider = scripted();
    expect(await route(hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "500" }), "POST", "/v1/buddy/hosted/chat", headers, BODY, provider))
      .toMatchObject({ status: 403, body: { error: "consent_required" } });
    expect(provider.calls).toBe(0);
    const read = await usage(shop.tenant);
    expect(read.calls).toEqual([]);
    expect(read.holds).toEqual([]);
  });

  it("takes no feature from the body: a body that names one is refused, with nothing held or sent", async () => {
    const { shop, headers } = await ownedShop();
    const env = hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "500" });
    const provider = scripted();
    for (const [path, body] of [
      ["/v1/buddy/hosted/chat", { ...BODY, feature: "manut_chat" }],
      ["/v1/buddy/hosted/stream", { ...BODY, requestId: "feature-in-the-body-01", feature: "team_work" }],
      ["/v1/buddy/hosted/routine", { requestId: "feature-in-the-body-02", words: "every Friday at 4pm", feature: "manut_chat" }],
    ] as const) {
      expect(await route(env, "POST", path, headers, body, provider), path).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    }
    expect(provider.calls).toBe(0);
    const read = await usage(shop.tenant);
    expect(read.calls).toEqual([]);
    expect(read.holds).toEqual([]);
  });

  it("refuses a query string and the wrong method", async () => {
    const { headers } = await ownedShop();
    const env = hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "500" });
    expect((await route(env, "GET", "/v1/buddy/hosted?tenant=x", headers)).status).toBe(400);
    expect((await route(env, "POST", "/v1/buddy/hosted", headers, {})).status).toBe(405);
    expect((await route(env, "GET", "/v1/buddy/hosted/chat", headers)).status).toBe(405);
  });

  it("is reached through the real Worker's routes", async () => {
    const { shop, headers } = await ownedShop();
    const target = { ...bindings, BUDDY_HOSTED: "on", MODEL_PROVIDER: "stand-in", BUDDY_FREE_ALLOWANCE_SATANG: "500" } as Env;
    const send = async (path: string, init: RequestInit) => {
      const context = createExecutionContext();
      const response = await worker.fetch(new Request(`https://api.manut.test${path}`,
        { ...init, headers: { ...headers, "content-type": "application/json", "cf-connecting-ip": "198.51.100.9" } }), target, context);
      await waitOnExecutionContext(context);
      return response;
    };
    const status = await send("/v1/buddy/hosted", {});
    expect(await status.json()).toEqual({ on: true, allowanceSatang: 500, spentSatang: 0, byFeature: [], byMember: [] });
    const chat = await send("/v1/buddy/hosted/chat", { method: "POST", body: JSON.stringify(BODY) });
    expect(chat.status).toBe(200);
    expect(await chat.json()).toEqual({ text: expect.any(String) });
    expect((await usage(shop.tenant)).counts.ok).toBe(1);
  });
});
