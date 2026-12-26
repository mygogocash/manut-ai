// Buddy's first-week questions on the connected runtime (item 238a; docs/connected-writes.md, 1; the routes are docs/pilot-api.md, "Shop
// templates"): the questions a shop's template gave Buddy to ask its owner, read with the shop's own owner session and asked as question
// cards in Buddy's chat, and the owner's answer, `POST /v1/questions/answer` with exactly `{ questionId, text }`, sent with the session of
// the question's own shop. A fake of the API answers as apps/api does: the answer becomes the owner's own fact through the package's
// `remember`, and a question is answered once. Each is checked for what it sends and to which shop, every refusal and the words it is said
// in, when a card closes and how, a shop the person's place in ended, an answer that got no reply (never sent again), and that no question
// is kept for offline use.
import { MAX_FACTS, MAX_TEXT } from "@manut/shop-memory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError, BridgeEvent } from "../../lib/protocol";
import { createStore, selectAsks, type ClarifyItem } from "../../state/store";
import { parseShopAskId } from "./approvals";
import { ShopCache } from "./cache";
import { HttpHost, POLL_MS } from "./host";
import { HttpRuntime } from "./index";
import { parseQuestionRef, questionRef, questionWords } from "./questions";
import { ApiSession } from "./session";
import {
  fakeApi,
  firstWeek,
  learned,
  memoryCacheStore,
  memoryVault,
  openedFile,
  ORIGIN,
  serveShops,
  SHOP_A,
  SHOP_B,
  shopToken,
  storedSession,
  T0,
  useMicrotaskCrypto,
  type FakeApi,
  type ShopJson,
  type ShopWorkJson,
} from "./testkit";

const NOW = T0 + 600_000;
/** When the API says the person's account was unlinked from Northlight Studio. */
const REMOVED_AT = "2026-11-22T03:00:00.000Z";
const SHOP_C: ShopJson = { id: "pilot:shop-c", name: "Baan Suk", ownerName: "Fon", role: "owner" };
const OWNER_A = shopToken(SHOP_A.id, "owner");
const OWNER_C = shopToken(SHOP_C.id, "owner");
const PATH = "/v1/questions/answer";
const Q1 = questionRef(SHOP_A.id, "q1");
const Q2 = questionRef(SHOP_A.id, "q2");
const Q3 = questionRef(SHOP_A.id, "q3");

/** What a shop's template makes Buddy ask in the first week, none answered. Made anew for each test: the fake API marks a question
 *  answered in place. */
const asked = () => firstWeek("What do you sell, in a few words?", "When are you open?", "Do you ship, and what does it cost?");
const NAME = "What is the shop's name?";

async function opened(list: ShopJson[] = [SHOP_A], work: Record<string, Partial<ShopWorkJson>> = { [SHOP_A.id]: { questions: asked() } }, tweak?: (api: FakeApi) => void) {
  const api = fakeApi();
  const shops = serveShops(api, list, {}, () => NOW, work);
  tweak?.(api);
  const disk = memoryCacheStore();
  const cache = new ShopCache(disk);
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const host = new HttpHost({ session, cache });
  const rt = new HttpRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((ev) => events.push(ev));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, shops, disk, host, rt, req, events };
}
type Req = Awaited<ReturnType<typeof opened>>["req"];

