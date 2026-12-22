// Steer queue (a bot's main chat). With Settings' "While an answer is running" on Add it now (item 95), a message typed
// while a turn runs is steered into it at once (chat.steer, no interrupt). Where Hermes refuses the steer it is held in
// manut and goes out with chat.send when the turn ends, in order, exactly once; its ↵ buttons send it now (one
// interrupt), steer it again, edit or delete it. Holds across a reconnect, a bot switch and Stop. Most stores here run
// on Add it now (`followUp: () => "steer"`), which is also what a team member's chat does while the person has picked
// nothing; the last block runs on a pick of Wait for it, where Enter holds the message and Cmd+Enter (`how: "steer"`)
// steers that one in.
import { describe, expect, it } from "vitest";
import { answerSlot, createStore, heldDrafts, initialState, reduce, reduceQueue, type AppState, type BridgeLike, type Chat, type OutFile, type ReplyChip } from "./store";
import type { BridgeEvent } from "../lib/protocol";
import type { BridgeStatus } from "../lib/bridge";
import { raiseDraftGen } from "../app/draftScope";
import { editBack } from "./queue";
import { applyOpened, emptyChat, withItems } from "./helpers";
import type { ChatOpenResult } from "../lib/protocol";

const T0 = 1_800_000_000_000;

function touch(s: AppState, c: Chat): AppState {
  return { ...s, chats: { ...s.chats, kami: c } };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function fake() {
  let anyH: ((ev: BridgeEvent) => void) | null = null;
  let statusH: ((s: BridgeStatus) => void) | null = null;
  const calls: { op: string; params: Record<string, unknown> }[] = [];
  let running = false;
  let steer: "queued" | "rejected" | "uncertain" | "throw" | "disconnected" | "bot_offline" | "timeout" | "internal" = "queued";
  let botsFail = false;
  const bridge: BridgeLike = {
    connect: async () => statusH?.("open"),
    onAny: (h) => ((anyH = h), () => {}),
    onStatus: (h) => ((statusH = h), () => {}),
    request: (async (op: string, params: Record<string, unknown>) => {
      calls.push({ op, params });
      switch (op) {
        case "hello":
          return { bridge: "mock", version: "0", hermes: { home: "/h" } };
        case "bots.list":
          if (botsFail) throw { code: "disconnected", message: "bridge connection lost" };
          return { bots: ["kami", "friren"].map((name) => ({ name, display_name: name, is_default: false, model: "m", provider: "p", description: "", status: "online", running: false })) };
        case "chat.open":
          return { session_id: `s-${params.bot}`, messages: [], running, model: "m", provider: "p", reasoning: "high" };
        case "elsewhere.list":
          return { sessions: [] };
        case "routines.list":
          return { routines: [] };
        case "models.options":
          return { providers: [], current: { model: "m", provider: "p", reasoning: "high" }, reasoning_levels: [] };
        case "chat.send":
          return { input_id: "i" };
        case "chat.steer":
          if (steer === "throw") throw { code: "gateway_error", message: "agent does not support steer" };
          if (steer !== "queued" && steer !== "rejected" && steer !== "uncertain") throw { code: steer, message: "no answer" };
          return { status: steer };
        default:
          return {};
      }
    }) as BridgeLike["request"],
  };
  return {
    bridge,
    calls,
    emit: (ev: BridgeEvent) => anyH!(ev),
    status: (s: BridgeStatus) => statusH!(s),
    setRunning: (r: boolean) => (running = r),
    setSteer: (s: typeof steer) => (steer = s),
    setBotsFail: (v: boolean) => (botsFail = v),
    sends: (bot = "kami") => calls.filter((c) => c.op === "chat.send" && c.params.bot === bot).map((c) => c.params.text),
    count: (op: string) => calls.filter((c) => c.op === op).length,
  };
}

/** A store on kami with a turn running, whose steers Hermes refuses: what is typed waits (the fallback). */
async function busy() {
  const f = fake();
  f.setSteer("rejected");
  // a clock that moves: a chat.open asked after a turn ended is newer than that end (applyOpened's `since`)
  let clock = T0;
  const store = createStore(f.bridge, { now: () => (clock += 10), followUp: () => "steer" });
  await store.actions.init();
  f.emit({ event: "turn.start", bot: "kami" });
  return { f, store, a: store.actions, chat: () => store.getState().chats.kami };
}
const heldIds = (c: Chat) => c.items.filter((i) => i.kind === "user" && i.held).map((i) => i.id);
const userTexts = (c: Chat) => c.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));
const turn = async (f: ReturnType<typeof fake>, outcome: "done" | "interrupted" = "done") => {
  f.emit({ event: "turn.end", bot: "kami", outcome });
  await tick();
  await tick();
};
const start = async (f: ReturnType<typeof fake>) => {
  f.emit({ event: "turn.start", bot: "kami" });
  await tick();
};
/** Resolves once `cond` holds in `store`: the store's own change is the signal, never a sleep. */
const until = (store: { subscribe(fn: () => void): () => void }, cond: () => boolean) =>
  new Promise<void>((done) => {
    if (cond()) return done();
    const off = store.subscribe(() => {
      if (!cond()) return;
      off();
      done();
    });
  });

