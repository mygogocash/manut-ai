import { describe, expect, it } from "vitest";
import {
  MAX_FACTS, MAX_TEXT, NOT_USED_REASONS, REFUSALS, compareForm, confirm, correct, emptyState, exportFacts, fingerprint, forget, normalise,
  notUsedReason, pick, propose, remember, textRefusal, usable, type MemoryState, type Fact, type FactSource,
} from "../src/index";

function ok(r: { ok: boolean }): asserts r is { ok: true; state: MemoryState; fact: Fact } {
  if (!r.ok) throw new Error("expected ok");
}
const doc: FactSource = { kind: "document", name: "your price list", date: 1000 };
const cust: FactSource = { kind: "customer", chat: "line:U123" };

describe("remember", () => {
  it("adds a confirmed owner fact, trimmed", () => {
    const r = remember(emptyState(), "  We close on Mondays ", 5);
    ok(r);
    expect(r.fact).toMatchObject({ text: "We close on Mondays", status: "confirmed", createdAt: 5, updatedAt: 5, source: { kind: "owner" } });
    expect(usable(r.state)).toHaveLength(1);
  });
  it("answers already_known for a confirmed duplicate in another form", () => {
    const a = remember(emptyState(), "Closed on Mondays", 1);
    ok(a);
    const b = remember(a.state, "closed on  mondays ", 2);
    expect(b).toMatchObject({ ok: false, reason: "already_known" });
    expect(b.state).toBe(a.state);
  });
  it("confirms a waiting fact instead of adding twice", () => {
    const a = propose(emptyState(), "Ships in 2 days", cust, 1);
    ok(a);
    const b = remember(a.state, "ships in 2 days", 2);
    ok(b);
    expect(b.state.facts).toHaveLength(1);
    expect(b.fact).toMatchObject({ id: a.fact.id, status: "confirmed", updatedAt: 2 });
  });
  it("refuses empty and over-long text", () => {
    expect(remember(emptyState(), "   ", 1)).toMatchObject({ ok: false, reason: "invalid_text" });
    expect(remember(emptyState(), "x".repeat(281), 1)).toMatchObject({ ok: false, reason: "invalid_text" });
    expect(remember(emptyState(), "x".repeat(280), 1).ok).toBe(true);
    expect(remember(emptyState(), 5 as unknown as string, 1)).toMatchObject({ ok: false, reason: "invalid_text" });
  });
  it("counts Thai text by characters", () => {
    expect(remember(emptyState(), "ร้านปิดวันจันทร์", 1).ok).toBe(true);
  });
});

describe("propose", () => {
  it("confirms facts from the owner's own data", () => {
    for (const source of [doc, { kind: "edits", count: 12 }, { kind: "orders", days: 30 }, { kind: "connection", name: "Google Sheets", detail: "cost sheet" }] as FactSource[]) {
      const r = propose(emptyState(), "Candles cost 90", source, 1);
      ok(r);
      expect(r.fact.status).toBe("confirmed");
      expect(r.fact.source).toEqual(source);
    }
  });
  it("makes a customer's fact wait, and usable leaves it out", () => {
    const r = propose(emptyState(), "Shop is cheaper on Shopee", cust, 1);
    ok(r);
    expect(r.fact.status).toBe("waiting");
    expect(usable(r.state)).toEqual([]);
  });
  it("answers already_known for the same text again", () => {
    const a = propose(emptyState(), "A fact", doc, 1);
    ok(a);
    expect(propose(a.state, "a  FACT", doc, 2)).toMatchObject({ ok: false, reason: "already_known" });
    const w = propose(emptyState(), "Customer says", cust, 1);
    ok(w);
    expect(propose(w.state, "customer says", cust, 2)).toMatchObject({ ok: false, reason: "already_known" });
  });
  it("confirms a waiting fact proposed again from the owner's data, but not from a customer", () => {
    const w = propose(emptyState(), "Gift wrap is 20", cust, 1);
    ok(w);
    const c = propose(w.state, "gift wrap is 20", { kind: "orders", days: 14 }, 9);
    ok(c);
    expect(c.fact).toMatchObject({ status: "confirmed", updatedAt: 9 });
    expect(c.state.facts).toHaveLength(1);
  });
  it("answers already_known for a confirmed fact even from the owner's data", () => {
    const a = remember(emptyState(), "x", 1);
    ok(a);
    expect(propose(a.state, "X", doc, 2)).toMatchObject({ ok: false, reason: "already_known" });
  });
  it("refuses bad text and bad sources", () => {
    expect(propose(emptyState(), "", doc, 1)).toMatchObject({ reason: "invalid_text" });
    for (const bad of [null, { kind: "nope" }, { kind: "edits", count: 0 }, { kind: "orders", days: 1.5 }, { kind: "document", name: " ", date: 1 }, { kind: "customer", chat: "" }, { kind: "connection", name: "", detail: "" }]) {
      expect(propose(emptyState(), "ok", bad as unknown as FactSource, 1)).toMatchObject({ ok: false, reason: "invalid_source" });
    }
  });
});

