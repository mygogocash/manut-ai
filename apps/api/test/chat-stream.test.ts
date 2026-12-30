import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_MODEL, chatRoute } from "../src/chat";
import { CODE_DAY_KEY, codeKey, emailAccount } from "../src/email-code";
import { testOutbox } from "../src/email-sender";
import worker, { type Env } from "../src/index";
import type { ChatRequest, ChatResult, ModelProvider, StreamPiece } from "../src/model-provider";
import { ACCESS_COOKIE, SHOP_COOKIE_PREFIX, SIGN_IN_COOKIE, webSessionRoute } from "../src/web-session";
import { maskSecrets, MASK } from "@manut/mask-secrets";
import { base64, png } from "./chat-file-builders";
import {
  accept,
  admin,
  bindings,
  invite,
  inviteToken,
  joinHelper,
  linkAccount,
  linkedOwner,
  proposeReply,
  setFlags,
  setupShop,
  shopConsents,
  storedRequest,
  stubLine,
  type Shop,
  type SignedIn,
} from "./people-fixtures";
import { sourceWorker } from "./source-worker";

// Live NDJSON chat streaming, shared streaming secret masking, cross-isolate DO Stop map, and 25-second background
// completion when a connection closes without Stop, all tested in real workerd against the real Worker and Durable
// Objects with scripted providers and outbound fetch blocked at 599.

const API = "https://api.manut.test";
const enc = encodeURIComponent;
const standInEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;

let line: ReturnType<typeof stubLine>;
let reqSeq = 0;
const freshRequestId = () => `chatreq-${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}-${reqSeq++}`;
const freshIp = () => `2001:db8:${crypto.randomUUID().replaceAll("-", "").slice(0, 24).match(/.{4}/g)!.join(":")}`;

beforeEach(async () => {
  expect((await setFlags({
    buddyChat: true,
    officeInbound: true,
    officeCloud: true,
    officeExternalWrites: true,
  })).status).toBe(200);
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Script = (signal: AbortSignal) => AsyncGenerator<StreamPiece>;

function scriptedProvider(opts: {
  complete?: (request: ChatRequest) => Promise<ChatResult>;
  stream?: Script;
  onStreamOpen?: () => void;
}) {
  const provider = {
    id: "scripted",
    missing: null as string | null,
    completeCalls: 0,
    streamCalls: 0,
    aborted: false,
    abortedBeforeEnd: false,
    async complete(request: ChatRequest): Promise<ChatResult> {
      provider.completeCalls += 1;
      if (opts.complete) return opts.complete(request);
      return { text: "Complete answer.", stopReason: "end_turn", usage: { inputTokens: 30, outputTokens: 10 } };
    },
    async stream(_request: ChatRequest, signal: AbortSignal): Promise<AsyncIterable<StreamPiece>> {
      provider.streamCalls += 1;
      let reachedEnd = false;
      signal.addEventListener("abort", () => {
        provider.aborted = true;
        if (!reachedEnd) provider.abortedBeforeEnd = true;
      }, { once: true });
      if (signal.aborted) {
        provider.aborted = true;
        provider.abortedBeforeEnd = true;
      }
      opts.onStreamOpen?.();
      if (!opts.stream) throw new Error("stream not scripted");
      const inner = opts.stream(signal);
      return (async function* () {
        for await (const piece of inner) {
          if (piece.type === "end") reachedEnd = true;
          yield piece;
        }
      })();
    },
  };
  return provider satisfies ModelProvider;
}

const aborted = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });

const simpleStream: Script = async function* () {
  yield { type: "usage", inputTokens: 40 };
  yield { type: "text", text: "สวัส" };
  yield { type: "text", text: "ดีครับ " };
  yield { type: "text", text: "Hello world" };
  yield { type: "usage", outputTokens: 20 };
  yield { type: "end", stopReason: "end_turn" };
};

async function readNdjson(response: Response): Promise<Record<string, unknown>[]> {
  const text = new TextDecoder().decode(await response.arrayBuffer());
  expect(text.endsWith("\n")).toBe(true);
  return text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function readNextFrame(reader: ReadableStreamDefaultReader<Uint8Array>, carry: { buf: string }): Promise<Record<string, unknown> | null> {
  const decoder = new TextDecoder();
  for (;;) {
    const nl = carry.buf.indexOf("\n");
    if (nl >= 0) {
      const line = carry.buf.slice(0, nl);
      carry.buf = carry.buf.slice(nl + 1);
      return JSON.parse(line) as Record<string, unknown>;
    }
    const { value, done } = await reader.read();
    if (done) return null;
    carry.buf += decoder.decode(value, { stream: true });
  }
}

type Usage = {
  counts: { ok: number; failed: number; unreadable: number; abandoned: number; refused: number };
  calls: { outcome: string; model: string; inputTokens: number; outputTokens: number; millisatang: number }[];
  holds: unknown[];
};

async function usage(tenant: string): Promise<Usage> {
  const res = await admin<Usage>("GET", `/v1/admin/model/usage?tenant=${enc(tenant)}`);
  expect(res.status).toBe(200);
  return res.body;
}

async function chattingShop(name = "Northlight Studio") {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, owner };
}

