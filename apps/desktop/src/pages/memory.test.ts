// The memory half of Customize, as rules without a page: which facts are the team's and which wait, how a fact's source is
// said, how the in-place questions of Correct and Forget move, and how a refusal reaches the owner. The runtime's own rules
// (what makes a fact wait, what Forget keeps) are @manut/shop-memory's and are tested through the runtime; these are only
// what the page decides on top of them.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_FACTS, MAX_TEXT } from "@manut/shop-memory";
import { LANGS, setLang, t } from "../i18n";
import type { MemoryFact, MemorySource } from "../runtime/memory";
import { MockHost, MockRuntime } from "../runtime/mock";
import {
  asksAgain,
  correctionReady,
  groupFacts,
  keptLooksPrivate,
  keptPrivateReason,
  MEMORY_START,
  memoryCallsFor,
  memoryDo,
  memoryReduce,
  memoryStep,
  notUsedText,
  refusalText,
  rememberReady,
  sourceLine,
  withFact,
  withoutFact,
  type MemoryCalls,
  type MemoryUi,
} from "./memory";

/** Monday 23 November 2026, 12:00 in Bangkok. */
const NOW = Date.UTC(2026, 10, 23, 5, 0);
/** A day given as noon UTC, so that it reads the same in every time zone from -12 to +11. */
const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 12) / 1000;

const fact = (id: string, text: string, status: MemoryFact["status"] = "confirmed", source: MemorySource = { kind: "owner" }, over: Partial<MemoryFact> = {}): MemoryFact => ({
  id,
  text,
  status,
  source,
  disputes: null,
  at: day(2026, 11, 1),
  correctedAt: null,
  notUsed: null,
  ...over,
});

beforeEach(() => setLang("en"));
afterEach(() => setLang("en"));

describe("which facts are the team's and which wait", () => {
  it("puts the confirmed facts in what the team knows and the waiting ones apart, each in the order given", () => {
    const facts = [fact("f1", "A", "confirmed"), fact("f2", "B", "waiting"), fact("f3", "C", "confirmed"), fact("f4", "D", "waiting")];
    const { known, waiting } = groupFacts(facts);
    expect(known.map((f) => f.id)).toEqual(["f1", "f3"]);
    expect(waiting.map((f) => f.id)).toEqual(["f2", "f4"]);
  });

  it("never lists a waiting fact among the facts the team uses", () => {
    const { known } = groupFacts([fact("f1", "Closed on Mondays", "waiting")]);
    expect(known).toEqual([]);
  });

  it("keeps a fact whose status it does not know out of the facts the team uses, and waits on it instead", () => {
    const strange = fact("f9", "Something new", "archived" as MemoryFact["status"]);
    const { known, check, waiting } = groupFacts([strange, fact("f1", "A")]);
    expect(known.map((f) => f.id)).toEqual(["f1"]);
    // In doubt (item 237w): shown to be checked, with Still true and Correct, never as used and never as a customer's words.
    expect(check.map((f) => f.id)).toEqual(["f9"]);
    expect(waiting).toEqual([]);
  });

  it("leaves no fact out and lists none twice", () => {
    const facts = [fact("f1", "A"), fact("f2", "B", "waiting"), fact("f3", "C")];
    const { known, waiting } = groupFacts(facts);
    expect([...known, ...waiting].map((f) => f.id).sort()).toEqual(["f1", "f2", "f3"]);
  });
});

describe("where a fact came from, in the canvas's words", () => {
  const line = (source: MemorySource, correctedAt: number | null = null) => sourceLine({ source, correctedAt }, NOW);

  it("says a document and its day: From your rate card, 3 November", () => {
    expect(line({ kind: "document", name: "rate card", date: day(2026, 11, 3) })).toBe("From your rate card, 3 November");
  });

  it("adds the year when the document is not from this year", () => {
    expect(line({ kind: "document", name: "rate card", date: day(2025, 11, 3) })).toBe("From your rate card, 3 November 2025");
  });

  it("says how many of the owner's edits it was learned from: Learned from 12 of your edits", () => {
    expect(line({ kind: "edits", count: 12 })).toBe("Learned from 12 of your edits");
    expect(line({ kind: "edits", count: 1 })).toBe("Learned from your edit");
  });

  it("says how many days of orders: From the last 90 days of orders", () => {
    expect(line({ kind: "orders", days: 90 })).toBe("From the last 90 days of orders");
    expect(line({ kind: "orders", days: 1 })).toBe("From the last day of orders");
  });

  it("says what a connection gave and where: From your time sheet in Google Sheets", () => {
    expect(line({ kind: "connection", name: "Google Sheets", detail: "time sheet" })).toBe("From your time sheet in Google Sheets");
  });

  it("says a customer said it in chat, and which customer or chat it was stays out of the line", () => {
    expect(line({ kind: "customer", chat: "line-chat-3" })).toBe("A customer said this in chat.");
    expect(line({ kind: "customer", chat: "line-chat-3" })).not.toContain("line-chat-3");
  });

  it("says the owner told it", () => {
    expect(line({ kind: "owner" })).toBe("You told Manut");
  });

  it("says a corrected fact was corrected by the owner, and when, instead of where it first came from", () => {
    const corrected = line({ kind: "document", name: "rate card", date: day(2026, 11, 3) }, day(2026, 11, 20));
    expect(corrected).toBe("Corrected by you, 20 November");
    expect(corrected).not.toContain("rate card");
  });

  it("says nothing for a source it does not know, rather than a guess", () => {
    expect(line({ kind: "satellite" } as unknown as MemorySource)).toBe("");
  });

  it("says each in every language it is shown in, with the facts it names", () => {
    const sources: [MemorySource, string[]][] = [
      [{ kind: "document", name: "rate card", date: day(2026, 11, 3) }, ["rate card", "3"]],
      [{ kind: "edits", count: 12 }, ["12"]],
      [{ kind: "orders", days: 90 }, ["90"]],
      [{ kind: "connection", name: "Google Sheets", detail: "time sheet" }, ["Google Sheets", "time sheet"]],
      [{ kind: "customer", chat: "c" }, []],
      [{ kind: "owner" }, []],
    ];
    for (const l of LANGS) {
      setLang(l);
      for (const [source, names] of sources) {
        const said = line(source);
        expect(said.trim(), `${l} ${source.kind}`).not.toBe("");
        for (const n of names) expect(said, `${l} ${source.kind}`).toContain(n);
      }
      expect(line({ kind: "owner" }, day(2026, 11, 20)).trim(), `${l} corrected`).not.toBe("");
    }
  });
});

