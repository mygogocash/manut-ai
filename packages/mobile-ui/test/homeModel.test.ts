// Home's rules without the drawing (src/screens/home/model.ts, item 337): the greeting by the person's own clock, the one
// Needs you card, the deck from a function per source, and when the composer may start a chat.
import { describe, expect, it } from "vitest";
import type { PhoneChat } from "../src/frame/model";
import { DECK_MAX, composerState, deckOf, greetName, needsCardOf, needsTarget, partOfDay, type CardSource, type DeckContext, type HomeCard } from "../src/screens/home/model";

const chat = (id: string, state: "working" | "needs_you" | "done", updatedAt: number, host = "mac0"): PhoneChat => ({ host, machine: null, row: { chat: id, title: `Chat ${id}`, state, updatedAt } });
const ctx = (chats: PhoneChat[] = []): DeckContext<null> => ({ chats, now: 0, multi: false, extra: null });
const card = (id: string, source = "test"): HomeCard => ({ id, source, title: id, go: null });

describe("the greeting", () => {
  // 20:00 UTC on 5 December 2026 is 03:00 on the 6th in Bangkok, 20:00 in London and 15:00 in New York.
  const at = Date.parse("2026-12-05T20:00:00Z");

  it("follows the clock of the zone it is given, not the shop's", () => {
    expect(partOfDay(at, "Asia/Bangkok")).toBe("morning");
    expect(partOfDay(at, "Europe/London")).toBe("evening");
    expect(partOfDay(at, "America/New_York")).toBe("afternoon");
    expect(partOfDay(Date.parse("2026-12-05T11:00:00Z"), "Asia/Bangkok")).toBe("evening");
  });

  it("turns over at noon and at six", () => {
    const day = (h: string) => partOfDay(Date.parse(`2026-12-05T${h}:00Z`), "UTC");
    expect([day("00:00"), day("11:59"), day("12:00"), day("17:59"), day("18:00"), day("23:59")]).toEqual(["morning", "morning", "afternoon", "afternoon", "evening", "evening"]);
  });

  it("reads the device's own zone when none is given", () => {
    expect(["morning", "afternoon", "evening"]).toContain(partOfDay(at));
  });

  it("greets a name only where there is one, and invents none", () => {
    expect(greetName("  Fon ")).toBe("Fon");
    expect(greetName("")).toBeNull();
    expect(greetName("   ")).toBeNull();
    expect(greetName(undefined)).toBeNull();
    expect(greetName(null)).toBeNull();
  });
});

describe("the Needs you card", () => {
  it("is absent when nothing waits", () => {
    expect(needsCardOf([chat("a", "working", 9), chat("b", "done", 8)])).toBeNull();
  });

  it("counts the chats that wait and names the oldest one's line", () => {
    // chats arrive newest first, as chatsOf gives them
    const card = needsCardOf([chat("new", "needs_you", 30), chat("busy", "working", 20), chat("old", "needs_you", 10)]);
    expect(card?.count).toBe(2);
    expect(card?.oldest.row.title).toBe("Chat old");
  });

  it("opens the oldest one's chat, one ask or several", () => {
    const one = needsCardOf([chat("only", "needs_you", 5, "macB")]);
    const many = needsCardOf([chat("new", "needs_you", 9), chat("old", "needs_you", 1, "macB")]);
    expect(needsTarget(one!)).toEqual({ host: "macB", chat: "only" });
    expect(needsTarget(many!)).toEqual({ host: "macB", chat: "old" });
  });
});

describe("the deck", () => {
  it("is the cards of each source, in the sources' order", () => {
    const a: CardSource<null> = () => [card("a1"), card("a2")];
    const b: CardSource<null> = () => [card("b1")];
    expect(deckOf([a, b], ctx()).map((c) => c.id)).toEqual(["a1", "a2", "b1"]);
  });

  it("hands every source the same context, so a later source (the morning brief) needs nothing else", () => {
    const seen: DeckContext<null>[] = [];
    const spy: CardSource<null> = (c) => (seen.push(c), []);
    const c = ctx([chat("x", "done", 1)]);
    deckOf([spy, spy], c);
    expect(seen).toEqual([c, c]);
  });

  it("shows a card once, the first source's winning", () => {
    const first: CardSource<null> = () => [{ ...card("same"), title: "first" }];
    const second: CardSource<null> = () => [{ ...card("same"), title: "second" }, card("other")];
    expect(deckOf([first, second], ctx()).map((c) => c.title)).toEqual(["first", "other"]);
  });

  it("leaves out a source that fails and still shows the rest", () => {
    const bad: CardSource<null> = () => {
      throw new Error("a source broke");
    };
    expect(deckOf([bad, () => [card("ok")]], ctx()).map((c) => c.id)).toEqual(["ok"]);
  });

  it("is a stack to swipe through, not a feed", () => {
    const many: CardSource<null> = () => Array.from({ length: 40 }, (_, i) => card(`c${i}`));
    expect(deckOf([many], ctx())).toHaveLength(DECK_MAX);
  });

  it("is empty with no sources", () => {
    expect(deckOf([], ctx())).toEqual([]);
  });
});

describe("the composer", () => {
  it("starts a chat where one may be started, and says why not where it may not", () => {
    expect(composerState(true)).toBe("start");
    expect(composerState(false)).toBe("reason");
  });
});
