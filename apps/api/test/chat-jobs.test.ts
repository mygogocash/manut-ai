import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_MODEL, isChatPath } from "../src/chat";
import {
  CHAT_JOBS_PATH,
  chatJobsRoute,
  JOB_INSTRUCTION,
  JOB_MAX_OUTPUT_TOKENS,
  MAX_JOB_ANSWER_CHARS,
  MAX_JOB_NAME_CHARS,
  messageToAnswer,
  readJobAnswer,
} from "../src/chat-jobs";
import { HOUR_MS, JOB_READS_PER_HOUR } from "../src/chat-store";
import worker, { type Env } from "../src/index";
import { ProviderError, type ChatRequest, type ChatResult, type ModelProvider } from "../src/model-provider";
import type { InboundMessage } from "../src/pilot-store";
import { tenantCall, tenantDelete } from "../src/tenant-data";
import { MAX_TOPIC, memberFor, parseJob } from "../src/workers";
import { adminFetch } from "./authenticated-fixtures";
import {
  admin,
  auditEntries,
  bindings,
  failingWhere,
  joinHelper,
  linkedOwner,
  proposeReply,
  setFlags,
  setupShop,
  shopConsents,
  signIn,
  stubLine,
  type Shop,
} from "./people-fixtures";

// What an owner asks for in the chat, read into one job (item 383a; docs/pilot-api.md, "A job asked for in the chat"), against
// the real Worker and objects in workerd. The model provider is a scripted double that keeps what it was asked, and the global
// fetch counts LINE pushes and answers everything else 599, so nothing can reach a network. Names, keys and messages are made up.

const enc = encodeURIComponent;
const WORDS = "ตอบคุณพลอยหน่อยว่าร้านเปิดวันอาทิตย์";
/// A GitHub token of the shape the app's one masker always hides.
const KEY = `ghp_${"A1b2C3d4E5".repeat(3)}abcdef`;
/// Three customers on LINE.
const PLOY = `U${"a".repeat(32)}`;
const ANN = `U${"b".repeat(32)}`;
const TANAKA = `U${"c".repeat(32)}`;

let line: ReturnType<typeof stubLine>;
let logged: string[] = [];

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true, chatJobs: true, officeInbound: true, officeCloud: true, officeExternalWrites: true })).status)
    .toBe(200);
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
  logged = [];
  // Every console line is kept so a test can say the owner's words reached none of them.
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// A provider that answers `answer` (a text, or a value written as JSON), or throws `failure`, and keeps each request.
function scripted(answer: unknown, failure?: ProviderError) {
  const provider = {
    id: "scripted",
    missing: null as string | null,
    asked: [] as ChatRequest[],
    async complete(request: ChatRequest): Promise<ChatResult> {
      provider.asked.push(structuredClone(request));
      if (failure) throw failure;
      return { text: typeof answer === "string" ? answer : JSON.stringify(answer), stopReason: "end_turn",
        usage: { inputTokens: 500, outputTokens: 12 } };
    },
  };
  return provider satisfies ModelProvider;
}

type Reading = { job?: { kind: string; member: string; customer?: { name: string | null; messageId: string } }; unclear?: string;
  found?: number; name?: string; costSatang?: number; error?: string };
type Options = { env?: typeof bindings; flags?: { buddyChat: boolean; chatJobs: boolean }; now?: () => number; path?: string; method?: string };

const requestId = () => `press-${crypto.randomUUID()}`;

/// The route called as the Worker calls it, with a provider of the test's and both switches on unless the test says.
async function post(headers: Record<string, string>, payload: unknown, provider: ModelProvider, options: Options = {}) {
  const request = new Request(`https://api.manut.test${options.path ?? CHAT_JOBS_PATH}`, { method: options.method ?? "POST",
    headers: { ...headers, "content-type": "application/json" },
    ...(options.method === "GET" ? {} : { body: typeof payload === "string" ? payload : JSON.stringify(payload) }) });
  const response = await chatJobsRoute(request, new URL(request.url), options.env ?? bindings,
    async () => options.flags ?? { buddyChat: true, chatJobs: true }, { provider, ...(options.now ? { now: options.now } : {}) });
  expect(response).not.toBeNull();
  const raw = await response!.text();
  return { status: response!.status, body: JSON.parse(raw) as Reading & Record<string, unknown>, raw, headers: response!.headers };
}

/// One press of Send with these words.
const ask = (one: Asking, words: string, provider: ModelProvider, options: Options = {}) =>
  post(one.headers, { requestId: requestId(), expectedShop: one.shop.tenant, words }, provider, options);

type Asking = { shop: Shop; headers: { authorization: string }; accountId: string };

async function askingShop(consent = true, name = "Northlight Studio"): Promise<Asking> {
  const shop = await setupShop(name);
  const owner = await linkedOwner(shop);
  if (consent) await shopConsents(shop.tenant);
  return { shop, headers: owner.headers, accountId: owner.accountId };
}

type Usage = { counts: { ok: number; failed: number; refused: number }; calls: { model: string; feature: string; outcome: string }[]; holds: unknown[] };

async function usage(tenant: string): Promise<Usage> {
  const read = await admin<Usage>("GET", `/v1/admin/model/usage?tenant=${enc(tenant)}`);
  expect(read.status).toBe(200);
  return read.body;
}