describe("typed during a turn: steered in at once (messenger style)", () => {
  /** A store on kami with a turn running that takes steers (Hermes' default). */
  const steering = async () => {
    const b = await busy();
    b.f.setSteer("queued");
    return b;
  };
  it("one chat.steer right away, no interrupt, never sent again; the row reads as a plain sent message", async () => {
    const { f, a, chat } = await steering();
    await a.send("keep the old timeout too");
    expect(f.calls.filter((c) => c.op === "chat.steer").map((c) => c.params)).toEqual([{ bot: "kami", text: "keep the old timeout too" }]);
    const row = chat().items.find((i) => i.kind === "user" && i.text === "keep the old timeout too")!;
    expect(row).toMatchObject({ steered: true, readAt: expect.any(Number) });
    expect(row).not.toHaveProperty("held");
    expect(row).not.toHaveProperty("autoSteer");
    expect(chat().queue).toEqual([]);
    await turn(f);
    expect(f.sends()).toEqual([]);
    expect(f.count("chat.interrupt")).toBe(0);
  });
  it("while it is steering it never shows as waiting, and the answer is not kept above it", async () => {
    const f = fake();
    let release: (v: unknown) => void = () => {};
    const plain = f.bridge.request;
    f.bridge.request = (async (op: string, p: Record<string, unknown>) =>
      op === "chat.steer" ? (f.calls.push({ op, params: p }), new Promise<unknown>((r) => (release = r))) : (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p)) as BridgeLike["request"];
    const store = createStore(f.bridge, { now: () => T0, followUp: () => "steer" });
    await store.actions.init();
    f.emit({ event: "turn.start", bot: "kami" });
    void store.actions.send("and the docs");
    await tick();
    const c = store.getState().chats.kami;
    const row = c.items.find((i) => i.kind === "user" && i.text === "and the docs")!;
    expect(row).toMatchObject({ held: true, autoSteer: true });
    expect(c.turn?.before).toBeUndefined();
    // the live line (dots, activity) sits under it
    expect(c.items[c.items.length - 1]).toMatchObject({ kind: "activity" });
    release({ status: "queued" });
    await tick();
    expect(store.getState().chats.kami.items.find((i) => i.kind === "user" && i.text === "and the docs")).toMatchObject({ steered: true });
  });
  it("a second message typed while the first is steering is steered next, in order", async () => {
    const f = fake();
    const plain = f.bridge.request;
    const pending: ((v: unknown) => void)[] = [];
    f.bridge.request = (async (op: string, p: Record<string, unknown>) =>
      op === "chat.steer" ? (f.calls.push({ op, params: p }), new Promise<unknown>((r) => pending.push(r))) : (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p)) as BridgeLike["request"];
    const store = createStore(f.bridge, { now: () => T0, followUp: () => "steer" });
    await store.actions.init();
    f.emit({ event: "turn.start", bot: "kami" });
    void store.actions.send("one");
    void store.actions.send("two");
    await tick();
    expect(f.calls.filter((c) => c.op === "chat.steer").map((c) => c.params.text)).toEqual(["one"]);
    pending.shift()!({ status: "queued" });
    await tick();
    expect(f.calls.filter((c) => c.op === "chat.steer").map((c) => c.params.text)).toEqual(["one", "two"]);
    pending.shift()!({ status: "queued" });
    await tick();
    expect(store.getState().chats.kami.items.filter((i) => i.kind === "user" && i.steered).map((i) => i.kind === "user" && i.text)).toEqual(["one", "two"]);
    expect(f.sends()).toEqual([]);
  });
  it("refused: it and the one behind it wait (↵ ↓ ×) and go out after the turn, in order; nothing is lost", async () => {
    const { f, a, chat } = await busy();
    await a.send("refused");
    await a.send("behind");
    expect(heldIds(chat())).toHaveLength(2);
    expect(chat().items.some((i) => i.kind === "user" && i.autoSteer)).toBe(false);
    expect(chat().turn?.before).toBe(heldIds(chat())[0]);
    await turn(f);
    expect(f.sends()).toEqual(["refused"]);
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual(["refused", "behind"]);
  });
  it("while the bridge comes back (no turn to steer) it waits, and goes out once after the chat is read again", async () => {
    const { f, a, chat } = await steering();
    f.status("closed");
    await tick();
    await a.send("typed while away");
    expect(heldIds(chat())).toHaveLength(1);
    expect(f.count("chat.steer")).toBe(0);
    f.status("open");
    for (let i = 0; i < 6; i++) await tick();
    expect(f.sends()).toEqual(["typed while away"]);
  });
});

describe("steer queue: FIFO", () => {
  it("holds messages typed during a turn and sends them one per turn end, in order", async () => {
    const { f, a, chat } = await busy();
    await a.send("first");
    await a.send("second");
    expect(f.sends()).toEqual([]);
    expect(chat().queue).toEqual(heldIds(chat()));
    expect(heldIds(chat())).toHaveLength(2);
    await turn(f);
    expect(f.sends()).toEqual(["first"]);
    // the second waits for the first's turn to start and end, not just for the turn.end
    await tick();
    expect(f.sends()).toEqual(["first"]);
    await start(f);
    expect(f.sends()).toEqual(["first"]);
    await turn(f);
    expect(f.sends()).toEqual(["first", "second"]);
    expect(chat().queue).toEqual([]);
    expect(heldIds(chat())).toEqual([]);
  });

  it("a message typed while the queue is not empty joins its end, even with no turn running", async () => {
    const { f, a } = await busy();
    await a.send("one");
    await turn(f); // "one" goes out; its turn has not started yet
    await a.send("two");
    expect(f.sends()).toEqual(["one"]);
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual(["one", "two"]);
  });

  it("with no turn running a message goes out at once", async () => {
    const f = fake();
    const store = createStore(f.bridge, { now: () => T0, followUp: () => "steer" });
    await store.actions.init();
    await store.actions.send("hi");
    expect(f.sends()).toEqual(["hi"]);
    expect(store.getState().chats.kami.queue ?? []).toEqual([]);
  });
});

