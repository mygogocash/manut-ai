// Item 221b: the second window's own reading of the core. A stand-in core answers `core_hello` and `core_subscribe` as
// `session_core/journal.rs` does (its catch-up comes on the channel before the subscription's answer, then each entry as it is kept); the
// Rust side's own tests hold the scope, the limits and the end of a subscription.
import { afterEach, describe, expect, it, vi } from "vitest";
import replays from "../state/__fixtures__/real-agent-replay.json";
import { initialState, reduce, type Action, type AppState } from "../state/store";
import type { BridgeEvent } from "../lib/protocol";
import type { Delivered, Entry, Hello, Subscribed } from "../sessions/journalProtocol.gen";
import { createCoreFeed, FEED_ENTRIES, rowsOf, START_TRIES, withCore, type CoreReader } from "./coreFeed";
import { projectLane } from "./laneProjection";
import { LIMITS, type ViewItem } from "./protocol";
import { PROTOCOL_VERSION, type SnapshotIdentity } from "./types";

const T0 = 1_800_000_000_000;
const now = (async () => {}) as () => Promise<void>;

/** A core holding `kept` (every session's, in cursor order), which sends a subscription what follows its cursor. */
function standIn(kept: Delivered[] = [], started = "run-1") {
  const calls: string[] = [];
  const subs: ((d: Delivered) => void)[] = [];
  let cursor = kept.length ? kept[kept.length - 1].cursor : 0;
  const core = {
    calls,
    started,
    refuse: 0,
    missing: [] as string[],
    /** An entry the core keeps now, sent to every live subscription. */
    keep(session: string, event: Record<string, unknown>) {
      const d: Delivered = { cursor: ++cursor, session, seq: cursor, at: T0 + cursor, event: event as Delivered["event"], replay: false };
      kept.push(d);
      for (const s of subs) s(d);
      return d;
    },
    reader: {
      async hello(): Promise<Hello> {
        calls.push("core_hello");
        if (core.refuse > 0) {
          core.refuse--;
          throw new Error("only the main window, or a window showing a lane, reads the journal");
        }
        return { protocol: 1, started: core.started, cursor, page: 1 };
      },
      async subscribe(_page: number, after: number, started: string, onEvent: (d: Delivered) => void): Promise<Subscribed> {
        calls.push(`core_subscribe:${after}`);
        const from = started === core.started ? after : 0;
        for (const d of kept) if (d.cursor > from && d.session === "s1") onEvent({ ...d, replay: true });
        subs.push((d) => d.session === "s1" && onEvent(d));
        return { subscription: subs.length, from, missing: core.missing };
      },
    } satisfies CoreReader,
  };
  return core;
}

const at = (cursor: number, event: Record<string, unknown>, session = "s1"): Delivered => ({ cursor, session, seq: cursor, at: T0 + cursor, event: event as Delivered["event"], replay: true });
const turn = (n: number, words: string): Record<string, unknown>[] => [
  { event: "user.message", id: `local-${n}`, text: `question ${n}` },
  { event: "turn.start" },
  { event: "message", id: `m${n}`, text: words },
  { event: "turn.end", outcome: "done" },
];
const kept = (events: Record<string, unknown>[]) => events.map((e, i) => at(i + 1, e));
// the messages' words: a turn's line ("Worked for 0s") is drawn too, and is held to main's own in the test of the two windows' words
const texts = (rows: readonly ViewItem[]) => rows.filter((r) => /^(local-|m|late|one-past)/.test(r.itemId)).map((r) => (r.kind === "text" ? r.text : `[${r.kind}]`));
const settle = async () => {
  for (let i = 0; i < 5; i++) await now();
};

afterEach(() => vi.useRealTimers());