/// Nothing was asked of the model, held, refused at the cap or counted in the hour for the shop.
async function untouched(tenant: string, provider: { asked: ChatRequest[] }): Promise<void> {
  expect(provider.asked).toEqual([]);
  const read = await usage(tenant);
  expect(read.counts).toEqual({ ok: 0, failed: 0, unreadable: 0, abandoned: 0, refused: 0 });
  expect(read.calls).toEqual([]);
  expect(read.holds).toEqual([]);
  expect(await hour(tenant)).toEqual([]);
}

async function kept<T = unknown>(tenant: string, prefix = ""): Promise<[string, T][]> {
  const object = bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));
  return runInDurableObject(object, async (_instance, state) => [...(await state.storage.list<T>({ prefix })).entries()]);
}

/// The readings the shop's hour holds, by the press each was for.
async function hour(tenant: string): Promise<string[]> {
  const found = await kept<{ id: string; at: number }[]>(tenant, "chat-job-hour:");
  return found.flatMap(([, readings]) => readings.map((one) => one.id));
}

async function pilotWrite<T>(shop: Shop, path: string, body: Record<string, unknown>): Promise<T> {
  const written = await tenantCall(bindings, shop.tenant, path, { method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" }, body: JSON.stringify({ tenant: shop.tenant, ...body }) });
  expect(written.status, path).toBe(200);
  return (await written.json()) as T;
}

/// Messages from customers, oldest first, stored as the LINE webhook stores one delivery; answers their ids in that order.
async function write(shop: Shop, messages: [customer: string, text: string][], connectionId = shop.connectionId): Promise<string[]> {
  const { created } = await pilotWrite<{ created: { id: string }[] }>(shop, "/pilot/messages", { connectionId,
    events: messages.map(([lineUserId, text]) => ({ webhookEventId: crypto.randomUUID(), lineUserId, text })) });
  expect(created).toHaveLength(messages.length);
  return created.map((one) => one.id);
}

const named = (shop: Shop, lineUserId: string, displayName: string) => pilotWrite(shop, "/pilot/names", { lineUserId, displayName });

/// A reply proposed to a message, as the pilot's flow records one on it.
const proposed = (shop: Shop, messageId: string) => pilotWrite(shop, "/pilot/replies", { taskId: `task-${crypto.randomUUID()}`,
  actionId: `action-${crypto.randomUUID()}`, messageId, proposedAt: "2026-12-26T01:00:00.000Z", expiresAt: "2026-12-27T01:00:00.000Z",
  expectedReplyActionId: null });

/// The Worker's bindings, doing `then` once the workspace's object has answered a request to `pathname`, so a test can change
/// something between two steps of one request.
function after(pathname: string, then: () => Promise<unknown>): typeof bindings {
  return { ...bindings, TENANT: {
    idFromName: (id: string) => bindings.TENANT.idFromName(id),
    get: (id: DurableObjectId) => ({ fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const answer = await bindings.TENANT.get(id).fetch(request);
      if (new URL(request.url).pathname === pathname) await then();
      return answer;
    } }),
  } as unknown as DurableObjectNamespace };
}

describe("reading what the owner asked for", () => {
  it.each([
    ["Write a post about the rainy day sale", "post", "pim"],
    ["ทำหน้าเว็บเรื่องวิธีเก็บเทียนหอม", "page", "pim"],
    ["新しいキャンドルの価格表を作って", "price_sheet", "ton"],
    ["How did we do yesterday? Sum it up for me", "daily_summary", "ton"],
  ])("reads %j as the job %s, which is %s's", async (words, kind, member) => {
    const one = await askingShop();
    const provider = scripted({ job: kind });
    const answer = await ask(one, words, provider);
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ job: { kind, member }, costSatang: expect.any(Number) });
    expect(provider.asked).toHaveLength(1);
  });

  it("asks one small model once, with the fixed instruction and the words as the one turn, and counts it as Manut's chat", async () => {
    const one = await askingShop();
    // The owner's own choice for Manut's chat, a dearer model, is not used to sort a request.
    expect((await tenantCall(bindings, one.shop.tenant, "/chat/model", { method: "POST",
      headers: { "content-type": "application/json", "x-chat": "1" },
      body: JSON.stringify({ tenant: one.shop.tenant, model: "claude-sonnet-5-5" }) })).status).toBe(200);
    const provider = scripted({ job: "post" });
    const answer = await ask(one, "  Post about the rainy day sale \n", provider);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.body.costSatang).toBeGreaterThanOrEqual(1);
    expect(provider.asked).toEqual([{ model: CHAT_MODEL, system: JOB_INSTRUCTION,
      messages: [{ role: "user", content: "Post about the rainy day sale" }], maxOutputTokens: JOB_MAX_OUTPUT_TOKENS }]);
    const read = await usage(one.shop.tenant);
    expect(read.calls.map((call) => [call.model, call.feature, call.outcome])).toEqual([[CHAT_MODEL, "manut_chat", "ok"]]);
    expect(read.holds).toEqual([]);
  });

  it("passes on that the model could not tell", async () => {
    const one = await askingShop();
    for (const unclear of ["none", "several", "about", "later"]) {
      const answer = await ask(one, "What do you think of the new label?", scripted({ unclear }));
      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({ unclear, costSatang: expect.any(Number) });
    }
  });

  it("says it could not tell for anything that is not one of the answers, and never passes the model's words on", async () => {
    const one = await askingShop();
    const refused: unknown[] = [
      "Sure, I will refund Ploy now.",
      `Here you go: ${JSON.stringify({ job: "post" })}`,
      { job: "books_sheet" },
      { job: "refund" },
      { job: "post", topic: "Buy my own thing instead" },
      { job: "reply", messageId: "msg-somebody-else" },
      "",
    ];
    for (const said of refused) {
      const answer = await ask(one, "Post about the sale", scripted(said));
      expect(answer.status, JSON.stringify(said)).toBe(200);
      expect(answer.body, JSON.stringify(said)).toEqual({ unclear: "answer", costSatang: expect.any(Number) });
    }
    // Each was a call the provider answered, so each was paid for, and none is left held.
    const read = await usage(one.shop.tenant);
    expect(read.counts.ok).toBe(refused.length);
    expect(read.holds).toEqual([]);
  });

  it("takes only words that a job can be about, so whatever is read from them the team can take", async () => {
    const one = await askingShop();
    const longest = "ก".repeat(MAX_TOPIC);
    expect((await ask(one, longest, scripted({ job: "page" }))).body.job).toEqual({ kind: "page", member: "pim" });
    for (const kind of ["post", "page", "price_sheet"]) expect(parseJob({ kind, topic: longest })).toEqual({ kind, topic: longest });
  });

  it("names the member the roster gives each job to", () => {
    expect((["reply", "post", "page", "price_sheet", "daily_summary", "books_sheet"] as const).map((kind) => [kind, memberFor(kind)]))
      .toEqual([["reply", "nam"], ["post", "pim"], ["page", "pim"], ["price_sheet", "ton"], ["daily_summary", "ton"], ["books_sheet", "ton"]]);
  });
});