/** Lets what a read or a replay started run to its end. */
const settle = () => vi.advanceTimersByTimeAsync(0);
async function settled() {
  for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(5);
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);
/** The owner's answer to a card: what the app's store sends for a question card (`respondClarify`). */
const answer = (req: Req, id: string, text: unknown) => req("clarify.respond", { bot: "buddy", request_id: id, answer: text });
/** Every request that is not a GET, apart from opening a shop: what the owner's answers sent. */
const sent = (api: FakeApi) => api.calls.filter((c) => c.method !== "GET" && c.path !== "/v1/shops/session").map((c) => [c.method, c.path, c.bearer, c.body]);
/** The question cards the runtime told the app about, and the closings of any card. */
const asking = (events: BridgeEvent[]) => events.flatMap((e) => (e.event === "clarify.request" ? [e] : []));
const closed = (events: BridgeEvent[]) => events.flatMap((e) => (e.event === "prompt.expired" ? [e] : []));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  // the kept read is sealed, and Node's Web Crypto finishes on its thread pool, which the fake clock never waits for
  useMicrotaskCrypto();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a question card's id", () => {
  it("names the shop and the question, and reads back as them, whatever characters the shop's id has", () => {
    expect(questionRef("pilot:shop-a", "q1")).toBe("pilot%3Ashop-a/question:q1");
    for (const shop of ["pilot:shop-a", "pilot:a/b", "a%2Fb", "shop with spaces", "ร้านมะลิ"]) {
      const ref = questionRef(shop, "q1");
      expect(parseQuestionRef(ref), shop).toEqual({ shop, question: "q1" });
      // the shop's part never holds a "/", so the first one in the id ends it
      expect(ref.split("/"), shop).toHaveLength(2);
    }
  });

  it("reads nothing from an id that is not one", () => {
    for (const id of ["", "q1", "/question:q1", "pilot%3Ashop-a/question:", "pilot%3Ashop-a/other:q1", "pilot%3Ashop-a/action-1@1", "%E0%A4%A/question:q1", "question:q1"]) {
      expect(parseQuestionRef(id), id).toBeNull();
    }
  });

  it("is never taken for an ask's id, nor an ask's for it", () => {
    expect(parseShopAskId(Q1)).toBeNull();
    const ask = `${encodeURIComponent(SHOP_A.id)}/action-1@1`;
    expect(parseShopAskId(ask)).not.toBeNull();
    expect(parseQuestionRef(ask)).toBeNull();
  });
});

describe("the words a refusal is said in", () => {
  it("has words for what the API refuses an answer for, and none for any other code", () => {
    expect(questionWords("invalid_text")).toBe(t("memory.refuse.invalid_text", { max: MAX_TEXT }));
    expect(questionWords("already_known")).toBe("The team already knows exactly this.");
    expect(questionWords("full")).toBe(`The team already knows ${MAX_FACTS} facts. Forget one in Customize › Memory and routines first.`);
    expect(questionWords("already_answered")).toBe("Already answered.");
    expect(questionWords("weird")).toBeNull();
    expect(questionWords("")).toBeNull();
  });
});

