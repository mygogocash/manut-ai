import { describe, expect, it } from "vitest";
import type { Fact, FactSource, Memory, People, ReplyAction, ShopQuestions, WorkerJobEntry, WorkerJobsPage } from "../src/api";
import {
  heldReplies,
  isCustomerFact,
  notUsedReasonOf,
  withoutCustomerWords,
  withoutDraftWords,
  withoutNotUsedAnswerWords,
  withoutNotUsedWords,
  withoutNoteWords,
} from "../src/ops/console/redact";

// What the operator console never holds: the words of a message, and the name of the customer who sent it. The API sends them along
// with the figures and cannot be asked for less, so each loader drops them as the answer arrives. A page can then never draw what was
// never kept, and these tests hold that on the data itself, before any page draws it (ConsoleNoCustomerWords.test.tsx holds what the
// pages draw).

const AT = "2026-11-23T01:00:00.000Z";
const NOW = Date.parse("2026-11-23T03:00:00Z");

/// Every word below is one a leak would carry: a customer's name, a line of a reply, a line of a note, and a chat id.
const WORDS = ["Khun Ploy", "your parcel ships today", "photo of the broken jar", "line:Ujoy", "Candles are cheaper at the market"];

function reply(overrides: Partial<ReplyAction> = {}): ReplyAction {
  return { taskId: "task_1", actionId: "act_1", messageId: "msg_1", replyText: "Hi Khun Ploy, your parcel ships today.",
    state: "proposed", proposedAt: AT, approvalUrl: "https://web.test/approve/tok", ...overrides };
}

function job(n: number, overrides: Partial<WorkerJobEntry> = {}): WorkerJobEntry {
  return { taskId: `worker-task-${n}`, member: "nam", job: "reply", at: AT, ending: { state: "done" },
    draft: { text: "Hi Khun Ploy, your parcel ships today.", at: AT, about: { messageId: "msg_1" },
      send: { answer: "ask", kind: "reply" } }, costSatang: 2, ...overrides };
}

function fact(id: string, text: string, source: FactSource, overrides: Partial<Fact> = {}): Fact {
  return { id, text, status: "confirmed", createdAt: NOW - 60_000, updatedAt: NOW - 30_000, source, ...overrides };
}

/// Whether any of the words of a leak is anywhere in a value, as the JSON a page could read it from.
const holdsWords = (value: unknown) => WORDS.filter((word) => JSON.stringify(value).includes(word));

/// A reply as a later API could send it: the customer's name and words beside the reply's own, which no route answers today. The
/// console keeps none of it whatever the answer carries.
function leaky(action: ReplyAction): ReplyAction {
  return Object.assign({ ...action }, { displayName: "Khun Ploy", customerName: "Khun Ploy",
    customerMessage: "photo of the broken jar", text: "Candles are cheaper at the market" });
}

describe("a reply as the console keeps it", () => {
  it("is its id, its state, when it was proposed, its expiry when sent, and where the owner's card stands, and nothing else", () => {
    const card = { state: "failed" as const, attempts: 2, lastTriedAt: AT, reason: "provider_429" };
    const expires = "2026-11-24T01:00:00.000Z";
    const given = [
      leaky(reply({ expiresAt: expires, ownerCard: card })),
      reply({ actionId: "act_2", state: "approved", decidedAt: "2026-11-23T02:00:00.000Z" }),
      reply({ actionId: "act_3", state: "confirmed", dispatchedAt: "2026-11-23T02:01:00.000Z" }),
    ];
    const kept = heldReplies(given);
    expect(kept).toEqual([
      { actionId: "act_1", state: "proposed", proposedAt: AT, expiresAt: expires, ownerCard: card },
      { actionId: "act_2", state: "approved", proposedAt: AT },
      { actionId: "act_3", state: "confirmed", proposedAt: AT },
    ]);
    // Each is made from those fields alone, so a field the API adds is not carried along: the words, the customer's name, the
    // message it answers, and the approval link the console no longer offers to copy.
    expect(kept.map((entry) => Object.keys(entry))).toEqual([
      ["actionId", "state", "proposedAt", "expiresAt", "ownerCard"],
      ["actionId", "state", "proposedAt"],
      ["actionId", "state", "proposedAt"],
    ]);
    expect(holdsWords(kept)).toEqual([]);
    expect(JSON.stringify(kept)).not.toContain("approve/tok");
    expect(JSON.stringify(kept)).not.toContain("msg_1");
  });

  it("keeps only a card's own fields, so words put on a card are not kept either", () => {
    const card = Object.assign({ state: "sent" as const, attempts: 1, lastTriedAt: AT, sentAt: AT }, { note: "Khun Ploy" });
    const [kept] = heldReplies([reply({ ownerCard: card })]);
    expect(kept!.ownerCard).toEqual({ state: "sent", attempts: 1, lastTriedAt: AT, sentAt: AT });
    expect(Object.keys(kept!.ownerCard!)).toEqual(["state", "attempts", "lastTriedAt", "sentAt"]);
    expect(holdsWords(kept)).toEqual([]);
  });

  it("changes nothing in what it was given, and gives an empty list for none", () => {
    const given = [leaky(reply())];
    heldReplies(given);
    expect(given[0]!.replyText).toBe("Hi Khun Ploy, your parcel ships today.");
    expect((given[0] as ReplyAction & { customerName: string }).customerName).toBe("Khun Ploy");
    expect(heldReplies([])).toEqual([]);
  });
});