describe("the window's feed of the core", () => {
  it("folds its session's catch-up and then each entry as it is kept, and nothing of another session", async () => {
    const core = standIn([...kept(turn(1, "four")), at(5, { event: "message", id: "x", text: "not this lane" }, "s2")]);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot().status).toBe("live");
    expect(texts(feed.getSnapshot().rows)).toEqual(["question 1", "four"]);
    for (const e of turn(2, "five")) core.keep("s1", e);
    core.keep("s2", { event: "message", id: "y", text: "nor this" });
    expect(texts(feed.getSnapshot().rows)).toEqual(["question 1", "four", "question 2", "five"]);
    expect(core.calls).toEqual(["core_hello", "core_subscribe:0"]);
  });

  it("does nothing with an entry heard a second time, however it comes", async () => {
    const core = standIn(kept(turn(1, "four")));
    let delivered: ((d: Delivered) => void) | null = null;
    const reader: CoreReader = { hello: core.reader.hello, subscribe: (p, a, s, on) => ((delivered = on), core.reader.subscribe(p, a, s, on)) };
    const feed = createCoreFeed("s1", reader, { later: (f) => f() });
    await settle();
    const before = feed.getSnapshot();
    // the same entries again, as a second catch-up or a doubled send would bring them
    for (const d of kept(turn(1, "four"))) delivered!(d);
    expect(feed.getSnapshot()).toBe(before);
    expect(texts(feed.getSnapshot().rows)).toEqual(["question 1", "four"]);
  });

  it("acts on nothing when a turn's end is replayed: the core's two reads are all it ever asks", async () => {
    const invoke = vi.fn();
    const core = standIn(kept([...turn(1, "four"), { event: "approval.request", request_id: "r1", command: "rm -rf build" }, { event: "turn.end", outcome: "done" }]));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(invoke).not.toHaveBeenCalled();
    expect(core.calls).toEqual(["core_hello", "core_subscribe:0"]);
    // the replayed ask is no card here: the fold keeps none, and an ask is answered only through main's card until 221c
    expect(feed.getSnapshot().rows.every((r) => r.kind === "text")).toBe(true);
  });

  it("is the same after a reload of the window: a new page folds the whole catch-up again, with nothing lost or doubled", async () => {
    const core = standIn(kept(turn(1, "four")));
    const first = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    for (const e of turn(2, "five")) core.keep("s1", e);
    // the page reloads: the core ended the old page's subscription, and the new one starts from nothing
    first.stop();
    const again = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(again.getSnapshot().rows).toEqual(first.getSnapshot().rows);
    expect(texts(again.getSnapshot().rows)).toEqual(["question 1", "four", "question 2", "five"]);
  });

  it("drops what answers after it stopped: a late greeting, a late subscription and a late entry change nothing", async () => {
    const core = standIn(kept(turn(1, "four")));
    let release!: () => void;
    const reader: CoreReader = {
      hello: () => new Promise<Hello>((done) => (release = () => void core.reader.hello().then(done))),
      subscribe: core.reader.subscribe,
    };
    const feed = createCoreFeed("s1", reader, { later: (f) => f() });
    const seen = vi.fn();
    feed.subscribe(seen);
    feed.stop();
    release();
    await settle();
    expect(feed.getSnapshot().status).toBe("reading");
    expect(feed.getSnapshot().rows).toEqual([]);
    expect(seen).not.toHaveBeenCalled();
    expect(core.calls).toEqual(["core_hello"]);
  });

  it("drops an entry the core still sends on the channel of a feed that stopped", async () => {
    const core = standIn(kept(turn(1, "four")));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    const before = feed.getSnapshot();
    feed.stop();
    core.keep("s1", { event: "message", id: "late", text: "after the stop" });
    expect(feed.getSnapshot()).toBe(before);
  });

  it(`asks again while it is refused, ${START_TRIES} times in all, and says it cannot read the core one past`, async () => {
    vi.useFakeTimers();
    const core = standIn(kept(turn(1, "four")));
    core.refuse = START_TRIES - 1;
    const feed = createCoreFeed("s1", core.reader, { retryMs: 10, later: (f) => f() });
    await vi.runAllTimersAsync();
    expect(feed.getSnapshot().status).toBe("live");
    expect(core.calls.filter((c) => c === "core_hello")).toHaveLength(START_TRIES);

    const never = standIn(kept(turn(1, "four")));
    never.refuse = START_TRIES;
    const failed = createCoreFeed("s1", never.reader, { retryMs: 10, later: (f) => f() });
    await vi.runAllTimersAsync();
    expect(failed.getSnapshot().status).toBe("failed");
    expect(never.calls.filter((c) => c === "core_hello")).toHaveLength(START_TRIES);
    expect(never.calls.some((c) => c.startsWith("core_subscribe"))).toBe(false);
  });

  it("stops asking again once it stopped", async () => {
    vi.useFakeTimers();
    const core = standIn();
    core.refuse = START_TRIES;
    const feed = createCoreFeed("s1", core.reader, { retryMs: 10, later: (f) => f() });
    await vi.advanceTimersByTimeAsync(0);
    feed.stop();
    await vi.runAllTimersAsync();
    expect(core.calls).toEqual(["core_hello"]);
  });

  it(`keeps at most ${FEED_ENTRIES} entries, the newest, and says it was cut one past`, async () => {
    const many = Array.from({ length: FEED_ENTRIES }, (_, i) => at(i + 1, { event: "message", id: `m${i}`, text: `line ${i}` }));
    const core = standIn(many);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot().cut).toBe(false);
    core.keep("s1", { event: "message", id: "one-past", text: "one past" });
    expect(feed.getSnapshot().cut).toBe(true);
    const rows = feed.getSnapshot().rows;
    expect(rows).toHaveLength(LIMITS.items);
    expect(texts(rows).at(-1)).toBe("one past");
  });

  it("says it was cut when the core could not send the session's whole catch-up", async () => {
    const core = standIn(kept(turn(1, "four")));
    core.missing = ["s1"];
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot().cut).toBe(true);
  });

  it("tells its listeners once for a burst of entries, and folds them when it is read", async () => {
    const core = standIn();
    const folds: (() => void)[] = [];
    const feed = createCoreFeed("s1", core.reader, { later: (f) => folds.push(f) });
    await settle();
    const seen = vi.fn();
    feed.subscribe(seen);
    for (const e of turn(1, "four")) core.keep("s1", e);
    expect(folds).toHaveLength(1);
    folds[0]!();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(texts(feed.getSnapshot().rows)).toEqual(["question 1", "four"]);
  });
});