describe("asking the questions", () => {
  it("reads them with the shop's own owner session and asks each in Buddy's chat when it opens, in the template's order", async () => {
    const { api, req, events } = await opened();
    // the first read replays nothing: the chat opening is what tells the app
    expect(asking(events)).toEqual([]);
    expect(api.to("GET", "/v1/routines").map((c) => c.bearer)).toEqual([OWNER_A]);
    await req("chat.open", { bot: "buddy" });
    await settle();
    // a person in one shop is not told which shop it is
    expect(asking(events)).toEqual([
      { event: "clarify.request", bot: "buddy", request_id: Q1, question: "What do you sell, in a few words?", shop_id: SHOP_A.id },
      { event: "clarify.request", bot: "buddy", request_id: Q2, question: "When are you open?", shop_id: SHOP_A.id },
      { event: "clarify.request", bot: "buddy", request_id: Q3, question: "Do you ship, and what does it cost?", shop_id: SHOP_A.id },
    ]);
  });

  it("asks them again each time the chat opens, for the store to keep the card it holds", async () => {
    const { req, events } = await opened();
    await req("chat.open", { bot: "buddy" });
    await settle();
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events).map((e) => e.request_id)).toEqual([Q1, Q2, Q3, Q1, Q2, Q3]);
  });

  it("replays only the questions still waiting when the chat opening's timer runs", async () => {
    const { req, events } = await opened();
    await req("chat.open", { bot: "buddy" });
    await answer(req, Q1, "We sell candles.");
    expect(asking(events)).toEqual([]);
    await settle();
    expect(asking(events).map((e) => e.request_id)).toEqual([Q2, Q3]);
  });

  it("names the shop in a question when the person is in more than one, and asks from every shop they own, not only the one shown", async () => {
    const { api, req, events } = await opened([SHOP_A, SHOP_C, SHOP_B], { [SHOP_A.id]: { questions: asked() }, [SHOP_C.id]: { questions: firstWeek(NAME) } });
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(t("rt.question.forShop", { shop: "Northlight Studio", question: "When are you open?" })).toBe("For Northlight Studio: When are you open?");
    expect(asking(events).map((e) => [e.request_id, e.question])).toEqual([
      [Q1, "For Northlight Studio: What do you sell, in a few words?"],
      [Q2, "For Northlight Studio: When are you open?"],
      [Q3, "For Northlight Studio: Do you ship, and what does it cost?"],
      [questionRef(SHOP_C.id, "q1"), `For Baan Suk: ${NAME}`],
    ]);
    // each says which workspace it is about, so a page of one team never counts the other's (item 381a)
    expect(asking(events).map((e) => e.shop_id)).toEqual([SHOP_A.id, SHOP_A.id, SHOP_A.id, SHOP_C.id]);
    // two shops' q1 never share an id
    expect(new Set(asking(events).map((e) => e.request_id)).size).toBe(4);
    // a shop the person only helps at has none, and its session is never asked: a helper's session reads none
    expect(api.to("GET", "/v1/routines").map((c) => c.bearer).sort()).toEqual([OWNER_A, OWNER_C].sort());
  });

  it("tells each waiting question again in its shop's name when a second shop joins, and again without it when the person is back to one, once each", async () => {
    const { shops, req, events } = await opened();
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events).map((e) => e.question)).toEqual(["What do you sell, in a few words?", "When are you open?", "Do you ship, and what does it cost?"]);
    // the person joins Baan Suk while the three wait: a card that said nothing of its shop would sit beside cards that do
    shops.list = [SHOP_A, SHOP_C];
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(asking(events).slice(3).map((e) => [e.request_id, e.question])).toEqual([
      [Q1, "For Northlight Studio: What do you sell, in a few words?"],
      [Q2, "For Northlight Studio: When are you open?"],
      [Q3, "For Northlight Studio: Do you ship, and what does it cost?"],
    ]);
    // a read that finds nothing changed tells nothing again
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(asking(events)).toHaveLength(6);
    // Baan Suk goes: the words are what they were, and no card is closed for it
    shops.list = [SHOP_A];
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(asking(events).slice(6).map((e) => [e.request_id, e.question])).toEqual([
      [Q1, "What do you sell, in a few words?"],
      [Q2, "When are you open?"],
      [Q3, "Do you ship, and what does it cost?"],
    ]);
    expect(closed(events)).toEqual([]);
  });

  it("asks nothing it cannot read: an id the API would not take back, or a question with no words", async () => {
    const odd = [
      { id: "Q 1", text: "An id with a space?" },
      { id: "q2", text: "   " },
      { id: "q3", text: "Do you ship?" },
    ];
    const { req, events } = await opened([SHOP_A], { [SHOP_A.id]: { questions: odd } });
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events).map((e) => [e.request_id, e.question])).toEqual([[Q3, "Do you ship?"]]);
  });

  it("asks nothing, and says nothing is wrong, of an API that lists no questions at all", async () => {
    const { req, events } = await opened([SHOP_A], { [SHOP_A.id]: {} }, (api) => {
      api.on("GET", "/v1/routines", { status: 200, json: { tenant: SHOP_A.id, team: { paused: false, since: null, members: ["nam", "pim", "ton"] }, routines: [] } });
    });
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events)).toEqual([]);
  });
});

