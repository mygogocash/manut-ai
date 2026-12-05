// The + sheet's rules apart from its drawing (src/chat/attachRules.ts, item 343): one text file of at most 20,000 characters with
// a name the API takes, refused rather than cut, and never a binary file, by its type or by its bytes.
import { describe, expect, it } from "vitest";
import { attachFile, attachText, FILE_MAX_BYTES, FILE_MAX_CHARS, FILE_NAME_MAX_CHARS, isBinaryText, looksLikeText } from "../src/chat/attachRules";

const file = (name: string, type: string, text: string, size = new TextEncoder().encode(text).length) => {
  let reads = 0;
  return { name, type, size, text: async () => (reads++, text), reads: () => reads };
};

describe("pasted text and a file's words", () => {
  it("takes words up to 20,000 characters, Thai counted as any other, and keeps them as they are", () => {
    expect(attachText("prices.csv", "rice,48\neggs,5")).toEqual({ ok: true, file: { name: "prices.csv", text: "rice,48\neggs,5" } });
    expect(attachText("thai.txt", "ก".repeat(FILE_MAX_CHARS))).toMatchObject({ ok: true });
    expect(attachText("thai.txt", "ก".repeat(FILE_MAX_CHARS + 1))).toEqual({ ok: false, why: "too_long" });
    // a character outside the basic plane is one, as the API counts code points
    expect(attachText("faces.txt", "😀".repeat(FILE_MAX_CHARS))).toMatchObject({ ok: true });
  });

  it("refuses words with nothing in them, and never cuts", () => {
    expect(attachText("a.txt", "")).toEqual({ ok: false, why: "empty" });
    expect(attachText("a.txt", "  \n\t ")).toEqual({ ok: false, why: "empty" });
  });

  it("names pasted text when the person gave no name, trims a name, and refuses one the API would not take", () => {
    expect(attachText("   ", "hello")).toEqual({ ok: true, file: { name: "pasted.txt", text: "hello" } });
    expect(attachText("  notes.md ", "hello")).toMatchObject({ ok: true, file: { name: "notes.md" } });
    expect(attachText("x".repeat(FILE_NAME_MAX_CHARS), "hello")).toMatchObject({ ok: true });
    expect(attachText("x".repeat(FILE_NAME_MAX_CHARS + 1), "hello")).toEqual({ ok: false, why: "bad_name" });
    for (const name of ['say "hi".txt', "two\nlines.txt", "tab\there.txt", "sep .txt"]) {
      expect([name, attachText(name, "hello")]).toEqual([name, { ok: false, why: "bad_name" }]);
    }
  });

  it("refuses words that are not text: a NUL, or what a decoder could not read", () => {
    expect(isBinaryText("abc\u0000def")).toBe(true);
    expect(isBinaryText("PNG��")).toBe(true);
    expect(isBinaryText("ราคา 48 บาท")).toBe(false);
    expect(attachText("photo.txt", "�PNG")).toEqual({ ok: false, why: "binary" });
  });
});

describe("a chosen file", () => {
  it("is read only when it is text by its type, or by its ending when the browser gives no type", () => {
    for (const [name, type] of [["a.txt", "text/plain"], ["a.csv", "text/csv"], ["a.json", "application/json"], ["a.md", ""], ["a.CSV", ""], ["a.txt", "text/plain;charset=utf-8"]]) {
      expect([name, type, looksLikeText({ name: name!, type: type! })]).toEqual([name, type, true]);
    }
    for (const [name, type] of [["photo.jpg", "image/jpeg"], ["shot.png", "image/png"], ["menu.pdf", "application/pdf"], ["a.zip", "application/zip"],
      ["a.bin", ""], ["photo.heic", ""], ["clip.mp4", "video/mp4"], ["a.txt", "application/octet-stream"]]) {
      expect([name, type, looksLikeText({ name: name!, type: type! })]).toEqual([name, type, false]);
    }
  });

  it("never reads a picture or another binary file, and refuses it as binary", async () => {
    const photo = file("shop.jpg", "image/jpeg", "��");
    expect(await attachFile(photo)).toEqual({ ok: false, why: "binary" });
    expect(photo.reads()).toBe(0);
  });

  it("never reads a file too big to be 20,000 characters, and refuses it as too long", async () => {
    const big = file("big.txt", "text/plain", "", FILE_MAX_BYTES + 1);
    expect(await attachFile(big)).toEqual({ ok: false, why: "too_long" });
    expect(big.reads()).toBe(0);
  });

  it("reads a text file and takes it, refusing one whose bytes are not text or whose words are too many", async () => {
    expect(await attachFile(file("prices.csv", "text/csv", "rice,48"))).toEqual({ ok: true, file: { name: "prices.csv", text: "rice,48" } });
    expect(await attachFile(file("renamed.txt", "text/plain", "GIF89a\u0000\u0001"))).toEqual({ ok: false, why: "binary" });
    expect(await attachFile(file("long.txt", "text/plain", "a".repeat(FILE_MAX_CHARS + 1)))).toEqual({ ok: false, why: "too_long" });
    const failing = { name: "gone.txt", type: "text/plain", size: 3, text: () => Promise.reject(new Error("unreadable")) };
    expect(await attachFile(failing)).toEqual({ ok: false, why: "binary" });
  });
});
