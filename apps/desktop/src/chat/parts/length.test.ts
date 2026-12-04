// How long a message may be (item 324): the flow's 20,000 with a counter from 18,000, and Connected's 8,000, counted as the
// API counts them.
import { describe, expect, it } from "vitest";
import { BOX_MAX_CHARS, boxLimit, lengthOf, wordsAsFile } from "./length";
import { MAX_CHAT_TEXT } from "../../runtime/http/chat";

describe("boxLimit", () => {
  it("is the flow's 20,000, and Connected's API limit there, so nothing looks sendable that the API refuses", () => {
    expect(boxLimit("mock")).toBe(20_000);
    expect(boxLimit("websocket")).toBe(BOX_MAX_CHARS);
    expect(boxLimit("http")).toBe(MAX_CHAT_TEXT);
    expect(MAX_CHAT_TEXT).toBe(8_000);
  });

  it("offers the words as a file only where the chat takes files", () => {
    expect(wordsAsFile("mock")).toBe(true);
    expect(wordsAsFile("websocket")).toBe(true);
    expect(wordsAsFile("http")).toBe(false);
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
