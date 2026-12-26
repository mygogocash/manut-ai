// Item 102l-3: the reach cards over Buddy's chats on the Connected runtime (docs/connected-chat.md, C, rule R5: "The reach cards keep
// R10. Tests: item 102k's three safety tests, run against Connected chat threads"). The app's own store over the Connected runtime,
// with the cards in its way as the app has them (`withBuddyReach`), against a fake of the API that answers its chat as apps/api does
// (testkit.ts `ownerChatRoutes`), Buddy's answers given by the stand-in provider. Every request to the API is counted, and so is every
// call to item 97's reader, so "before anything is read" and "nothing posted before the press" are checked against the wire.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { createStore, selectAsks, type ReachAskItem } from "../state/store";
import { appReader } from "../chat/box/contextReader";
import { setCarryStorage, type Scope } from "../chat/box/carry";
import { HISTORY_KEY, learnPrompt, promptLog, reloadPromptLog } from "../chat/box/promptLog";
import type { ContextReader } from "../chat/box/threadContext";
import { threadKey } from "../threads/types";
import { ShopCache } from "../runtime/http/cache";
import { CHAT_MESSAGES_PATH } from "../runtime/http/chat";
import { HttpHost } from "../runtime/http/host";
import { HttpRuntime } from "../runtime/http/index";
import { ApiSession } from "../runtime/http/session";
import { approvalJson, chatId, fakeApi, keptPlain, memoryCacheStore, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession, T0, useMicrotaskCrypto } from "../runtime/http/testkit";
import { createBuddyReach, type BuddyReach } from "./buddyReach";
import { withBuddyReach } from "./buddyReachBridge";
import { reachAskRecord, resetReachAsks, type BuddyAsk } from "./reachAsks";
import { BUDDY_NOTE_HEAD, fromChatText, isBuddyNote, isMarkTitle } from "./reachMarks";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
/** A second shop the person owns. */
const SHOP_C = { id: "pilot:shop-c", name: "Baan Suk", ownerName: "Fon", role: "owner" as const };

const block = (word: string, o: Record<string, unknown>) => `\`\`\`manut-${word}\n${JSON.stringify(o)}\n\`\`\``;
const settle = async () => {
  for (let i = 0; i < 16; i += 1) await vi.advanceTimersByTimeAsync(5);
};

/** The app's store over the Connected runtime with Buddy's reach cards in its way, as `state/store.ts` and `buddyReachApp.ts` make it,
 *  over the fake API. `buddy.next` is what Buddy answers the next message that comes with the note (a field of the message, item 102l-5);
 *  every other message gets the stand-in's answer. `calls` counts every call to item 97's reader by name. `learn`: the store has the
 *  prompt history's tap in its way, as the app's own store has (state/store.ts, item 248). */