describe("steer queue: the ↵ menu", () => {
  it("Send now: exactly one interrupt, and this one goes out first when the turn ends", async () => {
    const { f, a, chat } = await busy();
    await a.send("a");
    await a.send("b");
    const [, b] = heldIds(chat());
    await Promise.all([a.queueSendNow(b), a.queueSendNow(b)]);
    expect(f.count("chat.interrupt")).toBe(1);
    expect(f.sends()).toEqual([]);
    await turn(f, "interrupted");
    expect(f.sends()).toEqual(["b"]);
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual(["b", "a"]);
  });

  it("Steer: one chat.steer; taken, the row leaves the queue as Steered and is never sent", async () => {
    const { f, a, chat } = await busy();
    await a.send("also check the logs"); // refused at once: it waits
    const [id] = heldIds(chat());
    f.setSteer("queued");
    await a.queueSteer(id);
    expect(f.calls.filter((c) => c.op === "chat.steer").map((c) => c.params)).toEqual([
      { bot: "kami", text: "also check the logs" },
      { bot: "kami", text: "also check the logs" },
    ]);
    const row = chat().items.find((i) => i.id === id)!;
    expect(row).toMatchObject({ kind: "user", steered: true });
    expect("held" in row && row.held).toBeFalsy();
    expect(chat().queue).toEqual([]);
    await turn(f);
    expect(f.sends()).toEqual([]);
  });

  it("Steer rejected (or failed): sent normally, first, after the turn", async () => {
    for (const mode of ["rejected", "throw"] as const) {
      const { f, a, chat } = await busy();
      f.setSteer(mode);
      await a.send("x"); // refused at once: it waits, and "y" waits behind it without a steer of its own
      await a.send("y");
      expect(f.count("chat.steer")).toBe(1);
      const [, y] = heldIds(chat());
      await a.queueSteer(y);
      expect(f.count("chat.steer")).toBe(2);
      expect(f.sends()).toEqual([]);
      expect(chat().items.find((i) => i.id === y)).toMatchObject({ held: true });
      expect(chat().queue![0]).toBe(y);
      await turn(f);
      expect(f.sends()).toEqual(["y"]);
    }
  });

  it("Steer after the turn already ended: no chat.steer, it goes out as a normal message", async () => {
    const { f, a, chat } = await busy();
    await a.send("late");
    await a.send("later");
    await turn(f); // "late" goes out; "later" waits for its turn
    const [later] = heldIds(chat());
    expect(f.count("chat.steer")).toBe(1); // "late", refused when it was typed
    await a.queueSteer(later);
    expect(f.count("chat.steer")).toBe(1);
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual(["late", "later"]);
  });

  it("Send now or Steer when the active turn has already ended with nothing pending preserves text in the box without silent send (#1122)", async () => {
    for (const action of ["now", "steer"] as const) {
      const { f, a, store, chat } = await busy();
      await a.send("check invoice 42");
      const [id] = heldIds(chat());
      // Pause bridge draining while turn ends so turn=null and pendingTurn=null right as the user clicks Send now / Steer
      store.dispatch({ type: "conn", status: "closed" });
      store.dispatch({ type: "event", ev: { event: "turn.end", bot: "kami", outcome: "done" }, now: Date.now() });
      expect(chat().turn).toBeNull();
      expect(chat().pendingTurn ?? null).toBeNull();
      expect(chat().queue).toEqual([id]);

      if (action === "now") await a.queueSendNow(id);
      else await a.queueSteer(id);

      // Reopen bridge: nothing was silently auto-sent; the text is safely restored in the composer draft
      store.dispatch({ type: "conn", status: "open" });
      expect(f.sends(), action).toEqual([]);
      expect(chat().queue ?? [], action).toEqual([]);
      expect(store.getState().ui.draft, action).toMatchObject({ bot: "kami", text: "check invoice 42" });
    }
  });

  it("Edit: the text goes back to the composer and is never sent", async () => {
    const { f, a, store, chat } = await busy();
    await a.send("typo here");
    const [id] = heldIds(chat());
    a.queueEdit(id);
    expect(store.getState().ui.draft).toMatchObject({ bot: "kami", text: "typo here" });
    expect(userTexts(chat())).not.toContain("typo here");
    await turn(f);
    expect(f.sends()).toEqual([]);
  });

  it("Delete: gone, never sent; the rest keep their order", async () => {
    const { f, a, chat } = await busy();
    await a.send("1");
    await a.send("2");
    await a.send("3");
    a.queueDelete(heldIds(chat())[1]);
    expect(userTexts(chat())).not.toContain("2");
    await turn(f);
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual(["1", "3"]);
  });
});

describe("steer queue: order and exactly-once", () => {
  it("Stop keeps the waiting messages; they go out after the stopped turn", async () => {
    const { f, a, chat } = await busy();
    await a.send("wait for me");
    await a.interrupt();
    expect(f.count("chat.interrupt")).toBe(1);
    expect(heldIds(chat())).toHaveLength(1);
    await turn(f, "interrupted");
    expect(f.sends()).toEqual(["wait for me"]);
  });

  it("reconnect: nothing goes out while the bridge is away; after the chat is read again, once", async () => {
    const { f, a, chat } = await busy();
    await a.send("survive");
    f.status("closed"); // the lost turn ends as interrupted, but manut does not know what Hermes runs
    await tick();
    expect(chat().turn).toBeNull();
    expect(f.sends()).toEqual([]);
    f.setRunning(true);
    f.status("open"); // resync: chat.open says a turn still runs
    for (let i = 0; i < 5; i++) await tick();
    expect(f.sends()).toEqual([]);
    expect(chat().turn).not.toBeNull();
    await turn(f);
    expect(f.sends()).toEqual(["survive"]);
    f.status("closed");
    f.setRunning(false);
    f.status("open");
    for (let i = 0; i < 5; i++) await tick();
    expect(f.sends()).toEqual(["survive"]);
  });

  it("a bot switch: kami's held message still goes to kami when its turn ends", async () => {
    const { f, a } = await busy();
    await a.send("for kami");
    await a.selectBot("friren");
    await turn(f);
    expect(f.calls.filter((c) => c.op === "chat.send").map((c) => c.params)).toEqual([{ bot: "kami", text: "for kami", queued: true }]);
  });

  it("a send that fails is marked, and the next one still goes out", async () => {
    const { f, a, chat } = await busy();
    const plain = f.bridge.request;
    let fails = 1;
    f.bridge.request = (async (op: string, p: Record<string, unknown>) => {
      if (op === "chat.send" && fails-- > 0) {
        f.calls.push({ op, params: p });
        throw { code: "bot_offline", message: "gone" };
      }
      return (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p);
    }) as BridgeLike["request"];
    await a.send("a");
    await a.send("b");
    await turn(f);
    expect(chat().items.find((i) => i.kind === "user" && i.text === "a")).toMatchObject({ error: "gone" });
    expect(f.sends()).toEqual(["a", "b"]);
  });
});