describe("the facts after one changes", () => {
  const list = [fact("f1", "A"), fact("f2", "B", "waiting"), fact("f3", "C")];

  it("replaces a fact where it stands, or adds one it did not have at the end", () => {
    expect(withFact(list, fact("f2", "B", "confirmed")).map((f) => [f.id, f.status])).toEqual([["f1", "confirmed"], ["f2", "confirmed"], ["f3", "confirmed"]]);
    expect(withFact(list, fact("f4", "D")).map((f) => f.id)).toEqual(["f1", "f2", "f3", "f4"]);
  });

  it("takes a forgotten fact out, and does not touch the list it was given", () => {
    expect(withoutFact(list, "f2").map((f) => f.id)).toEqual(["f1", "f3"]);
    expect(withoutFact(list, "nope")).toHaveLength(3);
    expect(list).toHaveLength(3);
  });
});

describe("Correct and Forget ask once more, in place, before anything is done", () => {
  const start = MEMORY_START;
  const act = (s: MemoryUi, ...as: Parameters<typeof memoryReduce>[1][]) => as.reduce(memoryReduce, s);

  it("starts with nothing asked, nothing typed and nothing on its way", () => {
    expect(start).toEqual({ ask: null, add: "", busy: false, error: null });
  });

  it("opens the editor for Correct with the fact's own words in it, and asks the runtime nothing yet", () => {
    const s = act(start, { type: "correct", fact: "f1", text: "Rush work costs 25% more" });
    expect(s.ask).toEqual({ kind: "correct", fact: "f1", draft: "Rush work costs 25% more" });
    expect(s.busy).toBe(false);
  });

  it("opens the question for Forget, and asks the runtime nothing yet", () => {
    const s = act(start, { type: "forget", fact: "f2" });
    expect(s.ask).toEqual({ kind: "forget", fact: "f2" });
    expect(s.busy).toBe(false);
  });

  it("asks about one fact at a time: opening another row's question closes the first", () => {
    const s = act(start, { type: "correct", fact: "f1", text: "A" }, { type: "forget", fact: "f2" });
    expect(s.ask).toEqual({ kind: "forget", fact: "f2" });
    expect(act(s, { type: "correct", fact: "f3", text: "C" }).ask).toEqual({ kind: "correct", fact: "f3", draft: "C" });
  });

  it("follows what is typed in the editor, and only in an editor that is open", () => {
    const editing = act(start, { type: "correct", fact: "f1", text: "A" }, { type: "draft", text: "A, corrected" });
    expect(editing.ask).toEqual({ kind: "correct", fact: "f1", draft: "A, corrected" });
    expect(act(start, { type: "draft", text: "stray" })).toEqual(start);
    expect(act(start, { type: "forget", fact: "f2" }, { type: "draft", text: "stray" }).ask).toEqual({ kind: "forget", fact: "f2" });
  });

  it("closes the question, and keeps the fact, when the owner says no", () => {
    expect(act(start, { type: "forget", fact: "f2" }, { type: "cancel" }).ask).toBeNull();
    expect(act(start, { type: "correct", fact: "f1", text: "A" }, { type: "cancel" }).ask).toBeNull();
  });

  it("holds the question while a request is on its way, so the owner cannot ask twice", () => {
    const busy = act(start, { type: "forget", fact: "f2" }, { type: "begin" });
    expect(busy.busy).toBe(true);
    expect(act(busy, { type: "cancel" })).toBe(busy);
    expect(act(busy, { type: "forget", fact: "f3" })).toBe(busy);
    expect(act(busy, { type: "correct", fact: "f3", text: "C" })).toBe(busy);
  });

  it("closes the question once the fact is forgotten or corrected, and says nothing of the words afterwards", () => {
    const forgot = act(start, { type: "forget", fact: "f2" }, { type: "begin" }, { type: "done", what: "forget" });
    const corrected = act(start, { type: "correct", fact: "f2", text: "B" }, { type: "begin" }, { type: "done", what: "correct" });
    for (const s of [forgot, corrected]) expect(s).toEqual({ ask: null, add: "", busy: false, error: null });
  });

  it("keeps the question open, and says why, when the runtime would not do it, so the owner can try again", () => {
    const s = act(start, { type: "forget", fact: "f2" }, { type: "begin" }, { type: "failed", message: "Not yet: Connected mode only reads for now." });
    expect(s).toEqual({ ask: { kind: "forget", fact: "f2" }, add: "", busy: false, error: "Not yet: Connected mode only reads for now." });
    expect(act(s, { type: "begin" }).error).toBeNull();
    expect(act(s, { type: "cancel" }).error).toBeNull();
  });

  // Item 364b: a fact that went before its question was answered has nothing left to ask about, so the question goes with its
  // row, unlike a refusal of the yes, which keeps the question to try again.
  it("closes the question with the words saying why when the fact is gone before its question is answered", () => {
    const typed = act(start, { type: "add", text: "We ship on weekdays" });
    const s = act(typed, { type: "forget", fact: "f2" }, { type: "begin" }, { type: "closed", message: t("memory.refuse.not_found") });
    expect(s).toEqual({ ask: null, add: "We ship on weekdays", busy: false, error: "That fact is gone already." });
    expect(act(s, { type: "begin" }).error).toBeNull();
    // Another row's question can be asked at once, since nothing is left on its way.
    expect(act(s, { type: "forget", fact: "f3" })).toEqual({ ...typed, ask: { kind: "forget", fact: "f3" } });
  });

  // Item 364b's review: a question's own request that was refused would be refused again for the same words, so only one that got
  // no answer the page could read is opened again.
  it("asks again only after a question's own request got no answer the page could read", () => {
    for (const code of ["offline", "unavailable", "internal"]) expect(asksAgain(code), code).toBe(true);
    for (const code of ["fact_changed", "owner_only", "no_shop", "invalid_text", "signed_out", "not_found", "approval_required", "removed", undefined]) {
      expect(asksAgain(code), String(code)).toBe(false);
    }
  });

  it("leaves another row's open question alone when a fact is confirmed with It's true", () => {
    const s = act(start, { type: "forget", fact: "f1" }, { type: "begin" }, { type: "done", what: "confirm" });
    expect(s.ask).toEqual({ kind: "forget", fact: "f1" });
    expect(s.busy).toBe(false);
  });

  it("clears the Remember box once the fact is remembered, and keeps what was typed when it was refused", () => {
    const typed = act(start, { type: "add", text: "We ship on weekdays" });
    expect(typed.add).toBe("We ship on weekdays");
    expect(act(typed, { type: "begin" }, { type: "done", what: "remember" }).add).toBe("");
    expect(act(typed, { type: "begin" }, { type: "failed", message: "The team already knows this." }).add).toBe("We ship on weekdays");
  });

  it("forgets an old refusal as soon as the owner types again", () => {
    const failed = act(start, { type: "add", text: "x" }, { type: "begin" }, { type: "failed", message: "no" });
    expect(act(failed, { type: "add", text: "xy" }).error).toBeNull();
  });
});

