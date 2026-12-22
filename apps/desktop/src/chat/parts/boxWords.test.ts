// Words handed to a chat's open box reach that box and no other, nothing is taken when none is open, and a box that holds them in front
// of its text writes its draft from the two apart, so what the person typed keeps its room first.
import { afterEach, describe, expect, it } from "vitest";
import { MAX_SHOP_ID } from "../../app/draftCut";
import { resetDraftShop, setDraftShop } from "../../app/draftScope";
import type { Stashed } from "../../app/stash";
import { frontAfter, handDraft, handSpent, handWords, leaveWords, listenForDraft, listenForSpent, listenForWords, releaseWords, typedAfter } from "./boxWords";

describe("what a send took, told to a chat's box that opened again while it was on its way", () => {
  it("reaches the box open for that chat only, and nothing when none is open", () => {
    const kami: string[] = [];
    const off = listenForSpent("kami", (taken) => kami.push(taken));
    expect(handSpent("kami", "Translate a message")).toBe(true);
    expect(handSpent("ton", "Translate a message")).toBe(false);
    expect(kami).toEqual(["Translate a message"]);
    off();
    expect(handSpent("kami", "again")).toBe(false);
    expect(kami).toEqual(["Translate a message"]);
  });

  it("carries the optional draft revision and adoptedOwn prefix to listening boxes", () => {
    const seen: [string, number | undefined, string | undefined][] = [];
    const off = listenForSpent("kami", (taken, rev, adoptedOwn) => seen.push([taken, rev, adoptedOwn]));
    try {
      expect(handSpent("kami", "first", undefined, 7, "own draft")).toBe(true);
      expect(handSpent("kami", "second", undefined, 8)).toBe(true);
      expect(handSpent("kami", "third")).toBe(true);
      expect(seen).toEqual([
        ["first", 7, "own draft"],
        ["second", 8, undefined],
        ["third", undefined, undefined],
      ]);
    } finally {
      off();
    }
  });

  it("is apart from words handed back: a box listening for one is not handed the other", () => {
    const words: string[][] = [];
    const off = listenForWords("kami", (w) => words.push([...w]));
    expect(handSpent("kami", "sent")).toBe(false);
    expect(words).toEqual([]);
    off();
  });
});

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