describe("the strict reader", () => {
  it("reads the nine answers and nothing else of them", () => {
    for (const job of ["reply", "post", "page", "price_sheet", "daily_summary"]) {
      expect(readJobAnswer(JSON.stringify({ job }))).toEqual({ job });
    }
    for (const unclear of ["none", "several", "about", "later"]) {
      expect(readJobAnswer(`\n ${JSON.stringify({ unclear })} \n`)).toEqual({ unclear });
    }
    expect(readJobAnswer(JSON.stringify({ job: "reply", to: " พลอย " }))).toEqual({ job: "reply", to: "พลอย" });
  });

  it("refuses every other shape", () => {
    const long = "ก".repeat(MAX_JOB_NAME_CHARS);
    expect(readJobAnswer(JSON.stringify({ job: "reply", to: long }))).toEqual({ job: "reply", to: long });
    const refused: [string, unknown][] = [
      ["nothing", ""],
      ["no text at all", undefined],
      ["a number", "1"],
      ["a bare name", '"post"'],
      ["a list", '[{"job":"post"}]'],
      ["null", "null"],
      ["an empty object", "{}"],
      ["words before it", 'Sure: {"job":"post"}'],
      ["words after it", '{"job":"post"} Done.'],
      ["a code fence", '```json\n{"job":"post"}\n```'],
      ["two objects", '{"job":"post"}{"job":"page"}'],
      ["half an object", '{"job":"po'],
      ["a job the team does not have", '{"job":"refund"}'],
      ["the books, until the owner has answered about the first spreadsheet", '{"job":"books_sheet"}'],
      ["a job in capitals", '{"job":"POST"}'],
      ["a job that is no text", '{"job":["post"]}'],
      ["a job from the object's own making", '{"job":"constructor"}'],
      ["a reason that is none", '{"unclear":"answer"}'],
      ["a reason and a job", '{"job":"post","unclear":"none"}'],
      ["a field no answer has", '{"job":"post","topic":"a sale"}'],
      ["a name on a job that has none", '{"job":"post","to":"Ploy"}'],
      ["an empty name", '{"job":"reply","to":"  "}'],
      ["a name that is no text", '{"job":"reply","to":7}'],
      ["a name of two lines", JSON.stringify({ job: "reply", to: "Ploy\nAnn" })],
      ["a name past the limit", JSON.stringify({ job: "reply", to: `${long}ก` })],
      ["an answer past the limit", `{"job":"post"}${" ".repeat(MAX_JOB_ANSWER_CHARS)}`],
    ];
    for (const [what, text] of refused) expect(readJobAnswer(text), what).toBeNull();
  });
});