describe("when Save and Remember are ready", () => {
  it("is ready to save a correction that says something new, and not before", () => {
    expect(correctionReady("  Free shipping over ฿900 ", "Rush work costs 25% more")).toBe(true);
    expect(correctionReady("Rush work costs 25% more", "Rush work costs 25% more")).toBe(false);
    expect(correctionReady("  Rush work costs 25% more  ", "Rush work costs 25% more")).toBe(false);
    expect(correctionReady("   ", "Rush work costs 25% more")).toBe(false);
    expect(correctionReady("", "x")).toBe(false);
  });

  it("lets a correction fix only the case or spacing of the words, which the runtime allows", () => {
    expect(correctionReady("BRAND IDENTITY IS THE MOST ASKED FOR PROJECT", "Brand identity is the most asked for project")).toBe(true);
  });

  it("is ready to remember anything with a letter in it, and not an empty box", () => {
    expect(rememberReady("We ship on weekdays")).toBe(true);
    expect(rememberReady("   ")).toBe(false);
    expect(rememberReady("")).toBe(false);
  });
});

describe("how a refusal reaches the owner", () => {
  it("says each of the runtime's own reasons in the owner's words, with the limits from the package", () => {
    expect(refusalText("already_known", "The team already knows this.")).toBe("Your team already knows this.");
    expect(refusalText("invalid_text", "x")).toBe(`Say it in 1 to ${MAX_TEXT} characters.`);
    expect(refusalText("full", "x")).toBe(`Your team already holds ${MAX_FACTS} facts. Forget one first.`);
    expect(refusalText("not_found", "x")).toBe("That fact is gone already.");
    // Item 364: what the words looked like, and that these words are not kept, never the words themselves.
    expect(refusalText("looks_like_card_number", "x")).toBe(
      "That looks like it holds a card number, so your team won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the card number out.");
    expect(refusalText("looks_like_password", "x")).toMatch(/^That looks like it holds a password or a PIN, so your team won't keep these words\. .* Change them to leave the password or PIN out\.$/);
    expect(refusalText("looks_like_id_number", "x")).toMatch(/^That looks like it holds a full ID number, so your team won't keep these words\. .* Change them to leave the ID number out\.$/);
  });

  it("shows the runtime's own words for any other refusal, such as the connected runtime's Not yet", () => {
    expect(refusalText("not_yet", "Not yet: Connected mode only reads for now.")).toBe("Not yet: Connected mode only reads for now.");
    expect(refusalText("internal", "boom")).toBe("boom");
  });

  it("says each of its own words in every language", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const code of ["already_known", "invalid_text", "full", "not_found", "looks_like_password", "looks_like_card_number", "looks_like_id_number"]) expect(refusalText(code, "fallback").trim(), `${l} ${code}`).not.toBe("fallback");
    }
  });

  it("turns a call into its answer, or into words the page can show", async () => {
    expect(await memoryStep(async () => 7)).toEqual({ ok: true, value: 7 });
    const refused = await memoryStep(async () => {
      throw { code: "already_known", message: "The team already knows this." };
    });
    expect(refused).toEqual({ ok: false, code: "already_known", message: "Your team already knows this." });
    const notYet = await memoryStep(async () => {
      throw { code: "not_yet", message: "Not yet: Connected mode only reads for now." };
    });
    expect(notYet).toEqual({ ok: false, code: "not_yet", message: "Not yet: Connected mode only reads for now." });
    const broken = await memoryStep(async () => {
      throw new Error("the socket closed");
    });
    expect(broken).toEqual({ ok: false, code: "internal", message: "the socket closed" });
  });
});

