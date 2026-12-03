// What a draft holds once a send has taken its words (item 248, app/drafts.ts `leftOfDraft`): the box that sent them and Home's
// own bookkeeping both ask it, so words typed while a slow send was on its way are never cleared with the ones that went.
import { describe, expect, it } from "vitest";
import { leftOfDraft } from "./drafts";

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
