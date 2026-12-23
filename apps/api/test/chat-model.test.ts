import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoute, CHAT_MODEL } from "../src/chat";
import worker, { type Env } from "../src/index";
import { MODEL_PRICES } from "../src/model-price";
import { tenantDelete } from "../src/tenant-data";
import type { ChatRequest, ModelProvider } from "../src/model-provider";
import { admin, auditEntries, bindings, call, joinHelper, linkedOwner, setFlags, setupShop, shopConsents, stubLine } from "./people-fixtures";

// Buddy's model for each team (item 238i; docs/connected-writes.md, 7), through the real Worker and objects in workerd: the
// default stays the cheap model, the owner alone picks one the gateway prices, the chat then calls it through the gateway
// inside the team's cap, and the choice is audited, exported and wiped. Money stays integer satang throughout.

const standIn = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const enc = encodeURIComponent;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Menu = { model: string; models: { id: string; inputMicrosUsd: number; outputMicrosUsd: number;
  inputSatangPerMillion: number; outputSatangPerMillion: number }[] };

async function send<T = Record<string, unknown>>(headers: Record<string, string>, method: string, path: string,
  body?: unknown): Promise<{ status: number; body: T }> {
  const request = new Request(`https://api.manut.test${path}`, { method,
    headers: { ...headers, "content-type": "application/json", "cf-connecting-ip": `198.51.100.${Math.floor(Math.random() * 250) + 1}` },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  const context = createExecutionContext();
  const response = await worker.fetch(request, standIn, context);
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as T };
}

const read = (headers: Record<string, string>) => send<Menu>(headers, "GET", "/v1/chat/model");
const choose = (headers: Record<string, string>, body: unknown) => send<{ model?: string; error?: string }>(headers, "POST", "/v1/chat/model", body);

/// The chat's route with a provider of the test's, which records the model each call asked for.
function recording() {
  const asked: ChatRequest[] = [];
  const provider: ModelProvider = { id: "recording", missing: null, async complete(request) {
    asked.push(request);
    return { text: "Noted.", stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 10 } };
  } };
  const direct = async (headers: Record<string, string>, text: string) => {
    const request = new Request("https://api.manut.test/v1/chat/messages", { method: "POST",
      headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ text }) });
    const response = await chatRoute(request, new URL(request.url), standIn, async () => ({ buddyChat: true }), { provider });
    return { status: response!.status, body: (await response!.json()) as Record<string, unknown> };
  };
  return { asked, direct };
}

async function chattingTeam(name = "Northlight Studio") {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, owner };
}

describe("GET /v1/chat/model", () => {
  it("answers the cheap default and the gateway's whole price table, in whole numbers, satang rounded up", async () => {
    const { owner } = await chattingTeam();
    const menu = await read(owner.headers);
    expect(menu.status).toBe(200);
    expect(menu.body.model).toBe(CHAT_MODEL);
    expect(menu.body.models.map((one) => one.id)).toEqual(Object.keys(MODEL_PRICES));
    // ฿35.00 a dollar (3,500 satang): Haiku's $0.10 per million input tokens is 350 satang divided by ten, three and a half
    // satang, rounded up to 4 so a person is never shown less than it costs; Opus's $20 output is 70,000.
    const byId = Object.fromEntries(menu.body.models.map((one) => [one.id, one]));
    expect(byId["claude-haiku-5-5"]).toEqual({ id: "claude-haiku-5-5", inputMicrosUsd: 100_000, outputMicrosUsd: 500_000,
      inputSatangPerMillion: 350, outputSatangPerMillion: 1_750 });
    expect(byId["claude-opus-5-5"]!.outputSatangPerMillion).toBe(70_000);
    for (const one of menu.body.models) {
      for (const value of Object.values(one).filter((v) => typeof v === "number")) expect(Number.isSafeInteger(value)).toBe(true);
    }
  });

  it("is the owner's alone, refuses a query and a wrong method, and says nothing to no session", async () => {
    const { owner, shop } = await chattingTeam();
    const helper = await joinHelper(shop);
    expect(await send(helper.headers, "GET", "/v1/chat/model")).toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await send({ authorization: "Bearer test-key" }, "GET", "/v1/chat/model")).status).toBe(401);
    expect((await send({}, "GET", "/v1/chat/model")).status).toBe(401);
    expect((await send(owner.headers, "GET", "/v1/chat/model?model=claude-opus-5-5")).status).toBe(400);
    expect(await send(owner.headers, "PUT", "/v1/chat/model", { model: CHAT_MODEL })).toEqual({ status: 405,
      body: { error: "method_not_allowed" } });
  });
});