describe("answering a question", () => {
  it("sends POST /v1/questions/answer with exactly { questionId, text }, the words trimmed, the shop's own owner session, and nothing else", async () => {
    const { api, req, events } = await opened();
    expect(await answer(req, Q1, "  We sell hand-poured jasmine candles.  ")).toEqual({});
    // no approval, no tenant, no shop and no role: it is the owner's own fact, as what the Memory page remembers is
    expect(sent(api)).toEqual([["POST", PATH, OWNER_A, { questionId: "q1", text: "We sell hand-poured jasmine candles." }]]);
    expect(events.some((e) => e.event === "approval.request")).toBe(false);
  });

  it("takes words of exactly 280 characters, the most memory keeps", async () => {
    const { api, req } = await opened();
    const text = "x".repeat(MAX_TEXT);
    expect(await answer(req, Q1, text)).toEqual({});
    expect(sent(api)).toEqual([["POST", PATH, OWNER_A, { questionId: "q1", text }]]);
  });

  it("makes the answer the owner's own fact, confirmed at once, which the Memory page then lists", async () => {
    const { shops, req } = await opened();
    await answer(req, Q1, "We sell hand-poured jasmine candles.");
    const fact = { text: "We sell hand-poured jasmine candles.", status: "confirmed", source: { kind: "owner" } };
    expect(shops.memory[SHOP_A.id].facts).toEqual([expect.objectContaining(fact)]);
    expect((await req("memory.list", {})).facts).toEqual([expect.objectContaining(fact)]);
  });

  it("goes to the shop the card came from, whichever shop the switcher shows", async () => {
    const { api, req } = await opened([SHOP_A, SHOP_C], { [SHOP_A.id]: { questions: asked() }, [SHOP_C.id]: { questions: firstWeek(NAME) } });
    // Northlight Studio is the shop shown: Baan Suk's question goes with Baan Suk's session, though both are "q1"
    await answer(req, questionRef(SHOP_C.id, "q1"), "Baan Suk.");
    await req("shops.switch", { shop: SHOP_C.id });
    await answer(req, Q1, "Candles.");
    expect(sent(api)).toEqual([
      ["POST", PATH, OWNER_C, { questionId: "q1", text: "Baan Suk." }],
      ["POST", PATH, OWNER_A, { questionId: "q1", text: "Candles." }],
    ]);
  });

  it("takes the question off at once and reads the shop again, so nothing asks it again", async () => {
    const { api, req, events } = await opened();
    const reads = api.to("GET", "/v1/routines").length;
    await answer(req, Q1, "Candles.");
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events).map((e) => e.request_id)).toEqual([Q2, Q3]);
    await settled();
    expect(api.to("GET", "/v1/routines").length).toBeGreaterThan(reads);
    // the read that follows, and the next minute's, list it no more and have nothing to close: the app marked its own card answered
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(closed(events)).toEqual([]);
    expect(asking(events).map((e) => e.request_id)).toEqual([Q2, Q3]);
  });

  it("answers a question once: asked a second time it is refused as answered, its card closes, and nothing more is sent", async () => {
    const { api, req, events } = await opened();
    await answer(req, Q1, "Candles.");
    expect(await refusal(answer(req, Q1, "Candles again."))).toEqual({ code: "already_answered", message: "Already answered." });
    expect(sent(api)).toHaveLength(1);
    expect(closed(events)).toEqual([{ event: "prompt.expired", bot: "buddy", request_id: Q1, reason: "resolved" }]);
  });
});