describe("a page of jobs without the words of its drafts", () => {
  it("empties each draft's text, and keeps who had the job, how it ended, what it cost, and what a draft is about and how it would go", () => {
    const given: WorkerJobsPage = { tenant: "t1", next: "worker-task-1", jobs: [
      job(3, { ending: { state: "awaiting_owner" } }),
      job(2, { member: "ton", passedFrom: "nam", job: "daily_summary", draft: { text: "Yesterday: 3 paid orders.", at: AT, about: { date: "2026-11-22" } } }),
      job(1, { ending: { state: "failed", reason: "budget" }, draft: null }),
    ] };
    const kept = withoutDraftWords(given);
    expect(kept.tenant).toBe("t1");
    expect(kept.next).toBe("worker-task-1");
    expect(kept.jobs.map((entry) => entry.draft?.text)).toEqual(["", "", undefined]);
    // Everything but the words is as it was: the member, the handover, the ending, the cost, and the draft's time, subject and send.
    expect(kept.jobs.map(({ draft: _draft, ...rest }) => rest)).toEqual(given.jobs.map(({ draft: _draft, ...rest }) => rest));
    expect(kept.jobs[0]!.draft).toEqual({ text: "", at: AT, about: { messageId: "msg_1" }, send: { answer: "ask", kind: "reply" } });
    expect(kept.jobs[1]!.draft).toEqual({ text: "", at: AT, about: { date: "2026-11-22" } });
    expect(holdsWords(kept)).toEqual([]);
  });

  it("leaves a job with no draft as the very same job, and an empty page as an empty page", () => {
    const none = job(1, { draft: null });
    expect(withoutDraftWords({ tenant: "t1", next: null, jobs: [none] }).jobs[0]).toBe(none);
    expect(withoutDraftWords({ tenant: "t1", next: null, jobs: [] })).toEqual({ tenant: "t1", next: null, jobs: [] });
  });

  it("changes nothing in what it was given", () => {
    const given: WorkerJobsPage = { tenant: "t1", next: null, jobs: [job(1)] };
    withoutDraftWords(given);
    expect(given.jobs[0]!.draft?.text).toBe("Hi Khun Ploy, your parcel ships today.");
  });
});