describe("confirm, correct, forget", () => {
  it("confirms a waiting fact and is idempotent", () => {
    const w = propose(emptyState(), "Maybe", cust, 1);
    ok(w);
    const c = confirm(w.state, w.fact.id, 7);
    ok(c);
    expect(c.fact).toMatchObject({ status: "confirmed", updatedAt: 7 });
    const again = confirm(c.state, w.fact.id, 99);
    ok(again);
    expect(again.fact.updatedAt).toBe(7);
  });
  it("corrects: new text, confirmed, correctedAt, same source", () => {
    const w = propose(emptyState(), "Free shipping over 500", cust, 1);
    ok(w);
    const c = correct(w.state, w.fact.id, " Free shipping over 600 ", 4);
    ok(c);
    expect(c.fact).toMatchObject({ text: "Free shipping over 600", status: "confirmed", correctedAt: 4, updatedAt: 4, createdAt: 1, source: cust });
  });
  it("refuses a correction to bad text or to another fact's text", () => {
    const a = remember(emptyState(), "one", 1);
    ok(a);
    const b = remember(a.state, "two", 1);
    ok(b);
    expect(correct(b.state, b.fact.id, "ONE", 2)).toMatchObject({ ok: false, reason: "already_known" });
    expect(correct(b.state, b.fact.id, "", 2)).toMatchObject({ ok: false, reason: "invalid_text" });
    expect(correct(b.state, b.fact.id, "two", 2).ok).toBe(true);
  });
  it("answers not_found for an unknown id", () => {
    const s = emptyState();
    expect(confirm(s, "nope", 1)).toMatchObject({ ok: false, reason: "not_found" });
    expect(correct(s, "nope", "x", 1)).toMatchObject({ ok: false, reason: "not_found" });
    expect(forget(s, "nope")).toMatchObject({ ok: false, reason: "not_found" });
  });
  it("forget removes the text and keeps only a fingerprint", () => {
    const a = remember(emptyState(), "Secret supplier is X", 1);
    ok(a);
    const f = forget(a.state, a.fact.id);
    expect(f.ok).toBe(true);
    expect(f.state.facts).toEqual([]);
    expect(f.state.forgotten).toEqual([fingerprint("secret supplier is x")]);
    expect(JSON.stringify(f.state)).not.toContain("supplier");
  });
  it("a forgotten text is not learned again, in any form", () => {
    const a = propose(emptyState(), "Secret supplier is X", doc, 1);
    ok(a);
    const f = forget(a.state, a.fact.id);
    expect(propose(f.state, " secret  SUPPLIER is x", cust, 2)).toMatchObject({ ok: false, reason: "forgotten" });
    expect(propose(f.state, "secret supplier is x", doc, 2)).toMatchObject({ ok: false, reason: "forgotten" });
  });
  it("remember clears the fingerprint", () => {
    const a = remember(emptyState(), "Back in stock", 1);
    ok(a);
    const f = forget(a.state, a.fact.id);
    const r = remember(f.state, "back in stock", 3);
    ok(r);
    expect(r.state.forgotten).toEqual([]);
    expect(r.fact.id).not.toBe(a.fact.id);
  });
  it("correct to a forgotten text clears the fingerprint too", () => {
    const a = remember(emptyState(), "old", 1);
    ok(a);
    const b = remember(a.state, "gone", 1);
    ok(b);
    const f = forget(b.state, b.fact.id);
    const c = correct(f.state, a.fact.id, "gone", 2);
    ok(c);
    expect(c.state.forgotten).toEqual([]);
  });
  it("does not clear the fingerprint when remember is refused", () => {
    let s = emptyState();
    const a = remember(s, "keep", 1);
    ok(a);
    s = forget(a.state, a.fact.id).state;
    expect(remember(s, "x".repeat(300), 1).state.forgotten).toHaveLength(1);
  });
  it("forgetting does not reuse ids", () => {
    const a = remember(emptyState(), "a", 1);
    ok(a);
    const f = forget(a.state, a.fact.id);
    const b = remember(f.state, "b", 1);
    ok(b);
    expect(b.fact.id).not.toBe(a.fact.id);
  });
  it("does not change the state it was given", () => {
    const a = remember(emptyState(), "a", 1);
    ok(a);
    const snapshot = JSON.stringify(a.state);
    confirm(a.state, a.fact.id, 2);
    correct(a.state, a.fact.id, "b", 2);
    forget(a.state, a.fact.id);
    expect(JSON.stringify(a.state)).toBe(snapshot);
  });
});