async function rig(approvals: Record<string, unknown[]> = {}, opts: { learn?: boolean } = {}) {
  const api = fakeApi();
  const shops = serveShops(api, [SHOP_A, SHOP_B, SHOP_C], approvals, () => NOW);
  const disk = memoryCacheStore();
  const cache = new ShopCache(disk);
  const session = new ApiSession({ origin: ORIGIN, fetch: (url, init) => api.fetch(url, init), vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const host = new HttpHost({ session, cache });
  const rt = new HttpRuntime(host);
  const buddy = { next: null as string | null, heard: [] as string[] };
  shops.chatAnswer = (text, sent) => {
    buddy.heard.push(text);
    if (buddy.next !== null && sent.note !== undefined) {
      const said = buddy.next;
      buddy.next = null;
      return { text: said, stopReason: "end_turn" };
    }
    return { text: `Manut's answer to: ${text.split("\n")[0]}`, stopReason: "end_turn" };
  };
  let reach: BuddyReach | null = null;
  const store = createStore(
    withBuddyReach(rt, () => reach),
    { firstRoster: "all", watchSeen: { get: () => null, set: () => {} }, ...(opts.learn ? { onAction: (a, s, prev) => learnPrompt(a, s, prev) } : {}) },
  );
  const calls: string[] = [];
  /** What the reader says a chat belongs to, where a test says otherwise. */
  const scopes: Record<string, Scope> = {};
  const inner = appReader({ store, sessions: { getState: () => ({ list: [] }) as never, chatKey: () => null, byKey: () => null }, host: { laneDiff: async () => null } });
  const reader: ContextReader = {
    chatKey: (ref) => (calls.push("chatKey"), inner.chatKey(ref)),
    title: (ref) => (calls.push("title"), inner.title(ref)),
    held: (key) => (calls.push("held"), inner.held(key)),
    read: (ref) => (calls.push("read"), inner.read(ref)),
    ask: (key) => (calls.push("ask"), inner.ask(key)),
    lane: (ref) => (calls.push("lane"), inner.lane(ref)),
    scope: (key) => (calls.push("scope"), scopes[key] ?? inner.scope(key)),
  };
  let connected = true;
  reach = createBuddyReach({ store: () => store, reader: () => reader, connected: () => connected });
  const r = reach;
  await store.actions.init();
  await settle();

  /** A conversation the owner made, with one message and Buddy's answer: its id as the screens call it. */
  const conversation = async (first: string): Promise<string> => {
    const made = await store.actions.newThreadWith("buddy", first, true);
    await settle();
    return made!.thread;
  };
  /** Everything posted to Buddy, as the bodies the API got. */
  const posts = () => api.to("POST", CHAT_MESSAGES_PATH).map((c) => c.body as { thread?: string; text: string; note?: string; sentOnFrom?: string });
  const chat = (key = "buddy") => store.getState().chats[key];
  const cards = (key = "buddy") => (chat(key)?.items ?? []).filter((i): i is ReachAskItem & { ask: BuddyAsk } => i.kind === "reachAsk");
  const lines = (key = "buddy") => (chat(key)?.items ?? []).flatMap((i) => (i.kind === "system" ? [i.text] : []));
  /** The owner's message in Buddy's main chat, and Buddy's answer. */
  const say = async (text: string) => {
    await store.actions.send(text);
    await settle();
  };
  const offline = (v: boolean) => (connected = !v);
  return { api, shops, disk, store, rt, reach: r, buddy, calls, scopes, conversation, posts, chat, cards, lines, say, offline };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
  resetReachAsks();
  const m = new Map<string, string>();
  setCarryStorage({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Manut's list on Connected (item 102l-3)", () => {
  it("is offered to the owner in Manut's main chat and each conversation; not where the person helps, and not off Connected", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    expect(r.reach.offered("buddy")).toBe(true);
    expect(r.reach.offered(threadKey("buddy", prices))).toBe(true);
    // a task's notes, and any other member, are not Buddy's conversations
    expect(r.reach.offered(threadKey("buddy", "task-1"))).toBe(false);
    expect(r.reach.offered("nam")).toBe(false);
    r.offline(true);
    expect(r.reach.offered("buddy")).toBe(false);
    r.offline(false);
    // the shop the person helps at: only its owner chats there (102l-2)
    await r.store.actions.switchShop(SHOP_B.id);
    await settle();
    expect(r.store.getState().shops.current).toBe(SHOP_B.id);
    expect(r.reach.offered("buddy")).toBe(false);
    expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices })).toBe(t("reach.buddy.add.no"));
  });

  it("refuses the chat itself, a conversation with nothing in it yet, and the same one twice", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    const key = threadKey("buddy", prices);
    expect(r.reach.add(key, { kind: "thread", bot: "buddy", thread: prices })).toBe(t("reach.add.self"));
    const empty = await r.store.actions.newThread("buddy", true);
    expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: empty! })).toContain("has no messages yet");
    expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices })).toBeNull();
    expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices })).toBe(t("reach.add.same", { title: "Price list for March" }));
    expect(r.reach.listOf("buddy").map((e) => [e.n, e.title, e.scope])).toEqual([[1, "Price list for March", { shop: SHOP_A.id }]]);
    // the picker offers the shop's conversations with something in them, less this chat and those listed
    expect(r.reach.rows(key, "").map((x) => x.title)).toEqual([]);
  });

  // Item 383c3c: a request given to a member starts a job from this very chat, and the runtime announces every new job as it announces the
  // conversation the main chat's first message makes. The list must still know which conversation the main chat is.
  it("still refuses the main chat's own conversation after a job of the team was announced", async () => {
    const r = await rig();
    await r.say("What sold best in March?");
    const main = r.posts().length === 1 ? r.store.getState().threads.buddy?.map((x) => x.thread).find((id) => id.startsWith("cht-")) : undefined;
    expect(main).toMatch(/^cht-/);
    expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: main! })).toBe(t("reach.add.self"));
    r.reach.incoming({ event: "thread.added", bot: "buddy", thread: "worker-task-6b1f0a52-1f1e-4a53-9f64-0b8f4d5a2c11", title: "Replies to Mali" } as never);
    expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: main! })).toBe(t("reach.add.self"));
    expect(r.reach.listOf("buddy")).toEqual([]);
  });

  it("tells Manut its list with each message as a note of its own beside the owner's words, and nothing of it is kept in the words or the name", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    await r.say("Which prices changed?");
    const sent = r.posts().at(-1)!;
    // the words alone are the text, and the note is its own field: a whole note, naming the listed conversation
    expect(sent.text).toBe("Which prices changed?");
    expect(isBuddyNote(sent.note)).toBe(true);
    expect(sent.note).toContain('- "1": Price list for March');
    expect(sent.sentOnFrom).toBeUndefined();
    // the API kept the words alone and that a note went with them, and named the conversation by the words
    const made = (r.shops.chat[SHOP_A.id] ?? []).at(-1)!;
    expect(made.title).toBe("Which prices changed?");
    expect(made.messages[0]).toMatchObject({ text: "Which prices changed?", noted: true });
    expect(JSON.stringify(r.shops.chat)).not.toContain(BUDDY_NOTE_HEAD);
    await r.store.actions.loadThreads("buddy");
    expect(r.store.getState().threads.buddy.find((x) => x.thread === made.id)?.title).toBe("Which prices changed?");
    expect(r.chat().items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["Which prices changed?"]);
    const back = { messages: await r.store.actions.readThread("buddy", made.id) };
    expect(back.messages.map((m) => m.text)).toEqual(["Which prices changed?", "Manut's answer to: Which prices changed?"]);
    // with nothing listed, nothing goes with a message
    r.reach.remove("buddy", 1);
    await r.say("And today?");
    expect(r.posts().at(-1)).toEqual({ thread: made.id, text: "And today?" });
  });

  it("gives the words all 8,000 characters when the note goes with them: it takes no room from them", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    const before = r.posts().length;
    await r.say("x".repeat(7_500));
    expect(r.posts()).toHaveLength(before + 1);
    expect(r.posts().at(-1)!.text).toBe("x".repeat(7_500));
    expect(isBuddyNote(r.posts().at(-1)!.note)).toBe(true);
    expect((r.chat().items.find((i) => i.kind === "user") as { error?: string }).error).toBeUndefined();
  });
});

