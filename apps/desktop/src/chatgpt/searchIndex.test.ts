// Search inside every message of an imported chat, and removing imported chats (item 311b): the index finds a word deep in a
// chat that the title and last message do not hold, keeps to its budgets, forgets a removed chat, and drops a late read.
import { afterEach, describe, expect, it } from "vitest";
import { MessageIndex } from "../pages/messageIndex";
import { toChat, type ImportedChat } from "./conversation";
import { chatgptRows } from "./history";
import { fillGptIndex, freshKeys, GPT_CHAT_CHARS, GPT_INDEX_CHARS, gptKey, gptStamp, indexable } from "./searchIndex";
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
    const { msgs: kept, cut } = indexable(at);
    expect(cut).toBe(true);
    expect(kept.map((m) => m.text.length)).toEqual([GPT_CHAT_CHARS - 1, 1]);
    expect(kept.reduce((n, m) => n + m.text.length, 0)).toBe(GPT_CHAT_CHARS);
    const exact = indexable(chat("e", "E", ["x".repeat(GPT_CHAT_CHARS)]));
    expect(exact.msgs[0].text).toHaveLength(GPT_CHAT_CHARS);
    expect(exact.cut).toBe(false);
    expect(indexable(chat("e", "E", ["x".repeat(GPT_CHAT_CHARS), "y"])).cut).toBe(true);
  });

  it("stops reading chats at the index budget and reports it, leaving the rest to the title search", async () => {
    const per = GPT_CHAT_CHARS;
    const n = Math.ceil(GPT_INDEX_CHARS / per) + 4;
    const chats = Array.from({ length: n }, (_, i) => chat(`c${i}`, `C${i}`, ["w".repeat(per)], 5000 - i));
    const index = new MessageIndex();
    const out = await fillGptIndex(index, chats.map(headOf), read(chats), () => {});
    expect(out.capped).toBe(true);
    expect(index.chars).toBeLessThanOrEqual(GPT_INDEX_CHARS);
    expect(index.chars).toBeGreaterThan(GPT_INDEX_CHARS - GPT_CHAT_CHARS);
    expect(index.size).toBeLessThan(n);
    // newest first: the oldest chat is the one left out
    expect(index.fresh(gptKey("c0"), gptStamp(headOf(chats[0])))).toBe(true);
    expect(index.fresh(gptKey(`c${n - 1}`), gptStamp(headOf(chats[n - 1])))).toBe(false);
  });

  it("says so when one long chat is cut short, also on a later fill that skips it", async () => {
    const long = chat("l", "L", ["x".repeat(GPT_CHAT_CHARS), "hidden needle"]);
    const index = new MessageIndex();
    expect((await fillGptIndex(index, [headOf(long)], read([long]), () => {})).capped).toBe(true);
    expect(index.search("needle", [gptKey("l")]).size).toBe(0);
    expect((await fillGptIndex(index, [headOf(long)], read([long]), () => {})).capped).toBe(true);
    expect((await fillGptIndex(index, [], read([]), () => {})).capped).toBe(false);
  });

  it("reads a chat cut only by the full index again once a removal frees room, but not a chat over its own budget", async () => {
    const per = GPT_CHAT_CHARS;
    const fillers = Array.from({ length: GPT_INDEX_CHARS / per }, (_, i) => chat(`f${i}`, `F${i}`, ["w".repeat(i === 0 ? per - 5 : per)], 9000 - i));
    const z = chat("z", "Z", ["x", "needle", "bye"], 100);
    const own = chat("own", "Own", ["x".repeat(GPT_CHAT_CHARS), "hidden"], 50);
    const all = [...fillers, z, own];
    const index = new MessageIndex();
    await fillGptIndex(index, all.map(headOf), read(all), () => {});
    // one character of room: "x" is kept, the word after it is not
    expect(index.search("needle", [gptKey("z")]).size).toBe(0);
    const left = all.filter((c) => c.id !== "f1");
    const out = await fillGptIndex(index, left.map(headOf), read(left), () => {});
    expect(index.search("needle", [gptKey("z")]).get(gptKey("z"))?.line).toBe("needle");
    // the chat over its own budget stays cut, and the page still says so
    expect(out.capped).toBe(true);
  });

  it("keeps a partial chat's prefix when its second read fails, and fills it once the read works", async () => {
    const per = GPT_CHAT_CHARS;
    const fillers = Array.from({ length: GPT_INDEX_CHARS / per }, (_, i) => chat(`f${i}`, `F${i}`, ["w".repeat(i === 0 ? per - 5 : per)], 9000 - i));
    const z = chat("z", "Z", ["x", "needle", "bye"], 100);
    const all = [...fillers, z];
    const index = new MessageIndex();
    await fillGptIndex(index, all.map(headOf), read(all), () => {});
    expect(index.search("x", [gptKey("z")]).size).toBe(1);
    const left = all.filter((c) => c.id !== "f1");
    const failing = async (id: string) => {
      if (id === "z") throw new Error("store refused");
      return left.find((c) => c.id === id) ?? null;
    };
    await fillGptIndex(index, left.map(headOf), failing, () => {});
    // the prefix that was searchable still is, and the page still says text is left out
    expect(index.search("x", [gptKey("z")]).size).toBe(1);
    expect((await fillGptIndex(index, left.map(headOf), failing, () => {})).capped).toBe(true);
    await fillGptIndex(index, left.map(headOf), read(left), () => {});
    expect(index.search("needle", [gptKey("z")]).size).toBe(1);
  });

  it("drops the coverage notice once a partial chat's second read makes it whole", async () => {
    const per = GPT_CHAT_CHARS;
    const fillers = Array.from({ length: GPT_INDEX_CHARS / per }, (_, i) => chat(`f${i}`, `F${i}`, ["w".repeat(i === 0 ? per - 5 : per)], 9000 - i));
    const z = chat("z", "Z", ["x", "needle", "bye"], 100);
    const all = [...fillers, z];
    const index = new MessageIndex();
    expect((await fillGptIndex(index, all.map(headOf), read(all), () => {})).capped).toBe(true);
    const left = all.filter((c) => c.id !== "f1");
    const out = await fillGptIndex(index, left.map(headOf), read(left), () => {});
    expect(index.search("needle", [gptKey("z")]).size).toBe(1);
    expect(out.capped).toBe(false);
  });

  it("reads a long chat again when the full index gave it less than its own allowance", async () => {
    const per = GPT_CHAT_CHARS;
    const fillers = Array.from({ length: GPT_INDEX_CHARS / per }, (_, i) => chat(`f${i}`, `F${i}`, ["w".repeat(per)], 9000 - i));
    // longer than its own allowance, with a word inside the permitted prefix; the index is already full when it is read
    const own = chat("own", "Own", ["early needle", "x".repeat(per)], 50);
    const all = [...fillers, own];
    const index = new MessageIndex();
    await fillGptIndex(index, all.map(headOf), read(all), () => {});
    expect(index.search("needle", [gptKey("own")]).size).toBe(0);
    const left = all.filter((c) => c.id !== "f1");
    await fillGptIndex(index, left.map(headOf), read(left), () => {});
    expect(index.search("needle", [gptKey("own")]).get(gptKey("own"))?.line).toBe("early needle");
  });

  it("searches only chats whose indexed text is current, so a re-import never shows its old line while the new read waits or fails", async () => {
    const old = chat("a", "A", ["one", "old needle"], 1000);
    const same = chat("b", "B", ["needle here"], 1000);
    const index = new MessageIndex();
    await fillGptIndex(index, [headOf(old), headOf(same)], read([old, same]), () => {});
    const reimported = headOf(chat("a", "A", ["one", "new words"], 2000));
    const keys = freshKeys(index, [reimported, headOf(same)]);
    expect(keys).toEqual([gptKey("b")]);
    expect([...index.search("needle", keys).keys()]).toEqual([gptKey("b")]);
  });

  it("reads a chat again when a re-import picked another branch with the same times and count", async () => {
    const a = chat("a", "A", ["one", "old branch words"]);
    const b = chat("a", "A", ["one", "new branch words"]);
    expect(gptStamp(headOf(a))).not.toBe(gptStamp(headOf(b)));
    const index = new MessageIndex();
    await fillGptIndex(index, [headOf(a)], read([a]), () => {});
    await fillGptIndex(index, [headOf(b)], read([b]), () => {});
    expect(index.search("old branch", [gptKey("a")]).size).toBe(0);
    expect(index.search("new branch", [gptKey("a")]).size).toBe(1);
  });

  it("drops a changed chat's old text even when the full index never reads it again", async () => {
    const per = GPT_CHAT_CHARS;
    const n = Math.ceil(GPT_INDEX_CHARS / per) + 2;
    const chats = Array.from({ length: n }, (_, i) => chat(`c${i}`, `C${i}`, [i === 0 ? "oldtext " + "w".repeat(per - 8) : "w".repeat(per)], 5000 - i));
    const index = new MessageIndex();
    await fillGptIndex(index, chats.map(headOf), read(chats), () => {});
    expect(index.search("oldtext", [gptKey("c0")]).size).toBe(1);
    const changed = [{ ...chats[0], messages: [{ role: "user" as const, text: "newtext", at: null }] }, ...chats.slice(1)];
    // every other chat stays fresh, the index has room again only after c0's old text is forgotten
    await fillGptIndex(index, changed.map(headOf), read(changed), () => {});
    expect(index.search("oldtext", [gptKey("c0")]).size).toBe(0);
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

  it("shows the list without the removed chats even when the read after the removal fails", async () => {
    const inner = memoryChatStore();
    let failReads = false;
    const store: ChatStore = { ...inner, heads: async () => (failReads ? Promise.reject(new Error("read")) : inner.heads()) };
    setChatStoreForTests(store);
    await store.put([toChat(numbered(1))!, toChat(numbered(2))!]);
    await reloadHeads();
    failReads = true;
    expect(await removeChats(["conv-1"])).toBe(true);
    expect(chatgptHeadsNow().map((h) => h.id)).toEqual(["conv-2"]);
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
