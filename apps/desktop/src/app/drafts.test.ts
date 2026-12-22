// What a draft holds once a send has taken its words (item 248, app/drafts.ts `leftOfDraft`): the box that sent them and Home's
// own bookkeeping both ask it, so words typed while a slow send was on its way are never cleared with the ones that went.
import { afterEach, describe, expect, it } from "vitest";
import { cutDraft, DRAFT_CAP, MAX_OTHER_DRAFTS } from "./draftCut";
import { draftShop, setDraftShop } from "./draftScope";
import { adoptedDraft, adoptedFit, allDrafts, allUnsentWords, clearDrafts, draftLeftOut, draftLineage, draftRev, dropUnsentWords, forgetDrafts, getDraft, leftOfAdopted, leftOfDraft, leftOfReopened, leftOutKeys, loadDrafts, markLeftOut, MAX_DRAFT, onDraftAdopt, onDraftChange, otherDrafts, pinDraftRev, putWordsBack, setDraft, setDraftLeftOut, setUnsentWords, settleSent, syncDraftLineage, unsentWordsOf, wordsBack } from "./drafts";

describe("leftOfDraft", () => {
  it("is empty when nothing was typed since: the send took everything", () => {
    expect(leftOfDraft("price this shelf", "price this shelf")).toBe("");
    expect(leftOfDraft("", "")).toBe("");
  });

  it("keeps words typed after the sent ones, without the gap between the two", () => {
    expect(leftOfDraft("first", "first\nsecond")).toBe("second");
    expect(leftOfDraft("first", "first second")).toBe("second");
    expect(leftOfDraft("first", "first\n\n  second line\nthird")).toBe("second line\nthird");
    expect(leftOfDraft("first", "firstsecond")).toBe("second");
  });

  it("is empty when only a gap was typed since, or the person cleared the box", () => {
    expect(leftOfDraft("first", "first\n")).toBe("");
    expect(leftOfDraft("first", "first   ")).toBe("");
    expect(leftOfDraft("first", "")).toBe("");
  });

  it("keeps whatever the person made of the sent words, since nothing they typed may be dropped", () => {
    // edited inside the sent words, or replaced
    expect(leftOfDraft("first", "firs t")).toBe("firs t");
    expect(leftOfDraft("first", "something else")).toBe("something else");
    // cut short: what is there is theirs
    expect(leftOfDraft("first", "fir")).toBe("fir");
  });

  it("keeps all of what was typed after a send of files alone, which took no words", () => {
    expect(leftOfDraft("", "next one")).toBe("next one");
    expect(leftOfDraft("", "  next one")).toBe("next one");
  });
});

// A box that opened again while a send was on its way holds the words that went, as the draft did when it read it, and takes them out by their
// text once the send ends (item 324). It takes them as whole words only: a message that begins with the same letters is not theirs (item 361,
// CodeRabbit on #1096).
describe("leftOfReopened", () => {
  it("is empty when the box still holds just the words that went, or only a gap after them", () => {
    expect(leftOfReopened("Hi", "Hi")).toBe("");
    expect(leftOfReopened("Hi", "Hi ")).toBe("");
    expect(leftOfReopened("Hi", "Hi\n\n")).toBe("");
  });

  it("keeps what was typed after the words that went, without the gap between the two", () => {
    expect(leftOfReopened("Translate a message", "Translate a message Next")).toBe("Next");
    expect(leftOfReopened("Hi", "Hi\nthere")).toBe("there");
    expect(leftOfReopened("Hi", "Hi\n\n  there\nand more")).toBe("there\nand more");
  });

  it("keeps a message that only begins with the same letters, whole: it is not the words that went", () => {
    expect(leftOfReopened("Hi", "High priority")).toBe("High priority");
    expect(leftOfReopened("Hi", "Hi!")).toBe("Hi!");
    expect(leftOfReopened("first", "firstsecond")).toBe("firstsecond");
  });

  it("takes sent words that end in a gap themselves, whatever follows them", () => {
    expect(leftOfReopened("Hi ", "Hi there")).toBe("there");
    expect(leftOfReopened("Hi\n", "Hi\nthere")).toBe("there");
  });

  it("keeps whatever the person made of the words that went", () => {
    // edited inside them, cut short, or replaced
    expect(leftOfReopened("first", "firs t")).toBe("firs t");
    expect(leftOfReopened("first", "fir")).toBe("fir");
    expect(leftOfReopened("first", "something else")).toBe("something else");
    expect(leftOfReopened("first", "")).toBe("");
  });

  it("takes nothing out for a send that took no words, and trims nothing the person typed", () => {
    expect(leftOfReopened("", "  next one")).toBe("  next one");
    expect(leftOfReopened("   ", "next one")).toBe("next one");
  });
});

describe("leftOfAdopted", () => {
  it("removes the sent tail after an adopted workspace prefix and preserves the workspace draft and appended words", () => {
    expect(leftOfAdopted("own", "Hi", "own\n\nHi")).toBe("own");
    expect(leftOfAdopted("own", "Hi", "own\n\nHi there")).toBe("own\n\nthere");
    expect(leftOfAdopted("Hi from a", "Hi", "Hi from a\n\nHi there")).toBe("Hi from a\n\nthere");
    expect(leftOfAdopted("own", "Hi", "own\n\nHigh priority", true)).toBe("own\n\nHigh priority");
    expect(leftOfAdopted("own", "Hi", "own\n\nHi there", true)).toBe("own\n\nthere");
    expect(leftOfAdopted("own", "   ", "own\n\nHi")).toBe("own\n\nHi");
    expect(leftOfAdopted("own", "Hi", "edited\n\nHi")).toBe("edited\n\nHi");
  });

  it("handles a truncated adopted draft and leaves a full-cap workspace draft untouched", () => {
    const near = "a".repeat(DRAFT_CAP - 3);
    expect(leftOfAdopted(near, "xy", `${near}\n\nx`)).toBe(near);
    const full = "a".repeat(DRAFT_CAP);
    expect(leftOfAdopted(full, "xy", full)).toBe(full);
    expect(adoptedFit(full, "xy")).toBeNull();
  });

  it("settles the adopted tail when the workspace draft is pure whitespace up to DRAFT_CAP", () => {
    const fullSpaces = " ".repeat(DRAFT_CAP);
    expect(adoptedFit(fullSpaces, "Hi")).toEqual({ prefix: fullSpaces, sentInBox: "Hi", fit: `${fullSpaces}Hi` });
    expect(leftOfAdopted(fullSpaces, "Hi", `${fullSpaces}Hi`)).toBe(fullSpaces);
    expect(leftOfAdopted(fullSpaces, "Hi", `${fullSpaces}Hi there`)).toBe(`${fullSpaces}there`);

    const almostSpaces = " ".repeat(DRAFT_CAP - 1);
    expect(leftOfAdopted(almostSpaces, "Hi", `${almostSpaces}\nHi`)).toBe(almostSpaces);
    expect(leftOfAdopted(almostSpaces, "Hi", `${almostSpaces}\nHi there`)).toBe(`${almostSpaces}\nthere`);
  });

  it("returns null and leaves text unchanged when only leading whitespace of sent survived cutDraft", () => {
    const own = "a".repeat(DRAFT_CAP - 3);
    expect(adoptedFit(own, "  Hi")).toBeNull();
    const boxText = `${own}\n\n `;
    expect(leftOfAdopted(own, "  Hi", boxText, false)).toBe(boxText);
    expect(leftOfAdopted(own, "  Hi", boxText, true)).toBe(boxText);
  });
});

