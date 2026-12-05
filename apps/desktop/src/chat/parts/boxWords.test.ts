// Words handed to a chat's open box reach that box and no other, nothing is taken when none is open, and a box that holds them in front
// of its text writes its draft from the two apart, so what the person typed keeps its room first.
import { describe, expect, it } from "vitest";
import { frontAfter, handWords, leaveWords, listenForWords, releaseWords, typedAfter } from "./boxWords";

describe("words handed to a chat's open box", () => {
  it("reach the box open for that chat, and only that one", () => {
    const kami: string[][] = [];
    const ton: string[][] = [];
    const offKami = listenForWords("kami", (w) => kami.push([...w]));
    const offTon = listenForWords("ton", (w) => ton.push([...w]));
    expect(handWords("kami", ["first", "second"])).toBe(true);
    expect(kami).toEqual([["first", "second"]]);
    expect(ton).toEqual([]);
    offKami();
    offTon();
  });

  it("say that nothing was taken when no box is open, so the caller keeps the words itself", () => {
    expect(handWords("nobody", ["words"])).toBe(false);
    const off = listenForWords("kami", () => undefined);
    off();
    expect(handWords("kami", ["words"])).toBe(false);
  });

  it("reach every box open for the same chat, and stop reaching one once it has gone", () => {
    const a: string[][] = [];
    const b: string[][] = [];
    const offA = listenForWords("kami", (w) => a.push([...w]));
    const offB = listenForWords("kami", (w) => b.push([...w]));
    expect(handWords("kami", ["one"])).toBe(true);
    offA();
    expect(handWords("kami", ["two"])).toBe(true);
    expect([a, b]).toEqual([[["one"]], [["one"], ["two"]]]);
    offB();
    expect(handWords("kami", ["three"])).toBe(false);
  });

  it("stops cleanly when the cleanup runs twice, as a strict-mode effect may", () => {
    const heard: string[][] = [];
    const off = listenForWords("kami", (w) => heard.push([...w]));
    off();
    off();
    const again = listenForWords("kami", (w) => heard.push([...w]));
    expect(handWords("kami", ["words"])).toBe(true);
    expect(heard).toEqual([["words"]]);
    again();
  });
});

describe("what was typed after the words in front of a box's text", () => {
  it("is the rest of the text without the blank line the box put between them", () => {
    expect(typedAfter("the words", "the words\n\nSummarise it")).toBe("Summarise it");
    expect(typedAfter("the words", "the words  \n\n  Summarise it")).toBe("Summarise it");
  });

  it("is empty, not absent, when nothing was typed after them", () => {
    expect(typedAfter("the words", "the words")).toBe("");
  });

  it("is absent when no words are in front, or the text no longer begins with them", () => {
    expect(typedAfter("", "Summarise it")).toBeNull();
    expect(typedAfter("the words", "Summarise it")).toBeNull();
    // edited at the front, so they are the person's own now
    expect(typedAfter("the words", "The words\n\nSummarise it")).toBeNull();
    expect(typedAfter("the words", "")).toBeNull();
  });
});

describe("the words in front of a box's text when more are put in front", () => {
  it("are just those when none were in front before", () => {
    expect(frontAfter("", "typed", "put")).toBe("put");
  });

  it("have the earlier ones behind them while the text still begins with those", () => {
    expect(frontAfter("earlier", "earlier\n\ntyped", "put")).toBe("put\n\nearlier");
    // and so the text they are in front of, `put` + blank line + held, begins with them
    expect(`put\n\nearlier\n\ntyped`.startsWith(frontAfter("earlier", "earlier\n\ntyped", "put"))).toBe(true);
  });

  it("forget the earlier ones once the text has stopped beginning with them", () => {
    expect(frontAfter("earlier", "Earlier\n\ntyped", "put")).toBe("put");
    expect(frontAfter("earlier", "", "put")).toBe("put");
  });
});

describe("the words behind a file once the file has gone from the box", () => {
  it("are let go with it, and every other file keeps its own", () => {
    const made = new Map([
      ["chip-1", "sent words"],
      ["chip-2", "words of a file still in the box"],
      ["chip-3", "set aside words"],
    ]);
    releaseWords(made, new Set(["chip-1", "chip-3"]));
    expect([...made]).toEqual([["chip-2", "words of a file still in the box"]]);
  });

  it("let go nothing for a file that never had any, and a file added since is not touched", () => {
    const made = new Map([["chip-9", "added while the send was on its way"]]);
    releaseWords(made, ["chip-4"]);
    expect([...made]).toEqual([["chip-9", "added while the send was on its way"]]);
  });
});

describe("what a box that is left puts back as its draft", () => {
  it("is the words in front, then the files' words, with what was typed apart from both", () => {
    expect(leaveWords("front", "front\n\nSummarise it", ["file one", "file two"])).toEqual({
      words: ["front", "file one", "file two"],
      typed: "Summarise it",
    });
  });

  it("is the files' words alone, and the text whole, when no words are in front", () => {
    expect(leaveWords("", "Summarise it", ["file one"])).toEqual({ words: ["file one"], typed: "Summarise it" });
    expect(leaveWords("", "Summarise it", [])).toEqual({ words: [], typed: "Summarise it" });
  });

  it("takes the text as typed when the words in front were edited, so none of it is held back as words", () => {
    expect(leaveWords("front", "Front\n\nSummarise it", ["file one"])).toEqual({ words: ["file one"], typed: "Front\n\nSummarise it" });
  });

  it("is the words in front alone when there are no files and nothing was typed", () => {
    expect(leaveWords("front", "front", [])).toEqual({ words: ["front"], typed: "" });
  });
});