describe("an action the owner takes, applied to the list the page shows", () => {
  /** The demo runtime, as the store's own actions reach it. */
  async function demo(): Promise<{ calls: MemoryCalls; facts: MemoryFact[] }> {
    const rt = new MockRuntime(new MockHost({ now: () => 1_800_000_000 }));
    await rt.connect();
    const listed = await rt.request("memory.list", {});
    // the page's calls are the store's actions bound to the shop the list was read for (`memoryCallsFor`)
    const calls = memoryCallsFor(
      {
        memoryRemember: (shop, text) => rt.request("memory.remember", { shop, text }),
        memoryConfirm: (shop, fact) => rt.request("memory.confirm", { shop, fact }),
        memoryPick: (shop, fact) => rt.request("memory.pick", { shop, fact }),
        memoryCorrect: (shop, fact, text) => rt.request("memory.correct", { shop, fact, text }),
        memoryForget: async (shop, fact) => {
          const text = (await rt.request("memory.list", {})).facts.find(one => one.id === fact)?.text ?? "";
          const approval = await rt.request("memory.removal", { shop, fact, text });
          await rt.request("memory.removalDecision", { shop, approval, approve: true });
          return rt.request("memory.forget", { shop, fact, approval: approval.id });
        },
      },
      listed.shop,
    );
    return { calls, facts: listed.facts };
  }
  const refuses = (code: string, message: string): MemoryCalls => {
    const no = async (): Promise<never> => {
      throw { code, message };
    };
    return { memoryRemember: no, memoryConfirm: no, memoryPick: no, memoryCorrect: no, memoryForget: no };
  };

  it("adds a fact the owner remembered at the end of the list, and ends the question", async () => {
    const { calls, facts } = await demo();
    const step = await memoryDo(calls, facts, { what: "remember", text: "We ship on weekdays" });
    expect(step.facts.map((f) => f.text)).toEqual([...facts.map((f) => f.text), "We ship on weekdays"]);
    expect(step.facts.at(-1)).toMatchObject({ status: "confirmed", source: { kind: "owner" } });
    expect(step.action).toEqual({ type: "done", what: "remember" });
  });

  it("keeps the list and says why when the runtime already knows it", async () => {
    const { calls, facts } = await demo();
    const step = await memoryDo(calls, facts, { what: "remember", text: "brand identity is the most asked for project" });
    expect(step.facts).toEqual(facts);
    expect(step.action).toEqual({ type: "failed", message: "Your team already knows this." });
  });

  it("confirms a waiting fact where it stands, so it joins what the team knows", async () => {
    const { calls, facts } = await demo();
    const waiting = facts.find((f) => f.status === "waiting") as MemoryFact;
    const step = await memoryDo(calls, facts, { what: "confirm", fact: waiting.id });
    expect(step.facts.map((f) => f.id)).toEqual(facts.map((f) => f.id));
    expect(step.facts.find((f) => f.id === waiting.id)?.status).toBe("confirmed");
    expect(groupFacts(step.facts).waiting).toEqual([]);
    expect(step.action).toEqual({ type: "done", what: "confirm" });
  });

  it("replaces a corrected fact's words where it stands, and marks it corrected", async () => {
    const { calls, facts } = await demo();
    const step = await memoryDo(calls, facts, { what: "correct", fact: facts[0].id, text: "Rush work costs 25% more ฿900" });
    expect(step.facts.map((f) => f.id)).toEqual(facts.map((f) => f.id));
    expect(step.facts[0]).toMatchObject({ text: "Rush work costs 25% more ฿900", status: "confirmed" });
    expect(step.facts[0].correctedAt).not.toBeNull();
    expect(step.action).toEqual({ type: "done", what: "correct" });
  });

  it("takes a forgotten fact out of the list, and leaves none of its words anywhere in what comes back", async () => {
    const { calls, facts } = await demo();
    const step = await memoryDo(calls, facts, { what: "forget", fact: facts[2].id });
    expect(step.facts.map((f) => f.id)).not.toContain(facts[2].id);
    expect(step.facts).toHaveLength(facts.length - 1);
    expect(JSON.stringify(step)).not.toContain("best seller");
    expect(step.action).toEqual({ type: "done", what: "forget" });
  });

  it("drops a fact the runtime says is gone, since the owner is looking at a list that has gone out of date", async () => {
    const { calls, facts } = await demo();
    for (const todo of [
      { what: "forget", fact: "f999" },
      { what: "confirm", fact: "f999" },
      { what: "correct", fact: "f999", text: "Anything" },
    ] as const) {
      const ghost = [...facts, { ...facts[0], id: "f999", text: "A fact that is already gone" }];
      const step = await memoryDo(calls, ghost, todo);
      expect(step.facts.map((f) => f.id), todo.what).toEqual(facts.map((f) => f.id));
      expect(JSON.stringify(step), todo.what).not.toContain("already gone");
      // A Forget's question closes with it (nothing is left to answer); the others keep theirs to say why.
      expect(step.action, todo.what).toEqual({ type: todo.what === "forget" ? "closed" : "failed", message: "That fact is gone already." });
    }
  });

  it("keeps the whole list, and says the runtime's own words, when the runtime says not yet", async () => {
    const { facts } = await demo();
    const calls = refuses("not_yet", "Not yet: Connected mode only reads for now.");
    for (const todo of [
      { what: "remember", text: "We ship on weekdays" },
      { what: "confirm", fact: facts[4].id },
      { what: "correct", fact: facts[0].id, text: "Other words" },
      { what: "forget", fact: facts[0].id },
    ] as const) {
      const step = await memoryDo(calls, facts, todo);
      expect(step.facts, todo.what).toEqual(facts);
      expect(step.action, todo.what).toEqual({ type: "failed", message: "Not yet: Connected mode only reads for now." });
    }
  });

  it("does not change the list it was given", async () => {
    const { calls, facts } = await demo();
    const before = JSON.stringify(facts);
    await memoryDo(calls, facts, { what: "forget", fact: facts[0].id });
    await memoryDo(calls, facts, { what: "remember", text: "One more" });
    expect(JSON.stringify(facts)).toBe(before);
  });
});