// Item 364: memory never keeps a password, a card number or a full ID number (flows/more.md, Memory). The shapes are
// test/private.test.ts's; these are the rules that refuse them. The numbers are made up, and no assertion prints them.
describe("what memory never keeps", () => {
  const CARD = "Our card is 4111 1111 1111 1111";
  const ID = "Owner's ID 1-2345-67890-12-1";
  const PASSWORD = "The Shopee password is Shopee2026!";
  const refusalOf = (r: { ok: boolean; reason?: string }): string => (r.ok ? "kept" : r.reason ?? "");

  it("refuses each kind by what it looked like, changing nothing", () => {
    const given = emptyState();
    for (const [text, reason] of [[CARD, "looks_like_card_number"], [ID, "looks_like_id_number"], [PASSWORD, "looks_like_password"]] as const) {
      const r = remember(given, text, 1);
      expect(refusalOf(r)).toBe(reason);
      expect(r.state).toBe(given);
    }
  });
  it("puts none of the words in its answer", () => {
    const r = remember(emptyState(), CARD, 1);
    expect(refusalOf(r)).toBe("looks_like_card_number");
    expect(JSON.stringify(r)).not.toMatch(/4111|1111/);
  });
  it("refuses what the team learned, so a customer's card never waits for the owner", () => {
    expect(refusalOf(propose(emptyState(), "Pay to 4111-1111-1111-1111", cust, 1))).toBe("looks_like_card_number");
    expect(refusalOf(propose(emptyState(), "รหัสผ่านคือ abc123", doc, 1))).toBe("looks_like_password");
  });
  it("refuses a correction to private words and keeps the fact's own", () => {
    const a = remember(emptyState(), "We take card payments", 1);
    ok(a);
    const c = correct(a.state, a.fact.id, ID, 2);
    expect(refusalOf(c)).toBe("looks_like_id_number");
    expect(c.state).toBe(a.state);
    expect(c.state.facts[0]?.text).toBe("We take card payments");
  });
  it("checks the length first, so only words short enough to keep are read", () => {
    expect(refusalOf(remember(emptyState(), `${CARD} ${"x".repeat(MAX_TEXT)}`, 1))).toBe("invalid_text");
  });
  it("does not lift a Forget when the same private words are said again", () => {
    // Words kept before item 364, then forgotten: saying them again is refused, so the team still does not learn them.
    const f = forget(keptBefore(), "f1");
    expect(f.state.forgotten).toEqual([fingerprint(CARD)]);
    const again = remember(f.state, CARD, 2);
    expect(refusalOf(again)).toBe("looks_like_card_number");
    expect(again.state.forgotten).toEqual([fingerprint(CARD)]);
  });
  it("textRefusal answers what the rules would, for a runtime to ask before sending", () => {
    expect(textRefusal("We close on Mondays")).toBeNull();
    expect(textRefusal("   ")).toBe("invalid_text");
    expect(textRefusal(5)).toBe("invalid_text");
    expect(textRefusal("x".repeat(MAX_TEXT + 1))).toBe("invalid_text");
    expect(textRefusal(CARD)).toBe("looks_like_card_number");
    expect(textRefusal(ID)).toBe("looks_like_id_number");
    expect(textRefusal(PASSWORD)).toBe("looks_like_password");
    for (const text of ["", CARD, ID, PASSWORD]) expect(REFUSALS).toContain(textRefusal(text));
  });

  // A state as storage holds it from before item 364, when any words were kept.
  function keptBefore(): MemoryState {
    const at = { createdAt: 1, updatedAt: 1 };
    return {
      facts: [
        { id: "f1", text: CARD, status: "confirmed", source: { kind: "owner" }, ...at },
        { id: "f2", text: ID, status: "waiting", source: cust, ...at },
        { id: "f3", text: PASSWORD, status: "stale", source: doc, ...at },
        { id: "f4", text: "Ships in 2 days", status: "disputed", disputes: "f5", source: doc, ...at },
        { id: "f5", text: "Ships in 2 days, PIN 4821", status: "disputed", disputes: "f4", source: doc, ...at },
      ],
      forgotten: [],
      nextId: 6,
    };
  }
  it("leaves the words kept before as they are, read and exported, but never used (item 378)", () => {
    const s = keptBefore();
    const before = JSON.stringify(s);
    expect(normalise(s)).toBe(s);
    // f1 is confirmed, and the only fact a state would use: its words hold a card number, so the team does not.
    expect(usable(s)).toEqual([]);
    expect(exportFacts(s).facts.map((f) => f.id)).toEqual(["f1", "f2", "f3", "f4", "f5"]);
    // Nothing is deleted or changed by reading what is used.
    expect(JSON.stringify(s)).toBe(before);
  });
  it("does not newly confirm kept words that look private: It's true, Still true and a pick refuse", () => {
    const s = keptBefore();
    for (const [r, reason] of [[confirm(s, "f2", 2), "looks_like_id_number"], [confirm(s, "f3", 2), "looks_like_password"], [pick(s, "f5", 2), "looks_like_password"]] as const) {
      expect(refusalOf(r)).toBe(reason);
      expect(r.state).toBe(s);
    }
    // The other side of the disagreement can still be picked, and a confirmed fact is still confirmed.
    expect(pick(s, "f4", 2).ok).toBe(true);
    expect(confirm(s, "f1", 2).ok).toBe(true);
  });
  it("does not confirm kept words that look private when the same words, spaced apart, are said again", () => {
    // Kept before item 364 and still waiting: a customer's card, and a stale one from a document.
    const at = { createdAt: 1, updatedAt: 1 };
    const s: MemoryState = {
      facts: [
        { id: "f1", text: "Pay to card 4111 1111 1111 1111", status: "waiting", source: cust, ...at },
        { id: "f2", text: "Card 5555 5555 5555 4444", status: "stale", source: doc, ...at },
      ],
      forgotten: [],
      nextId: 3,
    };
    // Four spaces part the groups too far to be read as one number, so the words given pass, and they compare equal to the
    // kept ones: what would be confirmed is the kept card number.
    const spaced = "Pay to card 4111    1111 1111 1111";
    expect(textRefusal(spaced)).toBeNull();
    for (const r of [remember(s, spaced, 2), remember(s, "card 5555    5555 5555 4444", 2), propose(s, spaced, doc, 2)]) {
      expect(refusalOf(r)).toBe("looks_like_card_number");
      expect(r.state).toBe(s);
    }
    // A customer saying it again confirms nothing, as before.
    expect(refusalOf(propose(s, spaced, cust, 2))).toBe("already_known");
  });
  it("lets the owner correct or forget kept words that look private", () => {
    const s = keptBefore();
    const c = correct(s, "f2", "The owner's ID is on file at the bank", 2);
    ok(c);
    expect(c.fact).toMatchObject({ status: "confirmed", correctedAt: 2 });
    for (const id of ["f1", "f2", "f3", "f5"]) expect(forget(s, id).ok).toBe(true);
  });
});