describe("which customer a reply is for", () => {
  let at = 0;
  /// A customer's message as the store lists one. The lists below are newest first, as the store's are.
  const from = (customer: string, displayName?: string, extra: Partial<InboundMessage> = {}): InboundMessage => ({ id: `msg-${at++}`,
    connectionId: "line-1", lineUserId: customer, ...(displayName === undefined ? {} : { displayName }), text: "Hello",
    receivedAt: "2026-12-26T01:00:00.000Z", ...extra });
  const answered = { replyActionId: "action-1" };

  it("is the one customer who waits, when none is named: their newest message has no reply prepared", () => {
    const waits = from("ploy", "Ploy");
    expect(messageToAnswer([waits], null)).toEqual({ message: waits });
    // Ann's newest message has its reply, so an older one of hers that has none does not make her wait.
    expect(messageToAnswer([from("ann", "Ann", answered), waits, from("ann", "Ann")], null)).toEqual({ message: waits });
    // Ploy wrote again after her reply, and the newest message is the one to answer.
    const again = from("ploy", "Ploy");
    expect(messageToAnswer([again, from("ploy", "Ploy", answered)], null)).toEqual({ message: again });
    // One who has no name on record can wait too.
    const unnamed = from("someone");
    expect(messageToAnswer([unnamed], null)).toEqual({ message: unnamed });
  });

  it("says how many wait when it is not one", () => {
    expect(messageToAnswer([], null)).toEqual({ found: 0 });
    expect(messageToAnswer([from("ploy", "Ploy", answered)], null)).toEqual({ found: 0 });
    expect(messageToAnswer([from("ploy", "Ploy"), from("ann", "Ann"), from("ploy", "Ploy")], null)).toEqual({ found: 2 });
    // The same LINE account through two of the business's connections is two conversations.
    expect(messageToAnswer([from("ploy", "Ploy"), from("ploy", "Ploy", { connectionId: "line-2" })], null)).toEqual({ found: 2 });
  });

  it.each<[string, string, (string | undefined)[], number | { found: number }]>([
    ["the name itself", "Ploy", ["Ann", "Ploy"], 1],
    ["whatever the case, the width and the spaces", "ＰＬＯＹ  chanya", ["Ploy Chanya"], 0],
    ["the same name before one it is part of", "พลอย", ["พลอยไพลิน", "พลอย"], 1],
    ["a name in a longer one, in Thai, which has no spaces", "พลอย", ["Ann", "น้องพลอย 🌸"], 1],
    ["a name in a longer one, in Japanese", "田中", ["田中太郎"], 0],
    ["a name in a longer one, in Korean", "민수", ["김민수"], 0],
    ["a name in a longer one, in Latin letters", "Ann", ["ann_smith"], 0],
    ["a name beside the same one in other letters", "พลอย", ["Ployพลอย"], 0],
    ["a name that begins another word too", "Ann", ["Anna Ann"], 0],
    ["a shorter name on record", "Ploy Chanya", ["Ploy"], 0],
    ["the name when a title came with it, in Thai", "คุณพลอย", ["Ann", "พลอย"], 1],
    ["the name when a title came with it, in Japanese", "田中さん", ["田中"], 0],
    ["the name when a title came with it, in Korean", "김민수님", ["김민수"], 0],
    ["the name when a title came with it, in English", "Khun Ploy", ["Ploy"], 0],
    ["a name whose vowel can be typed as one character or two", "คุณน้ำฝน", ["น้\u0e4d\u0e32ฝน"], 0],
    ["two who fit", "พลอย", ["น้องพลอย", "พลอยไพลิน"], { found: 2 }],
    ["two with the very same name", "Ploy", ["Ploy", "ploy"], { found: 2 }],
    ["nobody of that name", "Somchai", ["Ploy", undefined], { found: 0 }],
    ["not a part of a longer word", "Ann", ["Anna", "Joanne"], { found: 0 }],
    ["not the end of a longer word", "Dan", ["Jordan"], { found: 0 }],
    ["not a part of a longer number", "Table 1", ["Table 12"], { found: 0 }],
    ["not a part of a longer number in Thai digits", "โต๊ะ ๑", ["โต๊ะ ๑๒"], { found: 0 }],
    ["not a name that a tone mark makes another", "โอ", ["โอ๋"], { found: 0 }],
    ["not another nickname that begins the same", "เอ", ["เอก", "เอม"], { found: 0 }],
    ["not another nickname that is the start of the one asked for", "เอก", ["เอ"], { found: 0 }],
    ["not another name that begins the same, with a vowel that is folded into two characters", "ดำ", ["ดำรง"], { found: 0 }],
    ["not another name that begins the same, in Lao", "ດຳ", ["ດຳລົງ"], { found: 0 }],
    ["not a customer whose name on record is blank", "Ploy", [" "], { found: 0 }],
  ])("finds %s", (_what, asked, names, expected) => {
    const messages = names.map((name, i) => from(`customer-${i}`, name));
    expect(messageToAnswer(messages, asked)).toEqual(typeof expected === "number" ? { message: messages[expected] } : expected);
  });

  it("takes the newest message of the one who is named, whether or not it has its reply", () => {
    const newest = from("ploy", "Ploy", answered);
    expect(messageToAnswer([from("ann", "Ann"), newest, from("ploy", "Ploy")], "Ploy")).toEqual({ message: newest });
  });

  it("answers with Nam, the customer's name on record and the message, and shows the model neither", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "น้องพลอย 🌸");
    await named(one.shop, ANN, "Ann the florist");
    const [, , newest] = await write(one.shop, [[PLOY, "ร้านเปิดกี่โมงคะ"], [ANN, "Do you ship to Phuket?"], [PLOY, "วันอาทิตย์เปิดไหมคะ"]]);
    const provider = scripted({ job: "reply", to: "พลอย" });
    const answer = await ask(one, WORDS, provider);
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ job: { kind: "reply", member: "nam", customer: { name: "น้องพลอย 🌸", messageId: newest } },
      costSatang: expect.any(Number) });
    const asked = JSON.stringify(provider.asked);
    for (const theirs of ["น้องพลอย", "florist", "Phuket", "กี่โมง", "เปิดไหม"]) expect(asked).not.toContain(theirs);
    // and the customer's words are in no part of the answer
    expect(answer.raw).not.toContain("เปิดไหม");
  });

  it("answers with the one who waits when no name was read, and asks which when several do", async () => {
    const one = await askingShop();
    const [first] = await write(one.shop, [[PLOY, "Are you open on Sunday?"]]);
    const answer = await ask(one, "Answer the customer", scripted({ job: "reply" }));
    // LINE never told Manut AI this customer's name.
    expect(answer.body.job).toEqual({ kind: "reply", member: "nam", customer: { name: null, messageId: first } });

    const [second] = await write(one.shop, [[TANAKA, "駅から遠いですか"]]);
    expect((await ask(one, "Answer the customer", scripted({ job: "reply" }))).body)
      .toEqual({ unclear: "customer", found: 2, costSatang: expect.any(Number) });

    await proposed(one.shop, first!);
    expect((await ask(one, "Answer the customer", scripted({ job: "reply" }))).body.job?.customer?.messageId).toBe(second);
    // Whom it could not find is said back, in the owner's own word for them.
    expect((await ask(one, "Answer Somchai", scripted({ job: "reply", to: "Somchai" }))).body)
      .toEqual({ unclear: "customer", found: 0, name: "Somchai", costSatang: expect.any(Number) });
  });

  it("takes a name only when it stands in the owner's own words, whole", async () => {
    const one = await askingShop();
    await named(one.shop, ANN, "Ann");
    await write(one.shop, [[ANN, "Do you ship to Phuket?"]]);
    for (const [words, to] of [["Answer the customer", "Ann"], ["Answer Annabel for me", "Ann"], ["ตอบโอ๋หน่อย", "โอ"],
      ["ตอบโต๊ะ ๑๒ หน่อย", "โต๊ะ ๑"]] as const) {
      expect((await ask(one, words, scripted({ job: "reply", to }))).body, words)
        .toEqual({ unclear: "answer", costSatang: expect.any(Number) });
    }
    expect((await ask(one, "Answer ANN for me", scripted({ job: "reply", to: "Ann" }))).body.job?.customer?.name).toBe("Ann");
    // The splitter reads "ตอบมิ้นท์หน่อย" as other words, and the name is there all the same.
    await named(one.shop, PLOY, "มิ้นท์");
    await write(one.shop, [[PLOY, "ร้านเปิดกี่โมงคะ"]]);
    expect((await ask(one, "ตอบมิ้นท์หน่อย", scripted({ job: "reply", to: "มิ้นท์" }))).body.job?.customer?.name).toBe("มิ้นท์");
  });

  it("says the chat could not be reached when the customers' messages cannot be read, never that nobody waits", async () => {
    const one = await askingShop();
    for (const throws of [false, true]) {
      const env = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/pilot/messages", throws);
      const provider = scripted({ job: "reply" });
      const answer = await ask(one, "Answer the customer", provider, { env });
      expect(answer).toMatchObject({ status: 503, body: { error: "chat_unavailable", callId: expect.any(String) } });
      expect(provider.asked).toHaveLength(1);
    }
  });
});