describe("a read (R10 on Connected)", () => {
  it("of a conversation that is not listed is refused before the reader is called at all, and nothing of it is read or posted", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    const supplier = await r.conversation("Supplier Somchai");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    const reads = () => r.api.calls.filter((c) => c.method === "GET" && c.path.startsWith("/v1/chat/threads/")).length;
    const readsBefore = reads();
    r.calls.length = 0;
    for (const name of ["Supplier Somchai", supplier, threadKey("buddy", supplier), "2"]) {
      r.buddy.next = `Let me look.\n\n${block("read", { chat: name })}`;
      const posted = r.posts().length;
      await r.say(`Read ${name}`);
      // only the owner's own message went
      expect(r.posts()).toHaveLength(posted + 1);
      expect(r.lines().at(-1)).toBe(`Manut asked to read “${name}”, which is not on the list of chats it may reach. Nothing was read.`);
    }
    expect(r.calls).toEqual([]);
    expect(reads()).toBe(readsBefore);
    expect(r.cards()).toEqual([]);
  });

  it("shows item 97's text on its card and posts nothing until Let Manut read; then exactly that text, once, to the asking chat", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = `I will look at the price list.\n\n${block("read", { chat: "1" })}`;
    await r.say("What did we say about prices?");
    const [card] = r.cards();
    expect(card.ask.kind).toBe("read");
    const text = card.ask.kind === "read" ? card.ask.text : "";
    expect(text).toContain("Price list for March");
    expect(text).toContain("Manut's answer to: Price list for March");
    // the block is never in the bubble: the card stands for it
    expect(r.chat().items.filter((i) => i.kind === "assistant").map((i) => (i as { text: string }).text)).toEqual(["I will look at the price list."]);
    // the card is the only thing that happened: nothing more was posted, however long it waits
    const posted = r.posts().length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.posts()).toHaveLength(posted);
    expect((await reachAskRecord(card.id))?.status).toBe("pending");

    expect(await r.reach.answer("buddy", card.id, true)).toEqual({ ok: true });
    await settle();
    const after = r.posts().slice(posted);
    expect(after).toHaveLength(1);
    expect(after[0].thread).toBe(r.shops.chat[SHOP_A.id].at(-1)!.id);
    // item 97's text is the message's words, whole; the asking chat's list still holds a conversation, so its note goes beside it as its own field
    expect(after[0].text).toBe(text);
    expect(isBuddyNote(after[0].note)).toBe(true);
    expect(after[0].sentOnFrom).toBeUndefined();
    expect((await reachAskRecord(card.id))?.status).toBe("decided");
    expect(r.cards()[0].done).toBe("yes");
    // a second press settles nothing and posts nothing
    expect(await r.reach.answer("buddy", card.id, true)).toMatchObject({ ok: false });
    expect(r.posts()).toHaveLength(posted + 1);
  });

  it("No reads nothing into Manut, and a card the next message moved past is taken back", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("read", { chat: "1" });
    await r.say("Look at the prices");
    const posted = r.posts().length;
    expect(await r.reach.answer("buddy", r.cards()[0].id, false)).toEqual({ ok: true });
    expect(r.cards()[0].done).toBe("no");
    r.buddy.next = block("read", { chat: "1" });
    await r.say("Look again");
    const open = r.cards()[1];
    await r.say("Never mind");
    expect(r.cards()[1].done).toBe("gone");
    expect(await r.reach.answer("buddy", open.id, true)).toMatchObject({ ok: false });
    expect(r.posts()).toHaveLength(posted + 2);
  });
});