describe("draftLineage and syncDraftLineage", () => {
  afterEach(clearDrafts);

  it("carries surviving older revisions across appends, drops trimmed ones, and advances rev on touched identical text", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "Hi");
    const r1 = draftRev("buddy");
    expect(draftLineage("buddy")).toEqual(new Map([[r1, "Hi"]]));
    // Appending keeps r1's prefix in lineage alongside the new rev
    const live = draftLineage("buddy");
    setDraft("buddy", "Hi again");
    const r2 = draftRev("buddy");
    syncDraftLineage("buddy", live, "shop-a", false);
    expect(draftLineage("buddy")).toEqual(
      new Map([
        [r1, "Hi"],
        [r2, "Hi again"],
      ]),
    );
    // Identical replacement (`touched = true`) advances draftRev even though text is unchanged
    setDraft("buddy", "Hi");
    const before = draftRev("buddy");
    syncDraftLineage("buddy", new Map(), "shop-a", true);
    const after = draftRev("buddy");
    expect(after).toBeGreaterThan(before);
    expect(draftLineage("buddy")).toEqual(new Map([[after, "Hi"]]));
    // Returned map is a defensive clone and forgetDrafts clears lineage
    const clone = draftLineage("buddy");
    clone.clear();
    expect(draftLineage("buddy").size).toBe(1);
    forgetDrafts();
    expect(draftLineage("buddy")).toEqual(new Map());
  });

  it("caps lineage at 20 revisions per slot (limit plus one), evicting the oldest non-current revision", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "a".repeat(25));
    const curRev = draftRev("buddy");
    // Build 21 valid prefix entries including curRev: oldest synthetic rev (1000) should be evicted.
    const live = new Map<number, string>();
    for (let i = 0; i < 20; i += 1) live.set(1000 + i, "a".repeat(i + 1));
    live.set(curRev, "a".repeat(25));
    expect(live.size).toBe(21);
    syncDraftLineage("buddy", live, "shop-a", false);
    const kept = draftLineage("buddy");
    expect(kept.size).toBe(20);
    expect(kept.has(1000)).toBe(false);
    expect(kept.get(curRev)).toBe("a".repeat(25));
    for (let i = 1; i < 20; i += 1) expect(kept.get(1000 + i)).toBe("a".repeat(i + 1));
  });

  it("protects a pinned revision from MAX_LINEAGE eviction until unpinned, and clears pins on forgetDrafts and clearDrafts", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "a".repeat(25));
    const curRev = draftRev("buddy");
    const unpin = pinDraftRev(1000);
    const live = new Map<number, string>();
    for (let i = 0; i < 20; i += 1) live.set(1000 + i, "a".repeat(i + 1));
    live.set(curRev, "a".repeat(25));
    syncDraftLineage("buddy", live, "shop-a", false);
    const whilePinned = draftLineage("buddy");
    expect(whilePinned.size).toBe(20);
    expect(whilePinned.has(1000)).toBe(true);
    expect(whilePinned.has(1001)).toBe(false);
    expect(whilePinned.get(curRev)).toBe("a".repeat(25));
    // Unpinning allows the next cap eviction to drop 1000 (and a second unpin call is a no-op).
    unpin();
    unpin();
    const live2 = new Map<number, string>([[1000, "a"], ...Array.from({ length: 19 }, (_, i) => [2000 + i, "a".repeat(i + 2)] as const), [curRev, "a".repeat(25)]]);
    syncDraftLineage("buddy", live2, "shop-a", false);
    expect(draftLineage("buddy").has(1000)).toBe(false);

    // forgetDrafts and clearDrafts clear pinned revisions too.
    pinDraftRev(3000);
    forgetDrafts();
    setDraft("buddy", "a".repeat(25));
    const rAfterForget = draftRev("buddy");
    const live3 = new Map<number, string>([[3000, "a"], ...Array.from({ length: 19 }, (_, i) => [3001 + i, "a".repeat(i + 2)] as const), [rAfterForget, "a".repeat(25)]]);
    syncDraftLineage("buddy", live3, "shop-a", false);
    expect(draftLineage("buddy").has(3000)).toBe(false);

    pinDraftRev(4000);
    clearDrafts();
    setDraftShop("shop-a");
    setDraft("buddy", "a".repeat(25));
    const rAfterClear = draftRev("buddy");
    const live4 = new Map<number, string>([[4000, "a"], ...Array.from({ length: 19 }, (_, i) => [4001 + i, "a".repeat(i + 2)] as const), [rAfterClear, "a".repeat(25)]]);
    syncDraftLineage("buddy", live4, "shop-a", false);
    expect(draftLineage("buddy").has(4000)).toBe(false);
  });
});

