import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FACTS_CLOSE, FACTS_OPEN } from "@manut/agent-prompts";
import { fingerprint, type Fact, type FactSource, type MemoryState } from "@manut/shop-memory";
import { chatRoute } from "../src/chat";
import type { Env } from "../src/index";
import { memoryRoute, usableFacts } from "../src/memory";
import { standInProvider, type ChatRequest, type ModelProvider } from "../src/model-provider";
import { tenantCall, tenantExport } from "../src/tenant-data";
import { admin, asSession, auditEntries, bindings, linkedOwner, setFlags, setupShop, shopConsents, stubLine, type Owner } from "./people-fixtures";

// Item 378 (the owner, 15 Dec 2026), through the real Worker and the shop's TenantObject in workerd: a fact kept before item
// 364 whose words look like they hold a password or a PIN, a card number or a full ID number never reaches a worker or a reply,
// is never deleted by itself, and every route that answers facts names it as not used with the kind only, so each screen can
// show it with the reason and Forget. The words are made up, and each holds a marker (qz8a to qz8e) no other text in the test
// has, so a match can only be the words themselves.

const standIn = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;
const enc = encodeURIComponent;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true, officeInbound: true, officeCloud: true, officeExternalWrites: true })).status)
    .toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const PASSWORD = "Wifi password: qz8a-Candle2026";
const CARD = "Deposits go to card 4111 1111 1111 1111 (qz8b)";
const ID = "Owner's ID 1-2345-67890-12-1 qz8c";
const LEAKS = /qz8[a-e]|4111 1111|1-2345|Candle2026/;

type Shown = Fact & { notUsed?: string };
type Memory = { tenant: string; facts: Shown[]; forgottenCount: number };
type Staged = { text: string; status: Fact["status"]; source?: FactSource; disputes?: number };

const objectOf = (tenant: string) => bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));
const memoryKey = (tenant: string) => `memory:${enc(tenant)}`;

/// Puts facts in the shop's memory record as storage held them before item 364, when any words were kept: no write since then
/// keeps them, so the test writes the record itself, after what the shop's object already holds. `disputes` names another staged
/// fact by its place in `staged`. Answers the ids given, in order.
async function keepFromBefore(tenant: string, staged: Staged[]): Promise<string[]> {
  return runInDurableObject(objectOf(tenant), async (_instance, state) => {
    const kv = state.storage.kv;
    const memory = kv.get<MemoryState>(memoryKey(tenant)) ?? { facts: [], forgotten: [], nextId: 1 };
    const ids = staged.map((_, i) => `f${memory.nextId + i}`);
    staged.forEach((one, i) => {
      memory.facts.push({ id: ids[i]!, text: one.text, status: one.status, createdAt: 1_000 + i, updatedAt: 1_000 + i,
        source: one.source ?? { kind: "owner" }, ...(one.disputes === undefined ? {} : { disputes: ids[one.disputes]! }) });
    });
    kv.put(memoryKey(tenant), { ...memory, nextId: memory.nextId + staged.length });
    return ids;
  });
}

/// The shop's memory record exactly as stored.
async function record(tenant: string): Promise<MemoryState | undefined> {
  return runInDurableObject(objectOf(tenant), async (_instance, state) => state.storage.kv.get<MemoryState>(memoryKey(tenant)));
}

/// What the model is shown of the shop's facts on the owner's next message, and the whole request it was sent.
async function replyRequest(headers: { authorization: string }): Promise<{ facts: string[]; whole: string }> {
  const requests: ChatRequest[] = [];
  const inner = standInProvider();
  const provider: ModelProvider = { id: inner.id, missing: null, async complete(request) {
    requests.push(structuredClone(request));
    return inner.complete(request);
  } };
  const request = new Request("https://api.manut.test/v1/chat/messages", { method: "POST",
    headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ text: "What is our wifi password?" }) });
  const response = await chatRoute(request, new URL(request.url), standIn, async () => ({ buddyChat: true }), { provider });
  expect(response!.status).toBe(200);
  const lines = (requests[0]!.system ?? "").split("\n");
  const open = lines.indexOf(FACTS_OPEN);
  return { facts: open < 0 ? [] : lines.slice(open + 1, lines.indexOf(FACTS_CLOSE)), whole: JSON.stringify(requests) };
}