describe("reduceQueue (pure)", () => {
  const base = (): AppState => {
    let s = reduce(initialState(), { type: "local.user", bot: "kami", id: "a", text: "a", now: T0, held: true });
    s = reduce(s, { type: "local.user", bot: "kami", id: "b", text: "b", now: T0 + 1, held: true });
    return s;
  };
  it("take moves the head to the end, unheld, and waits for its turn", () => {
    const c = reduceQueue(base().chats.kami, { type: "queue.take", bot: "kami", id: "a", now: T0 + 5000 });
    expect(c.queue).toEqual(["b"]);
    expect(c.pendingTurn).toBe("a");
    expect(c.items.map((i) => i.id)).toEqual(["b", "a"]);
    expect(c.items[1]).not.toHaveProperty("held");
  });
  it("front, drop, steered and a stale take", () => {
    const c0 = base().chats.kami;
    expect(reduceQueue(c0, { type: "queue.front", bot: "kami", id: "b" }).queue).toEqual(["b", "a"]);
    expect(reduceQueue(c0, { type: "queue.drop", bot: "kami", id: "a" }).items.map((i) => i.id)).toEqual(["b"]);
    expect(reduceQueue(c0, { type: "queue.steered", bot: "kami", id: "b", ok: false, now: T0 }).queue).toEqual(["b", "a"]);
    const ok = reduceQueue(c0, { type: "queue.steered", bot: "kami", id: "a", ok: true, now: T0 + 9 });
    expect(ok.queue).toEqual(["b"]);
    expect(ok.items.find((i) => i.id === "a")).toMatchObject({ steered: true });
    // a row no longer in the queue is never taken twice
    const once = reduceQueue(c0, { type: "queue.take", bot: "kami", id: "a", now: T0 });
    expect(reduceQueue(once, { type: "queue.take", bot: "kami", id: "a", now: T0 })).toBe(once);
  });
  it("unsent (item 377): a row a sign-out stopped on its way out goes, and the chat stops waiting for its turn", () => {
    const taken = reduceQueue(base().chats.kami, { type: "queue.take", bot: "kami", id: "a", now: T0 + 5000 });
    const gone = reduceQueue(taken, { type: "queue.unsent", bot: "kami", id: "a" });
    expect(gone.items.map((i) => i.id)).toEqual(["b"]);
    expect(gone.queue).toEqual(["b"]);
    expect(gone.pendingTurn).toBeNull();
    // one already gone changes nothing
    expect(reduceQueue(gone, { type: "queue.unsent", bot: "kami", id: "a" })).toBe(gone);
  });
  it("a message held before any answer shows still reads under that answer", () => {
    const ev = (e: Record<string, unknown>) => ({ bot: "kami", ...e }) as BridgeEvent;
    let s = reduce(initialState(), { type: "local.user", bot: "kami", id: "q", text: "q", now: T0 });
    s = reduce(s, { type: "event", ev: ev({ event: "turn.start" }), now: T0 + 100 });
    s = reduce(s, { type: "local.user", bot: "kami", id: "h", text: "held", now: T0 + 200, held: true });
    for (const e of [ev({ event: "message", id: "a1", text: "Done." }), ev({ event: "turn.end", outcome: "done" })]) s = reduce(s, { type: "event", ev: e, now: T0 + 300 });
    expect(s.chats.kami.items.flatMap((i) => (i.kind === "user" || i.kind === "assistant" ? [i.text] : []))).toEqual(["q", "Done.", "held"]);
  });
  it("with the answer showing: held messages read under it; one steered in moves above it", () => {
    const ev = (e: Record<string, unknown>) => ({ bot: "kami", ...e }) as BridgeEvent;
    const order = (st: AppState) =>
      st.chats.kami.items.flatMap((i) => (i.kind === "user" || i.kind === "assistant" ? [`${i.kind}:${i.text}`] : []));
    let s = reduce(initialState(), { type: "local.user", bot: "kami", id: "q", text: "q", now: T0 });
    for (const e of [ev({ event: "turn.start" }), ev({ event: "delta", text: "Line one.\n" })]) s = reduce(s, { type: "event", ev: e, now: T0 + 100 });
    s = reduce(s, { type: "local.user", bot: "kami", id: "w", text: "wait", now: T0 + 200, held: true });
    s = reduce(s, { type: "local.user", bot: "kami", id: "x", text: "steer", now: T0 + 300, held: true });
    expect(s.chats.kami.turn?.before).toBe("w");
    // steer "w" in: it joined the running turn, so the answer is no longer kept above it
    s = touch(s, reduceQueue(s.chats.kami, { type: "queue.steered", bot: "kami", id: "w", ok: true, now: T0 + 400 }));
    expect(s.chats.kami.turn?.before).toBe("x");
    for (const e of [ev({ event: "message", id: "a1", text: "Line one." }), ev({ event: "turn.end", outcome: "done" })]) s = reduce(s, { type: "event", ev: e, now: T0 + 500 });
    // q, then "wait" (steered into this turn), the answer, and "steer" still waiting under it for the next turn
    expect(order(s)).toEqual(["user:q", "user:wait", "assistant:Line one.", "user:steer"]);
  });
  it("a held row survives a chat re-read; an idle send stops holding the queue", () => {
    let s = base();
    s = reduce(s, { type: "chat.opened", bot: "kami", res: { session_id: "s", messages: [], running: false, model: "", provider: "", reasoning: "" }, now: T0 + 10 });
    expect(s.chats.kami.queue).toEqual(["a", "b"]);
    expect(s.chats.kami.items.map((i) => i.id)).toEqual(["a", "b"]);
    const c = { ...s.chats.kami, pendingTurn: "x" };
    expect(reduceQueue(c, { type: "queue.idle", bot: "kami", id: "x" }).pendingTurn).toBeNull();
    expect(reduceQueue(c, { type: "queue.idle", bot: "kami", id: "y" }).pendingTurn).toBe("x");
  });
});

