// What a draft holds once a send has taken its words (item 248, app/drafts.ts `leftOfDraft`): the box that sent them and Home's
// own bookkeeping both ask it, so words typed while a slow send was on its way are never cleared with the ones that went.
import { afterEach, describe, expect, it } from "vitest";
import { cutDraft } from "./draftCut";
import { allDrafts, allUnsentWords, clearDrafts, dropUnsentWords, draftLeftOut, getDraft, leftOfDraft, leftOutKeys, loadDrafts, markLeftOut, MAX_DRAFT, putWordsBack, setDraft, setUnsentWords, unsentWordsOf, wordsBack } from "./drafts";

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

