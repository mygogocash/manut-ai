// The rules around the ChatGPT import (item 311): History's rows for the imported chats and the search that finds one, what
// Continue puts in Manut's box (and that it sends nothing), the paste of what ChatGPT remembers split into facts and told to
// Manut through `memory.remember`, the import's steps, and the heads History reads from the store after an import.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { getDraft, setDraft } from "../app/drafts";
import { carryText, continueWith } from "./carry";
import { toChat } from "./conversation";
import { factProblem, saveFacts, splitFacts } from "./facts";
import { importReduce, percent, START } from "./flow";
import { chatgptRows, GPT_FOUND, GPT_LISTED } from "./history";
import { importExport } from "./read";
import { chatgptHeadsNow, headOf, memoryChatStore, reloadHeads, setChatStoreForTests } from "./store";
import { branched, exportZip, FIXTURE, numbered, withTools } from "./testExport";
import type { MemoryFact } from "../runtime/memory";

beforeEach(() => setLang("en"));

const heads = (n: number) => Array.from({ length: n }, (_, i) => headOf(toChat(numbered(n - 1 - i))!));

describe("History's rows", () => {
  it("lists each chat as a Chat row from ChatGPT that opens it, newest first, with nothing typed only the newest", () => {
    const opened: string[] = [];
    const { rows, more } = chatgptRows(heads(GPT_LISTED + 5), "", "all", "New chat", (id) => opened.push(id));
    expect(rows).toHaveLength(GPT_LISTED);
    expect(more).toBe(true);
    expect(rows[0].row).toMatchObject({ key: `chatgpt:conv-${GPT_LISTED + 4}`, title: `Chat ${GPT_LISTED + 4}`, who: "ChatGPT", lane: "chat", kind: "chatgpt" });
    expect(rows[0].row.rowKey).toBeUndefined();
    rows[0].row.open();
    expect(opened).toEqual([`conv-${GPT_LISTED + 4}`]);
  });

  it("finds an imported chat by its title, its last message or the word ChatGPT, and lists none under Team or Code", () => {
    const list = [headOf(toChat(branched)!), headOf(toChat(withTools)!)];
    const find = (q: string) => chatgptRows(list, q, "all", "New chat", () => {}).rows.map((r) => r.row.title);
    expect(find("spring menu")).toEqual(["Price list for the spring menu"]);
    expect(find("4,200 baht")).toEqual(["Sales this week"]);
    expect(find("chatgpt")).toHaveLength(2);
    expect(find("nothing like this")).toEqual([]);
    expect(chatgptRows(list, "", "team", "New chat", () => {}).rows).toEqual([]);
    expect(chatgptRows(list, "", "chat", "New chat", () => {}).rows).toHaveLength(2);
  });

  it("lists up to a search's most, and says more when the search finds more", () => {
    const r = chatgptRows(heads(GPT_FOUND + 1), "chat", "all", "New chat", () => {});
    expect(r.rows).toHaveLength(GPT_FOUND);
    expect(r.more).toBe(true);
  });
});

describe("the store's heads after an import", () => {
  it("History reads every imported chat, newest first, and a second import of the file leaves the same list", async () => {
    const store = memoryChatStore();
    setChatStoreForTests(store);
    const file = await exportZip(FIXTURE);
    await importExport(file, store, new Set());
    await reloadHeads();
    expect(chatgptHeadsNow().map((h) => h.id)).toEqual(["conv-nocurrent", "conv-tools", "conv-branched"]);
    await importExport(file, store, new Set(chatgptHeadsNow().map((h) => h.id)));
    await reloadHeads();
    expect(chatgptHeadsNow()).toHaveLength(3);
    // and the search History runs over them finds the imported chat
    expect(chatgptRows(chatgptHeadsNow(), "ten to four","all", "New chat", () => {}).rows.map((r) => r.row.key)).toEqual(["chatgpt:conv-nocurrent"]);
    setChatStoreForTests(null);
  });
});

