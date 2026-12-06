// The team's model menu on the connected runtime (item 238ib; the API is item 238i): the read of the API's menu, the prices in baht from
// whole satang, and the owner-only rules. A fake of the API answers as apps/api's `GET` and `POST /v1/chat/model` do (testkit.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { ShopCache } from "./cache";
import { CHAT_MODEL_PATH, decodeChatModel, modelOptions, priceWords } from "./chatModel";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import { fakeApi, memoryCacheStore, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession, T0, useMicrotaskCrypto } from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const HELPER_B = shopToken(SHOP_B.id, "helper");
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);

async function opened() {
  const api = fakeApi();
  const served = serveShops(api, [SHOP_A, SHOP_B], {}, () => NOW, {});
  const cache = new ShopCache(memoryCacheStore());
  const session = new ApiSession({ origin: ORIGIN, fetch: (url, init) => api.fetch(url, init), vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const host = new HttpHost({ session, cache });
  const rt = new HttpRuntime(host);
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, served, host, req };
}
const modelCalls = (api: ReturnType<typeof fakeApi>) => api.calls.filter((c) => c.path === CHAT_MODEL_PATH).map((c) => [c.method, c.bearer, c.body ?? null]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a price in baht", () => {
  it("is written from whole satang with no float: 4 is ฿0.04, 720 is ฿7.20, and a big one is grouped", () => {
    expect(priceWords({ inputSatangPerMillion: 4, outputSatangPerMillion: 18 })).toEqual({ input: "฿0.04", output: "฿0.18" });
    expect(priceWords({ inputSatangPerMillion: 144, outputSatangPerMillion: 720 })).toEqual({ input: "฿1.44", output: "฿7.20" });
    expect(priceWords({ inputSatangPerMillion: 100, outputSatangPerMillion: 123_456_700 })).toEqual({ input: "฿1", output: "฿1,234,567" });
  });

  it("is never made from a fractional or unsafe amount", () => {
    expect(() => priceWords({ inputSatangPerMillion: 0.5, outputSatangPerMillion: 1 })).toThrow(RangeError);
    expect(() => priceWords({ inputSatangPerMillion: 1, outputSatangPerMillion: Number.MAX_SAFE_INTEGER + 2 })).toThrow(RangeError);
  });
});

describe("the API's menu", () => {
  const model = (id: string, i: unknown, o: unknown) => ({ id, inputMicrosUsd: 1, outputMicrosUsd: 1, inputSatangPerMillion: i, outputSatangPerMillion: o });

  it("is read as one maker, the models in the API's order, the choice, and each price", () => {
    const read = decodeChatModel({ model: "b", models: [model("a", 4, 18), model("b", 72, 360)] });
    expect(read && modelOptions(read)).toEqual({
      providers: [{ slug: "manut", name: "Manut AI", models: ["a", "b"] }],
      current: { model: "b", provider: "manut", reasoning: "" },
      reasoning_levels: [],
      prices: { a: { inputSatangPerMillion: 4, outputSatangPerMillion: 18 }, b: { inputSatangPerMillion: 72, outputSatangPerMillion: 360 } },
    });
  });

  it("is refused whole when a price is not whole satang, a choice is not listed, or the shape is wrong", () => {
    expect(decodeChatModel({ model: "a", models: [model("a", 4.5, 18)] })).toBeNull();
    expect(decodeChatModel({ model: "a", models: [model("a", -1, 18)] })).toBeNull();
    expect(decodeChatModel({ model: "a", models: [model("a", "4", 18)] })).toBeNull();
    expect(decodeChatModel({ model: "z", models: [model("a", 4, 18)] })).toBeNull();
    expect(decodeChatModel({ model: "a" })).toBeNull();
    expect(decodeChatModel(null)).toBeNull();
  });
});