describe("the window's words and main's", () => {
  type Replay = { name: string; events: Record<string, unknown>[] };
  const identity: SnapshotIdentity = { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: { kind: "lane", laneId: "s1" }, sequence: 1 };
  for (const r of replays as Replay[]) {
    it(`${r.name}: a row the window folds from the core reads as main's projection of the live chat draws it`, () => {
      const key = "agent:s1";
      let s: AppState = reduce(initialState(), { type: "chat.opened", bot: key, res: { session_id: key, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: T0 });
      r.events.forEach((ev, i) => {
        s = reduce(s, { type: "event", ev: { ...ev, bot: key } as unknown as BridgeEvent, now: T0 + (i + 1) * 100 } as Action);
      });
      const items = s.chats[key].items;
      const projected = projectLane(identity, { title: "", draft: "", shop: null, items });
      if (!projected.ok) throw new Error(projected.reason);
      const view = projected.value.view;
      if (view.kind !== "lane") throw new Error(view.kind);
      const asks = new Set(items.filter((i) => i.kind === "approval" || i.kind === "clarify").map((i) => i.id));
      const mains = new Map(view.items.filter((i) => !asks.has(i.itemId)).map((i) => [i.itemId, i]));
      const entries: Entry[] = r.events.filter((e) => e.event !== "delta").map((e, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + (i + 1) * 100, event: e as Entry["event"] }));
      const rows = rowsOf(entries);
      // every message main draws, the window draws in the same words; a turn's line is drawn by both from the same turn
      for (const row of rows.filter((x) => mains.has(x.itemId))) expect(row).toEqual(mains.get(row.itemId));
      const messages = items.filter((i) => i.kind === "user" || i.kind === "assistant").map((i) => i.id).filter((id) => mains.has(id));
      expect(rows.map((x) => x.itemId).filter((id) => messages.includes(id))).toEqual(messages);
    });
  }
});

describe("the lane's rows while main is not answering", () => {
  const text = (itemId: string, words = itemId): ViewItem => ({ kind: "text", itemId, text: words });
  const ask = (itemId: string): ViewItem => ({ kind: "ask", askKind: "approval", itemId, requestId: `r-${itemId}`, title: "t", exactAction: "a", options: [], state: "open" } as unknown as ViewItem);

  it("keeps main's older rows, draws the fold's from where they meet, and keeps main's asks after it", () => {
    const main = [text("r-old"), text("q1"), text("m1", "four so f"), ask("a1"), text("act-9")];
    const fold = [text("q1"), text("m1", "four so far, and more"), text("act-2"), text("q2")];
    expect(withCore(main, fold)).toEqual([text("r-old"), ...fold, ask("a1")]);
  });

  it("puts the fold after all of main's rows when they share none, and draws main's alone when the fold has nothing", () => {
    const main = [text("r-1"), text("r-2")];
    expect(withCore(main, [text("q1")])).toEqual([...main, text("q1")]);
    expect(withCore(main, [])).toBe(main);
  });

  it(`draws at most ${LIMITS.items} rows, the newest`, () => {
    const main = Array.from({ length: LIMITS.items }, (_, i) => text(`r-${i}`));
    const got = withCore(main, [text("new")]);
    expect(got).toHaveLength(LIMITS.items);
    expect(got.at(-1)).toEqual(text("new"));
    expect(got[0]).toEqual(text("r-1"));
  });
});