describe("steer queue: review fixes", () => {
  const order = (c: Chat) =>
    c.items.flatMap((i) => (i.kind === "user" || i.kind === "assistant" ? [`${i.kind}:${i.text}${i.kind === "user" && i.held ? "(held)" : ""}`] : []));

  it("R1: deleting the first waiting message keeps the answer above the next one", () => {
    const ev = (e: Record<string, unknown>) => ({ type: "event" as const, ev: { bot: "kami", ...e } as BridgeEvent, now: T0 + 100 });
    let s = reduce(initialState(), { type: "local.user", bot: "kami", id: "q", text: "q", now: T0 });
    s = reduce(s, ev({ event: "turn.start" }));
    s = reduce(s, { type: "local.user", bot: "kami", id: "A", text: "A", now: T0 + 200, held: true });
    s = reduce(s, { type: "local.user", bot: "kami", id: "B", text: "B", now: T0 + 300, held: true });
    s = reduce(s, { type: "queue.drop", bot: "kami", id: "A" });
    expect(s.chats.kami.turn?.before).toBe("B");
    expect(s.chats.kami.items[answerSlot(s.chats.kami)]).toMatchObject({ id: "B" });
    s = reduce(s, ev({ event: "message", id: "a1", text: "answer" }));
    s = reduce(s, ev({ event: "turn.end", outcome: "done" }));
    expect(order(s.chats.kami)).toEqual(["user:q", "assistant:answer", "user:B(held)"]);
    // the only waiting one gone: the answer goes back to the end
    let one = reduce(initialState(), { type: "local.user", bot: "kami", id: "q", text: "q", now: T0 });
    one = reduce(one, ev({ event: "turn.start" }));
    one = reduce(one, { type: "local.user", bot: "kami", id: "A", text: "A", now: T0 + 200, held: true });
    one = reduce(one, { type: "queue.drop", bot: "kami", id: "A" });
    expect(one.chats.kami.turn?.before).toBeUndefined();
  });

  it("Edit of the first waiting message moves the answer's place too", async () => {
    const { a, chat } = await busy();
    await a.send("A");
    await a.send("B");
    const [A, B] = heldIds(chat());
    expect(chat().turn?.before).toBe(A);
    a.queueEdit(A);
    expect(chat().turn?.before).toBe(B);
  });

  it("R2: a steer with no answer (disconnect, bot offline, timeout, internal) or an uncertain one is never sent again on its own", async () => {
    for (const mode of ["disconnected", "bot_offline", "timeout", "internal", "uncertain"] as const) {
      const { f, a, chat } = await busy();
      await a.send("also check the docs");
      await a.send("next");
      f.setSteer(mode);
      const [id] = heldIds(chat());
      await a.queueSteer(id);
      expect(f.count("chat.steer"), mode).toBe(2);
      const row = chat().items.find((i) => i.id === id)!;
      expect(row, mode).toMatchObject({ steerUnknown: true });
      expect(chat().queue, mode).not.toContain(id);
      await turn(f);
      await start(f);
      await turn(f);
      // only "next" went out; the unknown one waits for the person
      expect(f.sends(), mode).toEqual(["next"]);
    }
  });

  it("an unknown steer: Send puts it out next as a normal message; Delete drops it", async () => {
    const { f, a, chat } = await busy();
    await a.send("maybe");
    await a.send("gone");
    f.setSteer("disconnected");
    const [m, g] = heldIds(chat());
    await a.queueSteer(m);
    f.setSteer("timeout");
    await a.queueSteer(g);
    a.queueDelete(g);
    expect(userTexts(chat())).not.toContain("gone");
    a.queueResend(m);
    expect(chat().items.find((i) => i.id === m)).toMatchObject({ held: true });
    expect(chat().items.find((i) => i.id === m)).not.toHaveProperty("steerUnknown");
    await turn(f);
    expect(f.sends()).toEqual(["maybe"]);
  });

  it("M2: a held message goes out queued", async () => {
    const { f, a, chat } = await busy();
    await a.send("one");
    await turn(f);
    expect(f.calls.filter((c) => c.op === "chat.send").map((c) => c.params.queued)).toEqual([true]);
    expect(chat().queue).toEqual([]);
  });

  it("M3: Stop or Send now before the turn read a steered message: it is marked not used, never lost or resent", async () => {
    for (const how of ["stop", "now"] as const) {
      const { f, a, chat } = await busy();
      await a.send("A");
      await a.send("B");
      const [A, B] = heldIds(chat());
      f.setSteer("queued");
      await a.queueSteer(A);
      expect(chat().items.find((i) => i.id === A)).toMatchObject({ steered: true });
      if (how === "now") await a.queueSendNow(B);
      else await a.interrupt();
      await turn(f, "interrupted");
      const row = chat().items.find((i) => i.id === A)!;
      expect(row, how).toMatchObject({ steerUnknown: true, steerUnused: true });
      expect(row, how).not.toHaveProperty("steered");
      expect(f.sends(), how).toEqual(["B"]);
      // Send: it goes out as a normal message, once
      a.queueResend(A);
      await start(f);
      await turn(f);
      expect(f.sends(), how).toEqual(["B", "A"]);
    }
  });

  it("M3: a steered message the turn already read (a tool step ended) stays Steered after a Stop", async () => {
    const { f, a, chat } = await busy();
    await a.send("A");
    const [A] = heldIds(chat());
    f.setSteer("queued");
    await a.queueSteer(A);
    f.emit({ event: "tool.start", bot: "kami", tool_id: "t1", name: "read", detail: "" } as BridgeEvent);
    f.emit({ event: "tool.end", bot: "kami", tool_id: "t1", ok: true } as BridgeEvent);
    await a.interrupt();
    await turn(f, "interrupted");
    expect(chat().items.find((i) => i.id === A)).toMatchObject({ steered: true });
    expect(chat().items.find((i) => i.id === A)).not.toHaveProperty("steerUnknown");
    expect(f.sends()).toEqual([]);
  });

  it("a reconnect whose bots.list failed: the next bots.list success reads the chat again and the queue moves", async () => {
    const { f, a, chat } = await busy();
    await a.send("stuck?");
    f.setBotsFail(true);
    f.status("closed");
    f.status("open");
    for (let i = 0; i < 5; i++) await tick();
    expect(chat().stale).toBe(true);
    expect(f.sends()).toEqual([]);
    f.setBotsFail(false);
    f.emit({ event: "bots.update" } as BridgeEvent);
    for (let i = 0; i < 6; i++) await tick();
    expect(chat().stale).toBe(false);
    expect(f.sends()).toEqual(["stuck?"]);
  });

  it("B2: a reload saves held messages (and unknown steers) into their chat's draft, in order, above what was typed", async () => {
    const { f, a, store } = await busy();
    await a.send("first held");
    await a.send("second held");
    f.setSteer("disconnected");
    await a.send("maybe steered");
    await a.queueSteer(store.getState().chats.kami.queue![2]);
    const drafts = heldDrafts(store.getState(), { kami: "typing this", friren: "other" });
    expect(drafts).toEqual({ kami: "first held\nsecond held\nmaybe steered\ntyping this", friren: "other" });
    expect(heldDrafts(store.getState(), {})).toEqual({ kami: "first held\nsecond held\nmaybe steered" });
  });
});

