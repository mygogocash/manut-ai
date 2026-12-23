import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoute } from "../src/chat";
import { MESSAGES_PER_HOUR } from "../src/chat-store";
import worker, { type Env } from "../src/index";
import { ProviderError, type ModelProvider } from "../src/model-provider";
import { auditEntries, bindings, joinHelper, linkedOwner, setFlags, setupShop, shopConsents, stubLine } from "./people-fixtures";

// Pins that follow the owner and an honest Seen (item 343; docs/decisions/343-attach-pins-seen.md), through the real Worker
// and objects in workerd: a task thread's pin set and cleared by the owner alone, with exactly its two keys, audited by the
// thread's id and listed with the thread; and `seenAt` on an owner's message, recorded when the shop's object let it through
// to the model, returned with the thread, and never on a message that was refused or whose call failed.

const standIn = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const enc = encodeURIComponent;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Thread = { id: string; title: string; messageCount: number; companion?: true; pinned?: true };
type Message = { id: string; from: "owner" | "buddy"; text: string; at: string; seenAt?: string };
type Sent = { thread: Thread; message: Message; answer: Message };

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

const message = (headers: Record<string, string>, body: unknown) => send<Sent>(headers, "POST", "/v1/chat/messages", body);
const pin = (headers: Record<string, string>, body: unknown) => send<{ thread: Thread; error?: string }>(headers, "POST",
  "/v1/chat/threads/pin", body);
const threads = async (headers: Record<string, string>) =>
  (await send<{ threads: Thread[] }>(headers, "GET", "/v1/chat/threads")).body.threads;
const readThread = async (headers: Record<string, string>, id: string) =>
  send<{ thread: Thread; messages: Message[] }>(headers, "GET", `/v1/chat/threads/${id}`);

/// The chat's route as the Worker calls it, with a model provider and a clock of the test's.
async function direct(headers: Record<string, string>, body: unknown, options: { provider: ModelProvider; now?: () => number }) {
  const request = new Request("https://api.manut.test/v1/chat/messages", { method: "POST",
    headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
  const response = await chatRoute(request, new URL(request.url), standIn, async () => ({ buddyChat: true }), options);
  return { status: response!.status, body: (await response!.json()) as Sent & { error?: string } };
}

const quiet: ModelProvider = { id: "quiet", missing: null, async complete() {
  return { text: "Noted.", stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 10 } };
} };

async function chattingShop(name = "Northlight Studio") {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, owner };
}

const objectOf = (tenant: string) => bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));

async function chatKeys(tenant: string): Promise<string[]> {
  return runInDurableObject(objectOf(tenant), async (_instance, state) => [...(await state.storage.list({ prefix: "chat-msg:" })).keys()]);
}