describe("a shop's memory without what a customer said", () => {
  const given = (): Memory => ({ tenant: "t1", forgottenCount: 2, facts: [
    fact("f1", "Candles are cheaper at the market", { kind: "customer", chat: "line:Ujoy" }, { status: "waiting" }),
    fact("f2", "Khun Ploy says the box came crushed", { kind: "customer", chat: "line:Ujoy" }),
    fact("f3", "Gift wrapping is free in December.", { kind: "owner" }),
    fact("f4", "Jasmine is the best seller", { kind: "orders", days: 90 }),
    fact("f5", "Prices are in the list", { kind: "document", name: "your price list", date: NOW }),
    fact("f6", "Edits favour short replies", { kind: "edits", count: 12 }),
    fact("f7", "The cost sheet is in Sheets", { kind: "connection", name: "Google Sheets", detail: "cost sheet" }),
  ] });

  it("empties the words and the chat of a customer's fact, whether it waits or the owner said it is true, and keeps its id, state and times", () => {
    const kept = withoutCustomerWords(given());
    for (const [index, id] of [[0, "f1"], [1, "f2"]] as const) {
      expect(kept.facts[index]).toEqual({ id, text: "", status: index === 0 ? "waiting" : "confirmed",
        createdAt: NOW - 60_000, updatedAt: NOW - 30_000, source: { kind: "customer", chat: "" } });
    }
    expect(holdsWords(kept)).toEqual([]);
  });

  it("keeps every fact that is the shop's own, the very same fact, and the memory's own figures", () => {
    const before = given();
    const kept = withoutCustomerWords(before);
    expect(kept.facts.slice(2)).toEqual(before.facts.slice(2));
    kept.facts.slice(2).forEach((own, index) => expect(own).toBe(before.facts[index + 2]));
    expect(kept.tenant).toBe("t1");
    expect(kept.forgottenCount).toBe(2);
    expect(kept.facts.map((entry) => entry.id)).toEqual(["f1", "f2", "f3", "f4", "f5", "f6", "f7"]);
  });

  it("changes nothing in what it was given, and gives no facts for none", () => {
    const before = given();
    withoutCustomerWords(before);
    expect(before.facts[0]!.text).toBe("Candles are cheaper at the market");
    expect(before.facts[0]!.source).toEqual({ kind: "customer", chat: "line:Ujoy" });
    expect(withoutCustomerWords({ tenant: "t1", forgottenCount: 0, facts: [] }).facts).toEqual([]);
  });

  it("says which facts are a customer's, by their source and nothing else", () => {
    const [waiting, said, owner, orders, document, edits, connection] = given().facts;
    expect([waiting, said].map((entry) => isCustomerFact(entry!))).toEqual([true, true]);
    expect([owner, orders, document, edits, connection].map((entry) => isCustomerFact(entry!))).toEqual(
      [false, false, false, false, false]);
    // Words that name a customer do not make a fact one: the console goes by where the fact came from.
    expect(isCustomerFact(fact("f8", "Khun Ploy likes jasmine", { kind: "owner" }))).toBe(false);
    // A fact already emptied is still a customer's, so it is drawn as one.
    expect(isCustomerFact(withoutCustomerWords({ tenant: "t1", forgottenCount: 0, facts: [given().facts[0]!] }).facts[0]!)).toBe(true);
  });
});

// Item 378: words kept before item 364 that look like they hold a password or a PIN, a card number or a full ID number (made-up
// numbers here) are the owner's to see. The API marks such a fact, and an answer made of one, `notUsed`; the console drops the words.
describe("a shop's memory and its first-week answers without the words the team keeps but does not use", () => {
  const PRIVATE = /4821|4111|1-2345/;
  const memory = (): Memory => ({ tenant: "t1", forgottenCount: 1, facts: [
    fact("f1", "Ships in 2 days, door PIN 4821", { kind: "owner" }, { notUsed: "looks_like_password" }),
    fact("f2", "Pay to card 4111 1111 1111 1111", { kind: "document", name: "your notes", date: NOW }, { status: "stale", notUsed: "looks_like_card_number" }),
    fact("f3", "Owner's ID 1-2345-67890-12-1", { kind: "customer", chat: "line:Ujoy" }, { status: "waiting", notUsed: "a reason added later" }),
    fact("f4", "Gift wrapping is free in December.", { kind: "owner" }),
  ] });

  it("empties the words of every fact the API marks not used, whatever its state or source, and keeps its id, state, source and reason", () => {
    const kept = withoutNotUsedWords(memory());
    expect(kept.facts.slice(0, 3)).toEqual([
      fact("f1", "", { kind: "owner" }, { notUsed: "looks_like_password" }),
      fact("f2", "", { kind: "document", name: "your notes", date: NOW }, { status: "stale", notUsed: "looks_like_card_number" }),
      fact("f3", "", { kind: "customer", chat: "line:Ujoy" }, { status: "waiting", notUsed: "a reason added later" }),
    ]);
    expect(JSON.stringify(kept)).not.toMatch(PRIVATE);
  });

  it("keeps every fact the team uses, the very same fact, and the memory's figures, changing nothing in what it was given", () => {
    const before = memory();
    const kept = withoutNotUsedWords(before);
    expect(kept.facts[3]).toBe(before.facts[3]);
    expect(kept.forgottenCount).toBe(1);
    expect(before.facts[0]!.text).toBe("Ships in 2 days, door PIN 4821");
    expect(withoutNotUsedWords({ tenant: "t1", forgottenCount: 0, facts: [] }).facts).toEqual([]);
  });

  it("counts a reason it cannot read, but not a missing one or null, as not used, so such words are never kept for want of a reason", () => {
    expect([undefined, null].map(notUsedReasonOf)).toEqual([null, null]);
    expect(["looks_like_id_number", "", 7, {}].map(notUsedReasonOf)).toEqual(["looks_like_id_number", "", "other", "other"]);
    const odd = fact("f9", "Door PIN 4821", { kind: "owner" }, { notUsed: 7 as unknown as string });
    expect(withoutNotUsedWords({ tenant: "t1", forgottenCount: 0, facts: [odd] }).facts[0]!.text).toBe("");
  });

  it("empties the words of an answer the API marks not used, and keeps the question, an answer used, and one forgotten", () => {
    const given = (): ShopQuestions => ({ tenant: "t1", template: "handmade", questions: [
      { id: "q1", text: "What is your price list?", answer: { factId: "f1", text: "Door PIN 4821, prices on the wall", answeredAt: AT, notUsed: "looks_like_password" } },
      { id: "q2", text: "When do you open?", answer: { factId: "f4", text: "From ten every day", answeredAt: AT } },
      { id: "q3", text: "Do you deliver?", answer: { factId: "f5", text: null, answeredAt: AT } },
      { id: "q4", text: "Who are your customers?", answer: null },
    ] });
    const before = given();
    const kept = withoutNotUsedAnswerWords(before);
    expect(kept.questions[0]).toEqual({ id: "q1", text: "What is your price list?", answer: { factId: "f1", text: "", answeredAt: AT, notUsed: "looks_like_password" } });
    expect(kept.questions.slice(1)).toEqual(before.questions.slice(1));
    kept.questions.slice(1).forEach((question, index) => expect(question).toBe(before.questions[index + 1]));
    expect(JSON.stringify(kept)).not.toMatch(PRIVATE);
    expect(before.questions[0]!.answer!.text).toBe("Door PIN 4821, prices on the wall");
  });

  it("empties the words of an answer whose reason it cannot read, one it does not know or one that is not words, as not used", () => {
    const before: ShopQuestions = { tenant: "t1", template: "handmade", questions: [
      { id: "q1", text: "What is your price list?", answer: { factId: "f1", text: "Door PIN 4821, prices on the wall", answeredAt: AT, notUsed: "looks_like_bank_account" } },
      { id: "q2", text: "How do customers pay?", answer: { factId: "f2", text: "Card 4111 1111 1111 1111", answeredAt: AT, notUsed: 7 as unknown as string } },
    ] };
    const kept = withoutNotUsedAnswerWords(before);
    expect(kept.questions.map((question) => question.answer?.text)).toEqual(["", ""]);
    expect(kept.questions.map((question) => question.answer?.notUsed)).toEqual(["looks_like_bank_account", 7]);
    expect(kept.questions.map((question) => question.text)).toEqual(["What is your price list?", "How do customers pay?"]);
    expect(JSON.stringify(kept)).not.toMatch(PRIVATE);
  });
});

