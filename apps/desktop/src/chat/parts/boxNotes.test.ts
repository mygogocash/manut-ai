// What an answer says in its chat's box reaches the box of that chat and no other, and stops reaching it once it has gone.
import { describe, expect, it } from "vitest";
import { boxIsOpen, listenInBox, sayInBox } from "./boxNotes";

describe("what an answer says in its chat's box", () => {
  it("reaches the box open for that chat, and only that one", () => {
    const kami: string[] = [];
    const ton: string[] = [];
    const offKami = listenInBox("kami", (s) => kami.push(s));
    const offTon = listenInBox("ton", (s) => ton.push(s));
    sayInBox("kami", "Copied");
    expect(kami).toEqual(["Copied"]);
    expect(ton).toEqual([]);
    offKami();
    offTon();
  });

  it("reaches every box open for the same chat (the same chat in two windows)", () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = listenInBox("kami", (s) => a.push(s));
    const offB = listenInBox("kami", (s) => b.push(s));
    sayInBox("kami", "Copied");
    expect([a, b]).toEqual([["Copied"], ["Copied"]]);
    offA();
    // one box closed: the other still hears it
    sayInBox("kami", "Copied again");
    expect([a, b]).toEqual([["Copied"], ["Copied", "Copied again"]]);
    offB();
  });

  it("says nothing to a box that has gone, and nothing anywhere when no box is open", () => {
    const heard: string[] = [];
    const off = listenInBox("kami", (s) => heard.push(s));
    off();
    sayInBox("kami", "Copied");
    expect(heard).toEqual([]);
    expect(() => sayInBox("nobody", "Copied")).not.toThrow();
  });

  it("knows whether a box is open for a chat: from the moment it listens until the last of its boxes has gone", () => {
    expect(boxIsOpen("kami")).toBe(false);
    const offA = listenInBox("kami", () => undefined);
    const offB = listenInBox("kami", () => undefined);
    expect(boxIsOpen("kami")).toBe(true);
    expect(boxIsOpen("ton")).toBe(false);
    offA();
    expect(boxIsOpen("kami")).toBe(true);
    offB();
    expect(boxIsOpen("kami")).toBe(false);
  });

  it("stops cleanly when the cleanup runs twice, as a strict-mode effect may", () => {
    const heard: string[] = [];
    const off = listenInBox("kami", (s) => heard.push(s));
    off();
    off();
    const again = listenInBox("kami", (s) => heard.push(s));
    sayInBox("kami", "Copied");
    expect(heard).toEqual(["Copied"]);
    again();
  });
});