describe("the calls the page makes name the shop its list was read for", () => {
  it("binds every change to that shop, and none to the shop the switcher shows by the time it is sent", async () => {
    const sent: unknown[][] = [];
    const record = (name: string, answer: unknown) => async (...args: unknown[]) => (sent.push([name, ...args]), answer as never);
    const fact = { id: "f1" } as MemoryFact;
    const calls = memoryCallsFor(
      {
        memoryRemember: record("remember", { fact }),
        memoryConfirm: record("confirm", { fact }),
        memoryPick: record("pick", { fact, overruled: fact }),
        memoryCorrect: record("correct", { fact }),
        memoryForget: record("forget", { fact: "f1" }),
      },
      "pilot:shop-a",
    );
    await calls.memoryRemember("We ship on weekdays");
    await calls.memoryConfirm("f5");
    await calls.memoryCorrect("f1", "New words");
    await calls.memoryForget("f1", "exact-approval");
    expect(sent).toEqual([["remember", "pilot:shop-a", "We ship on weekdays"], ["confirm", "pilot:shop-a", "f5"], ["correct", "pilot:shop-a", "f1", "New words"], ["forget", "pilot:shop-a", "f1", "exact-approval"]]);
  });

  it("names no shop for a person who is in none", async () => {
    const sent: unknown[][] = [];
    const calls = memoryCallsFor(
      {
        memoryRemember: async (...a) => (sent.push(a), { fact: {} as MemoryFact }),
        memoryConfirm: async (...a) => (sent.push(a), { fact: {} as MemoryFact }),
        memoryPick: async (...a) => (sent.push(a), { fact: {} as MemoryFact, overruled: {} as MemoryFact }),
        memoryCorrect: async (...a) => (sent.push(a), { fact: {} as MemoryFact }),
        memoryForget: async (...a) => (sent.push(a), { fact: "f1" }),
      },
      null,
    );
    await calls.memoryForget("f1");
    expect(sent).toEqual([[null, "f1", undefined]]);
  });
});