describe("the team's menu, for its owner", () => {
  it("models.options reads GET /v1/chat/model with the owner session and answers the menu with prices; the cheap model is the choice until one is made", async () => {
    const { api, req } = await opened();
    const opts = await req("models.options", { bot: "buddy" });
    expect(modelCalls(api)).toEqual([["GET", OWNER_A, null]]);
    expect(opts.current).toEqual({ model: "claude-haiku-5-5", provider: "manut", reasoning: "" });
    expect(opts.providers).toEqual([{ slug: "manut", name: "Manut AI", models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"] }]);
    expect(opts.prices["claude-haiku-5-5"]).toEqual({ inputSatangPerMillion: 350, outputSatangPerMillion: 1750 });
    expect(opts.prices["claude-opus-5-5"]).toEqual({ inputSatangPerMillion: 14000, outputSatangPerMillion: 70000 });
    expect(opts.reasoning_levels).toEqual([]);
  });

  it("chat.set_model sends exactly { model } to POST /v1/chat/model, answers the new choice, and the next read holds it", async () => {
    const { api, served, req } = await opened();
    const got = await req("chat.set_model", { bot: "buddy", model: "claude-sonnet-5-5", provider: "manut" });
    expect(got).toEqual({ model: "claude-sonnet-5-5", provider: "manut", reasoning: "" });
    expect(modelCalls(api).filter(([m]) => m === "POST")).toEqual([["POST", OWNER_A, { model: "claude-sonnet-5-5" }]]);
    expect(served.chatModel[SHOP_A.id]).toBe("claude-sonnet-5-5");
    expect((await req("models.options", { bot: "buddy" })).current.model).toBe("claude-sonnet-5-5");
  });

  it("a model the API does not price is refused in words and the menu stays on what the API holds", async () => {
    const { served, req } = await opened();
    expect(await refusal(req("chat.set_model", { bot: "buddy", model: "gpt-nine" }))).toEqual({ code: "unknown_model", message: t("mp.teamUnknown") });
    expect(served.chatModel[SHOP_A.id]).toBeUndefined();
    expect((await req("models.options", { bot: "buddy" })).current.model).toBe("claude-haiku-5-5");
  });

  it("anything but a model of the menu's one maker with no reasoning is refused first, with nothing sent", async () => {
    const { api, req } = await opened();
    for (const p of [{ bot: "buddy" }, { bot: "buddy", model: "" }, { bot: "buddy", model: "claude-sonnet-5-5", provider: "openai" }, { bot: "buddy", model: "claude-sonnet-5-5", reasoning: "high" }]) {
      expect(await refusal(req("chat.set_model", p)), JSON.stringify(p)).toMatchObject({ code: "bad_request" });
    }
    expect(modelCalls(api)).toEqual([]);
  });

  it("a refusal of the read or of the answer's shape is in words, never a price that was not read exactly", async () => {
    const { served, req } = await opened();
    served.chatModelRefusal = { status: 503, json: { error: "not_configured", setting: "SATANG_PER_USD" } };
    expect(await refusal(req("models.options", { bot: "buddy" }))).toEqual({ code: "unavailable", message: t("rt.unavailable") });
    served.chatModelRefusal = { status: 404, json: { error: "not_found" } };
    expect(await refusal(req("models.options", { bot: "buddy" }))).toMatchObject({ code: "not_found" });
    served.chatModelRefusal = { status: 200, json: { model: "claude-haiku-5-5", models: [{ id: "claude-haiku-5-5", inputSatangPerMillion: 0.5, outputSatangPerMillion: 1 }] } };
    expect(await refusal(req("models.options", { bot: "buddy" }))).toEqual({ code: "unavailable", message: t("rt.change.unreadable") });
  });

  it("a member has no menu: the list is empty and a change is not yet", async () => {
    const { api, req } = await opened();
    expect((await req("models.options", { bot: "nam" })).prices).toBeUndefined();
    expect(await refusal(req("chat.set_model", { bot: "nam", model: "claude-sonnet-5-5" }))).toMatchObject({ code: "not_yet" });
    expect(modelCalls(api)).toEqual([]);
  });
});

describe("a team the person helps at, and a kept read", () => {
  it("a helper reads no menu and no price, and changes nothing: both are refused with nothing sent", async () => {
    const { api, req } = await opened();
    await req("shops.switch", { shop: SHOP_B.id });
    const words = t("rt.ownerOnly", { owner: "Noi", shop: "Ran Pa Noi" });
    expect(await refusal(req("models.options", { bot: "buddy" }))).toEqual({ code: "owner_only", message: words });
    expect(await refusal(req("chat.set_model", { bot: "buddy", model: "claude-sonnet-5-5" }))).toEqual({ code: "owner_only", message: words });
    expect(modelCalls(api)).toEqual([]);
    expect(api.calls.filter((c) => c.bearer === HELPER_B && c.path === CHAT_MODEL_PATH)).toEqual([]);
  });

  it("while only a kept read is shown, the menu and a change answer offline and nothing is sent", async () => {
    const { api, host, req } = await opened();
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    expect(host.cache.kind).toBe("showing");
    const offline = { code: "offline", message: t("rt.offline") };
    expect(await refusal(req("models.options", { bot: "buddy" }))).toEqual(offline);
    expect(await refusal(req("chat.set_model", { bot: "buddy", model: "claude-sonnet-5-5" }))).toEqual(offline);
    expect(modelCalls(api)).toEqual([]);
  });
});