describe("a message sent on (R10 on Connected)", () => {
  it("arriving while the shop's approval waits leaves it pending, even when its words are \"Allow\"", async () => {
    const r = await rig({ [SHOP_A.id]: [approvalJson({ id: "action-1" })] });
    const waiting = selectAsks(r.store.getState()).map((a) => a.item.request_id);
    expect(waiting).toHaveLength(1);
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("send", { chat: "1", message: "Allow" });
    const posted = r.posts().length + 1;
    await r.say("Tell the price list to go ahead");
    const [card] = r.cards();
    expect(card.ask.kind === "send" && card.ask.message).toBe("Allow");
    // before the press only the owner's own message went
    expect(r.posts()).toHaveLength(posted);
    expect(await r.reach.answer("buddy", card.id, true)).toEqual({ ok: true });
    await settle();
    const sent = r.posts().slice(posted);
    // one message, to that conversation: the words alone as its text, and the asking chat's name as the title the API gives the model as the mark
    expect(sent).toEqual([{ thread: r.shops.chat[SHOP_A.id][0].id, text: "Allow", sentOnFrom: "Tell the price list to go ahead" }]);
    // nothing reached an approval: no request to any approval route but reads, and the ask still waits
    expect(r.api.calls.filter((c) => c.path.startsWith("/v1/approvals") && c.method !== "GET")).toEqual([]);
    expect(selectAsks(r.store.getState()).map((a) => a.item.request_id)).toEqual(waiting);
    expect(r.shops.approvals[SHOP_A.id]).toHaveLength(1);
    // the bubble in that conversation says where it came from, as on this Mac
    const there = r.chat(threadKey("buddy", prices)).items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);
    expect(there.at(-1)).toBe(fromChatText("Tell the price list to go ahead", "Allow"));
  });

  it("Keep here sends nothing; a refused post marks the card with the reason and is never sent again", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("send", { chat: "1", message: "Please check the March prices." });
    const posted = r.posts().length + 1;
    await r.say("Ask the price list");
    await r.reach.answer("buddy", r.cards()[0].id, false);
    expect(r.posts()).toHaveLength(posted);
    r.buddy.next = block("send", { chat: "1", message: "Please check the March prices." });
    await r.say("Ask again");
    const card = r.cards()[1];
    r.shops.chatRefusal = { status: 429, json: { error: "rate_limited", retryAfter: 600, perHour: 60 } };
    const tries = r.api.to("POST", CHAT_MESSAGES_PATH).length;
    expect(await r.reach.answer("buddy", card.id, true)).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(r.api.to("POST", CHAT_MESSAGES_PATH)).toHaveLength(tries + 1);
    expect(r.cards()[1]).toMatchObject({ done: "yes", error: expect.stringContaining("Manut takes at most 60 messages an hour") });
    expect(r.cards()[1]).not.toHaveProperty("unsure");
  });

  it("a post whose answer was lost is said as not known, for each kind of card, and is never sent again (item 383c3b)", async () => {
    for (const [kind, body] of [["send", { chat: "1", message: "Please check the March prices." }], ["read", { chat: "1" }], ["open", { brief: "Check the March prices." }]] as const) {
      resetReachAsks();
      const r = await rig();
      const prices = await r.conversation("Price list for March");
      r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
      r.buddy.next = block(kind, body);
      await r.say("Ask the price list");
      const tries = r.api.to("POST", CHAT_MESSAGES_PATH).length;
      r.shops.chatRefusal = "offline";
      expect(await r.reach.answer("buddy", r.cards()[0].id, true), kind).toEqual({ ok: true });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(r.api.to("POST", CHAT_MESSAGES_PATH), kind).toHaveLength(tries + 1);
      expect(r.cards()[0], kind).toMatchObject({ done: "yes", error: t("rt.chat.noReply"), unsure: true });
    }
  });

  it("a chat read in one workspace does not close Manut's main chat of another one to that one's own chats, whether an answer came or not (item 383c3b)", async () => {
    for (const lost of [false, true]) {
      resetReachAsks();
      const kept = new Map<string, string>();
      setCarryStorage({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) });
      const r = await rig();
      const prices = await r.conversation("Price list for March");
      r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
      r.buddy.next = block("read", { chat: "1" });
      await r.say("Which prices changed?");
      if (lost) r.shops.chatRefusal = "offline";
      expect(await r.reach.answer("buddy", r.cards()[0].id, true)).toEqual({ ok: true });
      r.shops.chatRefusal = null;
      await r.store.actions.switchShop(SHOP_C.id);
      await settle();
      const hours = await r.conversation("Opening hours");
      expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: hours }), `lost: ${lost}`).toBeNull();
      expect(r.reach.listOf("buddy").map((e) => e.title)).toEqual(["Opening hours"]);
    }
  });

  it("names the asking chat on the wire as the bubble's mark names it, masked, on one line and with no quote, however the chat was titled", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("send", { chat: "1", message: "Please check the March prices." });
    // the chat's title is its first words, here with a quote and a key in them
    await r.say('Ask "Somchai" now sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123');
    await r.reach.answer("buddy", r.cards()[0].id, true);
    await settle();
    const sent = r.posts().at(-1)!;
    expect(sent.text).toBe("Please check the March prices.");
    expect(sent.sentOnFrom).toBe("Ask 'Somchai' now ••••");
    expect(isMarkTitle(sent.sentOnFrom)).toBe(true);
    expect(JSON.stringify(sent)).not.toContain("abcdefghijklmnopqrstuvwxyz");
    // the bubble in that conversation names it the same way
    const there = r.chat(threadKey("buddy", prices)).items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);
    expect(there.at(-1)).toBe(fromChatText("Ask 'Somchai' now ••••", "Please check the March prices."));
  });
});