describe("another shop is shown, and a change whose end the page cannot tell", () => {
  const refuses = (code: string, message: string): MemoryCalls => {
    const no = async (): Promise<never> => {
      throw { code, message };
    };
    return { memoryRemember: no, memoryConfirm: no, memoryPick: no, memoryCorrect: no, memoryForget: no };
  };
  const facts = [{ id: "f1", text: "Free shipping", status: "confirmed", source: { kind: "owner" }, at: 1, correctedAt: null } as MemoryFact];

  it("closes a question that has nothing left to answer, keeping its words to say why, and keeps what was typed", () => {
    const asked = memoryReduce(memoryReduce(memoryReduce(MEMORY_START, { type: "add", text: "We ship on weekdays" }), { type: "forget", fact: "f1" }), { type: "begin" });
    expect(memoryReduce(asked, { type: "closed", message: "That fact is gone already." })).toEqual({ ask: null, add: "We ship on weekdays", busy: false, error: "That fact is gone already." });
    // A refusal of the yes leaves the question open, to try again.
    expect(memoryReduce(asked, { type: "failed", message: "No" }).ask).toEqual({ kind: "forget", fact: "f1" });
  });

  it("forgets what was asked or typed about the last shop", () => {
    let ui = memoryReduce(MEMORY_START, { type: "add", text: "We ship on weekdays" });
    ui = memoryReduce(ui, { type: "forget", fact: "f1" });
    expect(memoryReduce(ui, { type: "reset" })).toEqual(MEMORY_START);
  });

  it("reads the list again after a change whose end it cannot tell, and never says it was done", async () => {
    for (const what of ["remember", "confirm", "correct", "forget"] as const) {
      const step = await memoryDo(refuses("unavailable", "No reply from the API. Checking whether it changed."), facts, { what, text: "x", fact: "f1" } as never);
      expect(step.facts, what).toEqual(facts);
      expect(step.action, what).toEqual({ type: "failed", message: "No reply from the API. Checking whether it changed." });
      expect(step.reread, what).toBe(true);
    }
  });

  it("reads the list again when it was told something it did not know, and not for a refusal about the shop", async () => {
    expect((await memoryDo(refuses("already_known", "x"), facts, { what: "remember", text: "x" })).reread).toBe(true);
    expect((await memoryDo(refuses("not_found", "x"), facts, { what: "confirm", fact: "f1" })).reread).toBe(true);
    for (const code of ["owner_only", "invalid_text", "full", "offline"]) expect((await memoryDo(refuses(code, "x"), facts, { what: "remember", text: "x" })).reread, code).toBe(false);
  });

  it("says a fact is gone only of a fact: of a new one, `not_found` is the shop, in the runtime's own words", async () => {
    const forgot = await memoryDo(refuses("not_found", "That is not in this shop any more."), facts, { what: "forget", fact: "f1" });
    // Its row goes, and so does its question, with the words that say why (item 378's review).
    expect(forgot.action).toEqual({ type: "closed", message: t("memory.refuse.not_found") });
    expect(forgot.facts).toEqual([]);
    expect(forgot.reread).toBe(true);
    const told = await memoryDo(refuses("not_found", "That is not in this shop any more."), facts, { what: "remember", text: "x" });
    expect(told.action).toEqual({ type: "failed", message: "That is not in this shop any more." });
    expect(told.facts).toEqual(facts);
    expect(refusalText("not_found", "words", false)).toBe("words");
    expect(refusalText("not_found", "words")).toBe(t("memory.refuse.not_found"));
  });

  it("says why \"It's true\" or Still true would not let the team use kept words that look private, and how to remove them", async () => {
    // Words kept before item 364: refused with nothing changed, and the line says they are still kept, never that they are not.
    for (const [code, key] of [["looks_like_password", "memory.refuse.kept_looks_like_password"], ["looks_like_card_number", "memory.refuse.kept_looks_like_card_number"], ["looks_like_id_number", "memory.refuse.kept_looks_like_id_number"]] as const) {
      const step = await memoryDo(refuses(code, "x"), facts, { what: "confirm", fact: "f1" });
      expect(step.action, code).toEqual({ type: "failed", message: t(key) });
      expect(step.facts, code).toEqual(facts);
      expect(step.reread, code).toBe(false);
    }
    expect(t("memory.refuse.kept_looks_like_card_number")).toBe(
      "That fact looks like it holds a card number. Your team still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell your team again without the card number if you need to.");
    // New words the owner gave are refused in the words that say none of them was kept.
    for (const todo of [{ what: "remember", text: "x" }, { what: "correct", fact: "f1", text: "x" }] as const) {
      expect((await memoryDo(refuses("looks_like_card_number", "x"), facts, todo)).action, todo.what).toEqual({ type: "failed", message: t("memory.refuse.looks_like_card_number") });
    }
  });

  it("says the words for kept facts in every language, none empty", () => {
    for (const l of LANGS) for (const k of ["memory.refuse.kept_looks_like_password", "memory.refuse.kept_looks_like_card_number", "memory.refuse.kept_looks_like_id_number"] as const) expect(t(k, undefined, l).trim(), `${l} ${k}`).not.toBe("");
  });

  it("says each of the runtime's words in every language, none empty", () => {
    for (const l of LANGS) for (const k of ["memory.err.ownerOnly", "memory.err.noShop", "memory.err.unavailable", "memory.err.unreadable", "rt.change.unreadable"] as const) expect(t(k, undefined, l).trim(), `${l} ${k}`).not.toBe("");
  });
});

