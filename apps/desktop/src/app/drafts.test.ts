// What a draft holds once a send has taken its words (item 248, app/drafts.ts `leftOfDraft`): the box that sent them and Home's
// own bookkeeping both ask it, so words typed while a slow send was on its way are never cleared with the ones that went.
import { afterEach, describe, expect, it } from "vitest";
import { cutDraft } from "./draftCut";
import { clearDrafts, draftWithWords, getDraft, leftOfDraft, loadDrafts, MAX_DRAFT, setDraft } from "./drafts";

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

describe("draftWithWords", () => {
  it("is what the person typed when no file's words are put back, and nothing when that is only a gap", () => {
    expect(draftWithWords([], "then summarise it")).toBe("then summarise it");
    expect(draftWithWords([], "  ")).toBe("");
  });

  it("puts the files' words in front, in the order they were made, then what was typed after them", () => {
    expect(draftWithWords(["first file", "second file"], "then summarise")).toBe("first file\n\nsecond file\n\nthen summarise");
    expect(draftWithWords(["first file"], "   ")).toBe("first file");
  });

  it("cuts the files' tail to the draft's size and never the person's own words", () => {
    const typed = "then summarise it";
    const out = draftWithWords(["a".repeat(MAX_DRAFT + 1)], typed);
    expect(out).toHaveLength(MAX_DRAFT);
    expect(out.endsWith(`\n\n${typed}`)).toBe(true);
    expect(out.startsWith("a".repeat(100))).toBe(true);
  });

  it("fills the draft with the files' words when nothing was typed after them", () => {
    expect(draftWithWords(["a".repeat(MAX_DRAFT + 1)], "")).toBe("a".repeat(MAX_DRAFT));
    // each file past the draft's size alone: the first fills it and the second goes with its chip
    expect(draftWithWords(["a".repeat(MAX_DRAFT + 1), "b".repeat(MAX_DRAFT + 1)], "")).toBe("a".repeat(MAX_DRAFT));
  });

  it("leaves the person's words as they are when they leave no room for any file's", () => {
    const typed = "x".repeat(MAX_DRAFT - 1);
    expect(draftWithWords(["a".repeat(MAX_DRAFT + 1)], typed)).toBe(typed);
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

describe("draftWithWords at a cut", () => {
  it("does not leave the first half of a pair at the end of the files' words", () => {
    // 19,997 units of room is the middle of a pair: the half goes, and the person's words follow whole
    const out = draftWithWords(["\u{1F600}".repeat(20_001)], "x");
    expect(out.endsWith("\u{1F600}\n\nx")).toBe(true);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(out)).toBe(false);
  });
});