describe("a shop's people without the notes helpers passed on", () => {
  const given = (): People => ({
    tenant: "t1",
    owner: { name: "Fon", account: { id: "own_1", linkedAt: AT, devices: 1 } },
    helpers: [],
    invites: [],
    away: null,
    passedOn: [
      { requestId: "req_1", kind: "money", by: "helper-mint", name: "Mint", note: "The customer sent a photo of the broken jar.", at: AT },
      { requestId: "req_2", kind: "public_post", by: "helper-gone", name: "Kai", note: "ขอให้ตรวจสอบหน่อยค่ะ", at: "2026-11-23T02:00:00.000Z" },
    ],
    removed: [{ id: "helper-gone", name: "Kai" }],
  });

  it("empties each note, and keeps the request, its kind, who passed it on and when", () => {
    const kept = withoutNoteWords(given());
    expect(kept.passedOn).toEqual([
      { requestId: "req_1", kind: "money", by: "helper-mint", name: "Mint", note: "", at: AT },
      { requestId: "req_2", kind: "public_post", by: "helper-gone", name: "Kai", note: "", at: "2026-11-23T02:00:00.000Z" },
    ]);
    expect(holdsWords(kept)).toEqual([]);
    expect(JSON.stringify(kept)).not.toContain("ขอให้ตรวจสอบ");
  });

  it("keeps the rest of the people, the very same parts, and changes nothing in what it was given", () => {
    const before = given();
    const kept = withoutNoteWords(before);
    expect(kept.owner).toBe(before.owner);
    expect(kept.helpers).toBe(before.helpers);
    expect(kept.invites).toBe(before.invites);
    expect(kept.removed).toBe(before.removed);
    expect(kept.away).toBeNull();
    expect(before.passedOn[0]!.note).toBe("The customer sent a photo of the broken jar.");
    expect(withoutNoteWords({ ...before, passedOn: [] }).passedOn).toEqual([]);
  });
});
