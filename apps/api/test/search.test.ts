import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASK } from "@manut/mask-secrets";
import { searchChat, SEARCH_MAX_CHARS, SEARCH_MAX_KEYS, type ThreadRecord } from "../src/chat-store";
import { codeKey, emailAccount } from "../src/email-code";
import { testOutbox } from "../src/email-sender";
import worker, { type Env } from "../src/index";
import { detailWords, type SearchAnswer } from "../src/search";
import { SHOP_COOKIE_PREFIX } from "../src/web-session";
import {
  accept,
  asSession,
  auditEntries,
  bindings,
  call,
  invite,
  inviteToken,
  joinHelper,
  linkAccount,
  linkedOwner,
  proposeReply,
  setFlags,
  setupShop,
  stubLine,
  type Shop,
  type SignedIn,
} from "./people-fixtures";
import { withinRateLimitWindow } from "./rate-limit-window";
import { sourceWorker } from "./source-worker";

// The shop's search (item 348a, search.ts, chat-store.ts `searchChat`, search-match.ts), through the real Worker and objects
// in workerd: what each role finds (a helper never an owner-only hit), the masking of snippets, the chat scan's bounds and
// `partial`, the ingress limit, Thai and English matching, that the words asked for reach no log line, audit entry or record,
// and the web app's route with its header, origin and body checks, as web-session-mobile.test.ts checks the others.

const API = "https://api.manut.test";
const enc = encodeURIComponent;
/// A GitHub token of the shape the app's one masker always hides.
const KEY = `ghp_${"A1b2C3d4E5".repeat(3)}abcdef`;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true, officeInbound: true, officeCloud: true, officeRoutines: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Planted = { title: string; messages: { from?: "owner" | "buddy"; text: string; at: number;
  file?: { name: string; text: string } }[] };

/// Threads and messages written straight into the shop's object, in chat-store.ts's own keys and shapes, so a test controls
/// every message's time and can hold more history than a route would let it write in a test's time. Answers the threads' ids,
/// in the order given.
async function plantChat(tenant: string, threads: Planted[]): Promise<string[]> {
  const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));
  return runInDurableObject(object, async (_instance, state) => {
    const kept = (await state.storage.get<ThreadRecord[]>(`chat-threads:${enc(tenant)}`)) ?? [];
    const ids: string[] = [];
    const records: ThreadRecord[] = [];
    for (const [index, thread] of threads.entries()) {
      const id = `cht-${String(index).padStart(9, "0")}-abc-${crypto.randomUUID().slice(0, 8)}`;
      ids.push(id);
      const entries: Record<string, unknown> = {};
      thread.messages.forEach((message, at) => {
        entries[`chat-msg:${enc(tenant)}:${id}:${String(at + 1).padStart(6, "0")}`] =
          { id: `m${at + 1}`, from: message.from ?? "owner", text: message.text, at: message.at,
            ...(message.file ? { file: message.file } : {}) };
      });
      const keys = Object.keys(entries);
      for (let i = 0; i < keys.length; i += 128) {
        await state.storage.put(Object.fromEntries(keys.slice(i, i + 128).map((key) => [key, entries[key]])));
      }
      const times = thread.messages.map((message) => message.at);
      records.push({ id, title: thread.title, createdAt: Math.min(...times), updatedAt: Math.max(...times),
        count: thread.messages.length, next: thread.messages.length + 1 });
    }
    const all = [...records, ...kept].sort((a, b) => b.updatedAt - a.updatedAt);
    await state.storage.put(`chat-threads:${enc(tenant)}`, all);
    return ids;
  });
}

/// The words, scope and limit of a search as the one JSON body the route takes (item 348a: never a URL). A test writes them
/// as a query string only because it reads shortest; this turns them into the body, with `limit` a number as a page sends it.
function bodyOf(query: string): Record<string, unknown> {
  const params = new URLSearchParams(query);
  return { q: params.get("q") ?? "", ...(params.has("scope") ? { scope: params.get("scope") } : {}),
    ...(params.has("limit") ? { limit: Number(params.get("limit")) } : {}) };
}

