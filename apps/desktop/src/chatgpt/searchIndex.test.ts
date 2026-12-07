// Search inside every message of an imported chat, and removing imported chats (item 311b): the index finds a word deep in a
// chat that the title and last message do not hold, keeps to its budgets, forgets a removed chat, and drops a late read.
import { afterEach, describe, expect, it } from "vitest";
import { MessageIndex } from "../pages/messageIndex";
import { toChat, type ImportedChat } from "./conversation";
import { chatgptRows } from "./history";
import { fillGptIndex, GPT_CHAT_CHARS, GPT_INDEX_CHARS, gptKey, indexable } from "./searchIndex";
import { chatgptHeadsNow, headOf, memoryChatStore, reloadHeads, removeChats, setChatStoreForTests, type ChatStore } from "./store";
import { branched, numbered, withTools } from "./testExport";

afterEach(() => setChatStoreForTests(null));

const chat = (id: string, title: string, texts: string[], updated = 1000): ImportedChat => ({
  id,
  title,
  created: 900,
  updated,
  messages: texts.map((text, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), text, at: null })),
});

const read = (chats: ImportedChat[]) => async (id: string) => chats.find((c) => c.id === id) ?? null;

describe("the search of every imported message", () => {
  it("finds a chat by a word in the middle of it that its title and last message do not hold", async () => {
    const c = chat("a", "Trip", ["plan the route", "the saffron risotto recipe is on page two", "thanks", "bye"]);
    const index = new MessageIndex();
    await fillGptIndex(index, [headOf(c)], read([c]), () => {});
    const hits = index.search("saffron", [gptKey("a")]);
    expect(hits.get(gptKey("a"))).toEqual({ id: "#1", line: "the saffron risotto recipe is on page two" });
    // the row shows that line, and is found although matchWords alone would not find it
    const { rows } = chatgptRows([headOf(c)], "saffron", "all", "New chat", () => {}, hits);
    expect(rows.map((r) => r.row.title)).toEqual(["Trip"]);
    expect(rows[0].row.line).toBe("the saffron risotto recipe is on page two");
    expect(chatgptRows([headOf(c)], "saffron", "all", "New chat", () => {}).rows).toEqual([]);
  });

  it("holds only up to the per-chat budget, and says where it stopped (the limit plus one)", () => {
    const at = chat("big", "Big", ["x".repeat(GPT_CHAT_CHARS - 1), "yz", "never"]);
    const kept = indexable(at);
    expect(kept.map((m) => m.text.length)).toEqual([GPT_CHAT_CHARS - 1, 1]);
    expect(kept.reduce((n, m) => n + m.text.length, 0)).toBe(GPT_CHAT_CHARS);
    const exact = indexable(chat("e", "E", ["x".repeat(GPT_CHAT_CHARS)]));
    expect(exact[0].text).toHaveLength(GPT_CHAT_CHARS);
  });

  it("stops reading chats at the index budget and reports it, leaving the rest to the title search", async () => {
    const per = GPT_CHAT_CHARS;
    const n = Math.ceil(GPT_INDEX_CHARS / per) + 4;
    const chats = Array.from({ length: n }, (_, i) => chat(`c${i}`, `C${i}`, ["w".repeat(per)], 5000 - i));
    const index = new MessageIndex();
    const out = await fillGptIndex(index, chats.map(headOf), read(chats), () => {});
    expect(out.capped).toBe(true);
    expect(index.chars).toBeGreaterThanOrEqual(GPT_INDEX_CHARS);
    expect(index.size).toBeLessThan(n);
    // newest first: the oldest chat is the one left out
    expect(index.fresh(gptKey("c0"), "5000:1")).toBe(true);
    expect(index.fresh(gptKey(`c${n - 1}`), `${5000 - (n - 1)}:1`)).toBe(false);
  });

  it("forgets a removed chat and reads a changed one again", async () => {
    const a = chat("a", "A", ["alpha word"]);
    const b = chat("b", "B", ["beta word"], 900);
    const index = new MessageIndex();
    let reads = 0;
    const get = async (id: string) => (reads++, [a, b].find((c) => c.id === id) ?? null);
    await fillGptIndex(index, [headOf(a), headOf(b)], get, () => {});
    expect(reads).toBe(2);
    await fillGptIndex(index, [headOf(a), headOf(b)], get, () => {});
    expect(reads).toBe(2);
    await fillGptIndex(index, [headOf(a)], get, () => {});
    expect(index.search("beta", [gptKey("b")]).size).toBe(0);
    const a2 = { ...a, updated: 2000, messages: [...a.messages, { role: "user" as const, text: "gamma word", at: null }] };
    await fillGptIndex(index, [headOf(a2)], async () => a2, () => {});
    expect(index.search("gamma", [gptKey("a")]).size).toBe(1);
  });

  it("drops a read that finishes after the page stopped, and a chat removed while it was read", async () => {
    const a = chat("a", "A", ["alpha word"]);
    let release: (c: ImportedChat | null) => void = () => {};
    let stopped = false;
    const index = new MessageIndex();
    const filled = fillGptIndex(index, [headOf(a)], () => new Promise((r) => (release = r)), () => {}, () => stopped);
    stopped = true;
    release(a);
    await filled;
    expect(index.size).toBe(0);
    await fillGptIndex(index, [headOf(a)], async () => null, () => {});
    expect(index.size).toBe(0);
  });

  it("is kept apart from the runtime's thread index: a thread fill's retain cannot clear it", async () => {
    const c = chat("a", "A", ["alpha word"]);
    const gpt = new MessageIndex();
    await fillGptIndex(gpt, [headOf(c)], read([c]), () => {});
    new MessageIndex().retain(new Set());
    expect(gpt.search("alpha", [gptKey("a")]).size).toBe(1);
  });

  it("searches a real export's kept messages only: the first question is found, the edited-away try is not", async () => {
    const chats = [toChat(branched)!, toChat(withTools)!];
    const keys = chats.map((c) => gptKey(c.id));
    const index = new MessageIndex();
    await fillGptIndex(index, chats.map(headOf), read(chats), () => {});
    expect([...index.search("add up this week", keys).keys()]).toEqual([gptKey("conv-tools")]);
    expect(index.search("first try at the question", keys).size).toBe(0);
  });
});

