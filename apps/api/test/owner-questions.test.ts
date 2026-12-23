import { MAX_FACTS, MAX_TEXT } from "@manut/shop-memory";
import { templates } from "@manut/shop-templates";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tenantCall } from "../src/tenant-data";
import { tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  callWith,
  emailSignIn,
  failingWhere,
  joinHelper,
  linkedOwner,
  ownerSession,
  stubLine,
  type Shop,
} from "./people-fixtures";

// What Buddy asks an owner in the first week, from the owner's own session (item 238a, docs/connected-writes.md, 1;
// docs/pilot-api.md, "Routines" and "Shop templates"), through the real Worker and objects in workerd: `GET /v1/routines`
// lists the questions not answered yet, and `POST /v1/questions/answer` with exactly `{ questionId, text }` is the operator's
// own relay (`POST /v1/admin/questions/answer`) made by the owner. The words become the owner's own fact at once, a question
// is answered once only, the shop and the role are the session's alone, a helper's session and a person's own sign-in reach
// none of it, and the log names the linked account and each question and fact by its id, never by its words. The global fetch
// answers 599 to everything, so a route that tried to send anything would show, and none of these does.

const enc = encodeURIComponent;
const ANSWER = "/v1/questions/answer";

type Asked = { id: string; text: string };
type Routines = { tenant: string; team: { paused: boolean }; routines: { id: string }[]; questions?: Asked[] };
type Fact = { id: string; text: string; status: string; source: { kind: string } };
type Answered = { question: { id: string; text: string; answer: { factId: string; text: string; answeredAt: string } };
  fact: Fact; error?: string };

let line: ReturnType<typeof stubLine>;