describe("Memory's doubts on the page (item 237w)", () => {
  const six = fact("f6", "Open until 6", "disputed", { kind: "owner" }, { disputes: "f7" });
  const seven = fact("f7", "Open until 8", "disputed", { kind: "owner" }, { disputes: "f6" });
  const facts = [fact("f1", "Closed on Mondays"), six, fact("f5", "Web site in 3 weeks", "stale"), seven];
  /** Calls that answer a pick with `answer`, or reject with `code`, and refuse everything else. */
  const picking = (answer: { code: string } | { fact: MemoryFact; overruled: MemoryFact }): MemoryCalls => {
    const no = async (): Promise<never> => {
      throw { code: "internal", message: "" };
    };
    return {
      memoryRemember: no, memoryConfirm: no, memoryCorrect: no, memoryForget: no,
      memoryPick: async () => {
        if ("code" in answer) throw { code: answer.code, message: "the runtime's words" };
        return answer;
      },
    };
  };

  it("shows two facts that disagree together, once, apart from what the team uses", () => {
    const g = groupFacts(facts);
    expect(g.known.map((f) => f.id)).toEqual(["f1"]);
    expect(g.pairs.map(([a, b]) => [a.id, b.id])).toEqual([["f6", "f7"]]);
    expect(g.check.map((f) => f.id)).toEqual(["f5"]);
    expect(g.waiting).toEqual([]);
  });

  it("shows a disputed fact whose other side is missing, or does not name it back, to be checked, never as a pair", () => {
    expect(groupFacts([six]).check.map((f) => f.id)).toEqual(["f6"]);
    expect(groupFacts([six, { ...seven, disputes: "f1" }]).pairs).toEqual([]);
    expect(groupFacts([six, { ...seven, status: "confirmed", disputes: null }]).check.map((f) => f.id)).toEqual(["f6"]);
    expect(groupFacts([{ ...six, disputes: "f6" }]).check.map((f) => f.id)).toEqual(["f6"]);
  });

  it("puts the side the owner did not pick apart, never with what the team uses", () => {
    const g = groupFacts([fact("f6", "Open until 6", "overruled"), fact("f7", "Open until 8")]);
    expect(g.overruled.map((f) => f.id)).toEqual(["f6"]);
    expect(g.known.map((f) => f.id)).toEqual(["f7"]);
  });

  it("a pick puts both sides in their places from the runtime's answer", async () => {
    const step = await memoryDo(picking({ fact: { ...seven, status: "confirmed", disputes: null }, overruled: { ...six, status: "overruled", disputes: null } }), facts, { what: "pick", fact: "f7" });
    expect(step.action).toEqual({ type: "done", what: "pick" });
    expect(step.reread).toBe(false);
    expect(step.facts.map((f) => [f.id, f.status])).toEqual([["f1", "confirmed"], ["f6", "overruled"], ["f5", "stale"], ["f7", "confirmed"]]);
  });

  it("a refused pick leaves both in doubt exactly as they were, and says so", async () => {
    for (const code of ["owner_only", "approval_required", "signed_out"]) {
      const step = await memoryDo(picking({ code }), facts, { what: "pick", fact: "f7" });
      expect(step.facts, code).toEqual(facts);
      expect(step.action, code).toEqual({ type: "failed", message: t("memory.doubt.refused") });
      expect(groupFacts(step.facts).pairs, code).toHaveLength(1);
    }
    // A fact that is gone, or not disputed any more, says the same and reads the list again to see how things stand.
    for (const code of ["not_found", "wrong_state"]) {
      const step = await memoryDo(picking({ code }), facts, { what: "pick", fact: "f7" });
      expect(step.facts, code).toEqual(facts);
      expect(step.reread, code).toBe(true);
    }
  });

  it("a pick of words kept before memory refused them says why and how to remove them, never to try again", async () => {
    for (const [code, key] of [["looks_like_password", "memory.refuse.kept_looks_like_password"], ["looks_like_card_number", "memory.refuse.kept_looks_like_card_number"], ["looks_like_id_number", "memory.refuse.kept_looks_like_id_number"]] as const) {
      const step = await memoryDo(picking({ code }), facts, { what: "pick", fact: "f7" });
      expect(step.facts, code).toEqual(facts);
      expect(step.action, code).toEqual({ type: "failed", message: t(key) });
      expect(step.reread, code).toBe(false);
      expect(groupFacts(step.facts).pairs, code).toHaveLength(1);
    }
  });

  it("tells kept words that look private from others, for the Forget the doubt card offers beside them", () => {
    expect(keptLooksPrivate("Ships in 2 days, PIN 4821")).toBe(true);
    expect(keptLooksPrivate("Pay to card 4111 1111 1111 1111")).toBe(true);
    expect(keptLooksPrivate("Owner's ID 1-2345-67890-12-1")).toBe(true);
    expect(keptLooksPrivate("Open until 8")).toBe(false);
    // Too long to be a fact's words is not a kind of private words.
    expect(keptLooksPrivate("x".repeat(MAX_TEXT + 1))).toBe(false);
    // The kind, which the doubt card says beside a side the API says nothing of (made-up numbers).
    expect(["Ships in 2 days, PIN 4821", "Pay to card 4111 1111 1111 1111", "Owner's ID 1-2345-67890-12-1", "Open until 8", "x".repeat(MAX_TEXT + 1)].map(keptPrivateReason))
      .toEqual(["looks_like_password", "looks_like_card_number", "looks_like_id_number", null, null]);
  });

  it("a pick whose answer was lost says it could not be confirmed, changes nothing shown, and reads the list again", async () => {
    for (const code of ["unavailable", "offline"]) {
      const step = await memoryDo(picking({ code }), facts, { what: "pick", fact: "f7" });
      expect(step.facts, code).toEqual(facts);
      expect(step.action, code).toEqual({ type: "failed", message: t("memory.doubt.lost") });
      expect(step.reread, code).toBe(true);
    }
  });
});