// Item 378 (the owner, 15 Dec 2026): a fact kept before item 364 whose words look like they hold a password or a PIN, a card
// number or a full ID number is kept and shown, never deleted by itself, and never used. The numbers are made up.
describe("what the team does not use", () => {
  const CARD = "Our card is 4111 1111 1111 1111";
  const ID = "Owner's ID 1-2345-67890-12-1";
  const PASSWORD = "The Shopee password is Shopee2026!";
  const at = { createdAt: 1, updatedAt: 1 };
  const fact = (id: string, text: string, status: Fact["status"] = "confirmed"): Fact => ({ id, text, status, source: { kind: "owner" }, ...at });
  const state = (...facts: Fact[]): MemoryState => ({ facts, forgotten: [], nextId: facts.length + 1 });

  it("names what each fact's words look like they hold, and nothing for ordinary words", () => {
    expect(notUsedReason(fact("f1", CARD))).toBe("looks_like_card_number");
    expect(notUsedReason(fact("f1", ID))).toBe("looks_like_id_number");
    expect(notUsedReason(fact("f1", PASSWORD))).toBe("looks_like_password");
    expect(notUsedReason(fact("f1", "รหัสผ่านคือ abc123"))).toBe("looks_like_password");
    expect(notUsedReason(fact("f1", "We close on Mondays"))).toBeNull();
    // A rule about passwords holds none, and neither does an order number after the word saying it is one.
    expect(notUsedReason(fact("f1", "Never ask a customer for their password"))).toBeNull();
    expect(notUsedReason(fact("f1", "Order 4111111111111111 was sent"))).toBeNull();
    for (const text of [CARD, ID, PASSWORD]) expect(NOT_USED_REASONS).toContain(notUsedReason(fact("f1", text)));
  });
  it("answers the kind only, never the words or a part of them", () => {
    expect(JSON.stringify([CARD, ID, PASSWORD].map((text) => notUsedReason(fact("f1", text))))).not.toMatch(/4111|1111|2345|67890|Shopee/);
  });
  it("leaves a confirmed fact that looks private out of what the team uses, of each kind, and keeps every other", () => {
    const s = state(fact("f1", "We close on Mondays"), fact("f2", CARD), fact("f3", ID), fact("f4", PASSWORD), fact("f5", "Rush work costs 25% more"));
    expect(usable(s).map((f) => f.id)).toEqual(["f1", "f5"]);
  });
  it("leaves it out whatever its state, and holds every state but confirmed back as before", () => {
    for (const status of ["waiting", "stale", "overruled"] as const) expect(usable(state(fact("f1", CARD, status)))).toEqual([]);
    expect(usable(state(fact("f1", "Ships in 2 days", "waiting")))).toEqual([]);
  });
  it("deletes nothing: the state is the same object with the same facts, and the export holds every one as it was", () => {
    const s = state(fact("f1", CARD), fact("f2", "We close on Mondays"));
    const before = JSON.stringify(s);
    expect(usable(s).map((f) => f.id)).toEqual(["f2"]);
    expect(normalise(s)).toBe(s);
    expect(JSON.stringify(s)).toBe(before);
    expect(exportFacts(s)).toEqual({ facts: s.facts, forgottenCount: 0 });
    // The export carries no word of the facts' use: it is what is kept.
    expect(Object.keys(exportFacts(s).facts[0] ?? {})).not.toContain("notUsed");
  });
  it("stays kept through other changes: a new fact and a confirm leave it as it is and unused", () => {
    let s = state(fact("f1", CARD), fact("f2", "Ships in 2 days", "waiting"));
    const added = remember(s, "We close on Mondays", 2);
    ok(added);
    const confirmed = confirm(added.state, "f2", 3);
    ok(confirmed);
    s = confirmed.state;
    expect(s.facts.find((f) => f.id === "f1")).toEqual(fact("f1", CARD));
    expect(usable(s).map((f) => f.id)).toEqual(["f2", "f3"]);
    // "It's true" on the kept card answers the fact unchanged, and does not make it one the team uses.
    const again = confirm(s, "f1", 4);
    ok(again);
    expect(again.state).toBe(s);
    expect(usable(again.state).map((f) => f.id)).toEqual(["f2", "f3"]);
  });
  it("is used again only once the owner corrects it to words that hold nothing private", () => {
    const s = state(fact("f1", CARD));
    // A correction to other private words is refused, and the fact stays as it was, unused.
    const refused = correct(s, "f1", "Our card is 5555 5555 5555 4444 now", 2);
    expect(refused).toMatchObject({ ok: false, reason: "looks_like_card_number" });
    expect(refused.state).toBe(s);
    const c = correct(s, "f1", "We take card payments in the shop", 2);
    ok(c);
    expect(notUsedReason(c.fact)).toBeNull();
    expect(usable(c.state).map((f) => f.text)).toEqual(["We take card payments in the shop"]);
  });
  it("is forgotten cleanly: its words go, only their fingerprint stays, and the team cannot learn them again", () => {
    const s = state(fact("f1", PASSWORD), fact("f2", "We close on Mondays"));
    const f = forget(s, "f1");
    expect(f.ok).toBe(true);
    expect(f.state.facts.map((x) => x.id)).toEqual(["f2"]);
    expect(f.state.forgotten).toEqual([fingerprint(PASSWORD)]);
    expect(JSON.stringify(f.state)).not.toContain("Shopee");
    expect(propose(f.state, PASSWORD, doc, 2)).toMatchObject({ ok: false, reason: "looks_like_password" });
    expect(usable(f.state).map((x) => x.id)).toEqual(["f2"]);
  });
  it("reads the words up to the length every write keeps, and a kept text past it as it always was", () => {
    // `MAX_TEXT` characters with a card number in them are read; one more is not scanned, as no write since this package began
    // could keep it.
    const padded = (n: number) => `${CARD} ${"x".repeat(n - CARD.length - 1)}`;
    expect([...padded(MAX_TEXT)]).toHaveLength(MAX_TEXT);
    expect(notUsedReason(fact("f1", padded(MAX_TEXT)))).toBe("looks_like_card_number");
    expect(notUsedReason(fact("f1", padded(MAX_TEXT + 1)))).toBeNull();
    expect(usable(state(fact("f1", padded(MAX_TEXT)))).map((f) => f.id)).toEqual([]);
  });
  it("never throws on words storage holds in a shape no write makes", () => {
    expect(notUsedReason({ text: 5 as unknown as string })).toBeNull();
    expect(notUsedReason({ text: "" })).toBeNull();
  });
});