/// A write straight to the shop's object, as only the Worker makes them (with its `x-chat` header).
async function objectWrite(tenant: string, path: string, body: Record<string, unknown>) {
  const response = await objectOf(tenant).fetch(`https://tenant${path}`, { method: "POST",
    headers: { "content-type": "application/json", "x-chat": "1" }, body: JSON.stringify({ tenant, ...body }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("a thread's pin", () => {
  it("is set and cleared by the owner, kept with the thread, listed, kept across a later message, and audited by id", async () => {
    const { shop, owner } = await chattingShop();
    const first = await message(owner.headers, { text: "Plan the October sale" });
    const second = await message(owner.headers, { text: "Draft the price list" });
    expect(first.status).toBe(200);
    const id = first.body.thread.id;
    expect((await threads(owner.headers)).every((one) => one.pinned === undefined)).toBe(true);

    const pinned = await pin(owner.headers, { id, pinned: true });
    expect(pinned).toEqual({ status: 200, body: { thread: expect.objectContaining({ id, pinned: true }) } });
    // A pin is no write to the conversation, so the list keeps its order: the newest thread stays first.
    expect((await threads(owner.headers)).map((one) => [one.id, one.pinned ?? false]))
      .toEqual([[second.body.thread.id, false], [id, true]]);
    // A later message keeps the pin, and the thread read says so.
    expect((await message(owner.headers, { thread: id, text: "Add the sizes" })).body.thread).toMatchObject({ id, pinned: true });
    expect((await readThread(owner.headers, id)).body.thread).toMatchObject({ id, pinned: true });
    // Pinning it again changes nothing and writes no second entry.
    expect((await pin(owner.headers, { id, pinned: true })).status).toBe(200);

    const cleared = await pin(owner.headers, { id, pinned: false });
    expect(cleared.status).toBe(200);
    expect(cleared.body.thread.pinned).toBeUndefined();
    expect((await threads(owner.headers)).find((one) => one.id === id)!.pinned).toBeUndefined();

    const entries = (await auditEntries(shop.tenant)).filter((entry) => entry.action.startsWith("chat.thread_"));
    expect(entries.map((entry) => [entry.action, entry.subject])).toEqual([
      ["chat.thread_unpinned", { threadId: id }],
      ["chat.thread_pinned", { threadId: id }],
    ]);
    // The log names the thread by its id alone, never its title.
    expect(JSON.stringify(entries)).not.toContain("October");
  });

  it("takes exactly `id` and `pinned`, by POST, and answers a thread that is not there or not pinnable", async () => {
    const { owner } = await chattingShop();
    const sent = await message(owner.headers, { text: "Plan the October sale" });
    const id = sent.body.thread.id;
    for (const body of [{ id }, { pinned: true }, { id, pinned: true, title: "x" }, { id, pinned: "yes" }, { id, pinned: 1 },
      { id: 7, pinned: true }, [id, true], "not json"]) {
      expect([body, (await pin(owner.headers, body)).status]).toEqual([body, 400]);
    }
    expect((await send(owner.headers, "POST", "/v1/chat/threads/pin?id=x", { id, pinned: true })).status).toBe(400);
    // `/threads/pin` is its own path: a GET is the wrong method, never a read of a thread named "pin".
    expect(await send(owner.headers, "GET", "/v1/chat/threads/pin")).toEqual({ status: 405, body: { error: "method_not_allowed" } });
    expect(await pin(owner.headers, { id: "cht-000000000-000-00000000", pinned: true })).toEqual({ status: 404,
      body: { error: "thread_not_found" } });
    expect(await pin(owner.headers, { id: "companion", pinned: true })).toEqual({ status: 404, body: { error: "thread_not_found" } });
    // The companion is always the Manut tab, so its segments are never pinned.
    const toCompanion = await message(owner.headers, { thread: "companion", text: "Good morning" });
    expect(await pin(owner.headers, { id: toCompanion.body.thread.id, pinned: true })).toEqual({ status: 409,
      body: { error: "not_pinnable" } });
  });

  it("is the owner's alone: a helper, the operator key, another shop's owner and no session are refused, and nothing changes", async () => {
    const { shop, owner } = await chattingShop();
    const id = (await message(owner.headers, { text: "Plan the October sale" })).body.thread.id;
    const helper = await joinHelper(shop);
    expect(await pin(helper.headers, { id, pinned: true })).toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await pin({ authorization: "Bearer test-key" }, { id, pinned: true })).status).toBe(401);
    expect((await pin({}, { id, pinned: true })).status).toBe(401);
    const other = await chattingShop("Khao Hom");
    expect(await pin(other.owner.headers, { id, pinned: true })).toEqual({ status: 404, body: { error: "thread_not_found" } });
    expect((await threads(owner.headers))[0]!.pinned).toBeUndefined();
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action.startsWith("chat.thread_"))).toEqual([]);
  });

  it("is refused by the shop's object without its header or with any other key", async () => {
    const { shop, owner } = await chattingShop();
    const id = (await message(owner.headers, { text: "Plan the October sale" })).body.thread.id;
    const bare = await objectOf(shop.tenant).fetch("https://tenant/chat/pin", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant: shop.tenant, thread: id, pinned: true }) });
    expect(bare.status).toBe(403);
    await bare.body?.cancel();
    expect((await objectWrite(shop.tenant, "/chat/pin", { thread: id, pinned: true, title: "x" })).status).toBe(400);
    expect((await objectWrite(shop.tenant, "/chat/pin", { thread: "companion", pinned: true })).status).toBe(400);
    expect((await threads(owner.headers))[0]!.pinned).toBeUndefined();
  });
});