// A draft's revision says whether anything has written it since (item 361, CodeRabbit on #1096): a send that ends after its box has gone settles the
// draft the box left only while that is so. What the draft holds cannot say it: a draft typed anew can be the very same words, and a replacement
// can begin with the words that went.
describe("draftRev", () => {
  afterEach(clearDrafts);

  it("is nothing for a draft that is not there, and changes each time its words change, but not when they are written as they were", () => {
    setDraftShop("shop-a");
    expect(draftRev("buddy", "shop-a")).toBe(0);
    setDraft("buddy", "first", "shop-a");
    const first = draftRev("buddy", "shop-a");
    expect(first).toBeGreaterThan(0);
    setDraft("buddy", "first", "shop-a");
    expect(draftRev("buddy", "shop-a")).toBe(first);
    setDraft("buddy", "first second", "shop-a");
    expect(draftRev("buddy", "shop-a")).not.toBe(first);
  });

  it("is new for the same words written again after the draft was cleared", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "Hi", "shop-a");
    const was = draftRev("buddy", "shop-a");
    setDraft("buddy", "", "shop-a");
    expect(draftRev("buddy", "shop-a")).toBe(0);
    setDraft("buddy", "Hi", "shop-a");
    expect(draftRev("buddy", "shop-a")).not.toBe(was);
  });

  it("is each chat's own in each workspace, and a write to one does not change another's", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "words", "shop-a");
    setDraft("buddy", "words", "shop-b");
    setDraft("friren", "words", "shop-a");
    const seen = [draftRev("buddy", "shop-a"), draftRev("buddy", "shop-b"), draftRev("friren", "shop-a")];
    setDraft("buddy", "more words", "shop-b");
    expect([draftRev("buddy", "shop-a"), draftRev("friren", "shop-a")]).toEqual([seen[0], seen[2]]);
    expect(draftRev("buddy", "shop-b")).not.toBe(seen[1]);
  });

  it.each([0, 1])("marks an adopted draft only when the joined words exceed the cap by one (%i over)", (over) => {
    const own = "x".repeat(DRAFT_CAP - 3);
    setDraft("buddy", own, "shop-a");
    setDraft("buddy", "猫" + "y".repeat(over));
    setDraftShop("shop-a");
    expect(getDraft("buddy")).toBe(own + "\n\n猫");
    expect(draftLeftOut("buddy")).toBe(over === 1);
    expect(draftLeftOut("buddy", "shop-b")).toBe(false);
  });

  it("goes with a draft filed under none to the first workspace learnt, and is new where its words joined a draft that workspace had", () => {
    setDraft("buddy", "typed before");
    setDraft("friren", "typed before");
    const moved = draftRev("buddy", "");
    // the workspace already had words of its own for one of the two chats
    setDraft("friren", "own words", "shop-a");
    const joined = draftRev("friren", "shop-a");
    setDraftShop("shop-a");
    expect(draftRev("buddy", "shop-a")).toBe(moved);
    expect(getDraft("friren", "shop-a")).toBe("own words\n\ntyped before");
    expect(draftRev("friren", "shop-a")).not.toBe(joined);
    // a box that named none when it began still means the workspace that took the words
    expect(draftRev("buddy", "")).toBe(moved);
  });

  it("is new for a draft put back at a boot, and for one put back in front of a file's words", () => {
    setDraftShop("shop-a");
    loadDrafts({ buddy: "saved" }, [], { friren: "words of a file" }, { shop: "shop-a" });
    expect(draftRev("buddy", "shop-a")).toBeGreaterThan(0);
    expect(draftRev("friren", "shop-a")).toBeGreaterThan(0);
  });
});