describe("item 95: Settings on Wait for it; Cmd+Enter adds one message now", () => {
  /** A store on kami with a turn running that takes steers, on a pick of Wait for it; `null` is no pick at all. */
  async function waiting(follow: (() => "queue" | "steer") | null = () => "queue") {
    const f = fake();
    let clock = T0;
    const store = createStore(f.bridge, { now: () => (clock += 10), ...(follow ? { followUp: follow } : {}) });
    await store.actions.init();
    f.emit({ event: "turn.start", bot: "kami" });
    return { f, a: store.actions, chat: () => store.getState().chats.kami };
  }

  it("with no pick a team member's chat takes it in at once, as it did before there was a choice", async () => {
    const { f, a, chat } = await waiting(null);
    await a.send("and the docs");
    await tick();
    expect(f.calls.filter((c) => c.op === "chat.steer").map((c) => c.params)).toEqual([{ bot: "kami", text: "and the docs" }]);
    expect(chat().items.find((i) => i.kind === "user" && i.text === "and the docs")).toMatchObject({ steered: true });
    await turn(f);
    expect(f.sends()).toEqual([]);
  });

  it("Enter (no `how`): held with the ↵ ↓ × buttons, no chat.steer, and sent once after the turn", async () => {
    const { f, a, chat } = await waiting();
    await a.send("and the docs");
    expect(f.count("chat.steer")).toBe(0);
    const row = chat().items.find((i) => i.kind === "user" && i.text === "and the docs")!;
    expect(row).toMatchObject({ held: true });
    expect(row).not.toHaveProperty("autoSteer");
    expect(chat().queue).toEqual([row.id]);
    await turn(f);
    expect(f.sends()).toEqual(["and the docs"]);
    expect(f.count("chat.interrupt")).toBe(0);
  });

  it("Cmd+Enter (`how: \"steer\"`): that one message is steered in at once and never sent again", async () => {
    const { f, a, chat } = await waiting();
    await a.send("keep the old timeout too", "steer");
    await tick();
    expect(f.calls.filter((c) => c.op === "chat.steer").map((c) => c.params)).toEqual([{ bot: "kami", text: "keep the old timeout too" }]);
    expect(chat().items.find((i) => i.kind === "user" && i.text === "keep the old timeout too")).toMatchObject({ steered: true });
    await turn(f);
    expect(f.sends()).toEqual([]);
  });

  it("Settings on Add it now: Enter steers, and Cmd+Enter (`how: \"queue\"`) holds that one", async () => {
    const { f, a, chat } = await waiting(() => "steer");
    await a.send("hold this one", "queue");
    expect(f.count("chat.steer")).toBe(0);
    expect(chat().items.find((i) => i.kind === "user" && i.text === "hold this one")).toMatchObject({ held: true });
    await turn(f);
    expect(f.sends()).toEqual(["hold this one"]);
  });

  it("a message steered with Cmd+Enter behind one that waits is not put ahead of it: it waits too, in order", async () => {
    const { f, a, chat } = await waiting();
    await a.send("first, waits");
    await a.send("second, asked to go in now", "steer");
    await tick();
    expect(f.count("chat.steer")).toBe(0);
    expect(chat().queue).toHaveLength(2);
    await turn(f);
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual(["first, waits", "second, asked to go in now"]);
  });

  it("with no turn running either key sends at once", async () => {
    const { f, a } = await waiting();
    await turn(f);
    await a.send("plain", "steer");
    await a.send("plain too", "queue");
    expect(f.sends()).toEqual(["plain", "plain too"]);
    expect(f.count("chat.steer")).toBe(0);
  });

  it("a runtime with no steer at all (`not_yet`) refuses clearly: the message waits and goes out after the turn", async () => {
    const f = fake();
    const plain = f.bridge.request;
    f.bridge.request = (async (op: string, p: Record<string, unknown>) =>
      op === "chat.steer" ? (f.calls.push({ op, params: p }), Promise.reject({ code: "not_yet", message: "not yet" })) : (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p)) as BridgeLike["request"];
    let clock = T0;
    const store = createStore(f.bridge, { now: () => (clock += 10) });
    await store.actions.init();
    f.emit({ event: "turn.start", bot: "kami" });
    await store.actions.send("go in now", "steer");
    await tick();
    const row = store.getState().chats.kami.items.find((i) => i.kind === "user" && i.text === "go in now")!;
    expect(row).toMatchObject({ held: true });
    expect(row).not.toHaveProperty("steerUnknown");
    await turn(f);
    expect(f.sends()).toEqual(["go in now"]);
  });
});

describe("Edit on a held message, in both steer queues", () => {
  it("puts its text back in front of what the person typed since, and alone when the box was empty", () => {
    expect(editBack("Use the blue logo", "")).toBe("Use the blue logo");
    expect(editBack("Use the blue logo", "  and the new font \n")).toBe("Use the blue logo\nand the new font");
  });
});

describe("a replay held behind a running turn (item 324)", () => {
  it("goes out without the Reply there chip when the turn ends, and leaves the chip for the next message typed in the box", async () => {
    const { f, store, a } = await busy();
    const chip: ReplyChip = { session_id: "e1", source: "slack", place: "#og-dev", kind: "thread" };
    a.setReplyTo(chip);
    // Regenerate and a turn's Try again go by `sendAway` (chat/Chat.tsx); a turn is running here, so the words wait for it to end
    await a.sendAway("kami", "what is the total?");
    await tick();
    expect(f.sends()).toEqual([]);
    expect(store.getState().replyTo.kami).toEqual(chip);
    await turn(f);
    expect(f.calls.filter((c) => c.op === "chat.send").map((c) => c.params)).toEqual([{ bot: "kami", text: "what is the total?", queued: true }]);
    expect(store.getState().replyTo.kami).toEqual(chip);
    // the person's own message, typed next, is the one that takes it
    await start(f);
    await a.send("and the tax?");
    await turn(f);
    expect(f.calls.filter((c) => c.op === "chat.send").at(-1)!.params).toEqual({ bot: "kami", text: "and the tax?", queued: true, reply_to: "e1" });
    expect(store.getState().replyTo.kami).toBeNull();
  });
});

