// How long a message may be (item 324): the flow's 20,000 with a counter from 18,000, and Connected's 8,000, counted as the
// API counts them.
import { describe, expect, it } from "vitest";
import { BOX_MAX_CHARS, asFileRefusal, boxLimit, fileChars, lengthOf, refusesInsert, wordsAsFile } from "./length";
import { MAX_CHAT_TEXT, MAX_FILE_CHARS } from "../../runtime/http/chat";

describe("boxLimit", () => {
  it("is the flow's 20,000, and Connected's API limit there, so nothing looks sendable that the API refuses", () => {
    expect(boxLimit("mock")).toBe(20_000);
    expect(boxLimit("websocket")).toBe(BOX_MAX_CHARS);
    expect(boxLimit("http")).toBe(MAX_CHAT_TEXT);
    expect(MAX_CHAT_TEXT).toBe(8_000);
  });

  it("offers the words as a file on every runtime, Connected too (item 324b)", () => {
    expect(wordsAsFile("mock")).toBe(true);
    expect(wordsAsFile("websocket")).toBe(true);
    expect(wordsAsFile("http")).toBe(true);
  });
});

describe("asFileRefusal", () => {
  const ok = { tooMany: false, tooBig: false, others: 0, chars: 9_000 };
  it("is no refusal where a file can be made", () => {
    expect(asFileRefusal("mock", { ...ok, others: 3, chars: 90_000 }, 20)).toBeNull();
    expect(asFileRefusal("http", ok, 20)).toBeNull();
  });

  it("says in a sentence that the box has no room, on any runtime", () => {
    for (const kind of ["mock", "http"] as const) expect(asFileRefusal(kind, { ...ok, tooMany: true }, 20)).toEqual({ key: "cmp.asFileRoom", vars: { n: 20 } });
  });

  it("keeps a size refusal apart from a count's, so a paste over 100 MB is not told the box holds twenty files", () => {
    for (const kind of ["mock", "http"] as const) expect(asFileRefusal(kind, { ...ok, tooBig: true }, 20)).toEqual({ key: "att.tooBig", vars: {} });
  });

  it("on Connected, one file a message, of at most 20,000 characters, at the limit and one over", () => {
    expect(asFileRefusal("http", { ...ok, others: 1 }, 20)).toEqual({ key: "cmp.asFileOne", vars: {} });
    expect(asFileRefusal("http", { ...ok, chars: MAX_FILE_CHARS }, 20)).toBeNull();
    expect(asFileRefusal("http", { ...ok, chars: MAX_FILE_CHARS + 1 }, 20)).toEqual({ key: "cmp.asFileLong", vars: { max: MAX_FILE_CHARS } });
    expect(asFileRefusal("websocket", { ...ok, others: 1, chars: MAX_FILE_CHARS + 1 }, 20)).toBeNull();
  });
});

describe("fileChars", () => {
  it("counts the spaces around the words, as the runtime counts a file, and an emoji as one", () => {
    expect(fileChars(`  ${"a".repeat(MAX_FILE_CHARS - 1)}  `)).toBe(MAX_FILE_CHARS + 3);
    expect(fileChars("a😀")).toBe(2);
    expect(asFileRefusal("http", { tooMany: false, tooBig: false, others: 0, chars: fileChars(` ${"a".repeat(MAX_FILE_CHARS)}`) }, 20)).toEqual({ key: "cmp.asFileLong", vars: { max: MAX_FILE_CHARS } });
  });
});

describe("lengthOf", () => {
  it("says nothing below 18,000 of 20,000, and counts from there", () => {
    expect(lengthOf("hello", 20_000)).toEqual({ n: 0, near: false, full: false, over: false });
    expect(lengthOf("a".repeat(17_999), 20_000).near).toBe(false);
    expect(lengthOf("a".repeat(18_000), 20_000)).toEqual({ n: 18_000, near: true, full: false, over: false });
  });

  it("is full at the limit and over past it", () => {
    expect(lengthOf("a".repeat(20_000), 20_000)).toEqual({ n: 20_000, near: true, full: true, over: false });
    expect(lengthOf("a".repeat(20_001), 20_000)).toEqual({ n: 20_001, near: true, full: true, over: true });
  });

  it("counts by code point, as the API does: Thai as any script, an emoji as one, the spaces around the words not at all", () => {
    expect(lengthOf("ก".repeat(8_000), 8_000)).toMatchObject({ n: 8_000, full: true, over: false });
    expect(lengthOf("😀".repeat(7_200), 8_000)).toMatchObject({ n: 7_200, near: true });
    expect(lengthOf(`   ${"ก".repeat(8_000)}   `, 8_000)).toMatchObject({ n: 8_000, over: false });
  });
});

describe("refusesInsert: what a full box turns away before it lands", () => {
  const input = (inputType: string, cancelable = true) => ({ inputType, cancelable });

  it("refuses typing: a key, a line break, a new paragraph", () => {
    for (const type of ["insertText", "insertLineBreak", "insertParagraph"]) expect(refusesInsert(true, input(type), true), type).toBe(true);
  });

  it("keeps text that comes in whole, a paste (Safari's paste as a quotation too) or a drop, since it goes as a file past the limit", () => {
    for (const type of ["insertFromPaste", "insertFromPasteAsQuotation", "insertFromDrop"]) expect(refusesInsert(true, input(type), true), type).toBe(false);
  });

  it("refuses nothing below the limit, over a selection, that cannot be stopped, or that is no insertion", () => {
    expect(refusesInsert(false, input("insertText"), true)).toBe(false);
    expect(refusesInsert(true, input("insertText"), false)).toBe(false);
    expect(refusesInsert(true, input("insertCompositionText", false), true)).toBe(false);
    expect(refusesInsert(true, input("deleteContentBackward"), true)).toBe(false);
    expect(refusesInsert(true, input("historyUndo"), true)).toBe(false);
  });
});