// A send that ends after its box has gone settles the draft the box left (item 361, `settleSent`): the words that went must not come back from
// it, and a draft that anything else has written since is not the send's to change.
describe("settleSent", () => {
  afterEach(clearDrafts);
  const rev = (key = "buddy", shop = "shop-a") => draftRev(key, shop);

  it("takes the words that went out of the draft the box left, and keeps what was typed after them", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "first");
    settleSent("buddy", "first", rev(), "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("");
    setDraft("buddy", "first second");
    settleSent("buddy", "first", rev(), "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("second");
  });

  it("changes only the draft of the workspace it names, which need not be the one that is open", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "same words", "shop-a");
    setDraft("buddy", "same words", "shop-b");
    // a send that began in shop-b ends while shop-a is shown
    settleSent("buddy", "same words", rev("buddy", "shop-b"), "shop-b");
    expect(getDraft("buddy", "shop-b")).toBe("");
    expect(getDraft("buddy", "shop-a")).toBe("same words");
    settleSent("buddy", "same words", rev("buddy", "shop-a"), "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("");
  });

  it("leaves a draft that is not the one the box left, as another box wrote it or the sender has settled it already", () => {
    setDraftShop("shop-a");
    // the box left "Hi Hi", the sender took the first "Hi" itself, and a second taking would take the one typed since
    setDraft("buddy", "Hi Hi");
    const left = rev();
    setDraft("buddy", "Hi");
    settleSent("buddy", "Hi", left, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("Hi");
    // a draft written meanwhile by a box of the chat that was then left too
    setDraft("buddy", "first");
    const before = rev();
    setDraft("buddy", "something new");
    settleSent("buddy", "first", before, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("something new");
  });

  it("leaves a draft that was written since even when it is the very words that went, or begins with them", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "Hi");
    const left = rev();
    // cleared and typed again: the same words, and not the draft the send took them from
    setDraft("buddy", "");
    setDraft("buddy", "Hi");
    settleSent("buddy", "Hi", left, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("Hi");
    // replaced by a message that merely begins with them
    setDraft("buddy", "High priority");
    settleSent("buddy", "Hi", left, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("High priority");
  });

  it("is a second delivery that does nothing: the draft it leaves is not the one it was told of", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "Hi Hi");
    const left = rev();
    settleSent("buddy", "Hi", left, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("Hi");
    settleSent("buddy", "Hi", left, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("Hi");
  });

  it("changes nothing for a draft that was empty when the box left it, whatever was typed since", () => {
    setDraftShop("shop-a");
    const left = rev();
    expect(left).toBe(0);
    settleSent("buddy", "Hi", left, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("");
    setDraft("buddy", "typed since");
    settleSent("buddy", "typed", left, "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("typed since");
  });

  it("still takes the words of a box that named none when it began, once a workspace has been learnt", () => {
    setDraft("buddy", "typed before");
    const left = draftRev("buddy", "");
    setDraftShop("shop-a");
    settleSent("buddy", "typed before", left, "");
    expect(getDraft("buddy", "shop-a")).toBe("");
  });

  it("takes all of a send that is longer than a draft holds, and only that: one more than the limit, the limit, and one under", () => {
    setDraftShop("shop-a");
    for (const extra of [1, 0, -1]) {
      const sent = "x".repeat(DRAFT_CAP + extra);
      // what the box left is the box's text cut to what a draft holds
      setDraft("buddy", sent);
      settleSent("buddy", sent, rev(), "shop-a");
      expect(getDraft("buddy", "shop-a")).toBe("");
    }
    // the words typed after a paste past the limit are past it as well, and were never in the draft
    const sent = "y".repeat(DRAFT_CAP);
    setDraft("buddy", `${sent} typed after`);
    settleSent("buddy", sent, rev(), "shop-a");
    expect(getDraft("buddy", "shop-a")).toBe("");
  });
});

describe("wordsBack", () => {
  it("is what the person typed when no file's words are put back, and nothing when that is only a gap", () => {
    expect(wordsBack([], "then summarise it")).toEqual({ text: "then summarise it", cut: false });
    expect(wordsBack([], "  ")).toEqual({ text: "", cut: false });
  });

  it("puts the files' words in front, in the order they were made, then what was typed after them, all of it when it fits", () => {
    expect(wordsBack(["first file", "second file"], "then summarise")).toEqual({ text: "first file\n\nsecond file\n\nthen summarise", cut: false });
    expect(wordsBack(["first file"], "   ")).toEqual({ text: "first file", cut: false });
  });

  it("keeps a short typed follow-up whole beside a converted file over the limit, and the file's words give way", () => {
    const typed = "then summarise it";
    const { text, cut } = wordsBack(["a".repeat(MAX_DRAFT + 1)], typed);
    expect(text).toHaveLength(MAX_DRAFT);
    expect(text.endsWith(`\n\n${typed}`)).toBe(true);
    expect(text.startsWith("a".repeat(100))).toBe(true);
    // and it is said that some of the file's words did not fit
    expect(cut).toBe(true);
    // however far over the limit the file goes, the follow-up is the same and whole
    const huge = wordsBack(["a".repeat(3 * MAX_DRAFT)], typed);
    expect(huge.text.endsWith(`\n\n${typed}`)).toBe(true);
    expect(huge.text).toHaveLength(MAX_DRAFT);
    // two files over the limit: the follow-up still comes after, whole
    const two = wordsBack(["a".repeat(MAX_DRAFT + 1), "b".repeat(MAX_DRAFT + 1)], typed);
    expect(two.text.endsWith(`\n\n${typed}`)).toBe(true);
    expect(two.text).not.toContain("b");
  });

  it("keeps a typed follow-up whole in a Thai, multi-line message too, with a file over the limit before it", () => {
    const typed = "สรุปให้หน่อย\nแล้วแปลเป็นอังกฤษ";
    const { text } = wordsBack(["ก".repeat(MAX_DRAFT + 1)], typed);
    expect(text.endsWith(`\n\n${typed}`)).toBe(true);
    expect([...text]).toHaveLength(MAX_DRAFT);
  });

  it("fills the draft with the files' words when nothing was typed after them, and says some did not fit", () => {
    expect(wordsBack(["a".repeat(MAX_DRAFT + 1)], "")).toEqual({ text: "a".repeat(MAX_DRAFT), cut: true });
    // each file past the draft's size alone: the first fills it and the second goes with its chip
    expect(wordsBack(["a".repeat(MAX_DRAFT + 1), "b".repeat(MAX_DRAFT + 1)], "")).toEqual({ text: "a".repeat(MAX_DRAFT), cut: true });
  });

  it("says nothing was left out when what did not fit was only a gap", () => {
    expect(wordsBack(["a".repeat(MAX_DRAFT - 2), "  \n\n "], "")).toMatchObject({ cut: false });
  });

  it("leaves the person's words as they are when they leave no room for any file's, and says the file's did not fit", () => {
    const typed = "x".repeat(MAX_DRAFT - 1);
    expect(wordsBack(["a".repeat(MAX_DRAFT + 1)], typed)).toEqual({ text: typed, cut: true });
  });

  it("counts the room as the box does, in code points, so a typed follow-up of emoji leaves the file as much as it can have", () => {
    // 9,000 emoji are 18,000 UTF-16 units and 9,000 code points: the file gets the other 10,998 code points, and no more
    const typed = "\u{1F600}".repeat(9_000);
    const { text, cut } = wordsBack(["a".repeat(MAX_DRAFT + 1)], typed);
    expect(cut).toBe(true);
    expect([...text]).toHaveLength(MAX_DRAFT);
    expect(text.endsWith(`\n\n${typed}`)).toBe(true);
    expect(text.startsWith("a".repeat(10_998) + "\n\n")).toBe(true);
    // what is written back is what the store holds: the draft's own cut takes nothing more
    expect(cutDraft(text)).toBe(text);
  });

  it("never leaves half of a pair at the end of the files' words", () => {
    const { text, cut } = wordsBack(["\u{1F600}".repeat(MAX_DRAFT + 1)], "x");
    expect(cut).toBe(true);
    expect(text.endsWith("\u{1F600}\n\nx")).toBe(true);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(text)).toBe(false);
    expect([...text]).toHaveLength(MAX_DRAFT);
  });

  it("says so when the person's own words are past a whole draft by themselves, which is the one cut it cannot avoid", () => {
    const typed = "x".repeat(MAX_DRAFT + 5);
    expect(wordsBack([], typed)).toEqual({ text: "x".repeat(MAX_DRAFT), cut: true });
    expect(wordsBack(["a file"], typed)).toEqual({ text: "x".repeat(MAX_DRAFT), cut: true });
  });
});

describe("putWordsBack: the draft and the note that some of its words were left out", () => {
  afterEach(clearDrafts);

  it("writes the draft in one go and notes the chat when some of the files' words did not fit", () => {
    putWordsBack("kami", ["a".repeat(MAX_DRAFT + 1)], "then summarise it");
    expect(getDraft("kami")).toBe("a".repeat(MAX_DRAFT - "then summarise it".length - 2) + "\n\nthen summarise it");
    expect(draftLeftOut("kami")).toBe(true);
    // another chat has no note
    expect(draftLeftOut("friren")).toBe(false);
  });

  it("notes nothing when everything fits", () => {
    putWordsBack("kami", ["first file"], "then summarise it");
    expect(getDraft("kami")).toBe("first file\n\nthen summarise it");
    expect(draftLeftOut("kami")).toBe(false);
  });

  it("keeps the note while the draft is as it was put back, and forgets it as soon as the draft changes", () => {
    putWordsBack("kami", ["a".repeat(MAX_DRAFT + 1)], "");
    // the box writes the draft it opens with back as it mounts: the same words are no change
    setDraft("kami", getDraft("kami"));
    expect(draftLeftOut("kami")).toBe(true);
    // a word taken out, the box emptied, or another draft put in: each is a change
    setDraft("kami", getDraft("kami").slice(0, 100));
    expect(draftLeftOut("kami")).toBe(false);
    putWordsBack("kami", ["a".repeat(MAX_DRAFT + 1)], "");
    expect(draftLeftOut("kami")).toBe(true);
    setDraft("kami", "");
    expect(draftLeftOut("kami")).toBe(false);
  });

  it("puts a second leave over the first: the note is for the draft as it is now", () => {
    putWordsBack("kami", ["a".repeat(MAX_DRAFT + 1)], "");
    putWordsBack("kami", ["short"], "");
    expect(getDraft("kami")).toBe("short");
    expect(draftLeftOut("kami")).toBe(false);
  });

  it("notes nothing for a draft that came to nothing", () => {
    putWordsBack("kami", ["   "], "  ");
    expect(getDraft("kami")).toBe("");
    expect(draftLeftOut("kami")).toBe(false);
  });

  it("can be put back on a draft that is the one put back again, and never on an empty one", () => {
    putWordsBack("kami", ["a".repeat(MAX_DRAFT + 1)], "");
    const back = getDraft("kami");
    setDraft("kami", "a prompt on show");
    expect(draftLeftOut("kami")).toBe(false);
    setDraft("kami", back);
    markLeftOut("kami");
    expect(draftLeftOut("kami")).toBe(true);
    markLeftOut("nobody");
    expect(draftLeftOut("nobody")).toBe(false);
  });

  it("sets or clears the left-out mark without changing draft text, emits snapshots only on change, and ignores an empty draft", () => {
    setDraft("kami", "kept text");
    let changes = 0;
    const off = onDraftChange(() => (changes += 1));
    setDraftLeftOut("kami", true);
    expect(draftLeftOut("kami")).toBe(true);
    expect(getDraft("kami")).toBe("kept text");
    expect(changes).toBe(1);
    setDraftLeftOut("kami", true);
    expect(changes).toBe(1);
    setDraftLeftOut("kami", false);
    expect(draftLeftOut("kami")).toBe(false);
    expect(getDraft("kami")).toBe("kept text");
    expect(changes).toBe(2);
    setDraftLeftOut("kami", false);
    expect(changes).toBe(2);
    // empty draft: setting true or false is a no-op
    setDraftLeftOut("nobody", true);
    expect(draftLeftOut("nobody")).toBe(false);
    expect(changes).toBe(2);
    off();
  });

  it("is listed for the restart snapshot while the draft is the one put back, and comes back with it", () => {
    putWordsBack("kami", ["a".repeat(MAX_DRAFT + 1)], "then summarise it");
    expect(leftOutKeys()).toEqual(["kami"]);
    const saved = { kami: getDraft("kami") };
    clearDrafts();
    loadDrafts(saved, ["kami"]);
    expect(draftLeftOut("kami")).toBe(true);
    // the first change clears it, as before a restart
    setDraft("kami", "then summarise");
    expect(leftOutKeys()).toEqual([]);
  });
});

describe("unsent words: a file made by Attach as file, unsent when the app goes (item 324)", () => {
  afterEach(clearDrafts);

  it("are kept beside the draft, not in it, to what a draft holds with a sign that more was left out, and go when there are none", () => {
    setDraft("kami", "Summarise it");
    setUnsentWords("kami", ["a".repeat(30_000), "b".repeat(10)]);
    expect(getDraft("kami")).toBe("Summarise it");
    expect(allUnsentWords()).toEqual({ kami: "a".repeat(MAX_DRAFT) + "." });
    expect(unsentWordsOf("kami")).toHaveLength(MAX_DRAFT + 1);
    setUnsentWords("kami", []);
    expect(allUnsentWords()).toEqual({});
  });

  it("come back after a restart in front of the chat's draft, as leaving the chat puts them, and the box says the end was left out", () => {
    setUnsentWords("kami", ["a".repeat(30_000)]);
    const saved = { drafts: allDrafts(), words: allUnsentWords() };
    clearDrafts();
    loadDrafts({ kami: "Summarise it" }, [], saved.words);
    expect(getDraft("kami")).toBe(`${"a".repeat(MAX_DRAFT - "Summarise it".length - 2)}\n\nSummarise it`);
    expect(draftLeftOut("kami")).toBe(true);
    // a chat with no draft of its own gets the words alone
    clearDrafts();
    loadDrafts({}, [], { friren: "short words" });
    expect(getDraft("friren")).toBe("short words");
    expect(draftLeftOut("friren")).toBe(false);
  });

  it("still say some were left out when the kept part ends in a space and the words after it were dropped", () => {
    setUnsentWords("kami", [`${"a".repeat(MAX_DRAFT - 1)}\n\nb`]);
    const words = allUnsentWords();
    clearDrafts();
    loadDrafts({}, [], words);
    expect(getDraft("kami")).toBe(`${"a".repeat(MAX_DRAFT - 1)}\n`);
    expect(draftLeftOut("kami")).toBe(true);
    // only spaces past the limit: no words were lost, and nothing says so
    clearDrafts();
    setUnsentWords("kami", [`${"a".repeat(MAX_DRAFT)}   `]);
    expect(unsentWordsOf("kami")).toBe("a".repeat(MAX_DRAFT));
    const spaces = allUnsentWords();
    clearDrafts();
    loadDrafts({}, [], spaces);
    expect(draftLeftOut("kami")).toBe(false);
  });

  it("are each box's own: a box opened later for the same chat neither writes over nor takes away the words of one that was left", () => {
    setUnsentWords("kami", ["checking"], "old box");
    setUnsentWords("kami", ["new file"], "new box");
    expect(unsentWordsOf("kami")).toBe("checking\n\nnew file");
    // the old box's send is given its file: only the old box's entry goes
    setUnsentWords("kami", [], "old box");
    expect(allUnsentWords()).toEqual({ kami: "new file" });
    dropUnsentWords("kami");
    expect(allUnsentWords()).toEqual({});
  });

  it("do not touch a draft typed in this page load before the snapshot was read", () => {
    setDraft("kami", "typed now");
    loadDrafts({ kami: "older" }, [], { kami: "a".repeat(30_000) });
    expect(getDraft("kami")).toBe("typed now");
  });
});

// Item 361: a draft stays with its workspace. A member's key is the same in every workspace, so what is kept is kept under the workspace (a
// coding chat, which belongs to none, under its own key), and every function takes the workspace last, for a box that writes after a switch.
describe("drafts by workspace (item 361)", () => {
  afterEach(clearDrafts);

  it("keeps the same member's draft apart in each workspace, and shows the open workspace's own", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "in a");
    setDraft("kami", "kami in a");
    setDraftShop("shop-b");
    expect(getDraft("buddy")).toBe("");
    expect(allDrafts()).toEqual({});
    setDraft("buddy", "in b");
    expect(allDrafts()).toEqual({ buddy: "in b" });
    setDraftShop("shop-a");
    expect(getDraft("buddy")).toBe("in a");
    expect(allDrafts()).toEqual({ buddy: "in a", kami: "kami in a" });
    // emptying one workspace's draft leaves the other's
    setDraft("buddy", "");
    expect(getDraft("buddy", "shop-b")).toBe("in b");
  });

  it("keeps a coding chat's draft in every workspace: it belongs to none", () => {
    setDraftShop("shop-a");
    setDraft("agent:s1", "next step");
    setDraft("buddy", "in a");
    setDraftShop("shop-b");
    expect(getDraft("agent:s1")).toBe("next step");
    expect(allDrafts()).toEqual({ "agent:s1": "next step" });
    expect(otherDrafts()).toEqual({ "shop-a": { drafts: { buddy: "in a" } } });
  });

  it("keeps the mark of a draft put back short, and the unsent words of its files, with the workspace", () => {
    setDraftShop("shop-a");
    putWordsBack("buddy", ["f".repeat(MAX_DRAFT + 1)], "typed");
    setUnsentWords("buddy", ["file words"], "box");
    expect(draftLeftOut("buddy")).toBe(true);
    expect(unsentWordsOf("buddy")).toBe("file words");
    setDraftShop("shop-b");
    expect(draftLeftOut("buddy")).toBe(false);
    expect(unsentWordsOf("buddy")).toBe("");
    expect(leftOutKeys()).toEqual([]);
    expect(allUnsentWords()).toEqual({});
    // dropping or marking in the other workspace does not touch this one's
    dropUnsentWords("buddy");
    markLeftOut("buddy");
    setDraftShop("shop-a");
    expect(draftLeftOut("buddy")).toBe(true);
    expect(unsentWordsOf("buddy")).toBe("file words");
    expect(leftOutKeys()).toEqual(["buddy"]);
    expect(allUnsentWords()).toEqual({ buddy: "file words" });
  });

  it("files a write that names its workspace there, though another is open by then", () => {
    setDraftShop("shop-a");
    setDraftShop("shop-b");
    // what a box opened in shop-a writes late: its cleanup after a switch, and a send that fails after one
    setDraft("buddy", "late words", "shop-a");
    putWordsBack("kami", ["file words"], "typed", "shop-a");
    setUnsentWords("friren", ["unsent file"], "box", "shop-a");
    markLeftOut("buddy", "shop-a");
    expect(allDrafts()).toEqual({});
    expect(allUnsentWords()).toEqual({});
    expect(getDraft("buddy", "shop-a")).toBe("late words");
    expect(getDraft("kami", "shop-a")).toBe("file words\n\ntyped");
    expect(unsentWordsOf("friren", "shop-a")).toBe("unsent file");
    expect(draftLeftOut("buddy", "shop-a")).toBe(true);
    dropUnsentWords("friren", "shop-a");
    expect(unsentWordsOf("friren", "shop-a")).toBe("");
    setDraftShop("shop-a");
    expect(allDrafts()).toEqual({ buddy: "late words", kami: "file words\n\ntyped" });
  });

  it("tells every reader of a draft when another workspace is shown: the same key reads other words now", () => {
    let told = 0;
    const off = onDraftChange(() => (told += 1));
    setDraftShop("shop-a");
    setDraftShop("shop-b");
    // the same workspace again, and none, change nothing
    setDraftShop("shop-b");
    setDraftShop(null);
    off();
    expect(told).toBe(2);
  });

  it("forgets the workspace with the drafts, for a test that starts again", () => {
    setDraftShop("shop-a");
    setDraft("buddy", "in a");
    clearDrafts();
    expect(draftShop()).toBe("");
    expect(allDrafts()).toEqual({});
    expect(getDraft("buddy", "shop-a")).toBe("");
  });

  describe("what was kept before a workspace was known", () => {
    it("goes to the first workspace learnt, once: the next workspace shown has none of it, and a coding chat's is in both", () => {
      setDraft("buddy", "typed before the list");
      setDraft("agent:s1", "next step");
      putWordsBack("kami", ["f".repeat(MAX_DRAFT + 1)], "typed");
      setUnsentWords("friren", ["file words"], "box");
      setDraftShop("shop-a");
      expect(getDraft("buddy")).toBe("typed before the list");
      expect(draftLeftOut("kami")).toBe(true);
      expect(unsentWordsOf("friren")).toBe("file words");
      expect(Object.keys(allDrafts()).sort()).toEqual(["agent:s1", "buddy", "kami"]);
      setDraftShop("shop-b");
      expect(allDrafts()).toEqual({ "agent:s1": "next step" });
      expect(draftLeftOut("kami")).toBe(false);
      expect(allUnsentWords()).toEqual({});
      expect(otherDrafts()["shop-a"]).toMatchObject({ drafts: { buddy: "typed before the list" }, leftOut: ["kami"], unsent: { friren: "file words" } });
    });

    it("comes from a snapshot written before drafts knew their workspace, with its marks and its files' words", () => {
      loadDrafts({ buddy: "legacy draft" }, ["buddy"], { kami: "legacy words" });
      setDraftShop("shop-a");
      setDraftShop("shop-b");
      expect(allDrafts()).toEqual({});
      setDraftShop("shop-a");
      expect(allDrafts()).toEqual({ buddy: "legacy draft", kami: "legacy words" });
      expect(draftLeftOut("buddy")).toBe(true);
    });

    it("is kept beside a draft the workspace already holds for the same chat: both, nothing typed is dropped", () => {
      loadDrafts({ buddy: "kept under none" }, [], {}, { others: { "shop-a": { drafts: { buddy: "kept for a" } } } });
      setDraftShop("shop-a");
      expect(getDraft("buddy")).toBe("kept for a\n\nkept under none");
    });

    it("records pre-adoption drafts for listeners and clears them on forgetDrafts and clearDrafts", () => {
      setDraft("buddy", "own a", "shop-a");
      markLeftOut("buddy", "shop-a");
      setDraft("buddy", "typed unfiled");
      setDraft("kami", "own kami", "shop-a");
      setDraft("friren", "only unfiled");
      markLeftOut("friren");
      setDraft("agent:s1", "coding stays out");
      let seen: ReturnType<typeof adoptedDraft>[] = [];
      let calls = 0;
      const off = onDraftAdopt(() => {
        calls += 1;
        seen = [adoptedDraft("buddy"), adoptedDraft("kami"), adoptedDraft("friren"), adoptedDraft("agent:s1")];
      });
      setDraftShop("shop-a");
      off();
      expect(calls).toBe(1);
      expect(seen).toEqual([
        { own: "own a", ownLeftOut: true, unfiled: "typed unfiled", unfiledLeftOut: false },
        { own: "own kami", ownLeftOut: false, unfiled: "", unfiledLeftOut: false },
        { own: "", ownLeftOut: false, unfiled: "only unfiled", unfiledLeftOut: true },
        undefined,
      ]);
      forgetDrafts();
      expect(adoptedDraft("buddy")).toBeUndefined();
      // clearDrafts also clears recorded adoptions
      clearDrafts();
      setDraft("buddy", "again", "shop-a");
      setDraftShop("shop-a");
      expect(adoptedDraft("buddy")).toEqual({ own: "again", ownLeftOut: false, unfiled: "", unfiledLeftOut: false });
      clearDrafts();
      expect(adoptedDraft("buddy")).toBeUndefined();
    });

    it("is still filed under the first workspace by a write from a box that was opened then and names none, whichever workspace is open by then", () => {
      setDraftShop("shop-a");
      setDraftShop("shop-b");
      setDraft("buddy", "from a box opened before the list", "");
      expect(getDraft("buddy", "shop-a")).toBe("from a box opened before the list");
      expect(getDraft("buddy")).toBe("");
    });
  });

  describe("the other workspaces' drafts, for the restart snapshot (otherDrafts)", () => {
    it("lists them by workspace, the newest first, and neither the open workspace's nor a coding chat's", () => {
      setDraftShop("shop-a");
      setDraft("buddy", "a1");
      setDraftShop("shop-b");
      setDraft("buddy", "b1");
      setDraft("kami", "b2");
      setDraftShop("shop-c");
      setDraft("buddy", "c1");
      setDraft("agent:s1", "coding");
      const others = otherDrafts();
      expect(others).toEqual({ "shop-b": { drafts: { kami: "b2", buddy: "b1" } }, "shop-a": { drafts: { buddy: "a1" } } });
      expect(Object.keys(others)).toEqual(["shop-b", "shop-a"]);
      expect(Object.keys(others["shop-b"].drafts)).toEqual(["kami", "buddy"]);
      // a write moves its draft up
      setDraft("buddy", "a2", "shop-a");
      expect(Object.keys(otherDrafts())).toEqual(["shop-a", "shop-b"]);
    });

    it("carries the mark of a draft put back short and the unsent words of its files, and nothing for a workspace with neither", () => {
      setDraftShop("shop-a");
      putWordsBack("buddy", ["f".repeat(MAX_DRAFT + 1)], "typed");
      setUnsentWords("kami", ["file words"], "box");
      setDraftShop("shop-b");
      const box = otherDrafts()["shop-a"];
      expect(box.leftOut).toEqual(["buddy"]);
      expect(box.unsent).toEqual({ kami: "file words" });
      expect(Object.keys(box.drafts)).toEqual(["buddy"]);
      expect(otherDrafts()).not.toHaveProperty("shop-b");
    });

    it("holds a workspace named __proto__ to a plain object's own key", () => {
      setDraftShop("shop-a");
      setDraft("__proto__", "a chat key that is a prototype's");
      setDraftShop("__proto__");
      setDraft("buddy", "in a workspace that is");
      setDraftShop("shop-b");
      const others = otherDrafts();
      expect(Object.getPrototypeOf(others)).toBe(Object.prototype);
      expect(Object.keys(others).sort()).toEqual(["__proto__", "shop-a"]);
      expect(Object.getPrototypeOf(others["shop-a"].drafts)).toBe(Object.prototype);
      expect(Object.keys(others["shop-a"].drafts)).toEqual(["__proto__"]);
    });

    it("keeps no more than the limit, the ones written last: the limit, and one more, which leaves out the oldest", () => {
      setDraftShop("shop-a");
      for (let i = 0; i <= MAX_OTHER_DRAFTS; i += 1) setDraft(`k${i}`, `draft ${i}`);
      setDraftShop("shop-b");
      const kept = Object.keys(otherDrafts()["shop-a"].drafts);
      expect(kept).toHaveLength(MAX_OTHER_DRAFTS);
      expect(kept).not.toContain("k0");
      expect(kept[0]).toBe(`k${MAX_OTHER_DRAFTS}`);
      // the one left out is in the app still, and exactly at the limit nothing is left out
      expect(getDraft("k0", "shop-a")).toBe("draft 0");
      setDraft("k1", "", "shop-a");
      const atLimit = Object.keys(otherDrafts()["shop-a"].drafts);
      expect(atLimit).toHaveLength(MAX_OTHER_DRAFTS);
      expect(atLimit).toContain("k0");
    });

    it("holds the workspaces to the limit together, and the files' words as well", () => {
      setDraftShop("shop-a");
      for (let i = 0; i < 30; i += 1) setDraft(`a${i}`, "w");
      for (let i = 0; i <= MAX_OTHER_DRAFTS; i += 1) setUnsentWords(`u${i}`, ["w"], "box");
      setDraftShop("shop-b");
      for (let i = 0; i < 30; i += 1) setDraft(`b${i}`, "w");
      setDraftShop("shop-c");
      const others = otherDrafts();
      // the newest workspace's thirty, and the twenty written last of the other's
      expect(Object.keys(others["shop-b"].drafts)).toHaveLength(30);
      expect(Object.keys(others["shop-a"].drafts)).toHaveLength(MAX_OTHER_DRAFTS - 30);
      expect(Object.keys(others["shop-a"].drafts)[0]).toBe("a29");
      // the files' words are held to the limit too, the last started first
      expect(Object.keys(others["shop-a"].unsent ?? {})).toHaveLength(MAX_OTHER_DRAFTS);
      expect(others["shop-a"].unsent).not.toHaveProperty("u0");
    });

    // A snapshot lists the newest first, and the store holds the oldest first: a restart reads one into the other, and the snapshot it
    // writes next must list the same drafts in the same order (CodeRabbit, 10 Dec 2026).
    it("lists the workspaces and their drafts in the same order when a snapshot is read and written again", () => {
      setDraftShop("shop-a");
      setDraft("buddy", "b1", "shop-b");
      setDraft("kami", "b2", "shop-b");
      setDraft("buddy", "c1", "shop-c");
      const written = otherDrafts();
      expect(Object.keys(written)).toEqual(["shop-c", "shop-b"]);
      expect(Object.keys(written["shop-b"].drafts)).toEqual(["kami", "buddy"]);
      // a restart: an empty store reads the snapshot, and writes it again
      clearDrafts();
      loadDrafts({}, [], {}, { shop: "shop-a", others: written });
      const again = otherDrafts();
      expect(Object.keys(again)).toEqual(["shop-c", "shop-b"]);
      expect(Object.keys(again["shop-b"].drafts)).toEqual(["kami", "buddy"]);
      expect(again).toEqual(written);
    });

    it("leaves out the oldest draft, not the newest, when a snapshot read at the limit is written with one more", () => {
      setDraftShop("shop-a");
      for (let i = 0; i < MAX_OTHER_DRAFTS; i += 1) setDraft(`k${i}`, `draft ${i}`, "shop-b");
      const written = otherDrafts();
      expect(Object.keys(written["shop-b"].drafts)).toHaveLength(MAX_OTHER_DRAFTS);
      clearDrafts();
      loadDrafts({}, [], {}, { shop: "shop-a", others: written });
      setDraft("fresh", "typed after the restart", "shop-b");
      const kept = Object.keys(otherDrafts()["shop-b"].drafts);
      expect(kept).toHaveLength(MAX_OTHER_DRAFTS);
      // the one written after the restart is the newest, the one written just before it is the second newest, and the oldest went
      expect(kept[0]).toBe("fresh");
      expect(kept[1]).toBe(`k${MAX_OTHER_DRAFTS - 1}`);
      expect(kept).not.toContain("k0");
    });

    // The snapshot says which workspace has the newest draft and no more, so how drafts of two workspaces were written between each other
    // does not come back after a restart. The limit then leaves out the oldest draft of the workspace written to least recently, which is
    // the oldest of all unless the writes were interleaved (docs/decisions/361-drafts-by-workspace.md, 14 Dec 2026; CodeRabbit, 14 Dec).
    describe("at the limit after a restart", () => {
      const restart = () => {
        const written = otherDrafts();
        clearDrafts();
        loadDrafts({}, [], {}, { shop: "shop-c", others: written });
      };

      it("leaves out the oldest of all when every draft of one workspace was written before any of the other's", () => {
        setDraftShop("shop-c");
        setDraft("a-old", "w", "shop-a");
        for (let i = 1; i < MAX_OTHER_DRAFTS; i += 1) setDraft(`b${i}`, "w", "shop-b");
        restart();
        setDraft("fresh", "w", "shop-b");
        // shop-a had only the oldest draft, and nothing of it is left
        expect(Object.keys(otherDrafts())).toEqual(["shop-b"]);
        expect(Object.keys(otherDrafts()["shop-b"].drafts)).toHaveLength(MAX_OTHER_DRAFTS);
      });

      it("leaves out the oldest of the workspace written to least recently when two workspaces' writes were interleaved, which is not the oldest of all", () => {
        setDraftShop("shop-c");
        setDraft("a-old", "w", "shop-a");
        for (let i = 1; i < MAX_OTHER_DRAFTS - 1; i += 1) setDraft(`b${i}`, "w", "shop-b");
        setDraft("a-new", "w", "shop-a");
        expect(Object.keys(otherDrafts()["shop-a"].drafts)).toEqual(["a-new", "a-old"]);
        restart();
        setDraft("fresh", "w", "shop-b");
        const kept = otherDrafts();
        // the oldest of all, a-old, is kept, and the oldest of shop-b, which was written after it, goes in its place
        expect(Object.keys(kept["shop-a"].drafts)).toEqual(["a-new", "a-old"]);
        expect(Object.keys(kept["shop-b"].drafts)).not.toContain("b1");
        expect(Object.keys(kept["shop-b"].drafts)).toHaveLength(MAX_OTHER_DRAFTS - 2);
      });
    });

    it("keeps a draft made only of the words of files in its place when the snapshot is read and written again", () => {
      setDraftShop("shop-a");
      setUnsentWords("friren", ["first file"], "box", "shop-b");
      setUnsentWords("kami", ["second file"], "box", "shop-b");
      const written = otherDrafts();
      expect(Object.keys(written["shop-b"].unsent ?? {})).toEqual(["kami", "friren"]);
      clearDrafts();
      loadDrafts({}, [], {}, { shop: "shop-a", others: written });
      // the words came back as drafts, so what they are written as is the drafts: in the order the words were
      expect(Object.keys(otherDrafts()["shop-b"].drafts)).toEqual(["kami", "friren"]);
    });
  });

  describe("loadDrafts with workspaces", () => {
    it("puts the open workspace's drafts back and each other workspace's under its own, and takes the open one until the list says", () => {
      loadDrafts(
        { buddy: "open one", "agent:s1": "coding" },
        ["buddy"],
        { kami: "file words" },
        { shop: "shop-a", others: { "shop-b": { drafts: { buddy: "b one" }, leftOut: ["buddy"], unsent: { friren: "b file" } }, "bad\u0000id": { drafts: { buddy: "never filed" } } } },
      );
      expect(draftShop()).toBe("shop-a");
      expect(allDrafts()).toEqual({ buddy: "open one", "agent:s1": "coding", kami: "file words" });
      expect(draftLeftOut("buddy")).toBe(true);
      expect(getDraft("buddy", "shop-b")).toBe("b one");
      expect(draftLeftOut("buddy", "shop-b")).toBe(true);
      expect(getDraft("friren", "shop-b")).toBe("b file");
      // an id that names no workspace files nothing, under none least of all: the first workspace shown would take it as its own
      expect(Object.values(allDrafts())).not.toContain("never filed");
      expect(Object.keys(otherDrafts())).toEqual(["shop-b"]);
      // the list says the same workspace: the words stay, and a switch to the other shows the other's
      setDraftShop("shop-a");
      expect(getDraft("buddy")).toBe("open one");
      setDraftShop("shop-b");
      expect(getDraft("buddy")).toBe("b one");
    });

    it("files the words typed before it ran under the workspace it names, and they win over the saved ones", () => {
      setDraft("buddy", "typed first");
      loadDrafts({ buddy: "saved" }, [], {}, { shop: "shop-a" });
      expect(getDraft("buddy", "shop-a")).toBe("typed first");
      expect(allDrafts()).toEqual({ buddy: "typed first" });
    });

    it("files the snapshot's words under the workspace it names even when another is open by then, and does not make that one the open one", () => {
      setDraftShop("shop-x");
      loadDrafts({ buddy: "saved in a", "agent:s1": "coding" }, [], {}, { shop: "shop-a", others: { "shop-b": { drafts: { buddy: "b one" } } } });
      expect(draftShop()).toBe("shop-x");
      expect(getDraft("buddy", "shop-a")).toBe("saved in a");
      expect(getDraft("buddy", "shop-b")).toBe("b one");
      // nothing of it shows in the open workspace's box, and a coding chat's words are the open one's as everyone's
      expect(allDrafts()).toEqual({ "agent:s1": "coding" });
    });

    it("takes a snapshot's workspace that cannot name one as none: its words wait for the first workspace shown", () => {
      loadDrafts({ buddy: "saved" }, [], {}, { shop: "bad\u0000id" });
      expect(draftShop()).toBe("");
      setDraftShop("shop-a");
      expect(getDraft("buddy")).toBe("saved");
    });
  });
});