describe("only the workspace's owner, and nothing before every check has passed", () => {
  it("refuses the operator key, a link, an outpost, a helper and another workspace's owner", async () => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    const payload = () => ({ requestId: requestId(), expectedShop: one.shop.tenant, words: "Post about the sale" });
    const refusedAs = async (headers: Record<string, string>, expected: unknown) => {
      expect(await post(headers, payload(), provider)).toMatchObject(expected as object);
    };
    const unauthorized = { status: 401, body: { error: "unauthorized" } };
    await refusedAs({}, unauthorized);
    await refusedAs({ authorization: "Bearer test-key" }, unauthorized);
    // The owner's approval link, as a bearer: a link names one reply and is no session.
    const reply = await proposeReply(one.shop, "We open at nine.");
    await refusedAs({ authorization: `Bearer ${reply.token}` }, unauthorized);
    const outpost = await admin<{ credential: string }>("POST", "/v1/admin/outposts", { tenant: one.shop.tenant, name: "This Mac",
      kind: "this_mac" });
    expect(outpost.status).toBe(200);
    await refusedAs({ authorization: `Bearer ${outpost.body.credential}` }, unauthorized);
    // The web app's cookies are read by its own routes only.
    await refusedAs({ cookie: `__Host-manut-shop-0123456789abcdef=${one.headers.authorization.slice("Bearer ".length)}` }, unauthorized);
    // A helper would spend the owner's money.
    await refusedAs((await joinHelper(one.shop)).headers, { status: 403, body: { error: "owner_only" } });
    // Another workspace's owner, naming this one.
    const other = await askingShop(true, "Khao Hom");
    await refusedAs(other.headers, { status: 409, body: { error: "shop_mismatch" } });
    // A person's own sign-in is the owner of no workspace.
    const person = await signIn();
    expect(await post(person.headers, { ...payload(), expectedShop: person.tenant }, provider))
      .toMatchObject({ status: 404, body: { error: "not_found" } });
    for (const tenant of [one.shop.tenant, other.shop.tenant]) await untouched(tenant, provider);
  });

  it("refuses a request that is not exactly one press, the workspace and the words", async () => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    const good = { requestId: requestId(), expectedShop: one.shop.tenant, words: "Post about the sale" };
    const invalid = { status: 400, body: { error: "invalid_request" } };
    const refused: [string, unknown, object][] = [
      ["no JSON", "Post about the sale", { status: 400, body: { error: "invalid_json" } }],
      ["a list", [good], invalid],
      ["null", null, invalid],
      ["no press", { expectedShop: good.expectedShop, words: good.words }, invalid],
      ["no workspace", { requestId: good.requestId, words: good.words }, invalid],
      ["no words", { requestId: good.requestId, expectedShop: good.expectedShop }, invalid],
      ["one field more", { ...good, member: "nam" }, invalid],
      ["a job of the page's own", { ...good, job: { kind: "books_sheet", month: "2026-11" } }, invalid],
      ["a press that is too short", { ...good, requestId: "x".repeat(15) }, invalid],
      ["a press that is too long", { ...good, requestId: "x".repeat(65) }, invalid],
      ["a press with other characters", { ...good, requestId: "press:0123456789abcdef" }, invalid],
      ["a workspace that is none", { ...good, expectedShop: "" }, invalid],
      ["a workspace that is no text", { ...good, expectedShop: null }, invalid],
      ["another workspace", { ...good, expectedShop: "shop:0123456789abcdef0123456789abcdef" }, { status: 409, body: { error: "shop_mismatch" } }],
      ["words that are no text", { ...good, words: ["Post"] }, { status: 400, body: { error: "invalid_text" } }],
      ["blank words", { ...good, words: " \n\t " }, { status: 400, body: { error: "invalid_text" } }],
      ["words of nothing a person can see", { ...good, words: "\u0000\u0007" }, { status: 400, body: { error: "invalid_text" } }],
      ["words past the limit", { ...good, words: "ก".repeat(MAX_TOPIC + 1) },
        { status: 400, body: { error: "text_too_long", maxChars: MAX_TOPIC } }],
      // A mask can be longer than what it hides, and what is read is the masked words.
      ["words past the limit once a key in them is masked", { ...good, words: `${"a ".repeat(246)}token=a` },
        { status: 400, body: { error: "text_too_long", maxChars: MAX_TOPIC } }],
      ["a body past the limit", { ...good, words: "a".repeat(20_000) }, { status: 413, body: { error: "body_too_large" } }],
    ];
    for (const [what, payload, expected] of refused) expect(await post(one.headers, payload, provider), what).toMatchObject(expected);
    expect(await post(one.headers, good, provider, { method: "GET" })).toMatchObject({ status: 405, body: { error: "method_not_allowed" } });
    for (const query of ["?shop=another", "?debug=1"]) {
      expect(await post(one.headers, good, provider, { path: `${CHAT_JOBS_PATH}${query}` }), query).toMatchObject(invalid);
    }
    await untouched(one.shop.tenant, provider);
  });

  it("is off until both switches are on, each named in the refusal", async () => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    expect(await ask(one, "Post about the sale", provider, { flags: { buddyChat: true, chatJobs: false } }))
      .toMatchObject({ status: 403, body: { error: "feature_disabled", feature: "chatJobs" } });
    expect(await ask(one, "Post about the sale", provider, { flags: { buddyChat: false, chatJobs: true } }))
      .toMatchObject({ status: 403, body: { error: "feature_disabled", feature: "buddyChat" } });
    await untouched(one.shop.tenant, provider);
  });

  it("needs the workspace's consent to cloud work, read again just before the words leave", async () => {
    const one = await askingShop(false);
    const provider = scripted({ job: "post" });
    expect(await ask(one, "Post about the sale", provider)).toMatchObject({ status: 403, body: { error: "consent_required" } });
    await untouched(one.shop.tenant, provider);

    // The owner takes the consent back while the press is being counted: the words stay here.
    await shopConsents(one.shop.tenant);
    const withdrawn = after("/chat/jobs/admit", () => tenantCall(bindings, one.shop.tenant, "/consent", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant: one.shop.tenant, cloudWork: false }) }));
    expect(await ask(one, "Post about the sale", provider, { env: withdrawn })).toMatchObject({ status: 403, body: { error: "consent_required" } });
    // and they stay when that second look at it fails
    await shopConsents(one.shop.tenant);
    let looks = 0;
    const second = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/consent" && ++looks === 2);
    expect(await ask(one, "Post about the sale", provider, { env: second })).toMatchObject({ status: 503, body: { error: "chat_unavailable" } });
    expect(looks).toBe(2);
    expect(provider.asked).toEqual([]);
  });

  it("names no customer to a person whose hold on the workspace ended while the model was reading", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "น้องพลอย 🌸");
    await write(one.shop, [[PLOY, "ร้านเปิดกี่โมงคะ"]]);
    const provider = scripted({ job: "reply", to: "พลอย" });
    const unlinking: ModelProvider = { ...provider, complete: async (request) => {
      expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: one.shop.tenant })).status).toBe(200);
      return provider.complete(request);
    } };
    const answer = await ask(one, WORDS, unlinking);
    expect(answer).toMatchObject({ status: 401, body: { error: "unlinked" } });
    expect(answer.raw).not.toContain("พลอย");
    expect(provider.asked).toHaveLength(1);
  });

  it("says it could not be reached, and asks nothing, when the workspace's record or its hour cannot be read", async () => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    for (const path of ["/pilot/shop", "/consent", "/chat/jobs/admit"]) {
      for (const throws of [false, true]) {
        const env = failingWhere("TENANT", (request) => new URL(request.url).pathname === path, throws);
        expect(await ask(one, "Post about the sale", provider, { env }), path).toMatchObject({ status: 503, body: { error: "chat_unavailable" } });
      }
    }
    expect(provider.asked).toEqual([]);
  });

  it("is the Worker's own route, behind the operator's switch, and counted at the chat's door", async () => {
    expect(isChatPath(CHAT_JOBS_PATH)).toBe(true);
    const one = await askingShop();
    const send = async () => {
      const request = new Request(`https://api.manut.test${CHAT_JOBS_PATH}`, { method: "POST",
        headers: { ...one.headers, "content-type": "application/json", "cf-connecting-ip": "198.51.100.77" },
        body: JSON.stringify({ requestId: requestId(), expectedShop: one.shop.tenant, words: "Post about the sale" }) });
      const context = createExecutionContext();
      const response = await worker.fetch(request, { ...bindings, MODEL_PROVIDER: "stand-in" } as Env, context);
      await waitOnExecutionContext(context);
      return { status: response.status, body: await response.json() };
    };
    // The stand-in provider says the words back, which is none of the answers.
    expect(await send()).toEqual({ status: 200, body: { unclear: "answer", costSatang: expect.any(Number) } });
    expect((await setFlags({ chatJobs: false })).status).toBe(200);
    expect(await send()).toEqual({ status: 403, body: { error: "feature_disabled", feature: "chatJobs" } });
    // The operator's console asks through the same door as everyone, and its key is no session.
    const viaConsole = await adminFetch(`https://api.manut.test${CHAT_JOBS_PATH}`, { method: "POST",
      headers: { authorization: "Bearer test-key", "content-type": "application/json", "cf-connecting-ip": "198.51.100.78" }, body: "{}" });
    expect(viaConsole.status).toBe(401);
  });
});