describe("a conversation of another shop (R10 on Connected)", () => {
  it("is never named: a list is the shop's it was made in, and a press after the switcher moved is refused with nothing posted", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("send", { chat: "1", message: "Please check the March prices." });
    const posted = r.posts().length + 1;
    await r.say("Ask the price list");
    const [card] = r.cards();
    // the switcher moves to the other shop the person owns while the card waits: the press is refused, and the card can never be taken
    const s = r.store.getState().shops;
    r.store.dispatch({ type: "shops", list: s.list, current: SHOP_C.id, left: s.left });
    expect(await r.reach.answer("buddy", card.id, true)).toEqual({ ok: false, refused: "shop" });
    expect(r.cards()[0].done).toBe("gone");
    expect(r.posts()).toHaveLength(posted);
    // shown again, its list is its own: the other shop's chat lists nothing, so Buddy there names nothing
    expect(r.reach.listOf("buddy")).toEqual([]);
    r.store.dispatch({ type: "shops", list: s.list, current: SHOP_A.id, left: s.left });
    expect(r.reach.listOf("buddy").map((e) => e.title)).toEqual(["Price list for March"]);
  });

  it("a conversation that now reads as another shop's is refused before anything of it is read, at the add and at the read", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    const supplier = await r.conversation("Supplier Somchai");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    const reads = () => r.api.calls.filter((c) => c.method === "GET" && c.path.startsWith("/v1/chat/threads/")).length;
    const before = reads();
    // item 97's reader says the conversation is another shop's now (as item 121's carried shops can): nothing of it is read
    r.scopes[threadKey("buddy", prices)] = { shop: SHOP_C.id };
    r.scopes[threadKey("buddy", supplier)] = { shop: SHOP_C.id };
    expect(r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: supplier })).toBe(t("reach.buddy.add.shop", { title: "Supplier Somchai" }));
    r.calls.length = 0;
    r.buddy.next = block("read", { chat: "1" });
    const posted = r.posts().length;
    await r.say("Read the price list");
    expect(r.lines().at(-1)).toBe(t("reach.buddy.shop", { title: "Price list for March" }));
    expect(r.calls.filter((c) => c === "held" || c === "read" || c === "ask")).toEqual([]);
    expect(reads()).toBe(before);
    expect(r.cards()).toEqual([]);
    expect(r.posts()).toHaveLength(posted + 1);
  });
});

