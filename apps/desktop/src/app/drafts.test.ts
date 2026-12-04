// What a draft holds once a send has taken its words (item 248, app/drafts.ts `leftOfDraft`): the box that sent them and Home's
// own bookkeeping both ask it, so words typed while a slow send was on its way are never cleared with the ones that went.
import { describe, expect, it } from "vitest";
import { draftWithWords, leftOfDraft, MAX_DRAFT } from "./drafts";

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
