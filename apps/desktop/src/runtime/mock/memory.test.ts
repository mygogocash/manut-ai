// What the team knows, on the in-process runtime (Practice). The rules are `@manut/shop-memory`'s and these tests only
// check that the runtime keeps to them through the operations the Customize page calls: each action, each refusal, the
// customer's fact that waits, and Forget, which must leave no word of the fact behind. The runtime counts seconds, as
// everywhere in the protocol, while the package counts milliseconds, so the times are checked at that seam too.
import { beforeEach, describe, expect, it } from "vitest";
import type { Fact, MemoryState } from "@manut/shop-memory";
import type { BridgeError } from "../../lib/protocol";
import type { MemoryFact } from "../memory";
import { RemovalIntent } from "../removalIntent";
import { MockHost, MockRuntime } from "./index";
import { MEMORY_SEED } from "./seed";
import { HELPED_SHOP, OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;

async function open(now: () => number = () => T0) {
  const host = new MockHost({ now });
  const rt = new MockRuntime(host);
  await rt.connect();
  const facts = async () => (await rt.request("memory.list", {})).facts;
  return { rt, host, facts };
}

async function forget(rt: MockRuntime, params: { shop: string; fact: string }) {
  const text = (await rt.request("memory.list", {})).facts.find(f => f.id === params.fact)?.text ?? "";
  const approval = await rt.request("memory.removal", { ...params, text });
  await rt.request("memory.removalDecision", { shop: params.shop, approval, approve: true });
  return rt.request("memory.forget", { ...params, approval: approval.id });
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);

describe("the staged memory", () => {
  it("lists what the team knows in the canvas's words, each with where it came from", async () => {
    const { facts } = await open();
    const all = await facts();
    expect(all.map((f) => [f.text, f.status])).toEqual([
      ["Rush work costs 25% more", "confirmed"],
      ["Reply warmly and end with ค่ะ", "confirmed"],
      ["Brand identity is the most asked for project", "confirmed"],
      ["A logo project takes about 12 hours", "confirmed"],
      ["Closed on Mondays", "waiting"],
      // The StatesSafety board's doubts (item 237w): a fact whose source changed, and two that disagree.
      ["A website takes about 3 weeks", "stale"],
      ["Open until 6 pm on weekdays", "disputed"],
      ["Open until 8 pm on weekdays", "disputed"],
    ]);
    const bySource = Object.fromEntries(all.map((f) => [f.text, f.source]));
    expect(bySource["Rush work costs 25% more"]).toMatchObject({ kind: "document", name: "rate card" });
    expect(bySource["Reply warmly and end with ค่ะ"]).toEqual({ kind: "edits", count: 12 });
    expect(bySource["Brand identity is the most asked for project"]).toEqual({ kind: "orders", days: 90 });
    expect(bySource["A logo project takes about 12 hours"]).toEqual({ kind: "connection", name: "Google Sheets", detail: "time sheet" });
    expect(bySource["Closed on Mondays"]).toMatchObject({ kind: "customer" });
  });

  it("counts its times in seconds, whole and in the past, and the document's date is 3 November", async () => {
    const { facts } = await open();
    for (const f of await facts()) {
      expect(Number.isInteger(f.at), f.id).toBe(true);
      expect(f.at, f.id).toBeLessThanOrEqual(T0);
      expect(f.at, f.id).toBeGreaterThan(T0 - 365 * 86_400);
      expect(f.correctedAt, f.id).toBeNull();
    }
    const doc = (await facts())[0].source;
    if (doc.kind !== "document") throw new Error("the first fact comes from a document");
    // Noon UTC on 3 November 2026, in seconds: a day that reads the same in every time zone from -12 to +11.
    expect(doc.date).toBe(Date.UTC(2026, 10, 3, 12) / 1000);
  });

  it("stages the customer's fact as waiting, so it is not one of the confirmed facts", async () => {
    const { facts } = await open();
    const waiting = (await facts()).filter((f) => f.status === "waiting");
    expect(waiting.map((f) => f.text)).toEqual(["Closed on Mondays"]);
    expect(MEMORY_SEED.filter((s) => s.source.kind === "customer")).toHaveLength(1);
  });

  it("gives every fact its own id and hands out copies, so a caller cannot change what the runtime keeps", async () => {
    const { rt, facts } = await open();
    const first = await facts();
    expect(new Set(first.map((f) => f.id)).size).toBe(first.length);
    first[0].text = "changed by the caller";
    first.pop();
    expect((await facts())[0].text).toBe("Rush work costs 25% more");
    expect(await facts()).toHaveLength(MEMORY_SEED.length);
    const { fact } = await rt.request("memory.remember", { shop: OWN_SHOP, text: "We ship on weekdays" });
    fact.text = "changed too";
    expect((await facts()).find((f) => f.id === fact.id)?.text).toBe("We ship on weekdays");
  });
});

describe("Remember: the owner's own fact", () => {
  it("adds it confirmed at once, from the owner, with the time it was said", async () => {
    const { rt, facts } = await open();
    const { fact } = await rt.request("memory.remember", { shop: OWN_SHOP, text: "  We ship on weekdays  " });
    expect(fact).toMatchObject({ text: "We ship on weekdays", status: "confirmed", source: { kind: "owner" }, at: T0, correctedAt: null });
    const all = await facts();
    expect(all).toHaveLength(MEMORY_SEED.length + 1);
    expect(all.at(-1)).toEqual(fact);
  });

  it("never reuses an id, even after a Forget", async () => {
    const { rt } = await open();
    const a = (await rt.request("memory.remember", { shop: OWN_SHOP, text: "One" })).fact;
    await forget(rt, { shop: OWN_SHOP, fact: a.id });
    const b = (await rt.request("memory.remember", { shop: OWN_SHOP, text: "Two" })).fact;
    expect(b.id).not.toBe(a.id);
  });

  it("refuses an empty text and one over 280 characters, and accepts exactly 280", async () => {
    const { rt, facts } = await open();
    for (const text of ["", "   ", "x".repeat(281)]) expect(await refusal(rt.request("memory.remember", { shop: OWN_SHOP, text })), JSON.stringify(text.slice(0, 5))).toMatchObject({ code: "invalid_text" });
    expect(await refusal(rt.request("memory.remember", { shop: OWN_SHOP, text: 42 as unknown as string }))).toMatchObject({ code: "invalid_text" });
    expect(await facts()).toHaveLength(MEMORY_SEED.length);
    await rt.request("memory.remember", { shop: OWN_SHOP, text: "x".repeat(280) });
    expect(await facts()).toHaveLength(MEMORY_SEED.length + 1);
  });

  // Item 364: Practice refuses as the API does, by the same package (the numbers are made up).
  it("refuses words that look like a password, a card number or an ID number, keeping nothing", async () => {
    const { rt, facts } = await open();
    const before = await facts();
    const first = before[0]?.id ?? "";
    const tried = [["Card 4111-1111-1111-1111", "looks_like_card_number"], ["เลขบัตร 1234567890121", "looks_like_id_number"], ["Wifi password: cafe2026", "looks_like_password"]] as const;
    for (const [text, code] of tried) {
      expect((await refusal(rt.request("memory.remember", { shop: OWN_SHOP, text })))?.code).toBe(code);
      expect((await refusal(rt.request("memory.correct", { shop: OWN_SHOP, fact: first, text })))?.code).toBe(code);
    }
    expect(await facts()).toEqual(before);
  });

  it("counts characters, not bytes: 280 Thai letters fit and 281 do not", async () => {
    const { rt } = await open();
    await rt.request("memory.remember", { shop: OWN_SHOP, text: "ก".repeat(280) });
    expect(await refusal(rt.request("memory.remember", { shop: OWN_SHOP, text: "ข".repeat(281) }))).toMatchObject({ code: "invalid_text" });
  });

  it("answers already_known for a fact it already has, however it is spaced or cased", async () => {
    const { rt, facts } = await open();
    const err = await refusal(rt.request("memory.remember", { shop: OWN_SHOP, text: "  rush  work costs 25%  MORE " }));
    expect(err).toMatchObject({ code: "already_known" });
    expect(err?.message.trim()).not.toBe("");
    expect(await facts()).toHaveLength(MEMORY_SEED.length);
  });

  it("confirms a waiting fact instead of adding it twice when the owner says it themselves", async () => {
    const { rt, facts } = await open();
    const { fact } = await rt.request("memory.remember", { shop: OWN_SHOP, text: "closed on mondays" });
    expect(fact).toMatchObject({ id: (await facts()).find((f) => f.text === "Closed on Mondays")?.id, status: "confirmed" });
    const all = await facts();
    expect(all).toHaveLength(MEMORY_SEED.length);
    expect(all.filter((f) => f.status === "waiting")).toEqual([]);
    // The words stay as the customer's chat first made them: the owner confirmed them, they did not retype them.
    expect(fact.text).toBe("Closed on Mondays");
  });

  it("answers full at 200 facts, and says what to do", async () => {
    const { rt, facts } = await open();
    for (let i = (await facts()).length; i < 200; i++) await rt.request("memory.remember", { shop: OWN_SHOP, text: `Fact number ${i}` });
    expect(await facts()).toHaveLength(200);
    const err = await refusal(rt.request("memory.remember", { shop: OWN_SHOP, text: "One too many" }));
    expect(err).toMatchObject({ code: "full" });
    expect(await facts()).toHaveLength(200);
    // Forgetting one makes room again.
    await forget(rt, { shop: OWN_SHOP, fact: (await facts())[0].id });
    await rt.request("memory.remember", { shop: OWN_SHOP, text: "One too many" });
    expect(await facts()).toHaveLength(200);
  });
});

describe("It's true: confirming a waiting fact", () => {
  it("makes it confirmed, keeps its id and where it came from, and moves its time", async () => {
    let now = T0;
    const { rt, facts } = await open(() => now);
    const waiting = (await facts()).find((f) => f.status === "waiting") as MemoryFact;
    now = T0 + 60;
    const { fact } = await rt.request("memory.confirm", { shop: OWN_SHOP, fact: waiting.id });
    expect(fact).toMatchObject({ id: waiting.id, text: waiting.text, status: "confirmed", source: waiting.source, at: T0 + 60, correctedAt: null });
    expect((await facts()).filter((f) => f.status === "waiting")).toEqual([]);
  });

  it("changes nothing for a fact that is already confirmed", async () => {
    let now = T0;
    const { rt, facts } = await open(() => now);
    const before = (await facts())[0];
    now = T0 + 60;
    const { fact } = await rt.request("memory.confirm", { shop: OWN_SHOP, fact: before.id });
    expect(fact).toEqual(before);
    expect(await facts()).toHaveLength(MEMORY_SEED.length);
  });

  it("refuses a fact it does not have, and a request that names none", async () => {
    const { rt } = await open();
    expect(await refusal(rt.request("memory.confirm", { shop: OWN_SHOP, fact: "f999" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(rt.request("memory.confirm", { shop: OWN_SHOP } as { shop: string; fact: string }))).toMatchObject({ code: "bad_request" });
  });
});

describe("Correct: the owner's new words for a fact", () => {
  it("replaces the words, confirms the fact and marks it corrected, and the fact keeps its source", async () => {
    let now = T0;
    const { rt, facts } = await open(() => now);
    const before = (await facts())[0];
    now = T0 + 120;
    const { fact } = await rt.request("memory.correct", { shop: OWN_SHOP, fact: before.id, text: " Rush work costs 25% more ฿1,000 " });
    expect(fact).toMatchObject({ id: before.id, text: "Rush work costs 25% more ฿1,000", status: "confirmed", source: before.source, at: T0 + 120, correctedAt: T0 + 120 });
    expect((await facts()).find((f) => f.id === before.id)).toEqual(fact);
    expect(await facts()).toHaveLength(MEMORY_SEED.length);
  });

  it("confirms a waiting fact the owner corrects, since the words are now theirs", async () => {
    const { rt, facts } = await open();
    const waiting = (await facts()).find((f) => f.status === "waiting") as MemoryFact;
    const { fact } = await rt.request("memory.correct", { shop: OWN_SHOP, fact: waiting.id, text: "Closed on Mondays and public holidays" });
    expect(fact).toMatchObject({ status: "confirmed", correctedAt: T0, source: waiting.source });
  });

  it("lets the owner fix the case or spacing of a fact's own words", async () => {
    const { rt, facts } = await open();
    const f = (await facts())[2];
    const { fact } = await rt.request("memory.correct", { shop: OWN_SHOP, fact: f.id, text: "BRAND IDENTITY IS THE MOST ASKED FOR PROJECT" });
    expect(fact.text).toBe("BRAND IDENTITY IS THE MOST ASKED FOR PROJECT");
  });

  it("refuses words another fact already has, empty words, too-long words and a fact it does not have", async () => {
    const { rt, facts } = await open();
    const [a, b] = await facts();
    expect(await refusal(rt.request("memory.correct", { shop: OWN_SHOP, fact: a.id, text: ` ${b.text.toUpperCase()} ` }))).toMatchObject({ code: "already_known" });
    expect(await refusal(rt.request("memory.correct", { shop: OWN_SHOP, fact: a.id, text: "   " }))).toMatchObject({ code: "invalid_text" });
    expect(await refusal(rt.request("memory.correct", { shop: OWN_SHOP, fact: a.id, text: "x".repeat(281) }))).toMatchObject({ code: "invalid_text" });
    expect(await refusal(rt.request("memory.correct", { shop: OWN_SHOP, fact: "f999", text: "Anything" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(rt.request("memory.correct", { shop: OWN_SHOP, text: "Anything" } as { shop: string; fact: string; text: string }))).toMatchObject({ code: "bad_request" });
    expect((await facts())[0].text).toBe(a.text);
  });
});

describe("Forget: nothing of the fact stays", () => {
  it("Cancel can close an expired Practice request and forgets nothing", async () => {
    let now = T0;
    const { rt, facts } = await open(() => now);
    const fact = (await facts())[0];
    const approval = await rt.request("memory.removal", { shop: OWN_SHOP, fact: fact.id, text: fact.text });
    now += 601;
    const intent = new RemovalIntent({
      open: async () => approval,
      decide: (approval, approve) => rt.request("memory.removalDecision", { shop: OWN_SHOP, approval, approve }).then(() => undefined),
    });
    await expect(intent.cancel()).resolves.toBeUndefined();
    await expect(intent.approve()).rejects.toThrow();
    expect(await facts()).toHaveLength(MEMORY_SEED.length);
  });

  it("removes the fact and answers with only its id", async () => {
    const { rt, facts } = await open();
    const target = (await facts())[1];
    const answer = await forget(rt, { shop: OWN_SHOP, fact: target.id });
    expect(answer).toEqual({ fact: target.id });
    expect(JSON.stringify(answer)).not.toContain("warmly");
    expect((await facts()).map((f) => f.id)).not.toContain(target.id);
    expect(await facts()).toHaveLength(MEMORY_SEED.length - 1);
  });

  it("leaves no word of it in any later answer, whatever is asked next", async () => {
    const { rt, facts } = await open();
    const target = (await facts())[3];
    await forget(rt, { shop: OWN_SHOP, fact: target.id });
    await rt.request("memory.remember", { shop: OWN_SHOP, text: "We ship on weekdays" });
    const waiting = (await facts()).find((f) => f.status === "waiting") as MemoryFact;
    await rt.request("memory.confirm", { shop: OWN_SHOP, fact: waiting.id });
    await rt.request("memory.correct", { shop: OWN_SHOP, fact: (await facts())[0].id, text: "Rush work costs 25% more ฿900" });
    expect(JSON.stringify(await facts())).not.toContain("jasmine candle");
    const err = await refusal(rt.request("memory.confirm", { shop: OWN_SHOP, fact: target.id }));
    expect(err).toMatchObject({ code: "not_found" });
    expect(JSON.stringify(err)).not.toContain("jasmine");
  });

  it("forgets a waiting fact as readily as a confirmed one", async () => {
    const { rt, facts } = await open();
    const waiting = (await facts()).find((f) => f.status === "waiting") as MemoryFact;
    await forget(rt, { shop: OWN_SHOP, fact: waiting.id });
    expect((await facts()).some((f) => f.status === "waiting")).toBe(false);
  });

  it("lets the owner say it again later, and that lifts the Forget", async () => {
    const { rt, facts } = await open();
    const target = (await facts())[2];
    await forget(rt, { shop: OWN_SHOP, fact: target.id });
    const { fact } = await rt.request("memory.remember", { shop: OWN_SHOP, text: target.text });
    expect(fact).toMatchObject({ text: target.text, status: "confirmed", source: { kind: "owner" } });
    expect(fact.id).not.toBe(target.id);
  });

  it("refuses a fact it does not have, a fact already forgotten, and a request that names none", async () => {
    const { rt, facts } = await open();
    const target = (await facts())[0];
    await forget(rt, { shop: OWN_SHOP, fact: target.id });
    expect(await refusal(rt.request("memory.forget", { shop: OWN_SHOP, fact: target.id }))).toMatchObject({ code: "not_found" });
    expect(await refusal(rt.request("memory.forget", { shop: OWN_SHOP, fact: "f999" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(rt.request("memory.forget", { shop: OWN_SHOP } as { shop: string; fact: string }))).toMatchObject({ code: "bad_request" });
  });
});

describe("the memory of a runtime that starts again", () => {
  let host: MockHost;
  beforeEach(() => {
    host = new MockHost({ now: () => T0 });
  });

  it("goes back to the staged start, forgetting what the owner said and bringing back what they forgot", async () => {
    const rt = new MockRuntime(host);
    await rt.connect();
    await rt.request("memory.remember", { shop: OWN_SHOP, text: "We ship on weekdays" });
    await forget(rt, { shop: OWN_SHOP, fact: "f1" });
    host.reset();
    const { facts } = await rt.request("memory.list", {});
    expect(facts.map((f) => f.text)).toEqual(MEMORY_SEED.map((s) => s.text));
    expect(facts.map((f) => f.id)).toEqual(MEMORY_SEED.map((_, i) => `f${i + 1}`));
  });

  it("is shared by every client of the host, as the shop's memory is", async () => {
    const one = new MockRuntime(host);
    const two = new MockRuntime(host);
    await one.connect();
    await two.connect();
    await one.request("memory.remember", { shop: OWN_SHOP, text: "We ship on weekdays" });
    expect((await two.request("memory.list", {})).facts.map((f) => f.text)).toContain("We ship on weekdays");
  });
});

describe("Memory's doubts in Practice (item 237w)", () => {
  const byText = (all: MemoryFact[], text: string) => all.find((f) => f.text === text)!;

  it("stages two facts that disagree, each naming the other, and one whose source changed", async () => {
    const { facts } = await open();
    const all = await facts();
    const six = byText(all, "Open until 6 pm on weekdays");
    const eight = byText(all, "Open until 8 pm on weekdays");
    expect([six.status, six.disputes, eight.status, eight.disputes]).toEqual(["disputed", eight.id, "disputed", six.id]);
    expect(byText(all, "A website takes about 3 weeks")).toMatchObject({ status: "stale", disputes: null });
  });

  it("a pick answers both sides, the pick confirmed and the other overruled, and nothing else changes", async () => {
    const { rt, facts } = await open();
    const before = await facts();
    const six = byText(before, "Open until 6 pm on weekdays");
    const eight = byText(before, "Open until 8 pm on weekdays");
    const picked = await rt.request("memory.pick", { shop: OWN_SHOP, fact: six.id });
    expect(picked.fact).toMatchObject({ id: six.id, status: "confirmed", disputes: null, at: T0 });
    expect(picked.overruled).toMatchObject({ id: eight.id, status: "overruled", disputes: null });
    const after = await facts();
    expect(after.filter((f) => f.id !== six.id && f.id !== eight.id)).toEqual(before.filter((f) => f.id !== six.id && f.id !== eight.id));
  });

  it("refuses a pick of a fact that is not disputed, or at a workspace the person only helps at, and changes nothing", async () => {
    const { rt, facts } = await open();
    const before = await facts();
    expect(await refusal(rt.request("memory.pick", { shop: OWN_SHOP, fact: "f1" }))).toMatchObject({ code: "wrong_state" });
    expect(await refusal(rt.request("memory.pick", { shop: OWN_SHOP, fact: "f99" }))).toMatchObject({ code: "not_found" });
    const six = byText(before, "Open until 6 pm on weekdays");
    expect(await refusal(rt.request("memory.pick", { shop: HELPED_SHOP, fact: six.id }))).toMatchObject({ code: "owner_only" });
    // "It's true" on one side is refused too: only a pick settles a disagreement.
    expect(await refusal(rt.request("memory.confirm", { shop: OWN_SHOP, fact: six.id }))).toMatchObject({ code: "wrong_state" });
    expect(await facts()).toEqual(before);
  });

  it("Still true and Correct settle a fact whose source changed", async () => {
    const { rt, facts } = await open();
    const website = byText(await facts(), "A website takes about 3 weeks");
    expect((await rt.request("memory.confirm", { shop: OWN_SHOP, fact: website.id })).fact).toMatchObject({ status: "confirmed" });
    const { rt: rt2, facts: facts2 } = await open();
    const again = byText(await facts2(), "A website takes about 3 weeks");
    expect((await rt2.request("memory.correct", { shop: OWN_SHOP, fact: again.id, text: "A website takes about 4 weeks" })).fact)
      .toMatchObject({ status: "confirmed", text: "A website takes about 4 weeks" });
  });
});

describe("a fact kept before item 364 whose words look private, in Practice (item 378)", () => {
  const PIN = "Ships in 2 days, door PIN 4821";
  const CARD = "Pay to card 4111 1111 1111 1111";
  /** Puts facts in Practice's memory as a build from before item 364 left them: nothing today can write such words, since every
   *  way in refuses them, so the test reaches past the runtime to the host's own state. */
  function keepFromBefore(host: MockHost, staged: Pick<Fact, "text" | "status">[]): string[] {
    const h = host as unknown as { memory: MemoryState };
    const ids = staged.map((_, i) => `f${h.memory.nextId + i}`);
    const at = (T0 - 86_400) * 1000;
    const facts = staged.map((one, i): Fact => ({ id: ids[i]!, text: one.text, status: one.status, createdAt: at, updatedAt: at, source: { kind: "owner" } }));
    h.memory = { ...h.memory, facts: [...h.memory.facts, ...facts], nextId: h.memory.nextId + staged.length };
    return ids;
  }

  it("lists it, kept, with the reason the team does not use it, whatever its state, and every other fact with none", async () => {
    const { host, facts } = await open();
    const before = await facts();
    const [pin, card] = keepFromBefore(host, [{ text: PIN, status: "confirmed" }, { text: CARD, status: "waiting" }]);
    const all = await facts();
    expect(all.slice(0, before.length)).toEqual(before);
    expect(before.every((f) => f.notUsed === null)).toBe(true);
    expect(all.slice(before.length).map((f) => [f.id, f.text, f.status, f.notUsed])).toEqual([
      [pin, PIN, "confirmed", "looks_like_password"],
      [card, CARD, "waiting", "looks_like_card_number"],
    ]);
  });

  it("keeps it until the owner forgets it: other changes leave it where it is, still not used", async () => {
    const { rt, host, facts } = await open();
    const [pin] = keepFromBefore(host, [{ text: PIN, status: "confirmed" }]);
    await rt.request("memory.remember", { shop: OWN_SHOP, text: "We ship on weekdays" });
    const waiting = (await facts()).find((f) => f.status === "waiting" && f.notUsed === null)!;
    await rt.request("memory.confirm", { shop: OWN_SHOP, fact: waiting.id });
    expect((await facts()).find((f) => f.id === pin)).toMatchObject({ text: PIN, status: "confirmed", notUsed: "looks_like_password" });
  });

  it("forgets it through Forget's approval like any fact, and no later answer holds a word of it", async () => {
    const { rt, host, facts } = await open();
    const [pin] = keepFromBefore(host, [{ text: PIN, status: "confirmed" }]);
    expect(await forget(rt, { shop: OWN_SHOP, fact: pin })).toEqual({ fact: pin });
    expect(JSON.stringify(await facts())).not.toContain("4821");
    // The words stay refused after a Forget as they were before it: memory never keeps them.
    expect(await refusal(rt.request("memory.remember", { shop: OWN_SHOP, text: PIN }))).toMatchObject({ code: "looks_like_password" });
  });
});