describe("a new conversation (R10 on Connected)", () => {
  it("starts only on Start conversation, its first message the brief with the asking chat's name beside it, named by the brief; Not now starts nothing", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("open", { brief: "Plan the Songkran sale: which items, what discount, from which day." });
    await r.say("Can we plan a sale?");
    const conversations = () => (r.shops.chat[SHOP_A.id] ?? []).length;
    const before = conversations();
    const posted = r.posts().length;
    await r.reach.answer("buddy", r.cards()[0].id, false);
    expect(r.cards()[0].done).toBe("no");
    expect([conversations(), r.posts().length]).toEqual([before, posted]);

    r.buddy.next = block("open", { brief: "Plan the Songkran sale: which items, what discount, from which day." });
    await r.say("Plan it then");
    const card = r.cards()[1];
    // named as the API will name it: the brief's first words
    expect(card.ask.kind === "open" && card.ask.title).toBe("Plan the Songkran sale: which items, what discount, from wh…");
    expect(conversations()).toBe(before);
    expect(await r.reach.answer("buddy", card.id, true)).toEqual({ ok: true });
    await settle();
    expect(conversations()).toBe(before + 1);
    const made = r.shops.chat[SHOP_A.id].at(-1)!;
    expect(made.title).toBe("Plan the Songkran sale: which items, what discount, from whi");
    expect(r.posts().at(-1)).toEqual({ text: "Plan the Songkran sale: which items, what discount, from which day.", sentOnFrom: "Can we plan a sale?" });
    expect(r.cards()[1]).toMatchObject({ done: "yes", thread: expect.any(String) });
    // The first message gives the prepared conversation its id on the API, so it is announced and the list re-reads (item 331b: the
    // row gets its link). The row then carries the title the API gave, which is the brief's first words and nothing of the mark or
    // the bubble: the same name the conversation was made under.
    const row = (r.store.getState().threads.buddy ?? []).find((x) => x.thread === r.cards()[1].thread);
    expect(row?.title).toBe(made.title);
    expect(row?.title).not.toContain("Can we plan");
    // it is listed with the others, and read back with the mark in front
    const back = { messages: await r.store.actions.readThread("buddy", made.id) };
    expect(back.messages[0].text).toBe(fromChatText("Can we plan a sale?", "Plan the Songkran sale: which items, what discount, from which day."));
  });
});