describe("what is refused before anything is sent", () => {
  it.each([
    ["blank", "   "],
    ["empty", ""],
    ["over 280 characters", "x".repeat(MAX_TEXT + 1)],
    ["not text", undefined],
    ["not text but a number", 42],
  ])("refuses words that are %s in words of its own, sends nothing and leaves the card asked", async (_what, text) => {
    const { api, req, events } = await opened();
    expect(await refusal(answer(req, Q1, text))).toEqual({ code: "invalid_text", message: `Say it in 1 to ${MAX_TEXT} characters.` });
    expect(sent(api)).toEqual([]);
    expect(closed(events)).toEqual([]);
  });

  // Item 364: an answer becomes a fact, and memory never keeps a password, a card number or a full ID number (made-up numbers).
  it.each([
    ["a card number", "Pay to 4111 1111 1111 1111", "looks_like_card_number"],
    ["an ID number", "ID 1-2345-67890-12-1", "looks_like_id_number"],
    ["a password", "The PIN is 4821", "looks_like_password"],
  ] as const)("refuses an answer that looks like %s by what it looked like, sends nothing and leaves the card asked", async (_what, text, code) => {
    const { api, req, events } = await opened();
    expect(await refusal(answer(req, Q1, text))).toEqual({ code, message: t(`memory.refuse.${code}`) });
    expect(sent(api)).toEqual([]);
    expect(closed(events)).toEqual([]);
  });

  it("refuses the answers of an interview, which a question card never carries", async () => {
    const { api, req } = await opened();
    expect(await refusal(req("clarify.respond", { bot: "buddy", request_id: Q1, answers: { q1: "Candles." } }))).toMatchObject({ code: "invalid_text" });
    expect(sent(api)).toEqual([]);
  });

  it.each([
    ["no card at all", "action-1@1"],
    ["an ask's id", `${encodeURIComponent(SHOP_A.id)}/action-1@1`],
    ["a shop that is not the person's", questionRef("pilot:shop-z", "q1")],
  ])("refuses an id that is %s as not found, sending nothing", async (_what, id) => {
    const { api, req } = await opened();
    expect(await refusal(answer(req, id, "Candles."))).toEqual({ code: "not_found", message: t("rt.notFound") });
    expect(sent(api)).toEqual([]);
  });

  it("refuses a question of a shop the person only helps at, saying whose it is, with nothing sent", async () => {
    const { api, req } = await opened([SHOP_A, SHOP_B]);
    expect(await refusal(answer(req, questionRef(SHOP_B.id, "q1"), "Yes."))).toEqual({ code: "owner_only", message: t("rt.ownerOnly", { owner: "Noi", shop: "Ran Pa Noi" }) });
    expect(sent(api)).toEqual([]);
  });

  it("closes the card of a question the shop's read does not list, as answered elsewhere, and sends nothing", async () => {
    const { api, req, events } = await opened();
    const gone = questionRef(SHOP_A.id, "q9");
    expect(await refusal(answer(req, gone, "Yes."))).toEqual({ code: "already_answered", message: "Already answered." });
    expect(sent(api)).toEqual([]);
    expect(closed(events)).toEqual([{ event: "prompt.expired", bot: "buddy", request_id: gone, reason: "resolved" }]);
  });
});