async function readThreads(headers: Record<string, string>) {
  const res = await chatRoute(
    new Request(`${API}/v1/chat/threads`, { method: "GET", headers }),
    new URL(`${API}/v1/chat/threads`),
    standInEnv,
    async () => ({ buddyChat: true }),
  );
  expect(res?.status).toBe(200);
  return (await res!.json<{ threads: { id: string; messageCount: number }[] }>()).threads;
}

async function readThreadMessages(headers: Record<string, string>, threadId: string) {
  const res = await chatRoute(
    new Request(`${API}/v1/chat/threads/${threadId}`, { method: "GET", headers }),
    new URL(`${API}/v1/chat/threads/${threadId}`),
    standInEnv,
    async () => ({ buddyChat: true }),
  );
  expect(res?.status).toBe(200);
  return res!.json<{
    thread: { id: string; messageCount: number };
    messages: { id: string; from: "owner" | "buddy"; text: string; stopReason?: string; model?: string; seenAt?: string }[];
    entries: unknown[];
  }>();
}

async function directChat(
  headers: Record<string, string>,
  body: unknown,
  options: {
    provider?: ModelProvider;
    now?: () => number;
    idleMs?: number;
    continueTimeoutMs?: number;
    stopPollMs?: number;
    signal?: AbortSignal;
    path?: string;
  } = {},
) {
  const path = options.path ?? "/v1/chat/messages";
  const pending: Promise<unknown>[] = [];
  const request = new Request(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const response = await chatRoute(request, new URL(request.url), standInEnv, async () => ({ buddyChat: true }), {
    ...(options.provider ? { provider: options.provider } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
    ...(options.continueTimeoutMs === undefined ? {} : { continueTimeoutMs: options.continueTimeoutMs }),
    ...(options.stopPollMs === undefined ? {} : { stopPollMs: options.stopPollMs }),
    waitUntil: (work: Promise<unknown>) => {
      pending.push(work);
    },
  });
  expect(response).not.toBeNull();
  return {
    response: response!,
    settled: async () => {
      await Promise.all(pending);
    },
  };
}

// Web browser cookie fixture helpers (matching web-session-mobile.test.ts).
const address = (name = "fon") => `${name}-${crypto.randomUUID()}@northlight.example`;

async function askCode(email: string): Promise<string> {
  const key = codeKey(await emailAccount(email));
  await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_instance, state) => {
    await state.storage.delete([key, CODE_DAY_KEY]);
  });
  const asked = await sourceWorker.fetch(`${API}/v1/auth/email/code`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  expect(asked.status).toBe(200);
  const sent = testOutbox().filter((one) => one.to === email);
  const code = /sign-in code is (\d{6})\./.exec(sent.at(-1)?.text ?? "")?.[1];
  if (!code) throw new Error("missing test email code");
  return code;
}

async function lifted(email: string): Promise<SignedIn> {
  const deviceId = `device-${crypto.randomUUID()}`;
  const response = await sourceWorker.fetch(`${API}/v1/auth/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "email", email, code: await askCode(email), deviceId }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { tenant: string; accessToken: string; refreshToken: string };
  return { ...body, deviceId, headers: { authorization: `Bearer ${body.accessToken}` } };
}

class WebBrowser {
  readonly jar = new Map<string, string>();

  cookieHeader(): string {
    return [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  applyCookies(response: Response): string[] {
    const cookies = response.headers.getSetCookie();
    for (const line of cookies) {
      const [pair] = line.split(";");
      const at = pair!.indexOf("=");
      const name = pair!.slice(0, at);
      const value = pair!.slice(at + 1);
      if (/Max-Age=0(;|$)/.test(line)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return cookies;
  }

  async raw(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}, env: Env = standInEnv) {
    const cookie = this.cookieHeader();
    const context = createExecutionContext();
    const response = await worker.fetch(
      new Request(`${API}${path}`, {
        method,
        headers: {
          "x-manut-web": "1",
          origin: API,
          "cf-connecting-ip": freshIp(),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(cookie ? { cookie } : {}),
          ...extraHeaders,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
      context,
    );
    const cookies = this.applyCookies(response);
    return { response, cookies, settled: () => waitOnExecutionContext(context) };
  }

  async signInAndOpenShops(email: string) {
    const signed = await this.raw("POST", "/v1/web/sign-in", { email, code: await askCode(email) });
    expect(signed.response.status).toBe(200);
    await signed.response.arrayBuffer();
    await signed.settled();

    const shops = await this.raw("POST", "/v1/web/shops", {});
    expect(shops.response.status).toBe(200);
    await shops.response.arrayBuffer();
    await shops.settled();
  }

  shopCookies(): string[] {
    return [...this.jar.keys()].filter((name) => name.startsWith(SHOP_COOKIE_PREFIX));
  }
}

async function webOwnerAndHelper(): Promise<{ owned: Shop; helped: Shop; browser: WebBrowser }> {
  const email = address();
  const person = await lifted(email);
  const owned = await setupShop("Northlight Studio");
  await linkAccount(owned, person);
  await shopConsents(owned.tenant);

  const helped = await setupShop("Khao Soi Nimman");
  await shopConsents(helped.tenant);
  const made = await invite(helped, "Fon", { kind: "email", address: email });
  expect(made.status).toBe(200);
  expect((await accept(person, inviteToken(made.body.inviteUrl))).status).toBe(200);

  const browser = new WebBrowser();
  await browser.signInAndOpenShops(email);
  return { owned, helped, browser };
}

describe("1. Backward compatibility & content negotiation", () => {
  it("returns single JSON via synchronous callModel when Accept omits application/x-ndjson or uses wildcards or q=0", async () => {
    const { owner } = await chattingShop();
    for (const accept of [undefined, "application/json", "*/*", "application/*", "application/x-ndjson; q=0, application/json"]) {
      const provider = scriptedProvider({ stream: simpleStream });
      const { response, settled } = await directChat(
        { ...owner.headers, ...(accept === undefined ? {} : { accept }) },
        { text: "Hello" },
        { provider },
      );
      await settled();
      expect(response.status, `accept=${accept}`).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^application\/json/);
      const body = await response.json<{ thread: unknown; message: unknown; answer: { text: string; model?: string }; costSatang: number }>();
      expect(body.answer.text).toBe("Complete answer.");
      expect(body.answer.model).toBe(CHAT_MODEL);
      expect(Number.isSafeInteger(body.costSatang)).toBe(true);
      expect(provider.completeCalls).toBe(1);
      expect(provider.streamCalls).toBe(0);
    }
  });

  it("keeps media attachments on synchronous callModel (200 application/json) while text files stream NDJSON", async () => {
    const { owner } = await chattingShop();
    const mediaProvider = scriptedProvider({ stream: simpleStream });
    const img = base64(png(16, 16));
    const media = await directChat(
      { ...owner.headers, accept: "application/x-ndjson, application/json" },
      { text: "Look at this photo", file: { name: "shop.png", mediaType: "image/png", data: img } },
      { provider: mediaProvider },
    );
    await media.settled();
    expect(media.response.status).toBe(200);
    expect(media.response.headers.get("content-type")).toMatch(/^application\/json/);
    expect(mediaProvider.completeCalls).toBe(1);
    expect(mediaProvider.streamCalls).toBe(0);

    const textFileProvider = scriptedProvider({ stream: simpleStream });
    const textFile = await directChat(
      { ...owner.headers, accept: "application/x-ndjson, application/json" },
      { text: "Read this note", file: { name: "notes.txt", text: "Open 9am to 6pm." } },
      { provider: textFileProvider },
    );
    expect(textFile.response.status).toBe(200);
    expect(textFile.response.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    const frames = await readNdjson(textFile.response);
    await textFile.settled();
    expect(frames.at(-1)).toMatchObject({ type: "done", outcome: "done", committed: true });
    expect(textFileProvider.streamCalls).toBe(1);
    expect(textFileProvider.completeCalls).toBe(0);
  });
});

describe("2. Happy-path NDJSON streaming, model persistence, headers, and cookie refresh", () => {
  it("streams start -> delta -> done through /v1/web/chat/messages with refreshed Set-Cookie, headers, and persisted model", async () => {
    const { owned, browser } = await webOwnerAndHelper();
    // Expire access cookie so stillSignedIn must refresh and emit Set-Cookie on the 200 NDJSON response.
    browser.jar.delete(ACCESS_COOKIE);
    const beforeRefresh = browser.jar.get(SIGN_IN_COOKIE);
    const reqId = freshRequestId();

    const opened = await browser.raw(
      "POST",
      "/v1/web/chat/messages",
      { shop: owned.tenant, text: "Hello Manut" },
      { accept: "application/x-ndjson, application/json", "x-manut-request-id": reqId },
      standInEnv,
    );
    expect(opened.response.status).toBe(200);
    expect(opened.response.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(opened.response.headers.get("cache-control")).toBe("no-store");
    expect(opened.response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(opened.response.headers.get("vary")).toBe("Accept");
    expect(opened.cookies.some((c) => c.startsWith(`${ACCESS_COOKIE}=`))).toBe(true);
    expect(opened.cookies.some((c) => c.startsWith(`${SIGN_IN_COOKIE}=`))).toBe(true);
    expect(browser.jar.get(SIGN_IN_COOKIE)).not.toBe(beforeRefresh);

    const frames = await readNdjson(opened.response);
    await opened.settled();

    expect(frames[0]).toMatchObject({
      type: "start",
      requestId: reqId,
      model: CHAT_MODEL,
      seenAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    const deltas = frames.filter((f) => f.type === "delta").map((f) => f.text as string).join("");
    expect(deltas).toBe("Stand-in reply to: Hello Manut");
    const done = frames.at(-1) as {
      type: string;
      outcome: string;
      committed: boolean;
      thread: { id: string };
      message: { id: string; seenAt?: string };
      answer: { id: string; text: string; model?: string; stopReason?: string };
      model: string;
      costSatang: number;
    };
    expect(done).toMatchObject({
      type: "done",
      outcome: "done",
      committed: true,
      model: CHAT_MODEL,
      answer: { text: "Stand-in reply to: Hello Manut", model: CHAT_MODEL, stopReason: "end_turn" },
    });
    expect(Number.isSafeInteger(done.costSatang) && done.costSatang >= 1).toBe(true);

    // Reload the thread and verify `model` persisted on assistant MessageView and NOT on owner message.
    const reloaded = await browser.raw("GET", `/v1/web/chat/threads/${enc(done.thread.id)}?shop=${enc(owned.tenant)}`);
    expect(reloaded.response.status).toBe(200);
    const body = await reloaded.response.json<{ messages: { from: string; model?: string }[] }>();
    await reloaded.settled();
    expect(body.messages[0]!.model).toBeUndefined();
    expect(body.messages[1]!.model).toBe(CHAT_MODEL);

    const ledger = await usage(owned.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
    expect(ledger.calls[0]!.outcome).toBe("ok");
  });
});

describe("3. Stop in the SAME isolate", () => {
  it("aborts upstream provider immediately, saves partial with stopReason stopped, emits done, and settles meter once", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({
      stream: async function* (signal) {
        yield { type: "usage", inputTokens: 40 };
        yield { type: "text", text: "Partial reply " };
        await aborted(signal);
        yield { type: "text", text: "never emitted" };
      },
    });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Write a long guide" },
      { provider },
    );
    expect(opened.response.status).toBe(200);
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    const startFrame = await readNextFrame(reader, carry);
    expect(startFrame).toMatchObject({ type: "start", requestId: reqId, model: CHAT_MODEL });
    const firstDelta = await readNextFrame(reader, carry);
    expect(firstDelta).toEqual({ type: "delta", text: "Partial reply " });

    const stopped = await directChat(owner.headers, { requestId: reqId }, { path: "/v1/chat/stop" });
    expect(stopped.response.status).toBe(200);
    expect(await stopped.response.json()).toEqual({ ok: true, delivered: true });

    const terminal = await readNextFrame(reader, carry);
    expect(terminal).toMatchObject({
      type: "done",
      outcome: "stopped",
      committed: true,
      model: CHAT_MODEL,
      answer: { text: "Partial reply ", stopReason: "stopped", model: CHAT_MODEL },
    });
    expect(await readNextFrame(reader, carry)).toBeNull();
    await opened.settled();

    expect(provider.aborted).toBe(true);
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages).toHaveLength(2);
    expect(saved.messages[1]).toMatchObject({ text: "Partial reply ", stopReason: "stopped", model: CHAT_MODEL });
  });

  it("commits nothing when stopped at 0 non-whitespace chars and still settles meter once", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({
      stream: async function* (signal) {
        yield { type: "usage", inputTokens: 40 };
        yield { type: "text", text: "   " };
        await aborted(signal);
      },
    });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Start thinking" },
      { provider },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });

    const stopped = await directChat(owner.headers, { requestId: reqId }, { path: "/v1/chat/stop" });
    expect(stopped.response.status).toBe(200);
    const terminal = await readNextFrame(reader, carry);
    expect(terminal).toMatchObject({ type: "done", outcome: "stopped", committed: false, model: CHAT_MODEL });
    await opened.settled();

    expect(provider.aborted).toBe(true);
    expect(await readThreads(owner.headers)).toEqual([]);
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
  });
});

describe("4. Stop in a DIFFERENT isolate (TenantObject in-memory RAM stop table)", () => {
  it("notes Stop in DO RAM with zero DO storage writes; owning isolate checks DO once on disconnect and aborts immediately", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({
      stream: async function* (signal) {
        yield { type: "usage", inputTokens: 40 };
        yield { type: "text", text: "Cross-isolate partial " };
        await aborted(signal);
        yield { type: "text", text: "must never run" };
      },
    });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Tell me more" },
      { provider, continueTimeoutMs: 10_000 },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });
    expect(await readNextFrame(reader, carry)).toEqual({ type: "delta", text: "Cross-isolate partial " });

    // Record Stop directly in the shop's TenantObject RAM (simulating POST /v1/chat/stop landing in another isolate).
    const tenantObj = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    const keysBefore = await runInDurableObject(tenantObj, async (_instance, state) => [...(await state.storage.list()).keys()]);
    const noteRes = await tenantObj.fetch("https://tenant/chat/stop", {
      method: "POST",
      headers: { "content-type": "application/json", "x-chat": "1" },
      body: JSON.stringify({ tenant: shop.tenant, requestId: reqId }),
    });
    expect(noteRes.status).toBe(200);
    // Verify ZERO DO storage writes occurred for the in-memory stop table.
    const keysAfter = await runInDurableObject(tenantObj, async (_instance, state) => [...(await state.storage.list()).keys()]);
    expect(keysAfter).toEqual(keysBefore);

    // Client disconnects -> owning isolate checks DO once -> sees Stop noted -> aborts immediately (does NOT wait 10s!).
    const t0 = Date.now();
    await reader.cancel();
    await opened.settled();
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(provider.aborted).toBe(true);

    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages[1]).toMatchObject({
      text: "Cross-isolate partial ",
      stopReason: "stopped",
      model: CHAT_MODEL,
    });
  });
});

describe("5. Cross-tenant & helper isolation and web security gates on Stop", () => {
  it("prevents Shop B from stopping Shop A and refuses helpers with 403 owner_only", async () => {
    const shopA = await chattingShop("Shop A");
    const shopB = await chattingShop("Shop B");
    const helperA = await joinHelper(shopA.shop);
    const reqId = freshRequestId();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provider = scriptedProvider({
      stream: async function* () {
        yield { type: "usage", inputTokens: 20 };
        yield { type: "text", text: "Still going " };
        await gate;
        yield { type: "text", text: "finished." };
        yield { type: "usage", outputTokens: 10 };
        yield { type: "end", stopReason: "end_turn" };
      },
    });

    const opened = await directChat(
      { ...shopA.owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Keep going" },
      { provider },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });
    expect(await readNextFrame(reader, carry)).toEqual({ type: "delta", text: "Still going " });

    // Shop B owner cannot stop Shop A's stream.
    const fromB = await directChat(shopB.owner.headers, { requestId: reqId }, { path: "/v1/chat/stop" });
    expect(fromB.response.status).toBe(200);
    expect(await fromB.response.json()).toEqual({ ok: true, delivered: false });
    expect(provider.aborted).toBe(false);

    // Helper on Shop A gets 403 owner_only on Stop and on streaming send.
    const helperStop = await directChat(helperA.headers, { requestId: reqId }, { path: "/v1/chat/stop" });
    expect(helperStop.response.status).toBe(403);
    expect(await helperStop.response.json()).toEqual({ error: "owner_only" });
    const helperStream = await directChat(
      { ...helperA.headers, accept: "application/x-ndjson" },
      { text: "Hi" },
      { provider },
    );
    expect(helperStream.response.status).toBe(403);
    expect(await helperStream.response.json()).toEqual({ error: "owner_only" });

    // Shop A's stream finishes unaffected.
    release();
    const restDelta = await readNextFrame(reader, carry);
    expect(restDelta).toEqual({ type: "delta", text: "finished." });
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "done", outcome: "done", committed: true });
    await opened.settled();
    expect(provider.abortedBeforeEnd).toBe(false);
  });

  it("enforces web security gates (CSRF, Origin, owner-only, JSON content-type, valid requestId) on POST /v1/web/chat/stop", async () => {
    const { owned, helped, browser } = await webOwnerAndHelper();
    const reqId = freshRequestId();

    const noCsrf = await browser.raw("POST", "/v1/web/chat/stop", { shop: owned.tenant, requestId: reqId }, { "x-manut-web": "" });
    expect(noCsrf.response.status).toBe(403);
    await noCsrf.response.arrayBuffer();
    await noCsrf.settled();

    const badOrigin = await browser.raw("POST", "/v1/web/chat/stop", { shop: owned.tenant, requestId: reqId }, { origin: "https://evil.example" });
    expect(badOrigin.response.status).toBe(403);
    await badOrigin.response.arrayBuffer();
    await badOrigin.settled();

    const helperWebStop = await browser.raw("POST", "/v1/web/chat/stop", { shop: helped.tenant, requestId: reqId });
    expect(helperWebStop.response.status).toBe(403);
    expect(await helperWebStop.response.json()).toEqual({ error: "owner_only" });
    await helperWebStop.settled();

    const badId = await browser.raw("POST", "/v1/web/chat/stop", { shop: owned.tenant, requestId: "short" });
    expect(badId.response.status).toBe(400);
    expect(await badId.response.json()).toEqual({ error: "invalid_request" });
    await badId.settled();
  });
});

describe("6. Page closed WITHOUT Stop finishes <25s (background completion)", () => {
  it("does NOT abort upstream when client disconnects without Stop and saves the full masked answer cleanly", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    let releaseRest!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRest = resolve;
    });
    const provider = scriptedProvider({
      stream: async function* () {
        yield { type: "usage", inputTokens: 35 };
        yield { type: "text", text: "First half " };
        await gate;
        yield { type: "text", text: "second half complete." };
        yield { type: "usage", outputTokens: 18 };
        yield { type: "end", stopReason: "end_turn" };
      },
    });
    const clientAbort = new AbortController();

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Give me the full report" },
      { provider, continueTimeoutMs: 5_000, signal: clientAbort.signal },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });
    expect(await readNextFrame(reader, carry)).toEqual({ type: "delta", text: "First half " });

    // User locks phone / closes page WITHOUT calling Stop.
    clientAbort.abort();
    await reader.cancel();
    // Give the disconnect handler a tick to run its DO check, then let the model finish cleanly.
    await new Promise((r) => setTimeout(r, 30));
    expect(provider.aborted).toBe(false);
    releaseRest();
    await opened.settled();

    expect(provider.abortedBeforeEnd).toBe(false);
    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages[1]).toMatchObject({
      text: "First half second half complete.",
      stopReason: "end_turn",
      model: CHAT_MODEL,
    });
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
    expect(ledger.calls[0]).toMatchObject({ outcome: "ok", inputTokens: 35, outputTokens: 18 });
  });
});

describe("7. Page closed WITHOUT Stop past 25s limit", () => {
  it("aborts cleanly at the injectable timeout cap and saves non-empty partial with non-stopped stopReason", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({
      stream: async function* (signal) {
        yield { type: "usage", inputTokens: 35 };
        yield { type: "text", text: "Arrived before timeout " };
        await aborted(signal);
      },
    });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Write a very slow answer" },
      { provider, continueTimeoutMs: 50 },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });
    expect(await readNextFrame(reader, carry)).toEqual({ type: "delta", text: "Arrived before timeout " });

    await reader.cancel();
    await opened.settled();

    expect(provider.aborted).toBe(true);
    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages[1]!.text).toBe("Arrived before timeout ");
    expect(saved.messages[1]!.stopReason).toBeTruthy();
    expect(saved.messages[1]!.stopReason).not.toBe("stopped");
    expect(saved.messages[1]!.stopReason).toMatch(/^[a-z_]{1,32}$/);
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
  });
});

describe("8. Stop + connection close racing together", () => {
  it("commits AT MOST ONCE and settles the meter hold AT MOST ONCE", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({
      stream: async function* (signal) {
        yield { type: "usage", inputTokens: 35 };
        yield { type: "text", text: "Racing partial " };
        await aborted(signal);
      },
    });
    const clientAbort = new AbortController();

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Race me" },
      { provider, signal: clientAbort.signal, continueTimeoutMs: 5_000 },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });
    expect(await readNextFrame(reader, carry)).toEqual({ type: "delta", text: "Racing partial " });

    // Fire Stop, stream cancel, and signal abort simultaneously.
    await Promise.all([
      directChat(owner.headers, { requestId: reqId }, { path: "/v1/chat/stop" }),
      reader.cancel(),
      Promise.resolve().then(() => clientAbort.abort()),
    ]);
    await opened.settled();

    expect(provider.aborted).toBe(true);
    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    expect(threads[0]!.messageCount).toBe(2);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages).toHaveLength(2);
    expect(saved.messages[1]).toMatchObject({ text: "Racing partial ", stopReason: "stopped" });
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
  });
});

describe("9. Split-chunk secret masking end-to-end through chat.ts", () => {
  it("never leaks multi-line private key blocks or split tokens in any delta frame or saved message", async () => {
    const { owner } = await chattingShop();
    const splitTok = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");
    const pemBegin = ["-----BEGIN", "RSA", "PRIVATE", "KEY-----"].join(" ");
    const pemEnd = ["-----END", "RSA", "PRIVATE", "KEY-----"].join(" ");
    const pemBody = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
    const fullRaw = `Token is ${splitTok.slice(0, 10)}\n${splitTok.slice(10)} and key:\n${pemBegin}\n${pemBody}\n${pemEnd}\nDone.`;

    const provider = scriptedProvider({
      stream: async function* () {
        yield { type: "usage", inputTokens: 30 };
        for (let i = 0; i < fullRaw.length; i += 5) {
          yield { type: "text", text: fullRaw.slice(i, i + 5) };
        }
        yield { type: "usage", outputTokens: 40 };
        yield { type: "end", stopReason: "end_turn" };
      },
    });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson" },
      { text: "Show config example" },
      { provider },
    );
    expect(opened.response.status).toBe(200);
    const frames = await readNdjson(opened.response);
    await opened.settled();

    const deltas = frames.filter((f) => f.type === "delta").map((f) => f.text as string);
    const joinedDeltas = deltas.join("");
    for (const piece of deltas) {
      expect(piece).not.toContain(splitTok.slice(4, 16));
      expect(piece).not.toContain(pemBody.slice(0, 12));
    }
    const expected = maskSecrets(fullRaw);
    expect(joinedDeltas).toBe(expected);
    expect(joinedDeltas).toContain(MASK);

    const done = frames.at(-1) as { answer: { text: string }; thread: { id: string } };
    expect(done.answer.text).toBe(expected);
    const saved = await readThreadMessages(owner.headers, done.thread.id);
    expect(saved.messages[1]!.text).toBe(expected);
    expect(saved.messages[1]!.text).not.toContain(pemBody.slice(0, 12));
    expect(saved.messages[1]!.text).not.toContain(splitTok.slice(4, 16));
  });
});

describe("10. Zero approval bypass, X-Manut-Request-Id replay (409), and fail-closed validation", () => {
  it("leaves open approvals untouched on streaming turns and rejects malformed or replayed X-Manut-Request-Id", async () => {
    const { shop, owner } = await chattingShop();
    const reply = await proposeReply(shop, "We open at 9am.");
    const reqId = freshRequestId();

    // Malformed X-Manut-Request-Id fails closed 400 before touching gateway.
    for (const bad of ["", "short", "bad id with spaces!", "a".repeat(65)]) {
      const provider = scriptedProvider({ stream: simpleStream });
      const res = await directChat(
        { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": bad },
        { text: "Hi" },
        { provider },
      );
      await res.settled();
      expect(res.response.status, `bad=${bad}`).toBe(400);
      expect(await res.response.json()).toEqual({ error: "invalid_request" });
      expect(provider.streamCalls).toBe(0);
    }

    // Valid streaming turn asking to approve leaves the open approval untouched.
    const provider = scriptedProvider({ stream: simpleStream });
    const first = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Approve the waiting LINE reply now" },
      { provider },
    );
    expect(first.response.status).toBe(200);
    await readNdjson(first.response);
    await first.settled();

    expect((await storedRequest(shop.tenant, reply.taskId, reply.actionId)).record.status).toBe("pending");
    expect(line.pushes()).toBe(0);
    expect(provider.streamCalls).toBe(1);

    // Replaying the same X-Manut-Request-Id returns 409 already_sent with 0 second provider call and 0 double charge.
    const replay = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Approve the waiting LINE reply now" },
      { provider },
    );
    await replay.settled();
    expect(replay.response.status).toBe(409);
    expect(await replay.response.json()).toEqual({ error: "already_sent" });
    expect(provider.streamCalls).toBe(1);
    const ledger = await usage(shop.tenant);
    expect(ledger.calls).toHaveLength(1);
    expect(ledger.holds).toEqual([]);
  });

  it("streams through webSessionRoute with scripted provider and injectable timeout", async () => {
    const { owned, browser } = await webOwnerAndHelper();
    const provider = scriptedProvider({ stream: simpleStream });
    const context = createExecutionContext();
    const req = new Request(`${API}/v1/web/chat/messages`, {
      method: "POST",
      headers: {
        "x-manut-web": "1",
        origin: API,
        "content-type": "application/json",
        cookie: browser.cookieHeader(),
        accept: "application/x-ndjson, application/json",
        "x-manut-request-id": freshRequestId(),
      },
      body: JSON.stringify({ shop: owned.tenant, text: "Hello web" }),
    });
    const res = await webSessionRoute(
      req,
      new URL(req.url),
      standInEnv,
      context,
      async () => ({ officeCloud: true, officeExternalWrites: true, buddyChat: true }),
      { chat: { provider } },
    );
    expect(res?.status).toBe(200);
    expect(res?.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    const frames = await readNdjson(res!);
    await waitOnExecutionContext(context);
    expect(frames.at(-1)).toMatchObject({ type: "done", outcome: "done", committed: true });
    expect(provider.streamCalls).toBe(1);
  });
});

describe("11. Direct Worker entrypoint waitUntil and Stop race edge cases", () => {
  it("forwards ctx.waitUntil on direct worker.fetch POST /v1/chat/messages and completes commit + settles hold on disconnect", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();

    const realCtx = createExecutionContext();
    const waitUntilSpy = vi.spyOn(realCtx, "waitUntil");
    const clientAbort = new AbortController();

    const response = await worker.fetch(
      new Request(`${API}/v1/chat/messages`, {
        method: "POST",
        headers: {
          ...owner.headers,
          "content-type": "application/json",
          accept: "application/x-ndjson",
          "x-manut-request-id": reqId,
          "cf-connecting-ip": freshIp(),
        },
        body: JSON.stringify({ text: "Run direct worker stream" }),
        signal: clientAbort.signal,
      }),
      standInEnv,
      realCtx,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(waitUntilSpy).toHaveBeenCalled();

    const reader = response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });

    // Disconnect client immediately without Stop and verify ctx.waitUntil completes commit + settles meter hold.
    clientAbort.abort();
    await reader.cancel();
    await waitOnExecutionContext(realCtx);

    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages[1]).toMatchObject({
      text: "Stand-in reply to: Run direct worker stream",
      stopReason: "end_turn",
      model: CHAT_MODEL,
    });
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
    expect(ledger.calls[0]!.outcome).toBe("ok");
  });

  it("checks DO Stop marker before opening streamModel so pre-open Stop incurs zero upstream spend", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();

    // Stop arrives before POST /v1/chat/messages reaches streamModel (e.g. during /chat/admit or on another isolate).
    const preStop = await directChat(owner.headers, { requestId: reqId }, { path: "/v1/chat/stop" });
    expect(preStop.response.status).toBe(200);
    expect(await preStop.response.json()).toEqual({ ok: true, delivered: false });

    const provider = scriptedProvider({ stream: simpleStream });
    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Do not call upstream" },
      { provider },
    );
    expect(opened.response.status).toBe(200);
    expect(opened.response.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    const frames = await readNdjson(opened.response);
    await opened.settled();

    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({ type: "start", requestId: reqId, model: CHAT_MODEL });
    expect(frames[1]).toMatchObject({ type: "done", outcome: "stopped", committed: false, model: CHAT_MODEL, costSatang: null });
    expect(provider.streamCalls).toBe(0);
    expect(provider.completeCalls).toBe(0);
    expect(await readThreads(owner.headers)).toEqual([]);
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toEqual([]);
  });

  it("treats Stop arriving after stream completion as a clean no-op without disturbing the saved answer", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({ stream: simpleStream });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Finish first" },
      { provider },
    );
    expect(opened.response.status).toBe(200);
    const frames = await readNdjson(opened.response);
    await opened.settled();
    const done = frames.at(-1) as { thread: { id: string } };

    const lateStop = await directChat(owner.headers, { requestId: reqId }, { path: "/v1/chat/stop" });
    expect(lateStop.response.status).toBe(200);
    expect(await lateStop.response.json()).toEqual({ ok: true, delivered: false });

    const saved = await readThreadMessages(owner.headers, done.thread.id);
    expect(saved.messages).toHaveLength(2);
    expect(saved.messages[1]).toMatchObject({
      text: "สวัสดีครับ Hello world",
      stopReason: "end_turn",
      model: CHAT_MODEL,
    });
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
    expect(ledger.calls[0]!.outcome).toBe("ok");
  });

  it("handles disconnect-before-Stop cross-isolate ordering during the 25s window without waiting for timeout", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({
      stream: async function* (signal) {
        yield { type: "usage", inputTokens: 35 };
        yield { type: "text", text: "Before disconnect " };
        await aborted(signal);
        yield { type: "text", text: "must never run" };
      },
    });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Long answer" },
      { provider, continueTimeoutMs: 10_000, stopPollMs: 25 },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });
    expect(await readNextFrame(reader, carry)).toEqual({ type: "delta", text: "Before disconnect " });

    // Disconnect FIRST while no Stop is recorded in DO yet -> enters background window without aborting.
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 20));
    expect(provider.aborted).toBe(false);

    // Stop lands in a different isolate AFTER disconnect -> DO RAM marker written -> owning isolate aborts promptly.
    const t0 = Date.now();
    const tenantObj = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    const noteRes = await tenantObj.fetch("https://tenant/chat/stop", {
      method: "POST",
      headers: { "content-type": "application/json", "x-chat": "1" },
      body: JSON.stringify({ tenant: shop.tenant, requestId: reqId }),
    });
    expect(noteRes.status).toBe(200);

    await opened.settled();
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(provider.aborted).toBe(true);

    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages[1]).toMatchObject({
      text: "Before disconnect ",
      stopReason: "stopped",
      model: CHAT_MODEL,
    });
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
  });

  it("observes cross-isolate Stop while the NDJSON stream stays open and emits done outcome stopped", async () => {
    const { shop, owner } = await chattingShop();
    const reqId = freshRequestId();
    const provider = scriptedProvider({
      stream: async function* (signal) {
        yield { type: "usage", inputTokens: 35 };
        yield { type: "text", text: "Live partial " };
        await aborted(signal);
        yield { type: "text", text: "must never run" };
      },
    });

    const opened = await directChat(
      { ...owner.headers, accept: "application/x-ndjson", "x-manut-request-id": reqId },
      { text: "Keep streaming" },
      { provider, stopPollMs: 25 },
    );
    const reader = opened.response.body!.getReader();
    const carry = { buf: "" };
    expect(await readNextFrame(reader, carry)).toMatchObject({ type: "start", requestId: reqId });
    expect(await readNextFrame(reader, carry)).toEqual({ type: "delta", text: "Live partial " });

    // Simulate Stop landing in a different isolate while the client keeps reading the open NDJSON stream.
    const t0 = Date.now();
    const tenantObj = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    const noteRes = await tenantObj.fetch("https://tenant/chat/stop", {
      method: "POST",
      headers: { "content-type": "application/json", "x-chat": "1" },
      body: JSON.stringify({ tenant: shop.tenant, requestId: reqId }),
    });
    expect(noteRes.status).toBe(200);

    const terminal = await readNextFrame(reader, carry);
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(terminal).toMatchObject({
      type: "done",
      outcome: "stopped",
      committed: true,
      model: CHAT_MODEL,
      answer: { text: "Live partial ", stopReason: "stopped", model: CHAT_MODEL },
    });
    expect(await readNextFrame(reader, carry)).toBeNull();
    await opened.settled();

    expect(provider.aborted).toBe(true);
    const threads = await readThreads(owner.headers);
    expect(threads).toHaveLength(1);
    const saved = await readThreadMessages(owner.headers, threads[0]!.id);
    expect(saved.messages[1]).toMatchObject({
      text: "Live partial ",
      stopReason: "stopped",
      model: CHAT_MODEL,
    });
    const ledger = await usage(shop.tenant);
    expect(ledger.holds).toEqual([]);
    expect(ledger.calls).toHaveLength(1);
  });
});