// Item 377: a sign-out the person chose leaves nothing half done on this computer. A message held behind a running answer, or a steer whose
// answer was lost, is a message not sent yet: it lives in the chat and would come back as the box's draft after a restart (`heldDrafts`), or
// go out by itself after the next sign-in, when a chat of the same name is read again. The cleanup's `drafts.cleared` takes them all.
describe("a deliberate sign-out", () => {
  it("drops every held message and every unknown steer: none goes out after the turn ends, and a restart keeps none of them", async () => {
    const { f, store, a, chat } = await busy();
    await a.send("also check the docs");
    await a.send("and the tax?");
    await a.send("one more");
    // the first one's steer is asked again and its answer is lost: it is the person's to send again, and still held in the chat
    f.setSteer("uncertain");
    const [unknown] = heldIds(chat());
    await a.queueSteer(unknown);
    expect(chat().items.find((i) => i.id === unknown)).toMatchObject({ steerUnknown: true });
    expect(heldDrafts(store.getState(), {}).kami).toBe("and the tax?\none more\nalso check the docs");
    store.dispatch({ type: "drafts.cleared" });
    expect(chat().queue).toEqual([]);
    expect(userTexts(chat())).toEqual([]);
    expect(heldDrafts(store.getState(), {})).toEqual({});
    await turn(f);
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual([]);
  });

  it("a steer on its way when it comes puts nothing back when Hermes refuses it afterwards", async () => {
    const f = fake();
    let release: (v: unknown) => void = () => {};
    const plain = f.bridge.request;
    f.bridge.request = (async (op: string, p: Record<string, unknown>) =>
      op === "chat.steer" ? (f.calls.push({ op, params: p }), new Promise<unknown>((r) => (release = r))) : (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p)) as BridgeLike["request"];
    const store = createStore(f.bridge, { now: () => T0, followUp: () => "steer" });
    await store.actions.init();
    f.emit({ event: "turn.start", bot: "kami" });
    void store.actions.send("and the docs");
    await tick();
    expect(store.getState().chats.kami.steering).toBeTruthy();
    store.dispatch({ type: "drafts.cleared" });
    expect(store.getState().chats.kami).toMatchObject({ queue: [], steering: null });
    // A refusal would put the row back at the head of the queue, to go out when the turn ends.
    release({ status: "rejected" });
    await tick();
    expect(store.getState().chats.kami.queue).toEqual([]);
    expect(userTexts(store.getState().chats.kami)).toEqual([]);
    await turn(f);
    expect(f.sends()).toEqual([]);
  });

  it("takes every chat's Reply there chip, so the next message typed is sent as the next person sends it", async () => {
    const { f, store, a } = await busy();
    await turn(f);
    a.setReplyTo({ session_id: "e1", source: "slack", place: "#og-dev", kind: "thread" }, "kami");
    a.setReplyTo({ session_id: "e2", source: "discord", place: "#ops", kind: "channel" }, "friren");
    store.dispatch({ type: "drafts.cleared" });
    expect(store.getState().replyTo).toEqual({});
    await a.send("and the tax?");
    expect(f.calls.filter((c) => c.op === "chat.send").at(-1)!.params).toEqual({ bot: "kami", text: "and the tax?" });
    // a chip already taken back leaves nothing to clear: the state stays the same object
    a.setReplyTo(null, "kami");
    const after = store.getState();
    store.dispatch({ type: "drafts.cleared" });
    expect(store.getState()).toBe(after);
  });

  // CodeRabbit on #1180: once the answer ends, a held message with files is on its way out, its row out of the queue, while each file is
  // read and attached. A sign-out then (app/signOutClear.ts raises the count, then the store's `drafts.cleared` runs), and a sign-in after
  // it, must not let it go on with the signed-out person's words and files.
  const pending = () => {
    let release!: (data: string) => void;
    let fail!: (e: Error) => void;
    let reading!: () => void;
    const started = new Promise<void>((r) => (reading = r));
    const file: OutFile = {
      name: "notes.txt",
      size: 5,
      kind: "file",
      url: null,
      attach: "file",
      read: () =>
        new Promise<string>((ok, no) => {
          release = ok;
          fail = no;
          reading();
        }),
    };
    return { file, started, release: (d: string) => release(d), fail: (e: Error) => fail(e) };
  };

  it("stops a held message whose file is still being read: nothing is attached or sent, and no row offers it again", async () => {
    const { f, store, a, chat } = await busy();
    const read = pending();
    await a.sendTo("kami", "my private notes", [read.file]);
    const [id] = heldIds(chat());
    // the answer ends: the held message goes out, and its file is being read
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await read.started;
    expect(chat()).toMatchObject({ queue: [], pendingTurn: id });
    raiseDraftGen();
    store.dispatch({ type: "drafts.cleared" });
    read.release(btoa("notes"));
    await tick();
    await tick();
    expect(f.count("chat.attach")).toBe(0);
    expect(f.sends()).toEqual([]);
    expect(userTexts(chat())).toEqual([]);
    expect(chat().pendingTurn).toBeNull();
    // the chat does not wait on it: the next message goes at once
    await a.send("hello again");
    expect(f.sends()).toEqual(["hello again"]);
  });

  // CodeRabbit on #1180, its third round: the row of a message on its way out, not handed to Hermes yet, goes the moment the person signs
  // out, with the chat's wait for its turn, and not only once the read of its files ends, which may take long or never come.
  it("takes at once the row of a held message whose file is still being read, and the chat's wait for its turn", async () => {
    const { f, store, a, chat } = await busy();
    const read = pending();
    await a.sendTo("kami", "my private notes", [read.file]);
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await read.started;
    expect(userTexts(chat())).toEqual(["my private notes"]);
    raiseDraftGen();
    store.dispatch({ type: "drafts.cleared" });
    expect(userTexts(chat())).toEqual([]);
    expect(chat().pendingTurn).toBeNull();
    read.release(btoa("notes"));
    await tick();
    await tick();
    expect(f.count("chat.attach")).toBe(0);
    expect(f.sends()).toEqual([]);
  });

  it("leaves the row of a held message already handed to Hermes, whose outcome is Hermes' to say", async () => {
    const { f, store, a, chat } = await busy();
    await a.send("on its way");
    const [id] = heldIds(chat());
    let answer: (v: unknown) => void = () => {};
    const plain = f.bridge.request;
    f.bridge.request = (async (op: string, p: Record<string, unknown>) =>
      op === "chat.send" ? (f.calls.push({ op, params: p }), new Promise<unknown>((r) => (answer = r))) : (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p)) as BridgeLike["request"];
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await tick();
    expect(f.sends()).toEqual(["on its way"]);
    raiseDraftGen();
    store.dispatch({ type: "drafts.cleared" });
    expect(userTexts(chat())).toEqual(["on its way"]);
    expect(chat().pendingTurn).toBe(id);
    answer({ input_id: "i" });
    await tick();
    expect(chat().items.find((i) => i.kind === "user" && i.id === id)).toMatchObject({ readAt: expect.any(Number) });
  });

  // CodeRabbit on #1180, its fourth round: a send handed to Hermes before the sign-out may have reached it, whatever its request answers
  // afterwards. Its row stays, marked as any send that failed is, and nothing sends it again by itself.
  it("keeps the row of a held message already handed to Hermes when its send then fails, marked as any failed send", async () => {
    const { f, store, a, chat } = await busy();
    await a.send("on its way");
    const [id] = heldIds(chat());
    let refuse: (e: unknown) => void = () => {};
    let asked: () => void = () => {};
    const sending = new Promise<void>((r) => (asked = r));
    const plain = f.bridge.request;
    f.bridge.request = (async (op: string, p: Record<string, unknown>) => {
      if (op !== "chat.send") return (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p);
      f.calls.push({ op, params: p });
      asked();
      return new Promise<unknown>((_, no) => (refuse = no));
    }) as BridgeLike["request"];
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await sending;
    raiseDraftGen();
    store.dispatch({ type: "drafts.cleared" });
    const row = () => chat().items.find((i) => i.kind === "user" && i.id === id) as { error?: string } | undefined;
    expect(row()).toBeDefined();
    refuse({ code: "bot_offline", message: "gone" });
    await until(store, () => !row() || !!row()?.error);
    expect(row()).toMatchObject({ error: "gone" });
    // nothing sends it again by itself: another answer ends, and still only the one send
    await start(f);
    await turn(f);
    expect(f.sends()).toEqual(["on its way"]);
  });

  // CodeRabbit on #1180, its fourth round: the cleanup ends the steering of a message whose steer is on its way, so a message typed after it
  // is steered at once. The first steer's answer, coming after that, is about words that are gone and changes nothing: it neither ends the
  // second one's steering nor steers it a second time.
  it("a steer's answer that comes after the sign-out changes nothing for the message steered after it", async () => {
    const f = fake();
    const plain = f.bridge.request;
    const answers: ((v: unknown) => void)[] = [];
    f.bridge.request = (async (op: string, p: Record<string, unknown>) =>
      op === "chat.steer" ? (f.calls.push({ op, params: p }), new Promise<unknown>((r) => answers.push(r))) : (plain as (o: string, p: Record<string, unknown>) => Promise<unknown>)(op, p)) as BridgeLike["request"];
    let follow: "queue" | "steer" = "queue";
    const store = createStore(f.bridge, { now: () => T0, followUp: () => follow });
    await store.actions.init();
    f.emit({ event: "turn.start", bot: "kami" });
    const chat = () => store.getState().chats.kami;
    const steers = () => f.calls.filter((c) => c.op === "chat.steer").map((c) => c.params.text);
    // the signed-out person's message waits, and its Steer is on its way to Hermes
    await store.actions.send("my private words");
    const [mine] = heldIds(chat());
    const late = store.actions.queueSteer(mine);
    expect(chat().steering).toBe(mine);
    raiseDraftGen();
    store.dispatch({ type: "drafts.cleared" });
    // the next person's message is steered in at once
    follow = "steer";
    await store.actions.send("the next words");
    const next = chat().items.find((i) => i.kind === "user" && i.text === "the next words")!.id;
    expect(chat().steering).toBe(next);
    expect(steers()).toEqual(["my private words", "the next words"]);
    // the first steer's answer comes now
    answers[0]!({ status: "queued" });
    await late;
    expect(chat().steering).toBe(next);
    expect(steers()).toEqual(["my private words", "the next words"]);
    // the second one's own answer lands as any steer's does
    answers[1]!({ status: "queued" });
    await until(store, () => !chat().steering);
    expect(chat().items.find((i) => i.kind === "user" && i.id === next)).toMatchObject({ steered: true });
    expect(userTexts(chat())).toEqual(["the next words"]);
    expect(steers()).toEqual(["my private words", "the next words"]);
  });

  // CodeRabbit on #1180, its fifth round: the drain of the signed-out person's message holds its chat while a file of it is read. The
  // sign-out retires that hold with the row, so the next person's held message goes when their answer ends, while the read still waits.
  it("lets the next person's held message go when their answer ends, while a read the sign-out stopped still waits", async () => {
    const { f, store, a, chat } = await busy();
    const read = pending();
    await a.sendTo("kami", "my private notes", [read.file]);
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await read.started;
    raiseDraftGen();
    store.dispatch({ type: "drafts.cleared" });
    // the next person's answer runs, and their message waits behind it, Hermes having refused it as a steer
    f.emit({ event: "turn.start", bot: "kami" });
    await a.send("the next words");
    await until(store, () => !chat().steering);
    expect(heldIds(chat())).toHaveLength(1);
    // their answer ends: the message goes at once, though the signed-out person's read has not ended
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    expect(f.sends()).toEqual(["the next words"]);
    expect(f.count("chat.attach")).toBe(0);
  });

  // CodeRabbit on #1180, its fifth round: a chat read again matches each row the app sent with the history's row of the same words. A row
  // on its way out and not handed over yet has no such row, though the history may hold the same words sent earlier: it stays as it is,
  // so the sign-out still takes it. One handed over is matched as before.
  it("a chat read again leaves the row of a message on its way out as it is, though the history holds the same words", () => {
    const words = "check the stock again";
    const res = { session_id: "s-kami", messages: [{ role: "user", id: "m1", ts: T0 / 1000 - 5, text: words }], running: false, model: "m", provider: "p", reasoning: "high" } as ChatOpenResult;
    const row = { kind: "user" as const, id: "local-7", ts: T0 / 1000, text: words };
    const leaving = applyOpened(withItems(emptyChat(), [{ ...row, leaving: true }]), res, T0, "kami");
    expect(leaving.items.map((i) => i.id)).toEqual(["m1", "local-7"]);
    const cleared = reduce({ ...initialState(), chats: { kami: leaving } }, { type: "drafts.cleared" });
    expect(cleared.chats.kami?.items.map((i) => i.id)).toEqual(["m1"]);
    // handed over: the history's row is its twin, as for any message sent
    const handed = applyOpened(withItems(emptyChat(), [row]), res, T0, "kami");
    expect(handed.items.map((i) => i.id)).toEqual(["m1"]);
  });

  it("a read that fails after the sign-out leaves no row marked not sent, which would offer the words again", async () => {
    const { f, store, a, chat } = await busy();
    const read = pending();
    await a.sendTo("kami", "my private notes", [read.file]);
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await read.started;
    raiseDraftGen();
    store.dispatch({ type: "drafts.cleared" });
    read.fail(new Error("unreadable"));
    await tick();
    await tick();
    expect(f.count("chat.attach")).toBe(0);
    expect(chat().items.some((i) => i.kind === "user" && (i.text === "my private notes" || !!i.error))).toBe(false);
    expect(chat().pendingTurn).toBeNull();
  });

  it("changes nothing when nothing waits, and takes the text an app put in the box", async () => {
    const { store, a, chat } = await busy();
    await a.send("held");
    store.dispatch({ type: "drafts.cleared" });
    const after = store.getState();
    store.dispatch({ type: "drafts.cleared" });
    expect(store.getState()).toBe(after);
    store.dispatch({ type: "ui.draft", bot: "kami", text: "an Edit's words" });
    expect(store.getState().ui.draft).toMatchObject({ text: "an Edit's words" });
    store.dispatch({ type: "drafts.cleared" });
    expect(store.getState().ui.draft).toBeNull();
    expect(chat().queue).toEqual([]);
  });
});