async function search(headers: { authorization?: string }, query: string) {
  return asSession<SearchAnswer & { error?: string }>(headers, "POST", "/v1/search", bodyOf(query));
}

/// Every key and value the shop's object holds, as one text.
async function everythingKept(tenant: string): Promise<string> {
  const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));
  return runInDurableObject(object, async (_instance, state) => JSON.stringify([...(await state.storage.list()).entries()]));
}

const T0 = Date.UTC(2026, 11, 1, 3, 0, 0);

describe("what each role finds", () => {
  it("finds the owner's chat, titles, waiting approvals, routines and facts, approvals first and then newest first", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    const [older, newer] = await plantChat(shop.tenant, [
      { title: "Delivery plans", messages: [{ text: "พรุ่งนี้ส่งของให้ลูกค้าที่เชียงใหม่", at: T0 },
        { from: "buddy", text: "Noted: delivery tomorrow.", at: T0 + 1_000 }] },
      { title: "Stock", messages: [{ text: "Check the DELIVERY van", at: T0 + 60_000 }] },
    ]);
    const reply = await proposeReply(shop, "เราจะส่งของพรุ่งนี้นะคะ, delivery tomorrow");
    const remembered = await asSession<{ id: string }>(owner.headers, "POST", "/v1/memory/remember",
      { text: "Delivery is free above 500 baht" });
    expect(remembered.status).toBe(200);
    const routine = await asSession<{ routine: { id: string } }>(owner.headers, "POST", "/v1/routines",
      { name: "Delivery check", action: "brief", trigger: { kind: "daily", at: "08:00" } });
    expect(routine.status, JSON.stringify(routine.body)).toBe(200);

    const found = await search(owner.headers, "q=delivery");
    expect(found.status).toBe(200);
    expect(found.body.partial).toBe(false);
    const kinds = found.body.hits.map((hit) => [hit.kind, hit.id]);
    // The waiting approval first; then newest first: the fact and the routine were made now, the chat in the past.
    expect(kinds[0]).toEqual(["approval", reply.actionId]);
    expect(found.body.hits[0]!.opens).toEqual({ kind: "approval", taskId: reply.taskId, requestId: reply.actionId });
    expect(kinds).toEqual(expect.arrayContaining([["fact", remembered.body.id], ["routine", routine.body.routine.id],
      ["message", `${newer}/m1`], ["message", `${older}/m2`], ["thread", older]]));
    const times = found.body.hits.slice(1).map((hit) => Date.parse(hit.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(found.body.hits.find((hit) => hit.id === `${newer}/m1`)).toMatchObject({ snippet: "Check the DELIVERY van",
      opens: { kind: "thread", threadId: newer, messageId: "m1" }, at: new Date(T0 + 60_000).toISOString() });

    // Thai, matched inside a run of words with no spaces between them.
    const thai = await search(owner.headers, `q=${enc("ส่งของ")}`);
    expect(thai.body.hits.map((hit) => [hit.kind, hit.id])).toEqual([["approval", reply.actionId], ["message", `${older}/m1`]]);
    expect(thai.body.hits[1]!.snippet).toBe("พรุ่งนี้ส่งของให้ลูกค้าที่เชียงใหม่");

    // The scope narrows the kinds, and the limit the count.
    const chatOnly = await search(owner.headers, "q=delivery&scope=chat");
    expect(new Set(chatOnly.body.hits.map((hit) => hit.kind))).toEqual(new Set(["message", "thread"]));
    const memoryOnly = await search(owner.headers, "q=DELIVERY&scope=memory");
    expect(memoryOnly.body.hits.map((hit) => hit.kind)).toEqual(["fact"]);
    expect((await search(owner.headers, "q=delivery&limit=2")).body.hits).toHaveLength(2);
    expect((await search(owner.headers, "q=nowhere-at-all")).body).toEqual({ hits: [], partial: false });
  });

  it("gives a helper the waiting approvals alone, never an owner-only hit, and refuses the owner's scopes", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    const helper = await joinHelper(shop);
    await plantChat(shop.tenant, [{ title: "Parcel talk", messages: [{ text: "the parcel goes out Monday", at: T0 }] }]);
    expect((await asSession(owner.headers, "POST", "/v1/memory/remember", { text: "Parcel pickup at 4pm" })).status).toBe(200);
    expect((await asSession(owner.headers, "POST", "/v1/routines",
      { name: "Parcel check", action: "brief", trigger: { kind: "daily", at: "08:00" } })).status).toBe(200);
    const reply = await proposeReply(shop, "Your parcel ships today");

    const ownerSees = await search(owner.headers, "q=parcel");
    expect(new Set(ownerSees.body.hits.map((hit) => hit.kind))).toEqual(new Set(["approval", "message", "thread", "fact", "routine"]));
    const helperSees = await search(helper.headers, "q=parcel");
    expect(helperSees.status).toBe(200);
    expect(helperSees.body.hits.map((hit) => [hit.kind, hit.id])).toEqual([["approval", reply.actionId]]);
    expect(JSON.stringify(helperSees.body)).not.toMatch(/Monday|4pm|Parcel check|Parcel talk/);
    expect((await search(helper.headers, "q=parcel&scope=approvals")).body.hits).toHaveLength(1);
    for (const scope of ["chat", "routines", "memory"]) {
      expect(await search(helper.headers, `q=parcel&scope=${scope}`)).toEqual({ status: 403, body: { error: "owner_only" } });
    }
  });
});