describe("a fact the team keeps but does not use for its words (item 378)", () => {
  /** A fact kept before item 364 whose words the API names as not used, as `memory.list` reads it. */
  const kept = (id: string, status: MemoryFact["status"], notUsed: MemoryFact["notUsed"] = "looks_like_password", over: Partial<MemoryFact> = {}) =>
    fact(id, `Door PIN 4821 (${id})`, status, { kind: "owner" }, { notUsed, ...over });
  /** Calls whose Forget answers that `id` is gone, and that refuse everything else. */
  const forgetting = (): MemoryCalls => {
    const no = async (): Promise<never> => {
      throw { code: "internal", message: "" };
    };
    return { memoryRemember: no, memoryConfirm: no, memoryPick: no, memoryCorrect: no, memoryForget: async (id) => ({ fact: id }) };
  };

  it("puts it in its own group whatever its state, never with what the team uses, waits on, checks or did not pick", () => {
    const strange = kept("f6", "archived" as MemoryFact["status"], "other");
    const facts = [fact("f1", "Closed on Mondays"), kept("f2", "confirmed"), kept("f3", "waiting", "looks_like_card_number"), kept("f4", "stale", "looks_like_id_number"), kept("f5", "overruled"), strange];
    const g = groupFacts(facts);
    expect(g.known.map((f) => f.id)).toEqual(["f1"]);
    expect(g.notUsed.map((f) => f.id)).toEqual(["f2", "f3", "f4", "f5", "f6"]);
    expect([...g.waiting, ...g.check, ...g.overruled, ...g.pairs.flat()]).toEqual([]);
  });

  it("keeps one side of a disagreement beside its other side, which the owner can still pick, and a side alone with the rest", () => {
    const six = kept("f6", "disputed", "looks_like_password", { disputes: "f7" });
    const seven = fact("f7", "Open until 8", "disputed", { kind: "owner" }, { disputes: "f6" });
    const g = groupFacts([six, seven]);
    expect(g.pairs.map(([a, b]) => [a.id, b.id])).toEqual([["f6", "f7"]]);
    expect(g.notUsed).toEqual([]);
    // Its other side gone, it is one more fact the team does not use, rather than one to check with Still true and Correct.
    expect(groupFacts([six]).notUsed.map((f) => f.id)).toEqual(["f6"]);
    expect(groupFacts([six]).check).toEqual([]);
    expect(groupFacts([seven]).check.map((f) => f.id)).toEqual(["f7"]);
  });

  it("says the reason in the words a refused It's true says of the same fact, in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(notUsedText("looks_like_password"), lang).toBe(t("memory.refuse.kept_looks_like_password"));
      expect(notUsedText("looks_like_card_number"), lang).toBe(t("memory.refuse.kept_looks_like_card_number"));
      expect(notUsedText("looks_like_id_number"), lang).toBe(t("memory.refuse.kept_looks_like_id_number"));
      expect(notUsedText("other"), lang).toBe(t("memory.notUsed.other"));
      for (const k of ["memory.notUsed.title", "memory.notUsed.note", "memory.notUsed.tag", "memory.notUsed.other", "memory.notUsed.forgetAsk", "memory.notUsed.forgetAskOther"] as const) expect(t(k).trim(), `${lang} ${k}`).not.toBe("");
    }
  });

  it("says of a reason this build cannot show that the fact is kept and not used, never that it is used", () => {
    expect(notUsedText("other")).toMatch(/doesn't use it/);
    expect(notUsedText("other")).not.toMatch(/password|card|ID number/i);
  });

  it("forgets it like any other fact: it leaves the list and every group, and nothing else moves", async () => {
    const facts = [fact("f1", "Closed on Mondays"), kept("f2", "confirmed"), kept("f3", "waiting", "looks_like_card_number")];
    const step = await memoryDo(forgetting(), facts, { what: "forget", fact: "f2" });
    expect(step.action).toEqual({ type: "done", what: "forget" });
    expect(step.facts.map((f) => f.id)).toEqual(["f1", "f3"]);
    expect(groupFacts(step.facts).notUsed.map((f) => f.id)).toEqual(["f3"]);
    expect(JSON.stringify(step.facts)).not.toContain("(f2)");
  });
});
