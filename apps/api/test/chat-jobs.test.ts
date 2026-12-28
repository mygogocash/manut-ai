import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHAT_MODEL, isChatPath } from "../src/chat";
import {
  CHAT_JOBS_PATH,
  JOB_INSTRUCTION,
  JOB_MAX_OUTPUT_TOKENS,
  MAX_JOB_ANSWER_CHARS,
  MAX_JOB_NAME_CHARS,
  messageToAnswer,
  readJobAnswer,
} from "../src/chat-jobs";
import { HOUR_MS, JOB_READS_PER_HOUR, MESSAGES_PER_HOUR } from "../src/chat-store";
import worker, { type Env } from "../src/index";
import { ProviderError } from "../src/model-provider";
import type { InboundMessage } from "../src/pilot-store";
import { tenantCall, tenantDelete } from "../src/tenant-data";
import { MAX_TOPIC, memberFor, parseJob } from "../src/workers";
import { adminFetch } from "./authenticated-fixtures";
import { objectOf } from "./chat-fixtures";
import {
  after,
  ANN,
  ask,
  askingShop,
  begin,
  consentWithdrawn,
  finish,
  held,
  hour,
  inItsChat,
  kept,
  KEY,
  named,
  PLOY,
  post,
  press,
  proposed,
  requestId,
  scripted,
  seen,
  TANAKA,
  tasksOf,
  untouchable,
  untouched,
  usage,
  whileReading,
  write,
} from "./chat-jobs-fixtures";
import { admin, auditEntries, bindings, failingWhere, joinHelper, proposeReply, setFlags, shopConsents, signIn } from "./people-fixtures";

// What an owner asks for in the chat, read into one job (item 383a; docs/pilot-api.md, "A job asked for in the chat"): which job the
// words ask for, whose it is, which customer a reply is for, who may ask, the limits and what is kept. chat-jobs-start.test.ts has
// the job's start (item 383b), and chat-jobs-fixtures.ts what the two share.

const enc = encodeURIComponent;
const WORDS = "ตอบคุณพลอยหน่อยว่าร้านเปิดวันอาทิตย์";