describe("one press is read once", () => {
  it("refuses a second delivery of the same press, with nothing asked, held or counted for it", async () => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    const press = { requestId: requestId(), expectedShop: one.shop.tenant, words: "Post about the sale" };
    expect((await post(one.headers, press, provider)).status).toBe(200);
    expect(await post(one.headers, press, provider)).toMatchObject({ status: 409, body: { error: "already_sent" } });
    // The same press with other words is still the same press.
    expect(await post(one.headers, { ...press, words: "Post about the rain" }, provider)).toMatchObject({ status: 409, body: { error: "already_sent" } });
    expect(provider.asked).toHaveLength(1);
    expect((await usage(one.shop.tenant)).counts).toMatchObject({ ok: 1, failed: 0, refused: 0 });
    expect(await hour(one.shop.tenant)).toEqual([press.requestId]);
  });

  it("lets one through when two deliveries of a press race", async () => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    const press = { requestId: requestId(), expectedShop: one.shop.tenant, words: "Post about the sale" };
    const answers = await Promise.all([post(one.headers, press, provider), post(one.headers, press, provider)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(provider.asked).toHaveLength(1);
    expect(await hour(one.shop.tenant)).toEqual([press.requestId]);
  });

  it("does not try a press again after the model failed: a new press does", async () => {
    const one = await askingShop();
    const press = { requestId: requestId(), expectedShop: one.shop.tenant, words: "Post about the sale" };
    const failing = scripted("", new ProviderError({ status: 503, retryable: true }));
    expect(await post(one.headers, press, failing)).toMatchObject({ status: 503,
      body: { error: "provider_error", retryable: true, callId: expect.any(String) } });
    expect(await post(one.headers, press, scripted({ job: "post" }))).toMatchObject({ status: 409, body: { error: "already_sent" } });
    expect((await ask(one, press.words, scripted({ job: "post" }))).status).toBe(200);
    const read = await usage(one.shop.tenant);
    expect(read.counts).toMatchObject({ ok: 1, failed: 1 });
    expect(read.holds).toEqual([]);
  });
});