// Item 361: the same chat key is another chat in another workspace, so a hand-off reaches the boxes of one workspace only. The sender names
// the chat by its plain key, and the workspace as a trailing argument, or none for the one that is open.
describe("words handed to a chat's box, by the workspace the box was opened in", () => {
  afterEach(resetDraftShop);

  it("reach the boxes of the workspace that is open, or of the one the sender names, and no other's", () => {
    setDraftShop("shop-a");
    const a: string[][] = [];
    const offA = listenForWords("kami", (w) => a.push([...w]));
    setDraftShop("shop-b");
    const b: string[][] = [];
    const offB = listenForWords("kami", (w) => b.push([...w]));
    // none named: the open workspace, which is shop-b
    expect(handWords("kami", ["for b"])).toBe(true);
    // a send that began in shop-a names the workspace its box was opened in
    expect(handWords("kami", ["for a"], "shop-a")).toBe(true);
    expect(a).toEqual([["for a"]]);
    expect(b).toEqual([["for b"]]);
    offA();
    // shop-a has no box left, and shop-b's is not a stand-in for it: the sender keeps its words
    expect(handWords("kami", ["gone"], "shop-a")).toBe(false);
    expect(b).toEqual([["for b"]]);
    offB();
  });

  it("say nothing was taken when the only box open for the chat is the other workspace's", () => {
    setDraftShop("shop-a");
    const a: string[][] = [];
    const sent: string[] = [];
    const offWords = listenForWords("kami", (w) => a.push([...w]));
    const offSpent = listenForSpent("kami", (taken) => sent.push(taken));
    setDraftShop("shop-b");
    expect(handWords("kami", ["words"])).toBe(false);
    expect(handSpent("kami", "sent")).toBe(false);
    expect([a, sent]).toEqual([[], []]);
    // back in shop-a, the same boxes are the ones that take them
    setDraftShop("shop-a");
    expect(handWords("kami", ["words"])).toBe(true);
    expect(handSpent("kami", "sent")).toBe(true);
    expect([a, sent]).toEqual([[["words"]], ["sent"]]);
    offWords();
    offSpent();
  });

  it("reach a box opened before any workspace was known once the first one is learnt, named or not", () => {
    const seen: string[][] = [];
    const off = listenForWords("kami", (w) => seen.push([...w]));
    expect(handWords("kami", ["none known"])).toBe(true);
    // the first workspace learnt takes what was filed under none, and this box with it
    setDraftShop("shop-a");
    expect(handWords("kami", ["open one"])).toBe(true);
    expect(handWords("kami", ["named"], "shop-a")).toBe(true);
    // a send from this very box names the workspace it was opened in, which was none
    expect(handWords("kami", ["from this box"], "")).toBe(true);
    expect(handWords("kami", ["other"], "shop-b")).toBe(false);
    expect(seen).toEqual([["none known"], ["open one"], ["named"], ["from this box"]]);
    off();
  });

  it("reach a coding chat's box whichever workspace is open, as its words belong to none", () => {
    setDraftShop("shop-a");
    const seen: string[][] = [];
    const off = listenForWords("agent:s1", (w) => seen.push([...w]));
    setDraftShop("shop-b");
    expect(handWords("agent:s1", ["one"])).toBe(true);
    expect(handWords("agent:s1", ["two"], "shop-a")).toBe(true);
    expect(seen).toEqual([["one"], ["two"]]);
    off();
  });

  it("name a workspace by an id up to the longest one a workspace has, and an id that can name none reaches no box of a known one", () => {
    const longest = "y".repeat(MAX_SHOP_ID);
    setDraftShop(longest);
    const seen: string[][] = [];
    const off = listenForWords("kami", (w) => seen.push([...w]));
    expect(handWords("kami", ["at the limit"], longest)).toBe(true);
    // one past the limit and an id that holds the separator name no workspace, so they are the sender's "none", which no known workspace is
    expect(handWords("kami", ["past the limit"], `${longest}y`)).toBe(false);
    expect(handWords("kami", ["with the separator"], "a\u0000b")).toBe(false);
    expect(seen).toEqual([["at the limit"]]);
    off();
  });

  it("do not reach a box that is added while they are being handed: it was not open for them", () => {
    setDraftShop("shop-a");
    const late: string[][] = [];
    let offLate: () => void = () => undefined;
    const offFirst = listenForWords("kami", () => {
      offLate = listenForWords("kami", (w) => late.push([...w]));
    });
    expect(handWords("kami", ["in flight"])).toBe(true);
    expect(late).toEqual([]);
    offFirst();
    offLate();
  });

  it("carry a taken draft on to the box open for its chat in the workspace the sender names, and say nothing was taken when none is open", () => {
    const draft: Stashed = { id: "d1", text: "", files: [], at: 1, folder: "s900000001", from: "home", shop: "shop-a" };
    setDraftShop("shop-a");
    const a: string[] = [];
    const offA = listenForDraft("kami", (d) => a.push(d.id));
    setDraftShop("shop-b");
    const b: string[] = [];
    const offB = listenForDraft("kami", (d) => b.push(d.id));
    // the box that read the files was opened in shop-a, so the draft goes to shop-a's box though shop-b is shown
    expect(handDraft("kami", draft, "shop-a")).toBe(true);
    expect([a, b]).toEqual([["d1"], []]);
    // another chat's box is not it
    expect(handDraft("ton", draft, "shop-a")).toBe(false);
    offA();
    // shop-b's box is not a stand-in for shop-a's: the caller keeps the draft to hand back
    expect(handDraft("kami", draft, "shop-a")).toBe(false);
    expect(b).toEqual([]);
    offB();
  });

  it("carry a taken draft to a coding chat's box whichever workspace is open", () => {
    const draft: Stashed = { id: "d2", text: "", files: [], at: 1, folder: "s900000002", from: "home", shop: "" };
    setDraftShop("shop-a");
    const seen: string[] = [];
    const off = listenForDraft("agent:s1", (d) => seen.push(d.id));
    setDraftShop("shop-b");
    expect(handDraft("agent:s1", draft)).toBe(true);
    expect(seen).toEqual(["d2"]);
    off();
  });
});

describe("what was typed after the words in front of a box's text", () => {
  it("is the rest of the text without the blank line the box put between them", () => {
    expect(typedAfter("the words", "the words\n\nSummarise it")).toBe("Summarise it");
    // only the box's blank line goes: the person's indents and the lines under them are theirs
    expect(typedAfter("front", "front\n\n  first\n    second")).toBe("  first\n    second");
    expect(typedAfter("front", "front\n\n\nthird line down")).toBe("\nthird line down");
    // one of the two line breaks taken out by the person: the other is still the box's
    expect(typedAfter("front", "front\nSummarise it")).toBe("Summarise it");
    // spaces put after the words are the person's too
    expect(typedAfter("the words", "the words  \n\n  Summarise it")).toBe("  \n\n  Summarise it");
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