/// A shop whose owner told the team one ordinary fact, and whose record holds three confirmed facts and a waiting one from
/// before item 364 whose words look private.
async function shopWithOldFacts(): Promise<{ tenant: string; owner: Owner; ordinary: string; old: string[] }> {
  const shop = await setupShop();
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  const told = await asSession<Fact>(owner.headers, "POST", "/v1/memory/remember", { text: "Closed on Mondays" });
  expect(told.status).toBe(200);
  const old = await keepFromBefore(shop.tenant, [
    { text: PASSWORD, status: "confirmed" },
    { text: CARD, status: "confirmed", source: { kind: "document", name: "notes", date: 1_700_000_000_000 } },
    { text: ID, status: "confirmed", source: { kind: "edits", count: 3 } },
    { text: "My card is 5555-5555-5555-4444 qz8d", status: "waiting", source: { kind: "customer", chat: "line:Ucustomer0378" } },
  ]);
  return { tenant: shop.tenant, owner, ordinary: told.body.id, old };
}

describe("a fact kept before item 364 whose words look private", () => {
  it("never reaches a worker or a reply, while the rest of what the team knows does", async () => {
    const { tenant, owner } = await shopWithOldFacts();
    const read = await usableFacts(bindings, tenant);
    expect(read.ok && read.facts.map((f) => f.text)).toEqual(["Closed on Mondays"]);
    const reply = await replyRequest(owner.headers);
    expect(reply.facts).toEqual(["- [shop] Closed on Mondays (you told the team)"]);
    expect(reply.whole).not.toMatch(LEAKS);
  });

  it("is named as not used, by its kind only, on the owner's read and the operator's, and every other fact is as before", async () => {
    const { tenant, owner, ordinary, old } = await shopWithOldFacts();
    const mine = await asSession<Memory>(owner.headers, "GET", "/v1/memory");
    const relayed = await admin<Memory>("GET", `/v1/admin/memory?tenant=${enc(tenant)}`);
    for (const answer of [mine, relayed]) {
      expect(answer.status).toBe(200);
      expect(answer.body.facts.map((f) => [f.id, f.status, f.notUsed ?? null])).toEqual([
        [ordinary, "confirmed", null],
        [old[0], "confirmed", "looks_like_password"],
        [old[1], "confirmed", "looks_like_card_number"],
        [old[2], "confirmed", "looks_like_id_number"],
        [old[3], "waiting", "looks_like_card_number"],
      ]);
      // A fact the team uses carries no such field at all, so its answer is the same as before.
      expect(Object.keys(answer.body.facts[0]!)).not.toContain("notUsed");
    }
    // The words are shown to the owner as they are kept: nothing is cut or hidden from them.
    expect(mine.body.facts.map((f) => f.text).slice(1)).toEqual([PASSWORD, CARD, ID, "My card is 5555-5555-5555-4444 qz8d"]);
    // On the operator wire, every `notUsed` fact and every customer fact has empty text and customer chat is emptied.
    expect(relayed.body.facts.map((f) => f.text)).toEqual(["Closed on Mondays", "", "", "", ""]);
    expect(relayed.body.facts[4]!.source).toEqual({ kind: "customer", chat: "" });
    expect(JSON.stringify(relayed.body)).not.toMatch(LEAKS);
    expect(JSON.stringify(relayed.body)).not.toContain("Ucustomer0378");
  });

  it("is deleted by nothing: reads, a reply, other changes and the export leave it exactly as it was kept", async () => {
    const { tenant, owner, old } = await shopWithOldFacts();
    const before = await record(tenant);
    await asSession(owner.headers, "GET", "/v1/memory");
    await usableFacts(bindings, tenant);
    await replyRequest(owner.headers);
    expect((await asSession(owner.headers, "POST", "/v1/memory/remember", { text: "Open late on Fridays" })).status).toBe(200);
    const after = await record(tenant);
    expect(after?.facts.slice(0, 5)).toEqual(before?.facts);
    expect(after?.facts.map((f) => f.id)).toEqual([...(before?.facts.map((f) => f.id) ?? []), "f6"]);
    // Nothing of its use is stored, and the export carries every fact as kept, with no word of its use either.
    expect(JSON.stringify(after)).not.toContain("notUsed");
    const exported = (await (await tenantExport(bindings, tenant)).json()) as { memory: { facts: Fact[] } };
    expect(exported.memory.facts.map((f) => f.id)).toEqual([...(before?.facts.map((f) => f.id) ?? []), "f6"]);
    expect(exported.memory.facts.slice(1, 5).map((f) => f.text)).toEqual([PASSWORD, CARD, ID, "My card is 5555-5555-5555-4444 qz8d"]);
    expect(JSON.stringify(exported.memory)).not.toContain("notUsed");
    expect(old).toHaveLength(4);
  });

  it("is named as not used in a change's answer too: It's true on it, and the side a pick overrules", async () => {
    const { tenant, owner, old } = await shopWithOldFacts();
    // "It's true" on a confirmed fact changes nothing and answers it, saying the team does not use it.
    const confirmed = await asSession<Shown>(owner.headers, "POST", "/v1/memory/confirm", { id: old[1] });
    expect(confirmed).toMatchObject({ status: 200, body: { id: old[1], status: "confirmed", notUsed: "looks_like_card_number" } });
    // On a waiting one it is refused for its words, with nothing changed (item 364).
    expect(await asSession(owner.headers, "POST", "/v1/memory/confirm", { id: old[3] })).toEqual({ status: 400,
      body: { error: "looks_like_card_number" } });
    // Two facts that disagree, one of them private-looking: the owner picks the other, and the answer says the overruled side
    // is not used for its words.
    const [plain, pin] = await keepFromBefore(tenant, [
      { text: "Ships in 3 days", status: "disputed", source: { kind: "document", name: "terms", date: 1 }, disputes: 1 },
      { text: "Ships in 2 days, PIN 4821 qz8e", status: "disputed", source: { kind: "document", name: "notes", date: 2 }, disputes: 0 },
    ]);
    const picked = await asSession<{ fact: Shown; overruled: Shown }>(owner.headers, "POST", "/v1/memory/pick", { id: plain });
    expect(picked.status).toBe(200);
    expect(picked.body.fact).toMatchObject({ id: plain, status: "confirmed" });
    expect(Object.keys(picked.body.fact)).not.toContain("notUsed");
    expect(picked.body.overruled).toMatchObject({ id: pin, status: "overruled", notUsed: "looks_like_password" });
    // The operator's relay marks notUsed too while emptying the private words on the wire.
    const relayed = await admin<Shown>("POST", "/v1/admin/memory/confirm", { tenant, id: old[0] });
    expect(relayed).toMatchObject({ status: 200, body: { id: old[0], text: "", notUsed: "looks_like_password" } });
    expect(JSON.stringify(relayed.body)).not.toMatch(LEAKS);
    expect(JSON.stringify(await auditEntries(tenant))).not.toMatch(LEAKS);
  });

  it("is used again once the owner corrects it to words that hold nothing private", async () => {
    const { tenant, owner, old } = await shopWithOldFacts();
    const corrected = await asSession<Shown>(owner.headers, "POST", "/v1/memory/correct", { id: old[0], text: "Ask the staff for the wifi" });
    expect(corrected).toMatchObject({ status: 200, body: { id: old[0], status: "confirmed", text: "Ask the staff for the wifi" } });
    expect(Object.keys(corrected.body)).not.toContain("notUsed");
    const read = await usableFacts(bindings, tenant);
    expect(read.ok && read.facts.map((f) => f.text)).toEqual(["Closed on Mondays", "Ask the staff for the wifi"]);
  });

  it("is forgotten cleanly through the owner's own approval: its words leave the record, and only their fingerprint stays", async () => {
    const { tenant, owner, old } = await shopWithOldFacts();
    const opened = await asSession<{ request: { id: string; revision: number } }>(owner.headers, "POST", "/v1/memory/removal",
      { id: old[0], text: PASSWORD });
    expect(opened.status).toBe(200);
    const ask = opened.body.request;
    expect((await asSession(owner.headers, "POST", "/v1/memory/removal/decision",
      { approval: ask.id, seenRevision: ask.revision, approve: true })).status).toBe(200);
    expect(await asSession(owner.headers, "POST", "/v1/memory/forget", { id: old[0], approval: ask.id }))
      .toEqual({ status: 200, body: { id: old[0] } });
    const after = await record(tenant);
    expect(after?.facts.map((f) => f.id)).not.toContain(old[0]);
    expect(after?.forgotten).toContain(fingerprint(PASSWORD));
    expect(JSON.stringify(after)).not.toContain("qz8a");
    // The operator relays a Forget of another one, and the rest stay as they were, unused.
    expect(await admin("POST", "/v1/admin/memory/forget", { tenant, id: old[1] })).toEqual({ status: 200, body: { id: old[1] } });
    const read = await asSession<Memory>(owner.headers, "GET", "/v1/memory");
    expect(read.body.facts.map((f) => [f.id, f.notUsed ?? null])).toEqual([["f1", null], [old[2], "looks_like_id_number"],
      [old[3], "looks_like_card_number"]]);
    expect(read.body.forgottenCount).toBe(2);
    // Every entry names the fact by its id, never its words.
    expect(JSON.stringify(await auditEntries(tenant))).not.toMatch(LEAKS);
  });

  it("writes none of its words to the console while it is read, left out of a reply, and forgotten", async () => {
    const logged: unknown[][] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args)));
    try {
      const { tenant, owner, old } = await shopWithOldFacts();
      // The spies hear what the shop's object writes, so a line from it would be caught.
      await runInDurableObject(objectOf(tenant), async () => console.error("probe from the shop's object"));
      expect(JSON.stringify(logged)).toContain("probe from the shop's object");
      await asSession(owner.headers, "GET", "/v1/memory");
      await admin("GET", `/v1/admin/memory?tenant=${enc(tenant)}`);
      await usableFacts(bindings, tenant);
      await replyRequest(owner.headers);
      await asSession(owner.headers, "POST", "/v1/memory/confirm", { id: old[3] });
      await admin("POST", "/v1/admin/memory/forget", { tenant, id: old[2] });
      expect(JSON.stringify(logged)).not.toMatch(LEAKS);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("adds nothing to the shop's object's own answer: only the Worker's routes name a fact as not used", async () => {
    const { tenant } = await shopWithOldFacts();
    const door = (await (await tenantCall(bindings, tenant, `/memory?tenant=${enc(tenant)}`)).json()) as { facts: Fact[] };
    expect(JSON.stringify(door)).not.toContain("notUsed");
    expect(door.facts).toHaveLength(5);
  });
});