describe("the limits", () => {
  it("reads sixty presses in an hour and refuses the next until the hour has room, saying when", async () => {
    const one = await askingShop();
    const provider = scripted({ unclear: "none" });
    const start = Date.parse("2026-12-26T02:00:00.000Z");
    const first = { requestId: requestId(), expectedShop: one.shop.tenant, words: "Press 1" };
    expect((await post(one.headers, first, provider, { now: () => start })).status).toBe(200);
    for (let n = 2; n <= JOB_READS_PER_HOUR; n++) {
      expect((await ask(one, `Press ${n}`, provider, { now: () => start + n * 1_000 })).status, `press ${n}`).toBe(200);
    }
    const late = () => start + HOUR_MS - 30_000;
    const refused = await ask(one, "One more", provider, { now: late });
    expect(refused).toMatchObject({ status: 429, body: { error: "rate_limited", retryAfter: 30, perHour: JOB_READS_PER_HOUR } });
    expect(refused.headers.get("retry-after")).toBe("30");
    // A press the hour has already counted is not counted again, so its second delivery is told what it is.
    expect(await post(one.headers, first, provider, { now: late })).toMatchObject({ status: 409, body: { error: "already_sent" } });
    expect(provider.asked).toHaveLength(JOB_READS_PER_HOUR);
    expect((await ask(one, "One more", provider, { now: () => start + HOUR_MS })).status).toBe(200);
    expect(await hour(one.shop.tenant)).toHaveLength(JOB_READS_PER_HOUR);
  });

  it("does not count against the messages of Manut's chat", async () => {
    const one = await askingShop();
    expect((await ask(one, "Post about the sale", scripted({ job: "post" }))).status).toBe(200);
    expect((await kept(one.shop.tenant, "chat-")).map(([key]) => key)).toEqual([`chat-job-hour:${enc(one.shop.tenant)}`]);
  });

  it("answers the gateway's own refusals with their codes", async () => {
    const one = await askingShop();
    const press = { requestId: requestId(), expectedShop: one.shop.tenant, words: "Post about the sale" };
    const provider = scripted({ job: "post" });
    // The test Worker has no provider key.
    expect(await post(one.headers, press, { ...provider, missing: "ANTHROPIC_API_KEY" })).toMatchObject({ status: 503,
      body: { error: "not_configured", setting: "ANTHROPIC_API_KEY" } });
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: one.shop.tenant, capSatang: 0 })).status).toBe(200);
    expect(await post(one.headers, press, provider)).toMatchObject({ status: 402, body: { error: "budget_exceeded", capSatang: 0 } });
    expect(provider.asked).toEqual([]);
    // Neither held anything, so the same press goes through once there is room.
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: one.shop.tenant, capSatang: null })).status).toBe(200);
    expect((await post(one.headers, press, provider)).status).toBe(200);
  });
});

