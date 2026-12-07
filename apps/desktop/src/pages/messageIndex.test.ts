// History's index of every kept message (item 302): what a search finds, the line it shows, how a change is noticed, and the speed
// that decided "a scan of the index, not an inverted index".
import { describe, expect, it } from "vitest";
import { MessageIndex, lineAround, originalOffset, stampOf } from "./messageIndex";

describe("search", () => {
  const index = new MessageIndex();
  index.set("buddy:a", "1:2", [
    { id: "m1", text: "What can we offer for twenty candles?" },
    { id: "m2", text: "Offer a 10% discount.\nThe second line says REFUND policy applies." },
  ]);
  index.set("buddy:b", "1:1", [{ id: "n1", text: "Late parcel replies" }]);

  it("finds a word in any message, in any case, with the spaces around the words ignored", () => {
    expect([...index.search("  CANDLES ", ["buddy:a", "buddy:b"]).keys()]).toEqual(["buddy:a"]);
    expect(index.search("parcel", ["buddy:a", "buddy:b"]).get("buddy:b")?.id).toBe("n1");
  });

  it("shows the matching line of the first message that holds the words, and says which message", () => {
    const hit = index.search("refund", ["buddy:a"]).get("buddy:a");
    expect(hit).toEqual({ id: "m2", line: "The second line says REFUND policy applies." });
    // the first match wins when two messages hold the words
    expect(index.search("offer", ["buddy:a"]).get("buddy:a")?.id).toBe("m1");
  });

  it("finds nothing for an empty search, a chat it was not asked about, or words nowhere", () => {
    expect(index.search("   ", ["buddy:a"]).size).toBe(0);
    expect(index.search("candles", ["buddy:b"]).size).toBe(0);
    expect(index.search("zebra", ["buddy:a", "buddy:b"]).size).toBe(0);
  });

  it("finds Thai and other scripts, which have no case", () => {
    const thai = new MessageIndex();
    thai.set("k", "s", [{ id: "t", text: "ลูกค้าถามเรื่องการคืนเงิน" }]);
    expect(thai.search("คืนเงิน", ["k"]).get("k")?.id).toBe("t");
  });

  it("does not keep a message with no words", () => {
    const i = new MessageIndex();
    i.set("k", "s", [{ id: "a", text: "   " }, { id: "b", text: "hello" }]);
    expect(i.search("hello", ["k"]).get("k")?.id).toBe("b");
  });
});

describe("what is kept and when it is read again", () => {
  it("holds a chat as of its stamp, and a new stamp (activity or a new message) says it must be read again", () => {
    const i = new MessageIndex();
    i.set("k", stampOf({ last: 10, started_at: 1, message_count: 2 }), [{ id: "a", text: "x" }]);
    expect(i.fresh("k", stampOf({ last: 10, started_at: 1, message_count: 2 }))).toBe(true);
    expect(i.fresh("k", stampOf({ last: 11, started_at: 1, message_count: 2 }))).toBe(false);
    expect(i.fresh("k", stampOf({ last: 10, started_at: 1, message_count: 3 }))).toBe(false);
    expect(stampOf({ started_at: 5, message_count: 0 })).toBe("5:0");
  });

  it("forgets a chat that is gone, so a removed chat's words are never found", () => {
    const i = new MessageIndex();
    i.set("keep", "s", [{ id: "a", text: "secret words" }]);
    i.set("gone", "s", [{ id: "b", text: "secret words" }]);
    i.retain(new Set(["keep"]));
    expect(i.size).toBe(1);
    expect([...i.search("secret", ["keep", "gone"]).keys()]).toEqual(["keep"]);
  });
});

describe("the line shown", () => {
  it("is the whole line when it is short, trimmed", () => {
    expect(lineAround("first\n  second line  \nthird", 9, 6)).toBe("second line");
  });

  it("is cut around the words when it is long, with an ellipsis where it was cut, and always holds the words", () => {
    const text = `${"a".repeat(300)} NEEDLE ${"b".repeat(300)}`;
    const line = lineAround(text, text.indexOf("NEEDLE"), 6);
    expect(line).toContain("NEEDLE");
    expect(line.length).toBeLessThan(140);
    expect(line.startsWith("…")).toBe(true);
    expect(line.endsWith("…")).toBe(true);
  });

  it("has no ellipsis in front when the words are near the start", () => {
    const text = `NEEDLE ${"b".repeat(300)}`;
    const line = lineAround(text, 0, 6);
    expect(line.startsWith("NEEDLE")).toBe(true);
    expect(line.endsWith("…")).toBe(true);
  });
});

describe("offsets on the original text (item 302c)", () => {
  it("maps a lowered offset back after letters whose lower case is longer", () => {
    // "İ".toLowerCase() is two units, so the lowered copy runs ahead of the text by one per İ
    expect(originalOffset("İİ ab", 5)).toBe(3);
    expect(originalOffset("abc", 1)).toBe(1);
    expect(originalOffset("abc", 99)).toBe(3);
  });

  it("shows the line that holds the words, not the one the lowered offset lands in", () => {
    const i = new MessageIndex();
    // 30 İ before the first line break push the lowered offset of line two 30 units past where it is in the text
    i.set("c", "s", [{ id: "m1", text: `${"İ".repeat(30)}\nthe parcel left today` }]);
    const hit = i.search("parcel", ["c"]).get("c");
    expect(hit?.line).toBe("the parcel left today");
  });

  it("cuts a long line around the words in the original text", () => {
    const i = new MessageIndex();
    i.set("c", "s", [{ id: "m1", text: `${"İ".repeat(80)} NEEDLE ${"b".repeat(200)}` }]);
    const line = i.search("needle", ["c"]).get("c")?.line ?? "";
    expect(line).toContain("NEEDLE");
  });

  it("finds text that is only the longer-lowered letter", () => {
    const i = new MessageIndex();
    i.set("c", "s", [{ id: "m1", text: "İstanbul" }]);
    expect(i.search("stanbul", ["c"]).get("c")?.line).toBe("İstanbul");
  });
});

describe("speed (measured, item 302)", () => {
  it("scans 3,000 chats of 20 messages in well under a second per keystroke", () => {
    const i = new MessageIndex();
    const keys: string[] = [];
    for (let c = 0; c < 3000; c++) {
      const key = `buddy:${c}`;
      keys.push(key);
      i.set(key, "s", Array.from({ length: 20 }, (_, m) => ({ id: `${c}-${m}`, text: `Message ${m} of chat ${c}: the customer asked about order ${c * 7 + m} and a delivery date.` })));
    }
    // the words are in exactly one message of one chat, so the scan has to read the rest
    i.set("buddy:1500", "s2", [...Array.from({ length: 19 }, (_, m) => ({ id: `x${m}`, text: "nothing here" })), { id: "last", text: "ask about the quokka" }]);
    const t0 = performance.now();
    const hits = i.search("quokka", keys);
    const ms = performance.now() - t0;
    expect(hits.size).toBe(1);
    expect(hits.get("buddy:1500")?.id).toBe("last");
    // a generous bound for a loaded CI machine; the measured time on the developer's Mac is in the decisions file
    console.info(`search of 3000 chats x 20 messages: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(500);
  });
});
