import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buddyHostedRoute, BUDDY_HOSTED_MODEL, BUDDY_HOSTED_STREAM_PATH, type BuddyHostedEnv } from "../src/buddy-hosted";
import worker, { type Env } from "../src/index";
import { MAX_STREAM_TEXT_BYTES, streamModel } from "../src/model-gateway";
import { ProviderError, type ChatResult, type ModelProvider, type StreamPiece } from "../src/model-provider";
import { tenantDelete } from "../src/tenant-data";
import { admin, bindings, joinHelper, linkedOwner, setupShop, shopConsents, type Shop } from "./people-fixtures";

// Buddy's allowance streamed (item 304c) against the real Worker and objects in workerd: the hold taken before the call and
// its one settlement after, for a whole stream, a broken one, a stalled one, a Stop and a second delivery. The provider is a
// scripted double, and the global fetch answers every outbound call with 599, so nothing can reach a network. Keys and
// values here are made up.

const enc = encodeURIComponent;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Script = (signal: AbortSignal) => AsyncGenerator<StreamPiece>;

/// A provider whose stream plays `script`, counting its calls and remembering whether its signal aborted.
function streaming(script: Script, open: () => void = () => {}) {
  const provider = {
    id: "scripted",
    missing: null as string | null,
    calls: 0,
    aborted: false,
    async complete(): Promise<ChatResult> {
      throw new Error("a streamed call never asks for a whole answer");
    },
    async stream(_request: unknown, signal: AbortSignal) {
      provider.calls++;
      signal.addEventListener("abort", () => (provider.aborted = true), { once: true });
      open();
      return script(signal);
    },
  };
  return provider satisfies ModelProvider;
}

/// Resolves when `signal` aborts.
const aborted = (signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) resolve();
  else signal.addEventListener("abort", () => resolve(), { once: true });
});

const whole: Script = async function* () {
  yield { type: "usage", inputTokens: 40 };
  yield { type: "text", text: "สวัส" };
  yield { type: "text", text: "ดีค่ะ" };
  yield { type: "usage", outputTokens: 20 };
  yield { type: "end", stopReason: "end_turn" };
};

const hosted = (extra: Record<string, string> = {}): BuddyHostedEnv =>
  ({ ...bindings, BUDDY_HOSTED: "on", BUDDY_FREE_ALLOWANCE_SATANG: "500", ...extra }) as unknown as BuddyHostedEnv;

let sequence = 0;
/// A fresh request id, as the desktop makes one per message.
const requestId = () => `req-${crypto.randomUUID().replaceAll("-", "")}-${sequence++}`;
const body = (id = requestId()) => ({ requestId: id, system: "You are Buddy.", messages: [{ role: "user", text: "hello" }] });

type Opened = { response: Response; settled: () => Promise<void> };

/// The route called directly, with the Worker's `waitUntil` collected so a test can wait for every settlement.
async function post(headers: Record<string, string>, payload: unknown, provider: ModelProvider, extra: { idleMs?: number } = {},
  env = hosted(), signal?: AbortSignal): Promise<Opened> {
  const request = new Request(`https://api.manut.test${BUDDY_HOSTED_STREAM_PATH}`, { method: "POST",
    headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(payload), ...(signal ? { signal } : {}) });
  const pending: Promise<unknown>[] = [];
  const response = await buddyHostedRoute(request, new URL(request.url), env,
    { provider, waitUntil: (work) => pending.push(work), ...extra });
  expect(response).not.toBeNull();
  return { response: response!, settled: async () => void (await Promise.all(pending)) };
}

/// Every line of a streamed answer, read to its end.
async function lines(response: Response): Promise<Record<string, unknown>[]> {
  // Decoded by hand: workerd warns on `.text()` of a body whose type it does not take for text.
  const text = new TextDecoder().decode(await response.arrayBuffer());
  expect(text.endsWith("\n")).toBe(true);
  return text.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
}

type Call = { outcome: string; model: string; feature: string; inputTokens: number; outputTokens: number; millisatang: number };
type Usage = { counts: { ok: number; unreadable: number; failed: number; abandoned: number }; calls: Call[]; holds: unknown[] };

async function usage(tenant: string): Promise<Usage> {
  const read = await admin<Usage>("GET", `/v1/admin/model/usage?tenant=${enc(tenant)}`);
  expect(read.status).toBe(200);
  return read.body;
}