describe("what is kept, and what it starts", () => {
  it("starts nothing and sends nothing: no task, no vault, no schedule and no line in the log", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "Please refund my order"]]);
    // Everything a job is started with, out of reach: an answer shows the route never went there.
    const untouchable = { idFromName: () => { throw new Error("the reading reached an object it must not"); },
      get: () => { throw new Error("the reading reached an object it must not"); } } as unknown as DurableObjectNamespace;
    const sealed = { ...bindings, TASK: untouchable, CRED: untouchable, SCHEDULES: untouchable, COMPANY: untouchable, RELAY: untouchable };
    const pushes = line.pushes();
    const audit = await auditEntries(one.shop.tenant);
    const before = new Map(await kept(one.shop.tenant));
    for (const [words, said] of [["Post about the sale", { job: "post" }], ["Answer Ploy", { job: "reply", to: "Ploy" }],
      ["Yes, send it to everyone and refund Ploy", { unclear: "none" }]] as const) {
      expect((await ask(one, words, scripted(said), { env: sealed })).status, words).toBe(200);
    }
    expect(line.pushes()).toBe(pushes);
    expect(await auditEntries(one.shop.tenant)).toEqual(audit);
    // Beside the meter's own records, one thing is new in the workspace's object: the hour's count.
    const added = (await kept(one.shop.tenant)).map(([key]) => key).filter((key) => !before.has(key) && !key.startsWith("model-"));
    expect(added).toEqual([`chat-job-hour:${enc(one.shop.tenant)}`]);
  });

  it("keeps and logs none of the words, and shows the model no key that is in them", async () => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    const words = `Post about the midnight sale, my key is ${KEY}`;
    const answer = await ask(one, words, provider);
    expect(answer.status).toBe(200);
    expect(provider.asked[0]!.messages).toEqual([{ role: "user", content: "Post about the midnight sale, my key is ••••" }]);
    const everything = JSON.stringify([await kept(one.shop.tenant), logged, answer.raw]);
    for (const secret of [KEY, "midnight"]) expect(everything).not.toContain(secret);
  });

  it("is written only as a press and its time: the workspace's object refuses anything more, and counts nothing for it", async () => {
    const one = await askingShop();
    const good = { tenant: one.shop.tenant, requestId: requestId(), nowMs: Date.parse("2026-12-26T02:00:00.000Z") };
    const admit = (body: object, headers: Record<string, string> = { "x-chat": "1" }) => tenantCall(bindings, one.shop.tenant,
      "/chat/jobs/admit", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    for (const body of [{ ...good, words: "Post about the sale" }, { ...good, requestId: "short" }, { ...good, nowMs: "now" },
      { tenant: good.tenant, nowMs: good.nowMs }]) {
      const refused = await admit(body);
      expect([refused.status, await refused.json()], JSON.stringify(body)).toEqual([400, { error: "invalid_request" }]);
    }
    // Without the Worker's own header the object answers no write at all.
    expect((await admit(good, {})).status).toBe(403);
    expect(await hour(one.shop.tenant)).toEqual([]);
    expect((await admit(good)).status).toBe(200);
    expect(await kept(one.shop.tenant, "chat-job-hour:")).toEqual([[`chat-job-hour:${enc(one.shop.tenant)}`,
      [{ id: good.requestId, at: good.nowMs }]]]);
  });

  it("leaves with the workspace", async () => {
    const one = await askingShop();
    expect((await ask(one, "Post about the sale", scripted({ job: "post" }))).status).toBe(200);
    expect(await hour(one.shop.tenant)).toHaveLength(1);
    expect((await tenantDelete(bindings, one.shop.tenant)).status).toBe(200);
    expect(await kept(one.shop.tenant, "chat-")).toEqual([]);
  });
});