describe("masking", () => {
  it("cuts every snippet from masked text, and never finds a key by its own characters", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    // A record kept before masking (the chat masks on the way in today): the search masks again.
    await plantChat(shop.tenant, [{ title: "Keys", messages: [{ text: `the sales login is ${KEY} for now`, at: T0 }] }]);
    await proposeReply(shop, `sales token ${KEY}`);
    const found = await search(owner.headers, "q=sales");
    expect(found.body.hits.length).toBe(2);
    expect(JSON.stringify(found.body)).not.toContain(KEY);
    expect(JSON.stringify(found.body)).not.toContain(KEY.slice(4, 20));
    for (const hit of found.body.hits) expect(hit.snippet).toContain(MASK);
    expect((await search(owner.headers, `q=${KEY.slice(0, 20)}`)).body.hits).toEqual([]);
  });

  it("masks an approval's field before the character budget cuts it, so no fragment of a key is kept", () => {
    // A lowercase body is masked only whole (36 characters), so a cut through it would leave a fragment the masker passes.
    const lower = `ghp_${"abcdefghij".repeat(3)}abcdef`;
    // The first field leaves 8 characters of the 8,000 budget: the cut falls inside the second field's key.
    const words = detailWords({ note: "x".repeat(7_992), text: `${lower} and more` });
    expect(words.join("")).not.toContain("ghp_abc");
    expect(words[1]).toContain(MASK.slice(0, 4));
    // Ordinary text inside the budget stays as it was.
    expect(detailWords({ text: "plain words" })).toEqual(["plain words"]);
  });

  it("keeps a long snippet short around the match", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    await plantChat(shop.tenant, [{ title: "Long", messages: [{ text: `${"a".repeat(300)} marigold ${"b".repeat(300)}`, at: T0 }] }]);
    const [hit] = (await search(owner.headers, "q=MARIGOLD")).body.hits;
    // Forty characters each side, the space beside the word among them.
    expect(hit!.snippet).toBe(`…${"a".repeat(39)} marigold ${"b".repeat(39)}…`);
  });
});

