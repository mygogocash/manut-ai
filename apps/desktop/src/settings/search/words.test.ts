// What a typed query is made of and where a text holds its words (item 167i), read without a page.
import { describe, expect, it } from "vitest";
import { holds, markRuns, searching, termsOf, withoutSlots } from "./words";

const marked = (text: string, query: string) => markRuns(text, query).filter((r) => r.mark).map((r) => r.text);

describe("the words of a query", () => {
  it("are what is between white space, in the order typed, and none is empty", () => {
    expect(termsOf("  font   size ")).toEqual(["font", "size"]);
    expect(termsOf("\tfont\nsize")).toEqual(["font", "size"]);
    expect(termsOf("")).toEqual([]);
    expect(termsOf("   ")).toEqual([]);
  });

  it("make a search only when something other than white space is typed", () => {
    expect(searching("")).toBe(false);
    expect(searching(" \t ")).toBe(false);
    expect(searching(" f")).toBe(true);
  });
});

describe("a text holds a query", () => {
  it("when it has every word of it, in any case and in any order, and the empty query is in every text", () => {
    expect(holds("Terminal font size", "FONT")).toBe(true);
    expect(holds("Terminal font size", "size terminal")).toBe(true);
    expect(holds("Terminal font size", "font colour")).toBe(false);
    expect(holds("anything", "")).toBe(true);
  });

  it("with Thai text as with any other: the words are plain characters, found where they stand, with no space needed between them", () => {
    const text = "ขนาดฟอนต์ของเทอร์มินัล";
    expect(holds(text, "ฟอนต์")).toBe(true);
    expect(holds(text, "เทอร์มินัล ขนาด")).toBe(true);
    expect(holds(text, "สี")).toBe(false);
    // a word cut off from the middle of the text is found as it would be in English
    expect(holds(text, "นาดฟอ")).toBe(true);
  });

  it("with Korean and Japanese, composed in either form (NFC), as the palette finds them", () => {
    expect(holds("터미널 글꼴", "글꼴")).toBe(true);
    expect(holds("터미널 글꼴", "글꼴".normalize("NFD"))).toBe(true);
    expect(holds("ターミナルのフォント", "フォント")).toBe(true);
  });
});

describe("the marks in a text", () => {
  it("fall on each word of the query wherever it stands, in the case the text has, and the pieces together are the text", () => {
    const runs = markRuns("Font size of the font", "font");
    expect(runs.map((r) => r.text).join("")).toBe("Font size of the font");
    expect(runs.filter((r) => r.mark).map((r) => r.text)).toEqual(["Font", "font"]);
    expect(runs[0]).toEqual({ text: "Font", mark: true });
    expect(runs[1]).toEqual({ text: " size of the ", mark: false });
  });

  it("make one mark of words that stand one after another with only white space between them, and not of words with others between", () => {
    expect(marked("kept on this computer", "kept on this computer")).toEqual(["kept on this computer"]);
    expect(marked("Font  size", "font size")).toEqual(["Font  size"]);
    expect(marked("font and size", "font size")).toEqual(["font", "size"]);
    expect(markRuns("a font size b", "font size").map((r) => r.text).join("")).toBe("a font size b");
  });

  it("go to the longest word first, so a word that begins another never leaves the other's end unmarked", () => {
    expect(marked("Terminal font", "term terminal")).toEqual(["Terminal"]);
    expect(marked("Terminal font", "fon font")).toEqual(["font"]);
  });

  it("are none when nothing matches, when nothing is typed or when the text is empty, and the text is then one piece", () => {
    expect(markRuns("Voice", "font")).toEqual([{ text: "Voice", mark: false }]);
    expect(markRuns("Voice", "")).toEqual([{ text: "Voice", mark: false }]);
    expect(markRuns("", "font")).toEqual([{ text: "", mark: false }]);
  });

  it("treat what is typed as words, never as a pattern: a dot, a bracket or a backslash is itself", () => {
    expect(marked("a.b and axb", "a.b")).toEqual(["a.b"]);
    expect(marked("(x) [y] c:\\temp", "(x)")).toEqual(["(x)"]);
    expect(marked("(x) [y] c:\\temp", "[y]")).toEqual(["[y]"]);
    expect(marked("(x) [y] c:\\temp", "c:\\temp")).toEqual(["c:\\temp"]);
    expect(() => markRuns("text", "*+?^${}()|[]\\")).not.toThrow();
  });

  it("mark Thai words as any others, and cut the text where the marks are without losing a letter", () => {
    const runs = markRuns("ตั้งค่าฟอนต์ของเทอร์มินัล", "ฟอนต์");
    expect(runs.map((r) => r.text).join("")).toBe("ตั้งค่าฟอนต์ของเทอร์มินัล");
    expect(runs.filter((r) => r.mark).map((r) => r.text)).toEqual(["ฟอนต์"]);
  });

  it("are placed over the text as drawn, so a letter whose lower case is longer does not move the marks after it", () => {
    // "İ".toLowerCase() is two code units long: a search over a lowercased copy would put the second mark one place too far
    expect(marked("İİ font", "font")).toEqual(["font"]);
    const runs = markRuns("İİ font", "font");
    expect(runs.map((r) => r.text).join("")).toBe("İİ font");
  });
});

describe("a key's words", () => {
  it("lose the slots they take, so the name of a slot is not found as a word", () => {
    expect(withoutSlots("Press {mod}+Enter to send")).toBe("Press  +Enter to send");
    expect(holds(withoutSlots("Press {mod}+Enter"), "mod")).toBe(false);
  });
});