describe("Continue with Manut", () => {
  it("puts the chat in the box as words, names it, keeps the newest messages when they do not fit", () => {
    const chat = toChat(withTools)!;
    expect(carryText(chat)).toBe(
      ["Carrying on from my ChatGPT chat “Sales this week”:", "You: Add up this week's sales (files: sales-week.csv)", "ChatGPT: This week's sales add up to 4,200 baht."].join("\n\n"),
    );
    const long = { title: "Long", messages: Array.from({ length: 50 }, (_, i) => ({ role: "user" as const, text: `message ${i} `.repeat(20), at: null })) };
    const cut = carryText(long, 1000);
    expect(cut.length).toBeLessThanOrEqual(1000);
    expect(cut).toContain("(Earlier messages left out.)");
    expect(cut).toContain("message 49");
    expect(cut).not.toContain("message 0 ");
  });

  it("carries the whole chat when it fits exactly, and nothing when the box has no room for the framing", () => {
    const chat = { title: "T", messages: [1, 2].map((i) => ({ role: "user" as const, text: `${i}`.repeat(100), at: null })) };
    const whole = carryText(chat);
    expect(carryText(chat, whole.length)).toBe(whole);
    expect(carryText(chat, whole.length - 1)).toContain("(Earlier messages left out.)");
    expect(carryText(chat, 0)).toBe("");
  });

  it("leaves a full box as it was and shows only what the draft kept", async () => {
    const own = "x".repeat(20_000);
    setDraft("buddy", own);
    const dispatch = vi.fn();
    continueWith({ dispatch, actions: { selectBot: vi.fn(async () => {}) } }, "buddy", toChat(branched)!);
    expect(getDraft("buddy")).toBe(own);
    expect(dispatch).not.toHaveBeenCalled();
    setDraft("buddy", "");
  });

  it("fills the lead's box after what it held and opens that chat, and sends nothing", async () => {
    setDraft("buddy", "my own words");
    const dispatch = vi.fn();
    const selectBot = vi.fn(async () => {});
    const sendTo = vi.fn();
    continueWith({ dispatch, actions: { selectBot, sendTo } as never }, "buddy", toChat(branched)!);
    expect(getDraft("buddy").startsWith("my own words\n\nCarrying on from my ChatGPT chat “Price list for the spring menu”:")).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "ui.draft", bot: "buddy", text: getDraft("buddy") });
    expect(selectBot).toHaveBeenCalledWith("buddy");
    expect(sendTo).not.toHaveBeenCalled();
    setDraft("buddy", "");
  });
});

describe("what ChatGPT remembers", () => {
  it("splits a paste into one fact per line, list marks and twins taken out", () => {
    expect(splitFacts("- Runs a bakery in Chiang Mai\n\n• Prefers short answers\r\n2. Prefers short answers\n   Writes in English and Thai  ")).toEqual([
      "Runs a bakery in Chiang Mai",
      "Prefers short answers",
      "Writes in English and Thai",
    ]);
    expect(factProblem("fine")).toBeNull();
    expect(factProblem("   ")).toBe("blank");
    expect(factProblem("x".repeat(281))).toBe("long");
  });

  // Item 364: what ChatGPT remembered can hold what memory never keeps. Such a line says what it looked like, and Save waits
  // until it is changed or taken out (the numbers are made up).
  it("names a line that looks like it holds a password, a card number or an ID number", () => {
    expect(factProblem("User's wifi password is cafe2026")).toBe("looks_like_password");
    expect(factProblem("Pays with card 4111 1111 1111 1111")).toBe("looks_like_card_number");
    expect(factProblem("Thai ID 1-2345-67890-12-1")).toBe("looks_like_id_number");
    expect(factProblem("Is careful never to share a password")).toBeNull();
  });

  const fact = (text: string): MemoryFact => ({ id: text, text, status: "confirmed", disputes: null, source: { kind: "owner" }, at: 0, correctedAt: null, notUsed: null });
  const refuse = (code: string) => Object.assign(new Error(code), { code });

  it("tells Manut each fact for the shop the list was read for, counts a known one, and stops at a full memory", async () => {
    const sent: [string | null, string][] = [];
    const calls = {
      memoryList: async () => ({ shop: "s1", facts: [] }),
      memoryRemember: async (shop: string | null, text: string) => {
        sent.push([shop, text]);
        if (text === "known") throw refuse("already_known");
        if (text === "full") throw refuse("full");
        return { fact: fact(text) };
      },
    };
    const r = await saveFacts(calls, ["one", "known", "two", "full", "after"]);
    expect(sent).toEqual([
      ["s1", "one"],
      ["s1", "known"],
      ["s1", "two"],
      ["s1", "full"],
    ]);
    expect(r.saved).toBe(2);
    expect(r.known).toBe(1);
    expect(r.failed.map((f) => f.text)).toEqual(["full", "after"]);
  });
});

describe("the import's steps", () => {
  it("keeps nothing before Import, and imports only what the look found", () => {
    const scan = { chats: 2, first: 1, last: 2, already: 0, skipped: 0 };
    const file = new Blob([]);
    let s = importReduce(START, { type: "picked", name: "export.zip" });
    s = importReduce(s, { type: "progress", done: 5, total: 10 });
    expect(s).toEqual({ at: "reading", name: "export.zip", done: 5, total: 10 });
    s = importReduce(s, { type: "scanned", file, name: "export.zip", scan });
    expect(s.at).toBe("found");
    s = importReduce(s, { type: "import" });
    expect(s.at).toBe("importing");
    s = importReduce(s, { type: "imported", result: { added: 2, replaced: 0, skipped: 0 } });
    expect(s).toEqual({ at: "done", result: { added: 2, replaced: 0, skipped: 0 } });
    expect(importReduce({ at: "found", file, name: "e", scan: { ...scan, chats: 0 } }, { type: "import" }).at).toBe("found");
    expect(importReduce(START, { type: "failed", fail: "not_zip" })).toEqual({ at: "start", fail: "not_zip" });
    expect(percent(1, 3)).toBe(33);
    expect(percent(5, 0)).toBe(0);
  });
});