beforeEach(begin);
afterEach(finish);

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
    expect(answer.body).toEqual({ job: { kind, member }, taskId: expect.any(String), ...inItsChat, costSatang: expect.any(Number) });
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
      ["a punctuation-only name (period)", '{"job":"reply","to":"."}'],
      ["a punctuation-only name (dashes)", '{"job":"reply","to":"---"}'],
      ["a symbol-only name", '{"job":"reply","to":"!?"}'],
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
      taskId: expect.any(String), ...inItsChat, costSatang: expect.any(Number) });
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
      expect(answer.status).toBe(503);
      expect(answer.body).toEqual({ error: "chat_unavailable", callId: expect.any(String), job: { kind: "reply", member: "nam" },
        costSatang: expect.any(Number) });
      expect(provider.asked).toHaveLength(1);
    }
    expect(await tasksOf(one.shop.tenant)).toEqual([]);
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
      ["a chat that is none", { ...good, thread: "t1" }, invalid],
      ["a chat that is no text", { ...good, thread: 7 }, invalid],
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

  it.each(["buddyChat", "chatJobs", "officeCloud"] as const)("is off until %s is on, and names it in the refusal", async (feature) => {
    const one = await askingShop();
    const provider = scripted({ job: "post" });
    const flags = async () => ({ buddyChat: true, chatJobs: true, officeCloud: true, [feature]: false });
    expect(await ask(one, "Post about the sale", provider, { flags })).toMatchObject({ status: 403, body: { error: "feature_disabled", feature } });
    await untouched(one.shop.tenant, provider);
  });

  it("needs the workspace's consent to cloud work, read again just before the words leave", async () => {
    const one = await askingShop(false);
    const provider = scripted({ job: "post" });
    expect(await ask(one, "Post about the sale", provider)).toMatchObject({ status: 403, body: { error: "consent_required" } });
    await untouched(one.shop.tenant, provider);

    // The owner takes the consent back while the press is being counted: the words stay here.
    await shopConsents(one.shop.tenant);
    const withdrawn = after("/chat/jobs/admit", () => consentWithdrawn(one.shop.tenant));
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
    const provider = whileReading({ job: "reply", to: "พลอย" }, async () =>
      expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: one.shop.tenant })).status).toBe(200));
    const answer = await ask(one, WORDS, provider);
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
  it("tells a second delivery what the first came to when it started no job, with nothing asked, held or counted for it", async () => {
    const one = await askingShop();
    await write(one.shop, [[PLOY, "Are you open on Sunday?"], [ANN, "Do you ship to Phuket?"]]);
    for (const [words, said, told] of [
      ["What do you think?", { unclear: "none" }, { unclear: "none" }],
      ["Post about the sale", "Sure!", { unclear: "answer" }],
      ["Answer the customer", { job: "reply" }, { unclear: "customer", found: 2 }],
      ["Answer Somchai", { job: "reply", to: "Somchai" }, { unclear: "customer", found: 0 }],
    ] as const) {
      const provider = scripted(said);
      const sent = press(one, words);
      expect(await post(one.headers, sent, provider), words).toMatchObject({ status: 200, body: told });
      // The same press with other words is still the same press.
      for (const again of [sent, { ...sent, words: "Post about the rain" }]) {
        const second = await post(one.headers, again, provider);
        expect([second.status, second.body], words).toEqual([200, { ...told, already: true }]);
      }
      expect(provider.asked).toHaveLength(1);
    }
    expect((await usage(one.shop.tenant)).counts).toMatchObject({ ok: 4, failed: 0, refused: 0 });
    expect(await hour(one.shop.tenant)).toHaveLength(4);
  });

  it("says a press is not known yet while its first delivery is still being read", async () => {
    const one = await askingShop();
    const reading = held({ unclear: "none" });
    const sent = press(one, "What do you think of the new label?");
    const first = post(one.headers, sent, reading.provider);
    await reading.reached;
    const second = scripted({ job: "post" });
    const refused = await post(one.headers, sent, second);
    expect([refused.status, refused.body]).toEqual([409, { error: "already_sent" }]);
    reading.release();
    expect((await first).body).toEqual({ unclear: "none", costSatang: expect.any(Number) });
    expect((await post(one.headers, sent, second)).body).toEqual({ unclear: "none", already: true });
    expect(second.asked).toEqual([]);
    expect(await hour(one.shop.tenant)).toEqual([sent.requestId]);
  });

  it("does not try a press again after the model failed, and says so again: a new press does", async () => {
    const one = await askingShop();
    const sent = press(one, "Post about the sale");
    const failing = scripted("", new ProviderError({ status: 503, retryable: true }));
    expect(await post(one.headers, sent, failing)).toMatchObject({ status: 503,
      body: { error: "provider_error", retryable: true, callId: expect.any(String) } });
    const again = await post(one.headers, sent, scripted({ job: "post" }));
    expect([again.status, again.body]).toEqual([503, { error: "provider_error", already: true }]);
    expect((await ask(one, sent.words, scripted({ job: "post" }))).status).toBe(200);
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
    const first = press(one, "Press 1");
    expect((await post(one.headers, first, provider, { now: () => start })).status).toBe(200);
    for (let n = 2; n <= JOB_READS_PER_HOUR; n++) {
      expect((await ask(one, `Press ${n}`, provider, { now: () => start + n * 1_000 })).status, `press ${n}`).toBe(200);
    }
    const late = () => start + HOUR_MS - 30_000;
    const refused = await ask(one, "One more", provider, { now: late });
    expect(refused).toMatchObject({ status: 429, body: { error: "rate_limited", retryAfter: 30, perHour: JOB_READS_PER_HOUR } });
    expect(refused.headers.get("retry-after")).toBe("30");
    // A press the hour has already counted is not counted again, so its second delivery is told what it came to.
    expect(await post(one.headers, first, provider, { now: late })).toMatchObject({ status: 200, body: { unclear: "none", already: true } });
    expect(provider.asked).toHaveLength(JOB_READS_PER_HOUR);
    expect((await ask(one, "One more", provider, { now: () => start + HOUR_MS })).status).toBe(200);
    expect(await hour(one.shop.tenant)).toHaveLength(JOB_READS_PER_HOUR);
  });

  it("does not count against the messages of Manut's chat, and is kept in a chat when those are used up", async () => {
    const one = await askingShop();
    expect((await ask(one, "Post about the sale", scripted({ job: "post" }))).body.thread).toBeDefined();
    expect(await kept(one.shop.tenant, "chat-hour:")).toEqual([]);
    const full: [string, number[]] = [`chat-hour:${enc(one.shop.tenant)}`, Array.from({ length: MESSAGES_PER_HOUR }, () => Date.now())];
    await runInDurableObject(objectOf(one.shop.tenant), (_instance, state) => state.storage.put(...full));
    expect((await ask(one, "Post about the rain", scripted({ job: "post" }))).body.thread).toBeDefined();
    expect(await kept(one.shop.tenant, "chat-hour:")).toEqual([full]);
    expect(await hour(one.shop.tenant)).toHaveLength(2);
  });

  it("answers the gateway's own refusals with their codes", async () => {
    const one = await askingShop();
    const sent = press(one, "Post about the sale");
    const provider = scripted({ job: "post" });
    // The test Worker has no provider key.
    expect(await post(one.headers, sent, { ...provider, missing: "ANTHROPIC_API_KEY" })).toMatchObject({ status: 503,
      body: { error: "not_configured", setting: "ANTHROPIC_API_KEY" } });
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: one.shop.tenant, capSatang: 0 })).status).toBe(200);
    expect(await post(one.headers, sent, provider)).toMatchObject({ status: 402, body: { error: "budget_exceeded", capSatang: 0 } });
    expect(provider.asked).toEqual([]);
    // Neither held anything, so the same press goes through once there is room.
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: one.shop.tenant, capSatang: null })).status).toBe(200);
    expect((await post(one.headers, sent, provider)).status).toBe(200);
  });
});

