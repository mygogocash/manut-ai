// Words handed to a chat's open box reach that box and no other, and nothing is taken when none is open.
import { describe, expect, it } from "vitest";
import { handWords, listenForWords } from "./boxWords";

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