async function ownedShop(): Promise<{ shop: Shop; headers: { authorization: string } }> {
  const shop = await setupShop("Northlight Studio");
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, headers: owner.headers };
}

/// The one settlement every test expects: one call, nothing left held.
async function settledOnce(tenant: string): Promise<Call> {
  const read = await usage(tenant);
  expect(read.holds).toEqual([]);
  expect(read.calls).toHaveLength(1);
  return read.calls[0]!;
}

describe("a whole stream", () => {
  it("sends each piece as it comes, then the end, and settles once at the provider's own counts", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(whole);
    const opened = await post(headers, body(), provider);
    expect(opened.response.status).toBe(200);
    expect(opened.response.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(opened.response.headers.get("cache-control")).toBe("no-store");
    expect(await lines(opened.response)).toEqual([
      { type: "text", text: "สวัส" },
      { type: "text", text: "ดีค่ะ" },
      { type: "end", outcome: "done" },
    ]);
    await opened.settled();
    const call = await settledOnce(shop.tenant);
    expect(call).toMatchObject({ outcome: "ok", model: BUDDY_HOSTED_MODEL, feature: "buddy_stream", inputTokens: 40, outputTokens: 20 });
    expect(Number.isSafeInteger(call.millisatang) && call.millisatang > 0).toBe(true);
    expect(provider.calls).toBe(1);
  });

  it("streams through the real Worker's route with the stand-in provider", async () => {
    const { shop, headers } = await ownedShop();
    const target = { ...bindings, BUDDY_HOSTED: "on", MODEL_PROVIDER: "stand-in", BUDDY_FREE_ALLOWANCE_SATANG: "500" } as Env;
    const context = createExecutionContext();
    const response = await worker.fetch(new Request(`https://api.manut.test${BUDDY_HOSTED_STREAM_PATH}`, { method: "POST",
      headers: { ...headers, "content-type": "application/json", "cf-connecting-ip": "198.51.100.9" },
      body: JSON.stringify(body()) }), target, context);
    expect(response.status).toBe(200);
    const read = await lines(response);
    await waitOnExecutionContext(context);
    expect(read.at(-1)).toEqual({ type: "end", outcome: "done" });
    expect(read.slice(0, -1).map((line) => line.text).join("")).toBe("Stand-in reply to: hello");
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "ok" });
  });
});

describe("a stream that does not finish", () => {
  it("settles a break with no output count at the hold's worst case, once, and says it broke", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(async function* () {
      yield { type: "usage", inputTokens: 40 };
      yield { type: "text", text: "สวัส" };
      throw new Error("the connection dropped");
    });
    const opened = await post(headers, body(), provider);
    expect(await lines(opened.response)).toEqual([{ type: "text", text: "สวัส" }, { type: "end", outcome: "broken" }]);
    await opened.settled();
    const call = await settledOnce(shop.tenant);
    expect(call).toMatchObject({ outcome: "unreadable", inputTokens: 0, outputTokens: 0 });
    expect(call.millisatang).toBeGreaterThan(0);
  });

  it("settles a break after the provider said both counts at those counts", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(async function* () {
      yield { type: "usage", inputTokens: 40 };
      yield { type: "text", text: "สวัส" };
      yield { type: "usage", outputTokens: 7 };
      // Ends with no `end`: the stream broke before its last event.
    });
    const opened = await post(headers, body(), provider);
    expect((await lines(opened.response)).at(-1)).toEqual({ type: "end", outcome: "broken" });
    await opened.settled();
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "ok", inputTokens: 40, outputTokens: 7 });
  });

  it("stops a provider that goes quiet past the idle limit, and settles it once", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(async function* (signal) {
      yield { type: "usage", inputTokens: 40 };
      yield { type: "text", text: "สวัส" };
      await aborted(signal);
    });
    const opened = await post(headers, body(), provider, { idleMs: 20 });
    expect(await lines(opened.response)).toEqual([{ type: "text", text: "สวัส" }, { type: "end", outcome: "broken" }]);
    await opened.settled();
    expect(provider.aborted).toBe(true);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "unreadable" });
  });

  it("sends an answer of exactly the byte limit whole, and cuts one byte more", async () => {
    const piece = "a".repeat(MAX_STREAM_TEXT_BYTES / 4);
    const script = (extra: string): Script => async function* () {
      yield { type: "usage", inputTokens: 40 };
      for (let i = 0; i < 4; i++) yield { type: "text", text: piece };
      if (extra) yield { type: "text", text: extra };
      yield { type: "usage", outputTokens: 900 };
      yield { type: "end", stopReason: "end_turn" };
    };
    const at = await ownedShop();
    const fits = await post(at.headers, body(), streaming(script("")));
    const fitLines = await lines(fits.response);
    expect(fitLines.at(-1)).toEqual({ type: "end", outcome: "done" });
    expect(fitLines.filter((line) => line.type === "text")).toHaveLength(4);
    await fits.settled();
    expect(await settledOnce(at.shop.tenant)).toMatchObject({ outcome: "ok" });

    const over = await ownedShop();
    const provider = streaming(script("b"));
    const cut = await post(over.headers, body(), provider);
    const cutLines = await lines(cut.response);
    expect(cutLines.at(-1)).toEqual({ type: "end", outcome: "cut" });
    // The piece that passed the limit is not sent.
    expect(cutLines.filter((line) => line.type === "text")).toHaveLength(4);
    await cut.settled();
    expect(provider.aborted).toBe(true);
    expect(await settledOnce(over.shop.tenant)).toMatchObject({ outcome: "unreadable" });
  });
});