describe("Seen", () => {
  it("is when the shop's object let the message through, between sending and the answer, and comes back with the thread", async () => {
    const { owner } = await chattingShop();
    // The clock: sent at the first tick, let through at the second, answered at the third.
    const ticks = [Date.parse("2026-12-05T03:00:00Z"), Date.parse("2026-12-05T03:00:01Z"), Date.parse("2026-12-05T03:00:09Z")];
    let i = 0;
    const now = () => ticks[Math.min(i++, ticks.length - 1)]!;
    const sent = await direct(owner.headers, { text: "Are we open on Sunday?" }, { provider: quiet, now });
    expect(sent.status).toBe(200);
    expect(sent.body.message).toMatchObject({ from: "owner", at: "2026-12-05T03:00:00.000Z", seenAt: "2026-12-05T03:00:01.000Z" });
    expect(sent.body.answer).toMatchObject({ from: "buddy", at: "2026-12-05T03:00:09.000Z" });
    expect(sent.body.answer.seenAt).toBeUndefined();
    const read = await readThread(owner.headers, sent.body.thread.id);
    expect(read.body.messages.map((one) => [one.from, one.seenAt ?? null]))
      .toEqual([["owner", "2026-12-05T03:00:01.000Z"], ["buddy", null]]);
  });

  it("is never recorded for a message that was refused or whose call failed: nothing of it is kept", async () => {
    const { shop, owner } = await chattingShop();
    const failing: ModelProvider = { id: "failing", missing: null, async complete() {
      throw new ProviderError({ status: 503, retryable: true });
    } };
    const failed = await direct(owner.headers, { text: "Are you there?" }, { provider: failing });
    expect(failed).toMatchObject({ status: 503, body: { error: "provider_error" } });
    // Refused before the model: a thread that is not there, words too long, a file that is none.
    expect((await message(owner.headers, { thread: "cht-000000000-000-00000000", text: "Hi" })).status).toBe(404);
    expect((await message(owner.headers, { text: "x".repeat(8_001) })).status).toBe(400);
    expect((await message(owner.headers, { text: "Hi", file: { name: "a.txt", text: " " } })).status).toBe(400);
    expect(await chatKeys(shop.tenant)).toEqual([]);

    // The hour's limit: the message past it is refused at the admit and never kept, so it has no Seen.
    await runInDurableObject(objectOf(shop.tenant), async (_instance, state) => {
      const at = Date.now();
      await state.storage.put(`chat-hour:${enc(shop.tenant)}`, Array.from({ length: MESSAGES_PER_HOUR }, () => at));
    });
    expect((await message(owner.headers, { text: "One more" })).status).toBe(429);
    expect(await chatKeys(shop.tenant)).toEqual([]);
  });

  it("is refused by the commit when it is before the message was sent or after the answer", async () => {
    const { shop, owner } = await chattingShop();
    const base = { thread: null, owner: "Hello", sentAtMs: 2_000, answer: "Hi", stopReason: "end_turn", nowMs: 3_000 };
    for (const seenAtMs of [1_999, 3_001, 0, "2500", 2_500.5]) {
      expect([seenAtMs, (await objectWrite(shop.tenant, "/chat/commit", { ...base, seenAtMs })).status]).toEqual([seenAtMs, 400]);
    }
    expect(await chatKeys(shop.tenant)).toEqual([]);
    const kept = await objectWrite(shop.tenant, "/chat/commit", { ...base, seenAtMs: 2_500 });
    expect(kept.status).toBe(200);
    expect(kept.body.message).toMatchObject({ seenAt: new Date(2_500).toISOString() });
    // A commit without one (a message kept before item 343) keeps none: Seen is never assumed.
    const older = await objectWrite(shop.tenant, "/chat/commit", { ...base });
    expect((older.body.message as Message).seenAt).toBeUndefined();
    expect((await threads(owner.headers)).length).toBe(2);
  });
});