// Item 364b: a password of several plain words without quotes is read by the same rule as any other, so every write refuses it
// and a fact that already holds one, kept while the rule did not read it, is not used, with nothing else changed.
describe("a password of several words (item 364b)", () => {
  const PHRASE = "Wifi password: correct horse battery staple";
  const ASK = "Wifi password: ask the staff";
  const refusalOf = (r: { ok: boolean; reason?: string }): string => (r.ok ? "kept" : r.reason ?? "");
  const at = { createdAt: 1, updatedAt: 1 };
  const fact = (id: string, text: string, status: Fact["status"] = "confirmed"): Fact => ({ id, text, status, source: { kind: "owner" }, ...at });
  const state = (...facts: Fact[]): MemoryState => ({ facts, forgotten: [], nextId: facts.length + 1 });

  it("is refused on every way in, as a password, changing nothing, while a sentence about one is kept", () => {
    const given = emptyState();
    expect(textRefusal(PHRASE)).toBe("looks_like_password");
    expect(textRefusal("The wifi password is correct-horse-battery-staple")).toBe("looks_like_password");
    expect(textRefusal("รหัสไวไฟคือ correct horse battery staple ค่ะ")).toBe("looks_like_password");
    const remembered = remember(given, PHRASE, 1);
    expect(refusalOf(remembered)).toBe("looks_like_password");
    expect(remembered.state).toBe(given);
    expect(refusalOf(propose(given, PHRASE, cust, 1))).toBe("looks_like_password");
    expect(refusalOf(propose(given, PHRASE, doc, 1))).toBe("looks_like_password");
    const a = remember(given, ASK, 1);
    ok(a);
    const corrected = correct(a.state, a.fact.id, PHRASE, 2);
    expect(refusalOf(corrected)).toBe("looks_like_password");
    expect(corrected.state).toBe(a.state);
    expect(textRefusal(ASK)).toBeNull();
    expect(usable(a.state).map((f) => f.text)).toEqual([ASK]);
  });
  it("puts none of the words in its answer", () => {
    expect(JSON.stringify(remember(emptyState(), PHRASE, 1))).not.toMatch(/horse|battery|staple/);
    expect(JSON.stringify(notUsedReason(fact("f1", PHRASE)))).not.toMatch(/horse|battery|staple/);
  });
  it("is not used once kept, whatever its state, and deletes nothing, while a sentence about one is used", () => {
    const s = state(fact("f1", PHRASE), fact("f2", ASK), fact("f3", "The wifi password is correct-horse-battery-staple"));
    const before = JSON.stringify(s);
    expect(notUsedReason(s.facts[0]!)).toBe("looks_like_password");
    expect(notUsedReason(s.facts[1]!)).toBeNull();
    expect(notUsedReason(s.facts[2]!)).toBe("looks_like_password");
    expect(usable(s).map((f) => f.id)).toEqual(["f2"]);
    for (const status of ["waiting", "stale", "overruled"] as const) expect(usable(state(fact("f1", PHRASE, status)))).toEqual([]);
    expect(JSON.stringify(s)).toBe(before);
    expect(exportFacts(s).facts.map((f) => f.id)).toEqual(["f1", "f2", "f3"]);
    // "It's true" on a waiting one is refused as for any kept words that look private, and Forget still removes it.
    expect(refusalOf(confirm(state(fact("f1", PHRASE, "waiting")), "f1", 2))).toBe("looks_like_password");
    expect(forget(s, "f1")).toMatchObject({ ok: true });
  });
  it("is read up to the length every write keeps, and not past it", () => {
    // The words end the text, so the longest text a write keeps still ends in the passphrase; one character more is refused for
    // its length before anything is read, and a kept text that long is not read, as it never was.
    const padded = (n: number) => `${"Closed on Mondays. ".repeat(20).slice(0, n - PHRASE.length - 1)} ${PHRASE}`;
    expect([...padded(MAX_TEXT)]).toHaveLength(MAX_TEXT);
    expect([...padded(MAX_TEXT + 1)]).toHaveLength(MAX_TEXT + 1);
    expect(textRefusal(padded(MAX_TEXT))).toBe("looks_like_password");
    expect(textRefusal(padded(MAX_TEXT + 1))).toBe("invalid_text");
    expect(notUsedReason(fact("f1", padded(MAX_TEXT)))).toBe("looks_like_password");
    expect(notUsedReason(fact("f1", padded(MAX_TEXT + 1)))).toBeNull();
  });
});