describe("removing imported chats", () => {
  it("removes the head and the messages together, and the list reads without them", async () => {
    const store = memoryChatStore();
    setChatStoreForTests(store);
    await store.put([toChat(numbered(1))!, toChat(numbered(2))!]);
    await reloadHeads();
    expect(chatgptHeadsNow()).toHaveLength(2);
    expect(await removeChats(["conv-1", "conv-missing"])).toBe(true);
    expect(chatgptHeadsNow().map((h) => h.id)).toEqual(["conv-2"]);
    expect(await store.get("conv-1")).toBeNull();
    expect(await store.get("conv-2")).not.toBeNull();
  });

  it("leaves the chats and says it failed when the store refuses, and a second delivery changes nothing", async () => {
    const inner = memoryChatStore();
    let refuse = true;
    const store: ChatStore = { ...inner, remove: async (ids) => (refuse ? Promise.reject(new Error("quota")) : inner.remove(ids)) };
    setChatStoreForTests(store);
    await store.put([toChat(numbered(1))!]);
    await reloadHeads();
    expect(await removeChats(["conv-1"])).toBe(false);
    expect(chatgptHeadsNow()).toHaveLength(1);
    refuse = false;
    expect(await removeChats(["conv-1"])).toBe(true);
    expect(await removeChats(["conv-1"])).toBe(true);
    expect(chatgptHeadsNow()).toEqual([]);
  });

  it("keeps the newest read when an older one finishes last", async () => {
    const inner = memoryChatStore();
    const slow: ((v: Awaited<ReturnType<ChatStore["heads"]>>) => void)[] = [];
    let calls = 0;
    const store: ChatStore = {
      ...inner,
      heads: async () => {
        const mine = ++calls;
        const list = await inner.heads();
        // the first read is held until the second has finished
        return mine === 1 ? new Promise((r) => slow.push(r as never)).then(() => list) : list;
      },
    };
    setChatStoreForTests(store);
    await store.put([toChat(numbered(1))!]);
    const first = reloadHeads();
    await inner.remove(["conv-1"]);
    await reloadHeads();
    expect(chatgptHeadsNow()).toEqual([]);
    slow[0]([]);
    await first;
    expect(chatgptHeadsNow()).toEqual([]);
  });
});