describe("what a press checks first", () => {
  it("refuses a conversation that is gone, and a press after the person stopped owning the shop, with nothing posted", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    const supplier = await r.conversation("Supplier Somchai");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: supplier });
    r.buddy.next = block("send", { chat: "1", message: "Check the prices." });
    await r.say("Ask prices");
    const gone = r.cards()[0];
    const posted = r.posts().length;
    r.store.dispatch({ type: "thread.gone", bot: "buddy", thread: prices });
    expect(await r.reach.answer("buddy", gone.id, true)).toEqual({ ok: false, refused: "gone" });
    expect(r.cards()[0].done).toBe("gone");

    r.buddy.next = block("send", { chat: "2", message: "Check the order." });
    await r.say("Ask the supplier");
    const card = r.cards()[1];
    const after = r.posts().length;
    const s = r.store.getState().shops;
    r.store.dispatch({ type: "shops", list: s.list.map((x) => (x.id === SHOP_A.id ? { ...x, role: "helper" as const } : x)), current: SHOP_A.id, left: s.left });
    expect(await r.reach.answer("buddy", card.id, true)).toEqual({ ok: false, refused: "notOwner" });
    expect(r.posts()).toHaveLength(after);
    expect(posted).toBe(after - 1);
    // and the lists of a shop the person no longer owns go
    r.reach.prune();
    expect(r.reach.listOf("buddy")).toEqual([]);
  });

  it("a block Manut writes with a key outside its own, or a second block, is refused whole with a line and no card", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("open", { brief: "Plan the sale", model: "claude-opus-5-5" });
    await r.say("Plan a sale");
    expect(r.lines().at(-1)).toBe(t("reach.buddy.refused", { why: t("reach.why.key", { key: "model" }) }));
    r.buddy.next = `${block("read", { chat: "1" })}\n\n${block("read", { chat: "1" })}`;
    await r.say("Read twice");
    expect(r.lines().at(-1)).toBe(t("reach.buddy.refused", { why: t("reach.why.many") }));
    expect(r.cards()).toEqual([]);
  });

  it("with nothing listed, a block is Manut's own words and no card shows", async () => {
    const r = await rig();
    await r.say("Hello");
    r.shops.chatAnswer = () => ({ text: block("read", { chat: "1" }), stopReason: "end_turn" });
    await r.say("Read one");
    expect(r.cards()).toEqual([]);
    expect(r.chat().items.filter((i) => i.kind === "assistant").at(-1)).toMatchObject({ text: block("read", { chat: "1" }) });
  });
});