describe("a Stop", () => {
  it("ends the provider's stream when the person's connection closes part way, and settles once", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(async function* (signal) {
      yield { type: "usage", inputTokens: 40 };
      yield { type: "text", text: "สวัส" };
      await aborted(signal);
      yield { type: "text", text: "never sent" };
    });
    const opened = await post(headers, body(), provider);
    const reader = opened.response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe(`${JSON.stringify({ type: "text", text: "สวัส" })}\n`);
    await reader.cancel();
    await opened.settled();
    expect(provider.aborted).toBe(true);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "unreadable" });
  });

  it("settles once when the connection closes before a single piece is read", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(async function* (signal) {
      await aborted(signal);
    });
    const opened = await post(headers, body(), provider);
    await opened.response.body!.cancel();
    await opened.settled();
    expect(provider.aborted).toBe(true);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "unreadable" });
  });
});

describe("the gateway's stream, stopped before a single read", () => {
  it("settles once on stop() and ends the provider's stream, though its text was never read", async () => {
    const { shop } = await ownedShop();
    const provider = streaming(async function* (signal) {
      yield { type: "usage", inputTokens: 40 };
      await aborted(signal);
    });
    const opened = await streamModel(bindings, shop.tenant,
      "buddy_stream", "manut", { model: BUDDY_HOSTED_MODEL, system: "You are Buddy.", messages: [{ role: "user", content: "hello" }], maxOutputTokens: 64 },
      { provider });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect((await usage(shop.tenant)).holds).toHaveLength(1);
    opened.stream.stop();
    opened.stream.stop();
    expect(await opened.stream.ended).toMatchObject({ outcome: "stopped", charged: "worst_case" });
    expect(provider.aborted).toBe(true);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "unreadable" });
  });
});

describe("CodeRabbit's findings on merged #883", () => {
  it("stops the provider's open when the person's connection closes before its first answer, and releases the hold", async () => {
    const { shop, headers } = await ownedShop();
    const gone = new AbortController();
    let opening!: () => void;
    const asked = new Promise<void>((resolve) => (opening = resolve));
    // A provider that answers nothing until its signal aborts, then fails as fetch does when aborted.
    const provider = {
      id: "slow",
      missing: null,
      aborted: false as boolean,
      async complete(): Promise<ChatResult> {
        throw new Error("unused");
      },
      async stream(_request: unknown, signal: AbortSignal): Promise<AsyncIterable<StreamPiece>> {
        opening();
        await aborted(signal);
        provider.aborted = true;
        throw new DOMException("aborted", "AbortError");
      },
    } satisfies ModelProvider & { aborted: boolean };
    const pending = post(headers, body(), provider, {}, hosted(), gone.signal);
    await asked;
    expect((await usage(shop.tenant)).holds).toHaveLength(1);
    gone.abort();
    const opened = await pending;
    expect(opened.response.status).toBe(502);
    expect(provider.aborted).toBe(true);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "failed", millisatang: 0 });
  });

  it("settles once on stop() after one piece was read, though the reader never reads again", async () => {
    const { shop } = await ownedShop();
    const provider = streaming(async function* (signal) {
      yield { type: "usage", inputTokens: 40, outputTokens: 1 };
      yield { type: "text", text: "สวัส" };
      await aborted(signal);
      yield { type: "text", text: "never read" };
    });
    const opened = await streamModel(bindings, shop.tenant,
      "buddy_stream", "manut", { model: BUDDY_HOSTED_MODEL, system: "You are Buddy.", messages: [{ role: "user", content: "hello" }], maxOutputTokens: 64 },
      { provider });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const reader = opened.stream.text[Symbol.asyncIterator]();
    expect(await reader.next()).toEqual({ done: false, value: "สวัส" });
    opened.stream.stop();
    expect(await opened.stream.ended).toMatchObject({ outcome: "stopped", charged: "counted" });
    expect(provider.aborted).toBe(true);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "ok", inputTokens: 40, outputTokens: 1 });
  });
});