describe("the chat scan's bounds", () => {
  it("stops after SEARCH_MAX_KEYS message keys, newest first, and says partial", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    // Two threads of 600 messages, interleaved in time. Only the newest message and the very oldest say "lotus".
    const make = (offset: number) => Array.from({ length: 600 }, (_, n) =>
      ({ text: n === 0 && offset === 0 ? "the oldest lotus" : `ordinary note ${n}`, at: T0 + n * 2_000 + offset }));
    const [first, second] = await plantChat(shop.tenant, [{ title: "A", messages: make(0) }, { title: "B", messages: make(1_000) }]);
    await plantChat(shop.tenant, [{ title: "C", messages: [{ text: "a fresh lotus", at: T0 + 10_000_000 }] }]);
    expect(SEARCH_MAX_KEYS).toBeLessThan(1_201);
    const found = await search(owner.headers, "q=lotus");
    expect(found.body.partial).toBe(true);
    expect(found.body.hits.map((hit) => hit.kind)).toEqual(["message"]);
    expect(found.body.hits[0]!.snippet).toBe("a fresh lotus");
    expect(found.body.hits.some((hit) => hit.id === `${first}/m1`)).toBe(false);
    // Narrowed to what the bound covers, the merge reached both threads, newest first.
    const recent = await search(owner.headers, "q=ordinary%20note%2059");
    expect(recent.body.hits.slice(0, 2).map((hit) => hit.id)).toEqual([`${second}/m600`, `${first}/m600`]);
  });

  it("is complete when the last page fills the key budget exactly, and partial while another thread has records left", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    // One thread of exactly SEARCH_MAX_KEYS short messages: the final page is as long as it was asked to be, so only the
    // thread's count tells that nothing is left. Before the fix this answered partial with no history unread.
    await plantChat(shop.tenant, [{ title: "A", messages: Array.from({ length: SEARCH_MAX_KEYS }, (_, n) =>
      ({ text: `ordinary note ${n}`, at: T0 + n })) }]);
    expect((await search(owner.headers, "q=zzz")).body).toEqual({ hits: [], partial: false });

    const two = await setupShop("Baan Ploy");
    const twoOwner = await linkedOwner(two);
    await plantChat(two.tenant, [
      { title: "A", messages: Array.from({ length: SEARCH_MAX_KEYS }, (_, n) => ({ text: `ordinary note ${n}`, at: T0 + n })) },
      { title: "B", messages: [{ text: "older", at: T0 - 10 }] },
    ]);
    expect((await search(twoOwner.headers, "q=zzz")).body).toEqual({ hits: [], partial: true });
  });

  it("never loads more than one record past SEARCH_MAX_CHARS, whatever the pages hold", async () => {
    const shop = await setupShop("Northlight Studio");
    // Two threads of alternating long messages: before the fix each page of 25 could hold about 512,000 characters.
    const long = (n: number) => ({ text: "q".repeat(40_000), at: T0 + n });
    await plantChat(shop.tenant, [
      { title: "A", messages: Array.from({ length: 60 }, (_, n) => long(n * 2)) },
      { title: "B", messages: Array.from({ length: 60 }, (_, n) => long(n * 2 + 1)) },
    ]);
    const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${shop.tenant}`));
    const loaded = await runInDurableObject(object, async (_instance, state) => {
      let chars = 0;
      const kv = new Proxy(state.storage.kv, { get: (target, name) => name === "list"
        ? (options: Parameters<typeof target.list>[0]) => [...target.list<{ text: string }>(options)].map((entry) => {
          chars += entry[1].text?.length ?? 0;
          return entry;
        })
        : Reflect.get(target, name).bind(target) });
      const answer = searchChat(kv as typeof state.storage.kv, shop.tenant, "zzz", 10, Date.now);
      return { chars, partial: answer.partial };
    });
    expect(loaded.partial).toBe(true);
    expect(loaded.chars).toBeLessThanOrEqual(SEARCH_MAX_CHARS + 40_000);
  });

  it("stops after SEARCH_MAX_CHARS characters of text, and is complete when the history fits", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    const big = Math.ceil(SEARCH_MAX_CHARS / 25) + 1;
    await plantChat(shop.tenant, [{ title: "Big", messages: Array.from({ length: 30 }, (_, n) =>
      ({ text: n === 0 ? `orchid ${"x".repeat(big)}` : "y".repeat(big), at: T0 + n })) }]);
    const found = await search(owner.headers, "q=orchid");
    expect(found.body).toEqual({ hits: [], partial: true });

    // A file's words are read with their message though not searched, so they count too; its name is searched.
    const filed = await setupShop("Baan Ploy");
    const filedOwner = await linkedOwner(filed);
    await plantChat(filed.tenant, [{ title: "Files", messages: Array.from({ length: 30 }, (_, n) =>
      ({ text: n === 0 ? "peony" : "see the file", at: T0 + n, file: { name: n === 29 ? "tulip list.txt" : "notes.txt",
        text: "z".repeat(big) } })) }]);
    expect((await search(filedOwner.headers, "q=peony")).body).toEqual({ hits: [], partial: true });
    expect((await search(filedOwner.headers, "q=tulip")).body).toMatchObject({ hits: [{ kind: "message" }] });

    const small = await setupShop("Khao Soi Nimman");
    const smallOwner = await linkedOwner(small);
    await plantChat(small.tenant, [{ title: "Few", messages: [{ text: "orchid", at: T0 }, { text: "rose", at: T0 + 1 }] }]);
    expect((await search(smallOwner.headers, "q=orchid")).body).toMatchObject({ partial: false, hits: [{ kind: "message" }] });
  });
});

describe("the query and the order of refusals", () => {
  it("refuses a bad body, a long query, another key, a session's key, a GET and no session", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    const cases: [unknown, number, Record<string, unknown>][] = [
      [{ q: "" }, 400, { error: "invalid_query" }],
      [{ q: "  " }, 400, { error: "invalid_query" }],
      [{ q: "ก".repeat(101) }, 400, { error: "query_too_long", maxChars: 100 }],
      [{ q: "a", scope: "everything" }, 400, { error: "invalid_scope" }],
      [{ q: "a", scope: 5 }, 400, { error: "invalid_scope" }],
      [{ q: "a", limit: 0 }, 400, { error: "invalid_limit" }],
      [{ q: "a", limit: 51 }, 400, { error: "invalid_limit" }],
      [{ q: "a", limit: 1.5 }, 400, { error: "invalid_limit" }],
      [{ q: "a", limit: "5" }, 400, { error: "invalid_limit" }],
      [{ scope: "chat" }, 400, { error: "invalid_request" }],
      [{ q: 7 }, 400, { error: "invalid_request" }],
      [{ q: ["a"] }, 400, { error: "invalid_request" }],
      [{ q: "a", page: 2 }, 400, { error: "invalid_request" }],
      [{ q: "a", tenant: "pilot:other" }, 400, { error: "invalid_request" }],
      [{ q: "a", role: "owner" }, 400, { error: "invalid_request" }],
      [["a"], 400, { error: "invalid_request" }],
      ["a", 400, { error: "invalid_request" }],
    ];
    for (const [body, status, answer] of cases) {
      expect([body, await asSession(owner.headers, "POST", "/v1/search", body)]).toEqual([body, { status, body: answer }]);
    }
    expect((await search(owner.headers, `q=${"ก".repeat(100)}`)).status).toBe(200);
    // The words may not ride in the URL, beside a body or instead of one.
    expect(await asSession(owner.headers, "POST", "/v1/search?q=a", { q: "a" })).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await asSession(owner.headers, "POST", "/v1/search?session=x", { q: "a" })).toEqual({ status: 400, body: { error: "invalid_request" } });
    const garbled = await call("/v1/search", { method: "POST", headers: { ...owner.headers, "content-type": "application/json" }, body: "{q:" });
    expect(garbled.status).toBe(400);
    expect(await garbled.json()).toEqual({ error: "invalid_json" });
    const huge = await asSession(owner.headers, "POST", "/v1/search", { q: "a", pad: "x".repeat(17 * 1024) });
    expect(huge.status).toBe(413);
    // A GET is refused and its query is never read, whatever it holds.
    for (const query of ["", "?q=a", "?q=", "?q=a&q=b&scope=nope"]) {
      expect([query, await asSession(owner.headers, "GET", `/v1/search${query}`)])
        .toEqual([query, { status: 405, body: { error: "method_not_allowed" } }]);
    }
    expect((await asSession({}, "POST", "/v1/search", { q: "a" })).status).toBe(401);
    expect((await asSession({ authorization: "Bearer test-key" }, "POST", "/v1/search", { q: "a" })).status).toBe(401);
  });

  it("answers no-store, and counts every try in CHAT_LIMITER before the session is read", async () => {
    let sessionReads = 0;
    const counting = { ...bindings, AUTH: { idFromName: (name: string) => bindings.AUTH.idFromName(name),
      get: (id: DurableObjectId) => {
        const stub = bindings.AUTH.get(id);
        return { fetch: (request: Request) => { sessionReads++; return stub.fetch(request); } };
      } } } as unknown as Env;
    const send = async (ip: string) => {
      const context = createExecutionContext();
      const response = await worker.fetch(new Request(`${API}/v1/search`, { method: "POST", body: JSON.stringify({ q: "a" }),
        headers: { "content-type": "application/json", authorization: "Bearer not-a-session", "cf-connecting-ip": ip } }), counting, context);
      await waitOnExecutionContext(context);
      return response;
    };
    const run = await withinRateLimitWindow(
      async () => {
        const ip = freshIp();
        for (let i = 0; i < 60; i++) {
          const answered = await send(ip);
          expect(answered.status).toBe(401);
          expect(answered.headers.get("cache-control")).toBe("no-store");
          await answered.body?.cancel();
        }
        const reads = sessionReads;
        const limited = await send(ip);
        return {
          status: limited.status,
          cacheControl: limited.headers.get("cache-control"),
          body: await limited.json(),
          reads,
          afterReads: sessionReads,
        };
      },
      (result) => result.status === 429,
    );
    expect(run.status).toBe(429);
    expect(run.body).toEqual({ error: "rate_limited" });
    // The refusal comes before searchRoute runs, so the ingress gate itself must say no-store.
    expect(run.cacheControl).toBe("no-store");
    expect(run.afterReads).toBe(run.reads);
  });
});

/// Every URL the Worker builds while `run` runs: each `new URL` (the shop's object calls and the web route's inner request are
/// built from one), each address a request is made to (the objects' stubs and the global fetch) and every log line.
async function urlsBuilt(run: () => Promise<void>): Promise<string> {
  const seen: string[] = [];
  class Spy extends URL {
    constructor(input: string | URL, base?: string | URL) {
      super(input, base);
      seen.push(this.href);
    }
  }
  vi.stubGlobal("URL", Spy);
  const fetching = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    seen.push(input instanceof Request ? input.url : String(input));
    return fetching(input, init);
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void seen.push(JSON.stringify(args)));
  }
  try {
    await run();
  } finally {
    vi.unstubAllGlobals();
  }
  return JSON.stringify(seen);
}

describe("nothing of the words is kept", () => {
  it("writes the words to no log line, audit entry or record", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    await plantChat(shop.tenant, [{ title: "Hello", messages: [{ text: "the jasmine tea", at: T0 }] }]);
    const auditBefore = (await auditEntries(shop.tenant)).length;
    const logged: unknown[][] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args));
    }
    expect((await search(owner.headers, "q=jasmine")).body.hits).toHaveLength(1);
    expect((await search(owner.headers, "q=zanzibarquery")).body.hits).toEqual([]);
    expect((await search(owner.headers, `q=${enc("ทุเรียนหมอนทอง")}`)).body.hits).toEqual([]);
    const audit = await auditEntries(shop.tenant);
    expect(audit.length).toBe(auditBefore);
    const written = JSON.stringify([audit, logged, await everythingKept(shop.tenant)]);
    expect(written).not.toContain("zanzibarquery");
    expect(written).not.toContain("ทุเรียนหมอนทอง");
    expect(JSON.stringify([audit, logged])).not.toContain("jasmine");
  });

  it("puts the words in no URL the Worker builds, requests or logs, and refuses a GET that does", async () => {
    const shop = await setupShop("Northlight Studio");
    const owner = await linkedOwner(shop);
    await plantChat(shop.tenant, [{ title: "Hello", messages: [{ text: "the quincefruit tea", at: T0 }] }]);
    const words = ["quincefruit", "zanzibarquery", enc("ทุเรียน"), "ทุเรียน"];
    const built = await urlsBuilt(async () => {
      expect((await search(owner.headers, "q=quincefruit")).body.hits).toHaveLength(1);
      expect((await search(owner.headers, "q=zanzibarquery&scope=chat&limit=3")).body.hits).toEqual([]);
      expect((await search(owner.headers, `q=${enc("ทุเรียน")}`)).body.hits).toEqual([]);
    });
    // The shop's object was reached (the check is not vacuous), and no URL, request address or log line holds a word.
    expect(built).toContain("/chat/search");
    for (const word of words) expect(built).not.toContain(word);
    // A GET that puts them in the URL is refused with no answer built from them.
    const refused = await asSession(owner.headers, "GET", "/v1/search?q=quincefruit");
    expect(refused).toEqual({ status: 405, body: { error: "method_not_allowed" } });
  });
});

// ---------------------------------------------------------------------------
// The web app's route, as web-session-mobile.test.ts drives the others
// ---------------------------------------------------------------------------

function freshIp(): string {
  const groups = crypto.randomUUID().replaceAll("-", "").slice(0, 24).match(/.{4}/g)!;
  return `2001:db8:${groups.join(":")}`;
}

async function askCode(email: string): Promise<string> {
  const key = codeKey(await emailAccount(email));
  await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_instance, state) => {
    await state.storage.delete(key);
  });
  const asked = await sourceWorker.fetch(`${API}/v1/auth/email/code`, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
  expect(asked.status).toBe(200);
  const sent = testOutbox().filter((one) => one.to === email);
  const code = /sign-in code is (\d{6})\./.exec(sent.at(-1)?.text ?? "")?.[1];
  if (!code) throw new Error("no code in the outbox for that address");
  return code;
}

async function lifted(email: string): Promise<SignedIn> {
  const deviceId = `device-${crypto.randomUUID()}`;
  const response = await sourceWorker.fetch(`${API}/v1/auth/exchange`, { method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "email", email, code: await askCode(email), deviceId }) });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { tenant: string; accessToken: string; refreshToken: string };
  return { ...body, deviceId, headers: { authorization: `Bearer ${body.accessToken}` } };
}

type Sent = { status: number; body: Record<string, unknown> };

/// A browser holding this origin's cookies, sending the app's header and same-origin headers, and checking `no-store` and
/// no CORS header on every answer.
class Browser {
  readonly jar = new Map<string, string>();

  async send(method: string, path: string, body?: unknown, options: { headers?: Record<string, string>; ip?: string } = {}):
    Promise<Sent> {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const context = createExecutionContext();
    const response = await worker.fetch(new Request(`${API}${path}`, { method, headers: {
      "x-manut-web": "1", origin: API, "cf-connecting-ip": options.ip ?? freshIp(),
      ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie ? { cookie } : {}), ...options.headers,
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), bindings, context);
    await waitOnExecutionContext(context);
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair!.indexOf("=");
      if (/Max-Age=0(;|$)/.test(line)) this.jar.delete(pair!.slice(0, at));
      else this.jar.set(pair!.slice(0, at), pair!.slice(at + 1));
    }
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }
}

describe("POST /v1/web/search", () => {
  const PATH = "/v1/web/search";
  /// The web app's body: the shop beside the words, the scope and the limit.
  const body = (shop: string, query: string, more: Record<string, unknown> = {}) => ({ shop, ...bodyOf(query), ...more });

  it("refuses a missing header, a foreign origin, a cross-site fetch, another method and the signed out", async () => {
    const browser = new Browser();
    const sent = body("pilot:sample", "q=a");
    expect(await browser.send("POST", PATH, sent, { headers: { "x-manut-web": "" } }))
      .toEqual({ status: 403, body: { error: "csrf_required" } });
    expect(await browser.send("POST", PATH, sent, { headers: { origin: "https://evil.example" } }))
      .toEqual({ status: 403, body: { error: "origin_forbidden" } });
    expect(await browser.send("POST", PATH, sent, { headers: { "sec-fetch-site": "cross-site" } }))
      .toEqual({ status: 403, body: { error: "origin_forbidden" } });
    // A POST with no origin is refused as every change is; a GET (and so a query in a URL) is 405 and reads no query.
    expect(await browser.send("POST", PATH, sent, { headers: { origin: "" } })).toMatchObject({ status: 403 });
    for (const query of ["", "?q=a", `?shop=${enc("pilot:sample")}&q=a`]) {
      expect(await browser.send("GET", `${PATH}${query}`)).toEqual({ status: 405, body: { error: "method_not_allowed" } });
    }
    expect(await browser.send("POST", `${PATH}?q=a`, sent)).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await browser.send("POST", PATH, sent)).toEqual({ status: 401, body: { error: "signed_out", emailSignIn: true } });
  });

  it("counts in CHAT_LIMITER before anything is read", async () => {
    const limited = await withinRateLimitWindow(
      async () => {
        const browser = new Browser();
        const ip = freshIp();
        for (let i = 0; i < 60; i++) expect((await browser.send("POST", PATH, body("pilot:x", "q=a"), { ip })).status).toBe(401);
        return browser.send("POST", PATH, body("pilot:x", "q=a"), { ip });
      },
      (result) => result.status === 429,
    );
    expect(limited).toEqual({ status: 429, body: { error: "rate_limited" } });
  });

  it("searches the owner's shop and the helped shop with each one's own role, and takes only its own keys", async () => {
    const email = `fon-${crypto.randomUUID()}@northlight.example`;
    const person = await lifted(email);
    const owned: Shop = await setupShop("Northlight Studio");
    await linkAccount(owned, person);
    const helped = await setupShop("Khao Soi Nimman");
    const made = await invite(helped, "Fon", { kind: "email", address: email });
    expect((await accept(person, inviteToken(made.body.inviteUrl))).status).toBe(200);
    await plantChat(owned.tenant, [{ title: "Mango", messages: [{ text: "mango sticky rice tonight", at: T0 }] }]);
    await plantChat(helped.tenant, [{ title: "Mango", messages: [{ text: "mango for the helper?", at: T0 }] }]);
    const reply = await proposeReply(helped, "We have mango today");

    const browser = new Browser();
    expect((await browser.send("POST", "/v1/web/sign-in", { email, code: await askCode(email) })).status).toBe(200);
    expect((await browser.send("POST", "/v1/web/shops", {})).status).toBe(200);
    expect([...browser.jar.keys()].filter((name) => name.startsWith(SHOP_COOKIE_PREFIX))).toHaveLength(2);

    const mine = await browser.send("POST", PATH, body(owned.tenant, "q=MANGO&scope=chat&limit=5"));
    expect(mine.status).toBe(200);
    expect((mine.body.hits as { kind: string }[]).map((hit) => hit.kind).sort()).toEqual(["message", "thread"]);
    const theirs = await browser.send("POST", PATH, body(helped.tenant, "q=mango"));
    expect((theirs.body.hits as { kind: string; id: string }[]).map((hit) => [hit.kind, hit.id]))
      .toEqual([["approval", reply.actionId]]);
    expect(await browser.send("POST", PATH, body(helped.tenant, "q=mango&scope=chat"))).toEqual({ status: 403, body: { error: "owner_only" } });
    expect(await browser.send("POST", PATH, body(owned.tenant, "q=mango", { tenant: "pilot:other" })))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await browser.send("POST", PATH, body(owned.tenant, "q=mango", { role: "owner" })))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await browser.send("POST", PATH, { shop: owned.tenant })).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await browser.send("POST", PATH, body(owned.tenant, "q="))).toEqual({ status: 400, body: { error: "invalid_query" } });

    // The words are in no URL the Worker builds, the web route's inner request included, and no log line holds them.
    const built = await urlsBuilt(async () => {
      const found = await browser.send("POST", PATH, body(owned.tenant, "q=mango%20sticky&scope=chat"));
      expect((found.body.hits as unknown[]).length).toBe(1);
    });
    expect(built).toContain("/chat/search");
    expect(built).toContain("/v1/search");
    expect(built).not.toMatch(/mango|sticky/);
  });
});

it("answers 404 for a person's own sign-in, which is no shop", async () => {
  const person = await lifted(`solo-${crypto.randomUUID()}@northlight.example`);
  const answered = await call("/v1/search", { method: "POST", headers: { ...person.headers, "content-type": "application/json" },
    body: JSON.stringify({ q: "a" }) });
  expect(answered.status).toBe(404);
  expect(await answered.json()).toEqual({ error: "not_found" });
});