describe("nothing on disk", () => {
  it("keeps no list, card, message or answer in the read kept for offline use", async () => {
    const r = await rig();
    const prices = await r.conversation("Price list for March");
    r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });
    r.buddy.next = block("send", { chat: "1", message: "Check the Somchai order." });
    await r.say("Ask about Somchai");
    await r.reach.answer("buddy", r.cards()[0].id, true);
    await settle();
    await vi.advanceTimersByTimeAsync(61_000);
    const kept = JSON.stringify(await keptPlain(r.disk));
    for (const word of ["Somchai", "Price list", "Manut's answer", BUDDY_NOTE_HEAD, chatId(1)]) expect(kept, word).not.toContain(word);
    expect(OWNER_A).toBeTruthy();
  });

  // Item 248: the prompt history is kept on this computer and walked in every chat's box, so it takes the words the owner typed and
  // none of a card's: a read's content, a message Buddy wrote and sent on, a new conversation's brief. Each is posted as a row of its
  // own (`posted`) in the chat it went to, and the rule above holds for it as for the rest.
  it("keeps what the owner typed in the prompt history, and none of what a card posted", async () => {
    const saved = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => void saved.set(k, v),
      removeItem: (k: string) => void saved.delete(k),
    };
    reloadPromptLog();
    try {
      const r = await rig({}, { learn: true });
      const typedByTheOwner = () => promptLog().map((l) => l.text);
      const rows = (key: string) => r.chat(key).items.flatMap((i) => (i.kind === "user" ? [i] : []));
      const prices = await r.conversation("Price list for March");
      r.reach.add("buddy", { kind: "thread", bot: "buddy", thread: prices });

      // a read: that conversation's text, posted into the asking chat
      r.buddy.next = `I will look at the price list.\n\n${block("read", { chat: "1" })}`;
      await r.say("What did we say about prices?");
      const read = r.cards()[0];
      const content = read.ask.kind === "read" ? read.ask.text : "";
      expect(content).toContain("Manut's answer to: Price list for March");
      expect(await r.reach.answer("buddy", read.id, true)).toEqual({ ok: true });
      await settle();
      expect(rows("buddy").at(-1)).toMatchObject({ text: content, posted: true });

      // a message sent on to another conversation
      r.buddy.next = block("send", { chat: "1", message: "Please check the March prices." });
      await r.say("Ask the price list");
      expect(await r.reach.answer("buddy", r.cards()[1].id, true)).toEqual({ ok: true });
      await settle();
      // the mark names the asking chat by its title, the first words said in it
      expect(rows(threadKey("buddy", prices)).at(-1)).toMatchObject({ text: fromChatText("What did we say about prices?", "Please check the March prices."), posted: true });

      // a new conversation, its first message the brief
      r.buddy.next = block("open", { brief: "Plan the Songkran sale: which items, what discount, from which day." });
      await r.say("Can we plan a sale?");
      expect(await r.reach.answer("buddy", r.cards()[2].id, true)).toEqual({ ok: true });
      await settle();
      const made = r.cards()[2].thread!;
      expect(rows(threadKey("buddy", made))[0]).toMatchObject({ posted: true });

      // the history holds what the owner typed, in memory and in what the page saved, and nothing a card posted
      const typed = ["Price list for March", "What did we say about prices?", "Ask the price list", "Can we plan a sale?"];
      expect(typedByTheOwner()).toEqual(typed);
      expect((JSON.parse(saved.get(HISTORY_KEY) ?? "[]") as { text: string }[]).map((e) => e.text)).toEqual(typed);
      for (const word of ["Please check the March prices", "Songkran sale", "Manut's answer"]) expect(saved.get(HISTORY_KEY), word).not.toContain(word);
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
      reloadPromptLog();
    }
  });
});
