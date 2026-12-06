// The new-chat screen's greeting (item 324): the part of the day, the name it uses, and the line itself.
import { describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { dayPart, greetName, greeting, NAME_MAX, seenLength } from "./greeting";

describe("the part of the day", () => {
  it("changes at 05:00, 12:00 and 18:00 local time, so after midnight it is still evening until five", () => {
    expect([0, 1, 4].map(dayPart)).toEqual(["evening", "evening", "evening"]);
    expect([5, 11].map(dayPart)).toEqual(["morning", "morning"]);
    expect([12, 17].map(dayPart)).toEqual(["afternoon", "afternoon"]);
    expect([18, 23].map(dayPart)).toEqual(["evening", "evening"]);
  });
});

describe("the name in the greeting", () => {
  it("is the person's own name, its spaces made single", () => {
    expect(greetName("  Fronk  ")).toBe("Fronk");
    expect(greetName("Fronk   Kun")).toBe("Fronk Kun");
    expect(greetName("")).toBe("");
  });

  it("is cut to the first name past 24 characters, so the greeting never needs a third line", () => {
    const long = "Kunanon Jaratwattanakul Somsak";
    expect(seenLength(long)).toBeGreaterThan(NAME_MAX);
    expect(greetName(long)).toBe("Kunanon");
    // 24 characters exactly stays whole
    expect(greetName("a".repeat(NAME_MAX))).toBe("a".repeat(NAME_MAX));
  });

  it("counts a Thai letter with its marks, or an emoji, as one character, as the person sees it written", () => {
    // น้ำ is three code points and one character as written; a family emoji is five code points and one character
    expect(seenLength("น้ำ")).toBe(1);
    expect(seenLength("👨‍👩‍👧")).toBe(1);
    // 15 characters as seen (22 code points): whole
    const thai = "สมศักดิ์ ใจดีมากที่สุด";
    expect(seenLength(thai)).toBe(15);
    expect(greetName(thai)).toBe(thai);
    // 20 as seen though 28 code points: still whole, where counting code points would have cut it
    const longer = "สมศักดิ์ศรี ใจดีมากที่สุดเลย";
    expect(seenLength(longer)).toBe(20);
    expect(greetName(longer)).toBe(longer);
  });
});

describe("the greeting", () => {
  it("says the part of the day and the name, in the flow's words", () => {
    setLang("en");
    expect(greeting(14, "Fronk")).toBe("Afternoon, Fronk. What can I help with?");
    expect(greeting(8, "Fronk")).toBe("Morning, Fronk. What can I help with?");
    expect(greeting(23, "Fronk")).toBe("Evening, Fronk. What can I help with?");
  });

  it("leaves the name out until the first-run setup took one", () => {
    setLang("en");
    expect(greeting(14, "")).toBe("Afternoon. What can I help with?");
    expect(greeting(2, "   ")).toBe("Evening. What can I help with?");
  });

  it("is said in the reader's language", () => {
    setLang("ja");
    expect(greeting(14, "Fronk")).toContain("Fronk");
    expect(greeting(14, "Fronk")).not.toContain("Afternoon");
    setLang("en");
  });
});