beforeEach(() => {
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// A template's questions as the read lists them: the template's own words, in its order, each with the id the shop gave it.
function questionsOf(template: string): Asked[] {
  return templates().find((one) => one.id === template)!.questions.map((text, index) => ({ id: `q${index + 1}`, text }));
}

/// A pilot shop as the operator makes one, from a template when one is named. It has no LINE connection, which nothing
/// here needs.
async function shopFrom(template?: string, name = "Northlight Studio"): Promise<Shop> {
  const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops",
    { name, ownerName: "Fon", ...(template === undefined ? {} : { template }) });
  expect(created.status).toBe(200);
  return { tenant: created.body.tenant, connectionId: "", name };
}

const answerAs = (headers: { authorization?: string }, questionId: unknown, text: unknown) =>
  asSession<Answered>(headers, "POST", ANSWER, { questionId, text });

/// The questions the owner's read lists, as the app reads them each minute.
async function listed(headers: { authorization?: string }): Promise<Asked[] | undefined> {
  const read = await asSession<Routines>(headers, "GET", "/v1/routines");
  expect(read.status).toBe(200);
  return read.body.questions;
}

/// What the team knows, as the operator reads it, so a test never leans on the route it is checking.
async function factsOf(tenant: string): Promise<Fact[]> {
  const read = await admin<{ facts: Fact[] }>("GET", `/v1/admin/memory?tenant=${enc(tenant)}`);
  expect(read.status).toBe(200);
  return read.body.facts;
}

/// The console's own read of the shop's questions with their answers.
async function answersOf(tenant: string) {
  const read = await admin<{ questions: { id: string; text: string; answer: { factId: string; text: string | null;
    answeredAt: string } | null }[] }>("GET", `/v1/admin/questions?tenant=${enc(tenant)}`);
  expect(read.status).toBe(200);
  return read.body.questions;
}

/// What the owner's linked account did to a question, newest first: leaves out opening the shop on a device.
async function ownersEntries(tenant: string) {
  return (await auditEntries(tenant)).filter((entry) => entry.actor.kind === "owner" &&
    entry.action !== "owner.session_opened");
}

describe("the first-week questions, from the owner's session", () => {
  it("lists the ones not answered yet, and an answer becomes the owner's own fact, named by the linked account", async () => {
    const shop = await shopFrom("handmade");
    const owner = await linkedOwner(shop);
    const asked = questionsOf("handmade");

    // The read the app makes each minute lists every question in the template's order, beside what it already had.
    const read = await asSession<Routines>(owner.headers, "GET", "/v1/routines");
    expect(read.status).toBe(200);
    expect(Object.keys(read.body).sort()).toEqual(["questions", "routines", "team", "tenant"]);
    expect(read.body.questions).toEqual(asked);
    // The operator's read keeps the answer it always had: the console reads the questions from its own route.
    const operators = await admin<Routines>("GET", `/v1/admin/routines?tenant=${enc(shop.tenant)}`);
    expect(Object.keys(operators.body).sort()).toEqual(["routines", "team", "tenant"]);

    const before = line.outbound().length;
    const words = "Candles are ฿290, soap bars ฿120, and gift sets start at ฿650.";
    const answered = await answerAs(owner.headers, "q1", words);
    expect(answered.status).toBe(200);
    const factId = answered.body.fact.id;
    expect(answered.body).toMatchObject({
      question: { id: "q1", text: asked[0]!.text, answer: { factId, text: words, answeredAt: expect.any(String) } },
      fact: { id: factId, text: words, status: "confirmed", source: { kind: "owner" } },
    });

    // The answered question is asked no more, and the others still are.
    expect(await listed(owner.headers)).toEqual(asked.slice(1));
    // The fact is the owner's own, confirmed at once, as the Memory page reads it from the same session.
    const memory = await asSession<{ facts: Fact[] }>(owner.headers, "GET", "/v1/memory");
    expect(memory.body.facts).toEqual([expect.objectContaining({ id: factId, text: words, status: "confirmed",
      source: { kind: "owner" } })]);
    expect((await answersOf(shop.tenant))[0]).toEqual({ id: "q1", text: asked[0]!.text,
      answer: { factId, text: words, answeredAt: expect.any(String) } });

    // The log names the linked account, each question and fact by its id: never the words, the account's subject or a name.
    const owners = { kind: "owner", id: owner.accountId };
    const entries = (await ownersEntries(shop.tenant)).map((entry) => [entry.action, entry.actor, entry.subject, entry.outcome])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(entries).toEqual([
      ["memory.remembered", owners, { factId }, "ok"],
      ["question.answered", owners, { questionId: "q1", factId }, "ok"],
    ]);
    const log = JSON.stringify(await auditEntries(shop.tenant));
    for (const kept of [words, "soap bars", asked[0]!.text, owner.person.tenant]) expect(log).not.toContain(kept);
    // Nothing was sent anywhere.
    expect(line.outbound().length).toBe(before);
    expect(line.pushes()).toBe(0);
  });

  it("lists nothing for a shop made without a template, and answers a question it never asked not_found", async () => {
    const shop = await shopFrom();
    const owner = await linkedOwner(shop);
    expect(await listed(owner.headers)).toEqual([]);
    expect(await answerAs(owner.headers, "q1", "Candles are ฿290.")).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await factsOf(shop.tenant)).toEqual([]);
  });

  it("is answered once only: a second answer, and one that arrives together with the first, is refused", async () => {
    const shop = await shopFrom("fashion");
    const owner = await linkedOwner(shop);
    const asked = questionsOf("fashion");

    // Two devices answer the same question at the same moment: one is kept and the other is told it was answered.
    const together = await Promise.all([
      answerAs(owner.headers, "q1", "Exchanges within 14 days, unworn and with the tag on."),
      answerAs(owner.headers, "q1", "Exchanges within 30 days, unworn and with the tag on."),
    ]);
    expect(together.map((one) => one.status).sort()).toEqual([200, 409]);
    expect(together.find((one) => one.status === 409)!.body).toEqual({ error: "already_answered" });
    const kept = together.find((one) => one.status === 200)!.body;
    expect(await factsOf(shop.tenant)).toEqual([expect.objectContaining({ id: kept.fact.id, text: kept.fact.text })]);

    // Later, with other words or the same ones, the answer is still the first: changing it is a correction of its fact.
    expect(await answerAs(owner.headers, "q1", "Something else")).toEqual({ status: 409, body: { error: "already_answered" } });
    expect(await answerAs(owner.headers, "q1", kept.fact.text)).toEqual({ status: 409, body: { error: "already_answered" } });
    expect(await factsOf(shop.tenant)).toHaveLength(1);
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action === "question.answered")).toHaveLength(1);

    // The question stays answered, and is never asked again, when the owner has the team forget its fact.
    expect((await admin("POST", "/v1/admin/memory/forget", { tenant: shop.tenant, id: kept.fact.id })).status).toBe(200);
    expect(await listed(owner.headers)).toEqual(asked.slice(1));
    expect(await answerAs(owner.headers, "q1", "Exchanges within 7 days.")).toEqual({ status: 409,
      body: { error: "already_answered" } });
  });

  it("refuses with memory's own codes, and a refused answer leaves the question open", async () => {
    const shop = await shopFrom("handmade");
    const owner = await linkedOwner(shop);
    const asked = questionsOf("handmade");
    const words = "Candles are ฿290.";

    expect(await answerAs(owner.headers, "q9", words)).toEqual({ status: 404, body: { error: "not_found" } });
    for (const text of ["", "   ", "\n\t", "x".repeat(MAX_TEXT + 1), "ก".repeat(MAX_TEXT + 1), 42, null, ["Candles"], { a: 1 }, true]) {
      expect([text, await answerAs(owner.headers, "q1", text)]).toEqual([text,
        { status: 400, body: { error: "invalid_text" } }]);
    }
    // Item 364: an answer that looks like it holds a card number is refused by what it looked like, and the question stays
    // open (the number is made up).
    expect(await answerAs(owner.headers, "q1", "Pay to 4111 1111 1111 1111")).toEqual({ status: 400,
      body: { error: "looks_like_card_number" } });
    // The longest answer there is, counted by characters as memory counts them, is kept.
    expect((await answerAs(owner.headers, "q3", "ก".repeat(MAX_TEXT))).status).toBe(200);
    // A fact the team already knows is not made twice, however it is spaced or cased.
    expect((await answerAs(owner.headers, "q1", words)).status).toBe(200);
    expect(await answerAs(owner.headers, "q2", " candles  are ฿290. ")).toEqual({ status: 409,
      body: { error: "already_known" } });
    expect(await listed(owner.headers)).toEqual([asked[1], asked[3]]);
    expect(await factsOf(shop.tenant)).toHaveLength(2);

    // A shop whose memory is full cannot keep another fact, so its question stays open too.
    const full = await shopFrom("handmade", "Khao Hom");
    const fullOwner = await linkedOwner(full);
    for (let n = 0; n < MAX_FACTS; n++) {
      expect((await admin("POST", "/v1/admin/memory/remember", { tenant: full.tenant, text: `Fact number ${n}` })).status).toBe(200);
    }
    expect(await answerAs(fullOwner.headers, "q1", words)).toEqual({ status: 409, body: { error: "full" } });
    expect(await listed(fullOwner.headers)).toEqual(questionsOf("handmade"));
    expect(await factsOf(full.tenant)).toHaveLength(MAX_FACTS);
    expect((await answersOf(full.tenant)).every((question) => question.answer === null)).toBe(true);
  });

  it("takes exactly { questionId, text }, and the shop and the role from the session alone", async () => {
    const shop = await shopFrom("handmade");
    const other = await shopFrom("handmade", "Khao Hom");
    const owner = await linkedOwner(shop);
    const text = "Candles are ฿290.";
    for (const body of [
      {}, { questionId: "q1" }, { text },
      { questionId: "q1", text, tenant: other.tenant }, { questionId: "q1", text, shop: other.tenant },
      { questionId: "q1", text, role: "owner" }, { questionId: "q1", text, source: { kind: "customer", chat: "chat-1" } },
      { questionId: "q1", text, factId: "f1" }, { questionId: "q1", text, answeredAt: "2026-12-03T00:00:00.000Z" },
      { questionId: 1, text }, { questionId: null, text }, { questionId: "", text }, { questionId: "Q1", text },
      { questionId: "q1 ", text }, { questionId: `q${"1".repeat(40)}`, text },
      [text], text, null, 42,
    ]) {
      expect([body, await asSession(owner.headers, "POST", ANSWER, body)]).toEqual([body,
        { status: 400, body: { error: "invalid_request" } }]);
    }
    const unparsed = await call(ANSWER, { method: "POST", headers: { ...owner.headers, "content-type": "application/json" },
      body: "{not json" });
    expect({ status: unparsed.status, body: await unparsed.json() }).toEqual({ status: 400, body: { error: "invalid_json" } });
    // The route has one method, and no other path leads to an answer or to a worker's question.
    for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
      expect(await asSession(owner.headers, method, ANSWER, method === "GET" ? undefined : { questionId: "q1", text }))
        .toEqual({ status: 404, body: { error: "not_found" } });
    }
    // A shop named in the query is not read as another shop: the answer lands in the session's own.
    const queried = await asSession<Answered>(owner.headers, "POST", `${ANSWER}?tenant=${enc(other.tenant)}`,
      { questionId: "q2", text: "Exchanges within 14 days." });
    expect(queried.status).toBe(200);
    // Nothing else was written to either shop.
    expect((await factsOf(shop.tenant)).map((fact) => fact.text)).toEqual(["Exchanges within 14 days."]);
    expect(await factsOf(other.tenant)).toEqual([]);
    expect((await answersOf(other.tenant)).every((question) => question.answer === null)).toBe(true);
    expect((await answersOf(shop.tenant)).filter((question) => question.answer !== null).map((question) => question.id))
      .toEqual(["q2"]);
  });

  it("keeps each shop's questions to itself, though their ids repeat", async () => {
    const mali = await shopFrom("handmade");
    const khaoHom = await shopFrom("handmade", "Khao Hom");
    const ownerOfMali = await linkedOwner(mali);
    const ownerOfKhaoHom = await linkedOwner(khaoHom);
    const words = "Candles are ฿290.";
    expect((await answerAs(ownerOfMali.headers, "q1", words)).status).toBe(200);
    // Khao Hom's q1 is still asked, and the words Northlight Studio's owner gave are no fact of Khao Hom's.
    expect(await listed(ownerOfKhaoHom.headers)).toEqual(questionsOf("handmade"));
    expect(await factsOf(khaoHom.tenant)).toEqual([]);
    expect((await answerAs(ownerOfKhaoHom.headers, "q1", words)).status).toBe(200);
    expect(await listed(ownerOfMali.headers)).toEqual(questionsOf("handmade").slice(1));
    // Each log names its own owner's account.
    for (const [shop, owner] of [[mali, ownerOfMali], [khaoHom, ownerOfKhaoHom]] as const) {
      const answers = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "question.answered");
      expect(answers.map((entry) => entry.actor)).toEqual([{ kind: "owner", id: owner.accountId }]);
    }
  });
});