describe("POST /v1/chat/model", () => {
  it("keeps the owner's choice for their team alone, and audits it by the model's name, once", async () => {
    const { owner, shop } = await chattingTeam();
    const other = await chattingTeam("Khao Hom");
    expect(await choose(owner.headers, { model: "claude-sonnet-5-5" })).toEqual({ status: 200, body: { model: "claude-sonnet-5-5" } });
    expect((await read(owner.headers)).body.model).toBe("claude-sonnet-5-5");
    expect((await read(other.owner.headers)).body.model).toBe(CHAT_MODEL);
    // The same choice again changes nothing and writes no second entry.
    expect((await choose(owner.headers, { model: "claude-sonnet-5-5" })).status).toBe(200);
    expect((await choose(owner.headers, { model: "claude-opus-5-5" })).status).toBe(200);
    const entries = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "chat.model_changed");
    expect(entries.map((entry) => [entry.subject, entry.outcome])).toEqual([
      [{ model: "claude-opus-5-5" }, "ok"],
      [{ model: "claude-sonnet-5-5" }, "ok"],
    ]);
  });

  it("takes exactly { model }, one the gateway prices, and refuses anything else with nothing kept", async () => {
    const { owner, shop } = await chattingTeam();
    for (const body of [{ model: "gpt-4" }, { model: "" }, { model: "constructor" }, { model: "__proto__" }, { model: 7 },
      { model: null }, { model: "claude-opus-5-5 " }]) {
      expect([body, await choose(owner.headers, body)]).toEqual([body, { status: 400, body: { error: "unknown_model" } }]);
    }
    for (const body of [{}, { model: "claude-opus-5-5", extra: 1 }, { models: "claude-opus-5-5" }, ["claude-opus-5-5"], "not json"]) {
      expect([body, (await choose(owner.headers, body)).status]).toEqual([body, 400]);
    }
    expect((await send(owner.headers, "POST", "/v1/chat/model?x=1", { model: "claude-opus-5-5" })).status).toBe(400);
    expect((await read(owner.headers)).body.model).toBe(CHAT_MODEL);
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action === "chat.model_changed")).toEqual([]);
  });

  it("is the owner's alone: a helper, the operator key and no session are refused, and nothing changes", async () => {
    const { owner, shop } = await chattingTeam();
    const helper = await joinHelper(shop);
    expect(await choose(helper.headers, { model: "claude-opus-5-5" })).toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await choose({ authorization: "Bearer test-key" }, { model: "claude-opus-5-5" })).status).toBe(401);
    expect((await choose({}, { model: "claude-opus-5-5" })).status).toBe(401);
    expect((await read(owner.headers)).body.model).toBe(CHAT_MODEL);
  });

  it("stays open with the chat's switch off, since a choice moves no money", async () => {
    const { owner } = await chattingTeam();
    expect((await setFlags({ buddyChat: false })).status).toBe(200);
    expect((await choose(owner.headers, { model: "claude-sonnet-5-5" })).status).toBe(200);
  });

  it("is refused by the team's object without the Worker's header, with an unpriced model or with any other key", async () => {
    const { shop, owner } = await chattingTeam();
    const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    const write = async (headers: Record<string, string>, body: Record<string, unknown>) => {
      const response = await object.fetch("https://tenant/chat/model", { method: "POST",
        headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ tenant: shop.tenant, ...body }) });
      await response.body?.cancel();
      return response.status;
    };
    expect(await write({}, { model: "claude-opus-5-5" })).toBe(403);
    expect(await write({ "x-chat": "1" }, { model: "gpt-4" })).toBe(400);
    expect(await write({ "x-chat": "1" }, { model: "claude-opus-5-5", extra: 1 })).toBe(400);
    expect((await read(owner.headers)).body.model).toBe(CHAT_MODEL);
  });
});

describe("the chat with a team's model", () => {
  it("calls the cheap model until the owner chooses, then the one chosen, and the ledger prices each by its own table row", async () => {
    const { owner, shop } = await chattingTeam();
    const chat = recording();
    expect(await chat.direct(owner.headers, "Good morning")).toMatchObject({ status: 200, body: { costSatang: 1 } });
    expect((await choose(owner.headers, { model: "claude-opus-5-5" })).status).toBe(200);
    const dear = await chat.direct(owner.headers, "Plan the October sale");
    expect(dear.status).toBe(200);
    expect(chat.asked.map((request) => request.model)).toEqual([CHAT_MODEL, "claude-opus-5-5"]);
    const ledger = (await admin<{ calls: { model: string; outcome: string; feature: string }[] }>("GET",
      `/v1/admin/model/usage?tenant=${enc(shop.tenant)}`)).body;
    expect(ledger.calls.map((one) => [one.model, one.outcome]).sort()).toEqual([[CHAT_MODEL, "ok"], ["claude-opus-5-5", "ok"]]);
    // The chat's route names its feature (item 304f).
    expect(ledger.calls.map((one) => one.feature)).toEqual(["manut_chat", "manut_chat"]);
    // 100 input and 10 output tokens, at ฿35.00 a dollar, rounded up to whole satang for a person: Haiku is 0.0525 satang (1),
    // Opus 2.1 (3). Both are whole numbers; the meter itself counts millisatang.
    expect(dear.body.costSatang).toBe(3);
    expect((await chat.direct(owner.headers, "Again")).body.costSatang).toBe(3);
  });

  it("stops at the team's cap on a dearer model, with the gateway's budget_exceeded and no call made", async () => {
    const { owner, shop } = await chattingTeam();
    expect((await choose(owner.headers, { model: "claude-opus-5-5" })).status).toBe(200);
    // One satang is far below what a call of up to 1,024 output tokens on Opus could cost, so the hold is refused.
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: shop.tenant, capSatang: 1 })).status).toBe(200);
    const chat = recording();
    const refused = await chat.direct(owner.headers, "Plan the October sale");
    expect(refused.status).toBe(402);
    expect(refused.body).toMatchObject({ error: "budget_exceeded", capSatang: 1 });
    expect(Number.isSafeInteger(refused.body.neededSatang)).toBe(true);
    expect(chat.asked).toEqual([]);
  });

  it("is in the owner's export and gone with the shop's wipe", async () => {
    const { owner, shop } = await chattingTeam();
    expect((await choose(owner.headers, { model: "claude-sonnet-5-5" })).status).toBe(200);
    const exported = (await (await call("/v1/tenant/export", { headers: owner.headers })).json()) as { chat: { model: string | null } };
    expect(exported.chat.model).toBe("claude-sonnet-5-5");
    const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    const kept = () => runInDurableObject(object, async (_instance, state) => [...(await state.storage.list({ prefix: "chat-model:" })).keys()]);
    expect(await kept()).toHaveLength(1);
    expect((await tenantDelete(bindings, shop.tenant)).status).toBe(200);
    expect(await kept()).toEqual([]);
  });
});