describe("Thai and text comparison", () => {
  it("compares Thai text after NFC and spaces", () => {
    expect(compareForm("  ร้านปิด   วันจันทร์ ")).toBe("ร้านปิด วันจันทร์");
    // Same letters typed with a different Unicode order of composition.
    expect(compareForm("กํา")).toBe(compareForm("กํา"));
    expect(compareForm("é")).toBe(compareForm("é"));
  });
  it("treats Thai duplicates and forgetting like any text", () => {
    const a = remember(emptyState(), "ส่งฟรีเมื่อซื้อครบ 500", 1);
    ok(a);
    expect(remember(a.state, " ส่งฟรีเมื่อซื้อครบ   500", 2)).toMatchObject({ reason: "already_known" });
    const f = forget(a.state, a.fact.id);
    expect(propose(f.state, "ส่งฟรีเมื่อซื้อครบ 500", cust, 3)).toMatchObject({ reason: "forgotten" });
  });
  it("fingerprint is FNV-1a 64 as 16 hex digits", () => {
    expect(fingerprint("")).toBe("cbf29ce484222325");
    expect(fingerprint("a")).toBe("af63dc4c8601ec8c");
    expect(fingerprint("A  ")).toBe(fingerprint("a"));
  });
});

describe("limits and export", () => {
  function full(): MemoryState {
    let s = emptyState();
    for (let i = 0; i < MAX_FACTS; i++) {
      const r = remember(s, `fact ${i}`, 1);
      ok(r);
      s = r.state;
    }
    return s;
  }
  it("allows 200 facts and answers full for one more", () => {
    const s = full();
    expect(s.facts).toHaveLength(200);
    expect(remember(s, "one more", 1)).toMatchObject({ ok: false, reason: "full" });
    expect(propose(s, "one more", cust, 1)).toMatchObject({ ok: false, reason: "full" });
  });
  it("full still lets an existing waiting fact be confirmed, and Forget makes room", () => {
    const f = forget(full(), "f1");
    expect(remember(f.state, "one more", 1).ok).toBe(true);
  });
  it("exportFacts gives every fact and only the number of fingerprints", () => {
    const a = remember(emptyState(), "kept", 1);
    ok(a);
    const w = propose(a.state, "waiting one", cust, 2);
    ok(w);
    const b = remember(w.state, "gone", 3);
    ok(b);
    const f = forget(b.state, b.fact.id);
    const e = exportFacts(f.state);
    expect(e.facts.map((x) => x.text)).toEqual(["kept", "waiting one"]);
    expect(e.forgottenCount).toBe(1);
    expect(JSON.stringify(e)).not.toContain(fingerprint("gone"));
  });
});