describe("who may read and answer the first-week questions", () => {
  it("is the owner's: a helper's session reads none of them and answers none", async () => {
    const shop = await shopFrom("handmade");
    await linkedOwner(shop);
    const helper = await joinHelper(shop);
    expect(await asSession(helper.headers, "GET", "/v1/routines")).toEqual({ status: 403, body: { error: "owner_only" } });
    expect(await answerAs(helper.headers, "q1", "Candles are ฿290.")).toEqual({ status: 403, body: { error: "owner_only" } });
    // The role is checked before the body is read, so a helper learns nothing from what a body is refused for.
    for (const body of [{}, { questionId: "q9", text: "" }, { questionId: "q1", text: "Candles are ฿290.", tenant: shop.tenant }]) {
      expect(await asSession(helper.headers, "POST", ANSWER, body)).toEqual({ status: 403, body: { error: "owner_only" } });
    }
    expect(await factsOf(shop.tenant)).toEqual([]);
    expect((await answersOf(shop.tenant)).every((question) => question.answer === null)).toBe(true);
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action === "question.answered")).toEqual([]);
  });

  it("takes the shop's own session as the owner's, named owner-session, and a person's own sign-in as no shop", async () => {
    const shop = await shopFrom("handmade");
    const own = await tenantSession(shop.tenant);
    expect(await listed(own)).toEqual(questionsOf("handmade"));
    expect((await answerAs(own, "q2", "Exchanges within 14 days.")).status).toBe(200);
    expect((await auditEntries(shop.tenant)).find((entry) => entry.action === "question.answered")?.actor).toEqual({
      kind: "owner", id: "owner-session" });

    // A person's own sign-in is the owner of their own tenant only, which is no shop: it has no questions to ask, so the
    // read and the answer are not_found, as the owner's people, Google and the routines answer it, and nothing is kept.
    const person = await emailSignIn(`question-stranger-${crypto.randomUUID()}@example.org`);
    expect(await asSession(person.headers, "GET", "/v1/routines")).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await answerAs(person.headers, "q1", "Kept for a stranger")).toEqual({ status: 404, body: { error: "not_found" } });
    const kept = await tenantCall(bindings, person.tenant, `/memory?tenant=${enc(person.tenant)}`);
    expect(await kept.json()).toMatchObject({ facts: [] });
    // Its body is still checked first, so a body that names a shop is refused before anything is read.
    expect(await asSession(person.headers, "POST", ANSWER, { questionId: "q1", text: "x", tenant: shop.tenant })).toEqual({
      status: 400, body: { error: "invalid_request" } });
    // The stranger's answer reached no shop.
    expect((await factsOf(shop.tenant)).map((fact) => fact.text)).toEqual(["Exchanges within 14 days."]);
  });

  it("is answered 401 with its reason on the read and the answer: none, unknown, signed out, unlinked or removed", async () => {
    const shop = await shopFrom("handmade");
    const other = await shopFrom("handmade", "Khao Hom");
    const owner = await linkedOwner(shop);
    const helper = await joinHelper(shop);
    const signedOut = await ownerSession(owner.person, shop);
    expect((await asSession(signedOut, "POST", "/v1/shops/session/end", {})).status).toBe(200);
    // The same token naming another shop proves nothing: the shop a token names must hold its hash.
    const [prefix, named, secret] = owner.headers.authorization.slice("Bearer ".length).split(".");
    const moved = { authorization: `Bearer ${prefix}.${btoa(other.tenant).replace(/\+/g, "-").replace(/\//g, "_")
      .replace(/=+$/, "")}.${secret}` };
    const routes = [["GET", "/v1/routines"], ["POST", ANSWER, { questionId: "q1", text: "Candles are ฿290." }]] as const;
    for (const headers of [{}, { authorization: "Bearer test-key" }, signedOut, moved,
      { authorization: `Bearer ${prefix}.${named}.${"0".repeat(64)}` }]) {
      for (const [method, path, body] of routes) {
        expect(await asSession(headers, method, path, body)).toEqual({ status: 401, body: { error: "unauthorized" } });
      }
    }
    // Unlinking the account and removing the helper end their sessions, and each says why.
    expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
    expect((await admin("POST", "/v1/admin/people/remove", { tenant: shop.tenant, helperId: helper.id })).status).toBe(200);
    for (const [method, path, body] of routes) {
      expect(await asSession(owner.headers, method, path, body)).toMatchObject({ status: 401,
        body: { error: "unlinked", unlinkedAt: expect.any(String) } });
      expect(await asSession(helper.headers, method, path, body)).toMatchObject({ status: 401,
        body: { error: "removed", removedAt: expect.any(String) } });
    }
    // None of them wrote anything, to the shop or to the other.
    for (const tenant of [shop.tenant, other.tenant]) {
      expect(await factsOf(tenant)).toEqual([]);
      expect((await answersOf(tenant)).every((question) => question.answer === null)).toBe(true);
    }
  });

  it("is answered 503, and nothing changes, when the shop's records cannot be reached", async () => {
    const shop = await shopFrom("handmade");
    const owner = await linkedOwner(shop);
    const at = (method: string, path: string) => (request: Request) =>
      request.method === method && new URL(request.url).pathname === path;
    for (const throws of [false, true]) {
      expect(await callWith(failingWhere("TENANT", at("POST", "/routines/answer"), throws), ANSWER,
        { method: "POST", headers: owner.headers, body: { questionId: "q1", text: "Candles are ฿290." } })).toEqual({
        status: 503, body: { error: "questions_unavailable" } });
      expect(await callWith(failingWhere("TENANT", at("GET", "/routines"), throws), "/v1/routines",
        { headers: owner.headers })).toEqual({ status: 503, body: { error: "routines_unavailable" } });
    }
    // Nothing was answered or remembered, so the owner can answer again once the records can be reached.
    expect(await factsOf(shop.tenant)).toEqual([]);
    expect(await listed(owner.headers)).toEqual(questionsOf("handmade"));
    expect((await answerAs(owner.headers, "q1", "Candles are ฿290.")).status).toBe(200);
  });
});
