// Where an imported chat opens for a search (item 311c): at the message found, and at the top when that message is no longer there.
import { describe, expect, it } from "vitest";
import type { ImportedChat } from "./conversation";
import { findHitMessage, hitPosition } from "./findAt";
import { chatgptRows } from "./history";
import { gptKey, indexable } from "./searchIndex";

const chat = (texts: string[]): ImportedChat => ({
  id: "c1",
  title: "T",
  created: 1,
  updated: 2,
  messages: texts.map((text, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), text, at: null })),
});

describe("findHitMessage", () => {
  it("finds the message the index named, whatever the case of the words", () => {
    const c = chat(["hello", "the Invoice is late", "ok"]);
    const hit = indexable(c).msgs.find((m) => m.text.includes("Invoice"));
    expect(hit?.id).toBe("#1");
    expect(findHitMessage(c, hit!.id, "invoice")).toBe(1);
  });
  it("opens at the top when the message is gone or changed since the search", () => {
    // a re-import made the chat shorter, then different
    expect(findHitMessage(chat(["hello"]), "#1", "invoice")).toBeNull();
    expect(findHitMessage(chat(["hello", "something else"]), "#1", "invoice")).toBeNull();
  });
  it("refuses an id the index does not write", () => {
    const c = chat(["invoice"]);
    expect(hitPosition("#0")).toBe(0);
    for (const id of ["", "0", "#", "#-1", "#1.5", "#abc", "#99999999999"]) expect(findHitMessage(c, id, "invoice")).toBeNull();
    expect(findHitMessage(c, "#0", "  ")).toBeNull();
  });
});

describe("History's row for a found chat", () => {
  const head = { id: "c1", title: "T", preview: "p", updated: 5, count: 2, sig: "s" } as never;
  it("opens the chat at the hit, and a chat found by its title alone at the top", () => {
    const opened: unknown[][] = [];
    const open = (...a: unknown[]) => void opened.push(a);
    const hits = new Map([[gptKey("c1"), { id: "#1", line: "the invoice" }]]);
    chatgptRows([head], "invoice", "all", "Untitled", open, hits).rows[0].row.open();
    chatgptRows([head], "T", "all", "Untitled", open).rows[0].row.open();
    expect(opened).toEqual([["c1", { at: "#1", query: "invoice" }], ["c1"]]);
  });
});