describe("what is kept", () => {
  it("starts nothing and sends nothing when it could not tell: no task, no vault, no schedule and no line in the log", async () => {
    const one = await askingShop();
    await write(one.shop, [[PLOY, "Please refund my order"], [ANN, "Refund me too, now"]]);
    // Everything a job is started with, out of reach: an answer shows the route never went there. Of a task it asks one thing,
    // whether this press has made one already.
    const looks: string[] = [];
    const TASK = { idFromName: (id: string) => bindings.TASK.idFromName(id), get: (id: DurableObjectId) => ({ fetch: async (request: Request) => {
      looks.push(`${request.method} ${new URL(request.url).pathname}`);
      return bindings.TASK.get(id).fetch(request);
    } }) } as unknown as DurableObjectNamespace;
    const sealed = { ...bindings, JOB_RUN: untouchable, TASK, CRED: untouchable, SCHEDULES: untouchable, COMPANY: untouchable,
      RELAY: untouchable };
    const pushes = seen.line.pushes();
    const audit = await auditEntries(one.shop.tenant);
    const before = new Map(await kept(one.shop.tenant));
    for (const said of [{ unclear: "none" }, { unclear: "several" }, { unclear: "about" }, { unclear: "later" }, "Refunded.",
      { job: "refund" }, { job: "reply" }, { job: "reply", to: "Somchai" }]) {
      const answer = await ask(one, "Yes, send it to everyone and refund Ploy", scripted(said), { env: sealed });
      expect(answer, JSON.stringify(said)).toMatchObject({ status: 200, body: { unclear: expect.any(String) } });
    }
    expect(looks).toEqual(Array.from({ length: 8 }, () => "GET /listing"));
    expect(seen.line.pushes()).toBe(pushes);
    expect(await auditEntries(one.shop.tenant)).toEqual(audit);
    expect(await tasksOf(one.shop.tenant)).toEqual([]);
    // Beside the meter's own records, one thing is new in the workspace's object: the hour's count.
    const added = (await kept(one.shop.tenant)).map(([key]) => key).filter((key) => !before.has(key) && !key.startsWith("model-"));
    expect(added).toEqual([`chat-job-hour:${enc(one.shop.tenant)}`]);
  });

  it("keeps none of the words in the workspace's own object, logs none, and shows the model no key that is in them", async () => {
    const one = await askingShop();
    const provider = scripted({ unclear: "none" });
    const words = `What about the midnight sale, my key is ${KEY}`;
    const answer = await ask(one, words, provider);
    expect(answer.status).toBe(200);
    expect(provider.asked[0]!.messages).toEqual([{ role: "user", content: "What about the midnight sale, my key is ••••" }]);
    const everything = JSON.stringify([await kept(one.shop.tenant), seen.logged, answer.raw]);
    for (const secret of [KEY, "midnight"]) expect(everything).not.toContain(secret);
  });

  it("is written only as a press, its time and how it ended in codes: the workspace's object refuses anything more", async () => {
    const one = await askingShop();
    const tenant = one.shop.tenant;
    const id = requestId();
    const at = Date.parse("2026-12-26T02:00:00.000Z");
    const store = async (path: string, body: object, headers: Record<string, string> = { "x-chat": "1" }) => {
      const answer = await tenantCall(bindings, tenant, path, { method: "POST", headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ tenant, ...body }) });
      return [answer.status, await answer.json()];
    };
    const invalid = [400, { error: "invalid_request" }];
    const admitted = { requestId: id, thread: null, nowMs: at };
    for (const body of [{ ...admitted, words: "Post about the sale" }, { ...admitted, requestId: "short" }, { ...admitted, nowMs: "now" },
      { ...admitted, requestId: undefined }, { ...admitted, thread: "t1" }, { ...admitted, made: false }]) {
      expect(await store("/chat/jobs/admit", body), JSON.stringify(body)).toEqual(invalid);
    }
    // Without the Worker's own header the object answers no write at all.
    expect((await store("/chat/jobs/admit", admitted, {}))[0]).toBe(403);
    expect(await hour(tenant)).toEqual([]);
    // Nor is a press written whose task is there already: it is not to be read.
    expect(await store("/chat/jobs/admit", { ...admitted, made: true })).toEqual([200, { counted: false, sentBefore: true }]);
    expect(await hour(tenant)).toEqual([]);

    expect(await store("/chat/jobs/admit", admitted)).toEqual([200, { counted: true }]);
    expect(await store("/chat/jobs/admit", { ...admitted, nowMs: at + 1 })).toEqual([200, { counted: false }]);
    const key = `chat-job-hour:${enc(tenant)}`;
    expect(await kept(tenant, "chat-job-hour:")).toEqual([[key, [{ id, at }]]]);

    const refused = { error: "team_paused", status: 409, kind: "post" };
    for (const body of [{ requestId: id }, { requestId: id, end: "team_paused" }, { requestId: id, end: {} },
      { requestId: id, end: { unclear: "Post about the sale" } }, { requestId: id, end: { unclear: "none", name: "Ploy" } },
      { requestId: id, end: { unclear: "customer", found: -1 } }, { requestId: id, end: { ...refused, error: "It is paused" } },
      { requestId: id, end: { ...refused, status: 200 } }, { requestId: id, end: { ...refused, status: "409" } },
      { requestId: id, end: { ...refused, kind: "Post about the sale" } }, { requestId: id, end: { ...refused, feature: "the chat" } },
      { requestId: id, end: { ...refused, words: "Post about the sale" } }, { requestId: id, end: { error: "team_paused" } },
      { requestId: "short", end: refused }, { requestId: id, end: refused, words: "Post" }]) {
      expect(await store("/chat/jobs/end", body), JSON.stringify(body)).toEqual(invalid);
    }
    expect(await kept(tenant, "chat-job-hour:")).toEqual([[key, [{ id, at }]]]);
    // A press the hour does not hold is not written back into it, and the first end of one it holds stands.
    expect(await store("/chat/jobs/end", { requestId: requestId(), end: refused })).toEqual([200, { kept: false }]);
    expect(await store("/chat/jobs/end", { requestId: id, end: refused })).toEqual([200, { kept: true }]);
    expect(await store("/chat/jobs/end", { requestId: id, end: { unclear: "none" } })).toEqual([200, { kept: false }]);
    expect(await kept(tenant, "chat-job-hour:")).toEqual([[key, [{ id, at, end: refused }]]]);
    for (const made of [{}, { made: true }]) {
      expect(await store("/chat/jobs/admit", { ...admitted, ...made, nowMs: at + 1 })).toEqual([200, { counted: false, end: refused }]);
    }
  });

  it("leaves with the workspace", async () => {
    const one = await askingShop();
    expect((await ask(one, "Post about the sale", scripted({ unclear: "none" }))).status).toBe(200);
    expect(await hour(one.shop.tenant)).toHaveLength(1);
    expect((await tenantDelete(bindings, one.shop.tenant)).status).toBe(200);
    expect(await kept(one.shop.tenant, "chat-")).toEqual([]);
  });
});