describe("what the API refuses", () => {
  it("says a question answered on another device is already answered, closes its card once, and sent the answer once", async () => {
    const { api, shops, req, events } = await opened();
    // the owner answered it from another computer after this app's last read
    shops.work[SHOP_A.id].questions[0].factId = "fact-elsewhere";
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "already_answered", message: "Already answered." });
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(closed(events)).toEqual([{ event: "prompt.expired", bot: "buddy", request_id: Q1, reason: "resolved" }]);
    // the read that follows has nothing more to close
    await settled();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(closed(events)).toHaveLength(1);
    expect(shops.memory[SHOP_A.id]).toBeUndefined();
  });

  it("says memory's refusal in its words when the team knows exactly this, and keeps the card to answer", async () => {
    const { api, shops, req, events } = await opened();
    shops.memory[SHOP_A.id] = learned({ text: "We sell candles." });
    expect(await refusal(answer(req, Q1, "we  sell candles."))).toEqual({ code: "already_known", message: "The team already knows exactly this." });
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(closed(events)).toEqual([]);
    // nothing was kept: the question is still the owner's to answer, and a different answer is taken
    expect(shops.work[SHOP_A.id].questions[0].factId).toBeUndefined();
    expect(await answer(req, Q1, "We sell hand-poured jasmine candles.")).toEqual({});
  });

  it("says when the team holds as many facts as it can, which the owner Forgets one of first, and keeps the card to answer", async () => {
    const { shops, req, events } = await opened();
    shops.memory[SHOP_A.id] = learned(...Array.from({ length: MAX_FACTS }, (_, i) => ({ text: `Fact number ${i} about the shop` })));
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({
      code: "full",
      message: `The team already knows ${MAX_FACTS} facts. Forget one in Customize › Memory and routines first.`,
    });
    expect(closed(events)).toEqual([]);
    expect(shops.work[SHOP_A.id].questions[0].factId).toBeUndefined();
  });

  it("says invalid words in the words memory says them in, when the API refuses what this app let through, and keeps the card", async () => {
    const { req, events } = await opened([SHOP_A], undefined, (api) => api.on("POST", PATH, { status: 400, json: { error: "invalid_text" } }));
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "invalid_text", message: `Say it in 1 to ${MAX_TEXT} characters.` });
    expect(closed(events)).toEqual([]);
  });

  it("says a question the shop has none of is not there, and closes its card as not answered", async () => {
    const { req, events } = await opened([SHOP_A], undefined, (api) => api.on("POST", PATH, { status: 404, json: { error: "not_found" } }));
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "not_found", message: t("rt.notFound") });
    expect(closed(events)).toEqual([{ event: "prompt.expired", bot: "buddy", request_id: Q1, reason: "cancelled" }]);
  });

  it("says whose the shop is when the API tells a session it is a helper's, and keeps the card", async () => {
    const { req, events } = await opened([SHOP_A], undefined, (api) => api.on("POST", PATH, { status: 403, json: { error: "owner_only" } }));
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "owner_only", message: t("rt.ownerOnly", { owner: "Fon", shop: "Northlight Studio" }) });
    expect(closed(events)).toEqual([]);
  });

  it("says any other refusal as a change the API did not make, with its code, and keeps the card", async () => {
    const { req, events } = await opened([SHOP_A], undefined, (api) => api.on("POST", PATH, { status: 422, json: { error: "weird_code" } }));
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "weird_code", message: t("rt.change.refused") });
    expect(closed(events)).toEqual([]);
  });

  it.each([
    ["has no question in it", { status: 200, json: {} }],
    ["names another question", { status: 200, json: { question: { id: "q2" } } }],
    ["is not JSON", { status: 200, text: "ok" }],
  ])("does not take an answer that %s as done: says so, keeps the card, and does not drop the question", async (_what, said) => {
    const { req, events } = await opened([SHOP_A], undefined, (api) => api.on("POST", PATH, said));
    expect(await refusal(answer(req, Q1, "Candles."))).toMatchObject({ code: "unavailable" });
    expect(closed(events)).toEqual([]);
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events).map((e) => e.request_id)).toContain(Q1);
  });
});

describe("an answer that got no reply", () => {
  it("is said so, sent once and never again, and the card stays asked until a read says otherwise", async () => {
    const { api, req, events } = await opened([SHOP_A], undefined, (fake) => fake.on("POST", PATH, "failed"));
    const reads = api.to("GET", "/v1/routines").length;
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "unavailable", message: t("rt.ask.noReply") });
    expect(t("rt.ask.noReply")).toBe("No reply from the API. Checking whether your answer arrived");
    // the read that says whether it arrived was made before the refusal was said
    expect(api.to("GET", "/v1/routines").length).toBeGreaterThan(reads);
    await vi.advanceTimersByTimeAsync(3 * POLL_MS);
    await settled();
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(closed(events)).toEqual([]);
  });

  it("closes the card, as the read says, when the API had taken the answer and only its reply was lost", async () => {
    const { api, shops, req, events } = await opened([SHOP_A], undefined, (fake) =>
      fake.on("POST", PATH, () => {
        // the API recorded the answer, and the reply never came
        shops.work[SHOP_A.id].questions[0].factId = "fact-1";
        return "failed";
      }),
    );
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "unavailable", message: t("rt.ask.noReply") });
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(closed(events)).toEqual([{ event: "prompt.expired", bot: "buddy", request_id: Q1, reason: "resolved" }]);
  });

  it("says the API cannot be reached when it is offline, and sends it once", async () => {
    const { api, req } = await opened([SHOP_A], undefined, (fake) => fake.on("POST", PATH, "offline"));
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "offline", message: t("rt.offline") });
    expect(api.to("POST", PATH)).toHaveLength(1);
  });
});