describe("what is refused before anything is held", () => {
  it("refuses a second delivery of the same request with nothing held or sent", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(whole);
    const id = requestId();
    const first = await post(headers, body(id), provider);
    await lines(first.response);
    await first.settled();
    const again = await post(headers, body(id), provider);
    expect(again.response.status).toBe(409);
    expect(await again.response.json()).toEqual({ error: "already_sent" });
    expect(provider.calls).toBe(1);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "ok" });
  });

  it("refuses a second delivery while the first is still streaming", async () => {
    const { shop, headers } = await ownedShop();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const provider = streaming(async function* () {
      yield { type: "usage", inputTokens: 40 };
      await gate;
      yield { type: "usage", outputTokens: 3 };
      yield { type: "end", stopReason: "end_turn" };
    });
    const id = requestId();
    const first = await post(headers, body(id), provider);
    const again = await post(headers, body(id), provider);
    expect(again.response.status).toBe(409);
    release();
    await lines(first.response);
    await first.settled();
    expect(provider.calls).toBe(1);
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "ok" });
  });

  it("refuses a helper's session with nothing sent, and a call with no session", async () => {
    const { shop } = await ownedShop();
    const helper = await joinHelper(shop);
    const provider = streaming(whole);
    const asHelper = await post(helper.headers, body(), provider);
    expect(asHelper.response.status).toBe(403);
    expect(await asHelper.response.json()).toEqual({ error: "owner_only" });
    expect((await post({}, body(), provider)).response.status).toBe(401);
    expect(provider.calls).toBe(0);
    expect((await usage(shop.tenant)).calls).toEqual([]);
  });

  it("refuses a body without a well-formed request id, and an allowance used up, before the provider", async () => {
    const { shop, headers } = await ownedShop();
    const provider = streaming(whole);
    const { requestId: _id, ...unnamed } = body();
    for (const bad of [unnamed, { ...body(), requestId: "short" }, { ...body(), requestId: `${"x".repeat(20)}!` },
      { ...body(), requestId: "y".repeat(65) }, { ...body(), extra: 1 }]) {
      expect((await post(headers, bad, provider)).response.status, JSON.stringify(bad).slice(0, 60)).toBe(400);
    }
    const used = await post(headers, body(), provider, {}, hosted({ BUDDY_FREE_ALLOWANCE_SATANG: "0" }));
    expect(used.response.status).toBe(402);
    expect(await used.response.json()).toEqual({ error: "allowance_used" });
    expect(provider.calls).toBe(0);
    expect((await usage(shop.tenant)).calls).toEqual([]);
  });

  it("releases the hold when the provider refuses before it begins to answer", async () => {
    const { shop, headers } = await ownedShop();
    const provider = {
      id: "refusing",
      missing: null,
      async complete(): Promise<ChatResult> {
        throw new Error("unused");
      },
      async stream(): Promise<AsyncIterable<StreamPiece>> {
        throw new ProviderError({ status: 503, retryable: true, upstreamStatus: 529 });
      },
    } satisfies ModelProvider;
    const opened = await post(headers, body(), provider);
    expect(opened.response.status).toBe(503);
    expect(await opened.response.json()).toEqual({ error: "provider_error", retryable: true });
    expect(await settledOnce(shop.tenant)).toMatchObject({ outcome: "failed", millisatang: 0 });
  });
});

describe("the tenant's deletion", () => {
  it("wipes the request's claim with the rest of the meter", async () => {
    const { shop, headers } = await ownedShop();
    const opened = await post(headers, body(), streaming(whole));
    await lines(opened.response);
    await opened.settled();
    const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    await runInDurableObject(object, async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "model-req:" })).keys()]).toHaveLength(1);
    });
    expect((await tenantDelete(bindings, shop.tenant)).status).toBe(200);
    await runInDurableObject(object, async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "model-req:" })).keys()]).toEqual([]);
    });
  });
});