describe("the read of a shop's memory", () => {
  it("answers memory_unavailable, never a list, when the shop's object answers anything but a list of facts", async () => {
    for (const answer of [{ facts: "not a list", forgottenCount: 0 }, { forgottenCount: 0 }, null, [1, 2]]) {
      const stand = { ...bindings, TENANT: { idFromName: (name: string) => name, get: () => ({ fetch: async () => Response.json(answer) }) } } as
        unknown as Env;
      const request = new Request(`https://api.manut.test/v1/admin/memory?tenant=${enc("memory-not-used:stand-in")}`);
      const response = await memoryRoute(request, new URL(request.url), stand, createExecutionContext());
      expect(response?.status, JSON.stringify(answer)).toBe(503);
      expect(await response?.json()).toEqual({ error: "memory_unavailable" });
    }
  });
});

// The console's first-week questions (`GET /v1/admin/questions`) read each answer back from what the team knows, so an answer
// kept before item 364 in words that look private is one of these facts too.
describe("a first-week answer kept before item 364 whose words look private", () => {
  type Answer = { factId: string; text: string | null; answeredAt: string; notUsed?: string };
  type Asked = { id: string; text: string; answer: Answer | null };

  /// Writes a fact's words into the shop's memory record as storage held them before item 364, since no route keeps them now.
  async function rewordFromBefore(tenant: string, factId: string, text: string): Promise<void> {
    await runInDurableObject(objectOf(tenant), async (_instance, state) => {
      const kv = state.storage.kv;
      const memory = kv.get<MemoryState>(memoryKey(tenant))!;
      kv.put(memoryKey(tenant), { ...memory, facts: memory.facts.map((f) => (f.id === factId ? { ...f, text } : f)) });
    });
  }

  it("is named not used on the console's read, by its kind only, while an answer the team uses reads as before, and no worker gets it", async () => {
    const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", { name: "Baan Qz", ownerName: "Fon", template: "handmade" });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const tenant = created.body.tenant;
    const answer = (questionId: string, text: string) =>
      admin<{ question: Asked }>("POST", "/v1/admin/questions/answer", { tenant, questionId, text });
    const first = await answer("q1", "Candles are 290 baht.");
    const second = await answer("q2", "We ship in two days.");
    expect([first.status, second.status]).toEqual([200, 200]);
    // A new answer is never one of these: memory refuses such words, so it reads as it always did.
    expect(first.body.question.answer).not.toHaveProperty("notUsed");
    const oldId = first.body.question.answer!.factId;
    await rewordFromBefore(tenant, oldId, PASSWORD);

    const read = await admin<{ questions: Asked[] }>("GET", `/v1/admin/questions?tenant=${enc(tenant)}`);
    expect(read.status).toBe(200);
    expect(read.body.questions[0]!.answer).toEqual({ factId: oldId, text: "", answeredAt: expect.any(String), notUsed: "looks_like_password" });
    expect(JSON.stringify(read.body)).not.toMatch(LEAKS);
    expect(read.body.questions[1]!.answer).toEqual({ factId: second.body.question.answer!.factId, text: "We ship in two days.", answeredAt: expect.any(String) });
    expect(read.body.questions.slice(2).map((question) => question.answer)).toEqual([null, null]);
    // The team does not use it: a worker is handed only the other answer.
    const facts = await usableFacts(bindings, tenant);
    expect(facts.ok && facts.facts.map((f) => f.text)).toEqual(["We ship in two days."]);
  });

  // Item 378's review: once the operator relays the owner's Forget of such an answer, the question reads as one whose answer
  // was forgotten (`text: null`), with nothing left to say it is not used, since nothing of it is kept.
  it("reads as forgotten once the operator relays its Forget, with no words and no notUsed left", async () => {
    const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", { name: "Baan Qz Two", ownerName: "Fon", template: "handmade" });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const tenant = created.body.tenant;
    const first = await admin<{ question: Asked }>("POST", "/v1/admin/questions/answer", { tenant, questionId: "q1", text: "Candles are 290 baht." });
    expect(first.status).toBe(200);
    const oldId = first.body.question.answer!.factId;
    await rewordFromBefore(tenant, oldId, CARD);
    const before = await admin<{ questions: Asked[] }>("GET", `/v1/admin/questions?tenant=${enc(tenant)}`);
    expect(before.body.questions[0]!.answer).toMatchObject({ factId: oldId, notUsed: "looks_like_card_number" });

    expect(await admin("POST", "/v1/admin/memory/forget", { tenant, id: oldId })).toEqual({ status: 200, body: { id: oldId } });
    const after = await admin<{ questions: Asked[] }>("GET", `/v1/admin/questions?tenant=${enc(tenant)}`);
    expect(after.status).toBe(200);
    expect(after.body.questions[0]!.answer).toEqual({ factId: oldId, text: null, answeredAt: expect.any(String) });
    expect(after.body.questions[0]!.answer).not.toHaveProperty("notUsed");
    expect(JSON.stringify(after.body)).not.toMatch(LEAKS);
  });
});