describe("when a question is no longer asked", () => {
  it("closes the card of a question answered somewhere else at the next read, once, and leaves the others asked", async () => {
    const { shops, events } = await opened();
    shops.work[SHOP_A.id].questions[1].factId = "fact-elsewhere";
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(closed(events)).toEqual([{ event: "prompt.expired", bot: "buddy", request_id: Q2, reason: "resolved" }]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(closed(events)).toHaveLength(1);
  });

  it("asks a question a later read lists that was not listed before, once", async () => {
    const { shops, events } = await opened();
    shops.work[SHOP_A.id].questions.push({ id: "q4", text: "Is there anything else Buddy should know?" });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(asking(events)).toEqual([{ event: "clarify.request", bot: "buddy", request_id: questionRef(SHOP_A.id, "q4"), question: "Is there anything else Buddy should know?", shop_id: SHOP_A.id }]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(asking(events)).toHaveLength(1);
  });

  it("closes a shop's cards as not answered, in the words of the departure, when the person's place in it ended", async () => {
    const { shops, events } = await opened([SHOP_A, SHOP_C], { [SHOP_A.id]: { questions: asked() }, [SHOP_C.id]: { questions: firstWeek(NAME) } });
    // the operator unlinked the person's account from Northlight Studio
    shops.list = [SHOP_C];
    shops.ended[SHOP_A.id] = { error: "unlinked", at: REMOVED_AT };
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    const note = "You no longer have access to Northlight Studio. Your account was unlinked from it on Sunday, November 22";
    expect(closed(events)).toEqual([Q1, Q2, Q3].map((id) => ({ event: "prompt.expired", bot: "buddy", request_id: id, reason: "cancelled", note })));
  });

  it("says the departure when the answer itself finds the person's place ended, closing the shop's cards and sending the answer once", async () => {
    const { api, shops, req, events } = await opened([SHOP_A, SHOP_C], { [SHOP_A.id]: { questions: asked() }, [SHOP_C.id]: { questions: firstWeek(NAME) } });
    shops.ended[SHOP_A.id] = { error: "unlinked", at: REMOVED_AT };
    const note = "You no longer have access to Northlight Studio. Your account was unlinked from it on Sunday, November 22";
    expect(await refusal(answer(req, Q1, "Candles."))).toEqual({ code: "unlinked", message: note });
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(closed(events)).toEqual([Q1, Q2, Q3].map((id) => ({ event: "prompt.expired", bot: "buddy", request_id: id, reason: "cancelled", note })));
    // Baan Suk's question is still asked
    await req("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events).map((e) => e.request_id)).toContain(questionRef(SHOP_C.id, "q1"));
  });
});

describe("offline", () => {
  it("keeps no question with the read kept for offline use", async () => {
    const { disk } = await opened();
    await settled();
    expect(disk.files.size).toBe(1);
    const kept = await openedFile([...disk.files.values()][0]);
    expect(kept).not.toContain("What do you sell");
    expect(JSON.parse(kept).snapshot.shops[0].work).not.toHaveProperty("questions");
  });

  it("shows no question from a kept read and answers none while only it is shown, saying so and sending nothing", async () => {
    const first = await opened();
    await settled();
    const files = Object.fromEntries(first.disk.files);
    first.rt.close();
    // the next run finds the API unreachable, so only the kept read is shown
    const api = fakeApi().on("GET", "/v1/shops", "offline");
    const cache = new ShopCache(memoryCacheStore(files));
    const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
    const host = new HttpHost({ session, cache });
    const rt = new HttpRuntime(host);
    const events: BridgeEvent[] = [];
    rt.onAny((ev) => events.push(ev));
    await rt.connect();
    expect(host.cache).toEqual({ kind: "showing", at: NOW });
    await rt.request("chat.open", { bot: "buddy" });
    await settle();
    expect(asking(events)).toEqual([]);
    const ask = rt.request.bind(rt) as unknown as (op: string, p?: unknown) => Promise<unknown>;
    expect(await refusal(ask("clarify.respond", { bot: "buddy", request_id: Q1, answer: "Candles." }))).toEqual({ code: "offline", message: t("rt.connectToAnswer") });
    expect(api.calls.every((c) => c.method === "GET")).toBe(true);
    rt.close();
  });
});

describe("in the app's own store", () => {
  async function inStore(over?: Parameters<typeof opened>[2]) {
    const s = await opened([SHOP_A], undefined, over);
    const store = createStore(s.rt, { firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
    await store.actions.init();
    await settled();
    const card = (id: string) => store.getState().chats.buddy?.items.find((i): i is ClarifyItem => i.kind === "clarify" && i.request_id === id);
    const open = () => selectAsks(store.getState()).map((a) => [a.bot, a.item.kind, a.item.request_id]);
    return { ...s, store, card, open };
  }

  it("shows each question as a card Buddy asks, in Needs you, in the template's order", async () => {
    const { card, open } = await inStore();
    expect(open()).toEqual([
      ["buddy", "clarify", Q1],
      ["buddy", "clarify", Q2],
      ["buddy", "clarify", Q3],
    ]);
    expect(card(Q1)).toMatchObject({ question: "What do you sell, in a few words?" });
    expect(card(Q1)?.choices).toBeUndefined();
  });

  it("answers through the card, marks it answered only once the API took the answer, and leaves it so when a later read closes the question", async () => {
    const { api, store, card, open } = await inStore();
    await store.actions.respondClarify(Q1, "We sell candles.", "buddy");
    await settled();
    expect(store.getState().lastError).toBeNull();
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(card(Q1)).toMatchObject({ answer: "We sell candles." });
    expect(open()).toEqual([
      ["buddy", "clarify", Q2],
      ["buddy", "clarify", Q3],
    ]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(card(Q1)).toMatchObject({ answer: "We sell candles." });
    expect(card(Q1)?.expired).toBeUndefined();
  });

  it("shows a refusal in its words and leaves the card to answer", async () => {
    const { shops, store, card, open } = await inStore();
    shops.memory[SHOP_A.id] = learned({ text: "We sell candles." });
    await store.actions.respondClarify(Q1, "We sell candles.", "buddy");
    await settled();
    expect(store.getState().lastError).toBe("The team already knows exactly this.");
    expect(card(Q1)?.answer).toBeUndefined();
    expect(open()).toHaveLength(3);
  });

  it("changes the words of the cards still waiting when a second shop makes their shop's name show, and leaves an answered card as it was", async () => {
    const { shops, store, card, open } = await inStore();
    await store.actions.respondClarify(Q1, "We sell candles.", "buddy");
    await settled();
    shops.list = [SHOP_A, SHOP_C];
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(card(Q2)?.question).toBe("For Northlight Studio: When are you open?");
    expect(card(Q3)?.question).toBe("For Northlight Studio: Do you ship, and what does it cost?");
    expect(card(Q1)).toMatchObject({ question: "What do you sell, in a few words?", answer: "We sell candles." });
    // the same cards, not new ones, and the same two still waiting
    expect(store.getState().chats.buddy?.items.filter((i) => i.kind === "clarify")).toHaveLength(3);
    expect(open().map((a) => a[2])).toEqual([Q2, Q3]);
  });

  it("closes a card whose question was answered elsewhere, as answered elsewhere", async () => {
    const { shops, card, open } = await inStore();
    shops.work[SHOP_A.id].questions[0].factId = "fact-elsewhere";
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    expect(card(Q1)).toMatchObject({ expired: "resolved" });
    expect(card(Q1)?.answer).toBeUndefined();
    expect(open().map((a) => a[2])).toEqual([Q2, Q3]);
  });
});