describe("cutDraft: a draft is cut where the box stops taking words", () => {
  afterEach(clearDrafts);

  it("keeps whole a message the box takes even when it holds more UTF-16 units than the cap does", () => {
    const emoji = "\u{1F600}".repeat(12_000);
    expect(emoji).toHaveLength(24_000);
    expect(cutDraft(emoji)).toBe(emoji);
    setDraft("kami", emoji);
    expect(getDraft("kami")).toBe(emoji);
    // and one read back from a saved snapshot
    clearDrafts();
    loadDrafts({ kami: emoji });
    expect(getDraft("kami")).toBe(emoji);
  });

  it("cuts at 20,000 code points, never between the two halves of one", () => {
    expect(cutDraft("\u{1F600}".repeat(20_001))).toBe("\u{1F600}".repeat(20_000));
  });

  it("cuts plain text at 20,000 characters, as it always did", () => {
    expect(cutDraft("a".repeat(20_001))).toBe("a".repeat(20_000));
    expect(cutDraft("a".repeat(20_000))).toBe("a".repeat(20_000));
    expect(cutDraft("short")).toBe("short");
  });

  it("does not count the spaces round the words, as the box does not", () => {
    const words = "a".repeat(20_000);
    expect(cutDraft(`\n\n${words}`)).toBe(`\n\n${words}`);
    expect(cutDraft(`${words}   `)).toBe(words);
  });

  it("keeps every word of a message the box takes, however many spaces come before it, and bounds only the spaces", () => {
    const words = "a".repeat(20_000);
    const spaced = " ".repeat(20_001) + words;
    expect(cutDraft(spaced)).toBe(" ".repeat(20_000) + words);
    setDraft("kami", spaced);
    expect(getDraft("kami")).toBe(" ".repeat(20_000) + words);
    clearDrafts();
    loadDrafts({ kami: spaced });
    expect(getDraft("kami")).toBe(" ".repeat(20_000) + words);
  });

  it("is bounded for a draft of nothing but spaces", () => {
    expect(cutDraft(" ".repeat(100_000))).toBe(" ".repeat(MAX_DRAFT));
  });
});

