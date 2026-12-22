// Item 221b: the second window's own reading of the core. A stand-in core answers `core_hello` and `core_subscribe` as
// `session_core/journal.rs` does (its catch-up comes on the channel before the subscription's answer, then each entry as it is kept); the
// Rust side's own tests hold the scope, the limits and the end of a subscription.
import { afterEach, describe, expect, it, vi } from "vitest";
import replays from "../state/__fixtures__/real-agent-replay.json";
import { initialState, reduce, type Action, type AppState } from "../state/store";
import type { BridgeEvent, ClarifyAnswers } from "../lib/protocol";
import type { Delivered, Entry, Hello, Read, Subscribed } from "../sessions/journalProtocol.gen";
import { answersSummary } from "../state/helpers";
import { createCoreFeed, FEED_ENTRIES, FEED_ROWS, NOT_SHOWN, SAYS_UNITS, rowsOf, START_TRIES, STREAM_POLL_MS, withCore, withStream, type CoreAnswer, type CoreFeed, type CoreReader, type CoreReceipt, type HeldView, type LaneReceipt, runningTurn, type Streamed } from "./coreFeed";
import { MASK, revealHidden } from "../lib/secrets";
import { projectLane } from "./laneProjection";
import { byteLength, LIMITS, type AskShown, type ClarificationPayload, type ViewItem } from "./protocol";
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
    older: [] as Entry[],
    more: false,
    page: 50,
    readFails: false,
    answers: [] as CoreAnswer[],
    receipt: (_c: CoreAnswer): Promise<CoreReceipt> | CoreReceipt => ({ status: "accepted" }),
    sends: [] as string[],
    sent: (_id: string): Promise<LaneReceipt> | LaneReceipt => ({ status: "held" }),
    stopped: (): Promise<LaneReceipt> | LaneReceipt => ({ status: "stopped" }),
    /** Item 221j: what `core_lane_stream` answers now, and how many times it was asked (apart from `calls`, whose order other tests hold). */
    streamNow: (): Promise<Streamed | null> | Streamed | null => null,
    streamReads: [] as string[],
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
      // the journal's file: what an earlier run kept (`older`), the newest page before `before`
      async read(session: string, before: number | undefined): Promise<Read> {
        calls.push(`journal_read:${before ?? "-"}`);
        if (core.readFails) throw new Error("the journal could not be read");
        const all = core.older.filter((e) => e.session === session && (before === undefined || e.seq < before));
        return { entries: all.slice(-core.page), more: all.length > core.page || core.more };
      },
      async answer(session: string, display: number, command: CoreAnswer): Promise<CoreReceipt> {
        calls.push(`core_lane_answer:${session}:${display}:${command.request_id}:${command.ask_gen}:${command.option}`);
        core.answers.push(command);
        return core.receipt(command);
      },
      async send(session: string, display: number, commandId: string, text: string): Promise<LaneReceipt> {
        calls.push(`core_lane_send:${session}:${display}:${text}`);
        core.sends.push(commandId);
        return core.sent(commandId);
      },
      async stop(session: string, display: number, turn: number | string): Promise<LaneReceipt> {
        calls.push(`core_lane_stop:${session}:${display}:${turn}`);
        return core.stopped();
      },
      async held(): Promise<HeldView[]> {
        return [];
      },
      async unsend(): Promise<HeldView | null> {
        return null;
      },
      async stream(session: string, display: number): Promise<Streamed | null> {
        core.streamReads.push(`${session}:${display}`);
        return core.streamNow();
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
/** An agent's ask as the core keeps it: stamped with the generation of its record (`ask_gen`) before any page hears it. */
const approval = (rid: string, gen: number | undefined, command = "rm -rf build"): Record<string, unknown> => ({
  event: "approval.request", request_id: rid, title: "Run this command?", command, cwd: "/home/you/app", choices: ["deny", "once", "session"], ...(gen === undefined ? {} : { ask_gen: gen }),
});
const question = (rid: string, gen: number): Record<string, unknown> => ({ event: "clarify.request", request_id: rid, question: "Which greeting?", choices: ["hello", "hi"], ask_gen: gen });
// the messages' words: a turn's line ("Worked for 0s") is drawn too, and is held to main's own in the test of the two windows' words
const texts = (rows: readonly ViewItem[]) => rows.filter((r) => /^(local-|m|late|one-past)/.test(r.itemId)).map((r) => (r.kind === "text" ? r.text : `[${r.kind}]`));
const settle = async () => {
  for (let i = 0; i < 5; i++) await now();
};
/** The stamp of the card the feed draws now for ask `itemId`: what that card names when it is pressed (item 265b). For an ask it draws no
 *  card of, a stamp no card had. */
const shownOf = (feed: CoreFeed, itemId: string): AskShown => {
  const row = feed.getSnapshot().rows.find((r) => r.kind === "ask" && r.itemId === itemId);
  return row?.kind === "ask" ? { renderReceipt: row.renderReceipt, presentationVersion: row.presentationVersion } : { renderReceipt: "never-drawn", presentationVersion: 0 };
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
    // and one page of what an earlier run kept, before this run's first entry (item 221c)
    expect(core.calls).toEqual(["core_hello", "core_subscribe:0", "journal_read:1"]);
  });

  it("does nothing with an entry heard a second time, however it comes", async () => {
    const core = standIn(kept(turn(1, "four")));
    let delivered: ((d: Delivered) => void) | null = null;
    const reader: CoreReader = { ...core.reader, subscribe: (p, a, s, on) => ((delivered = on), core.reader.subscribe(p, a, s, on)) };
    const feed = createCoreFeed("s1", reader, { later: (f) => f() });
    await settle();
    const before = feed.getSnapshot();
    // the same entries again, as a second catch-up or a doubled send would bring them
    for (const d of kept(turn(1, "four"))) delivered!(d);
    expect(feed.getSnapshot()).toBe(before);
    expect(texts(feed.getSnapshot().rows)).toEqual(["question 1", "four"]);
  });

  it("acts on nothing when a turn's end is replayed: the core's reads are all it ever asks", async () => {
    const core = standIn(kept([...turn(1, "four"), { event: "turn.start" }, approval("r1", 3), { event: "turn.end", outcome: "done" }]));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(core.calls).toEqual(["core_hello", "core_subscribe:0", "journal_read:1"]);
    // the replayed ask's turn is over, so it is words and no card: nothing in the window can answer it
    expect(feed.getSnapshot().rows.every((r) => r.kind === "text")).toBe(true);
    expect(feed.getSnapshot().asks.size).toBe(0);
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
      ...core.reader,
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
    expect(rows).toHaveLength(FEED_ROWS);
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

// Item 221c: the window's asks drawn from the core and answered through it, what came before this run, and a cut said.
describe("the window's asks, answered through the core", () => {
  /** A chat whose turn waits on ask `rid` of generation `gen`. */
  const waiting = (ask: Record<string, unknown>) => kept([...turn(1, "four"), { event: "user.message", id: "local-2", text: "clean up" }, { event: "turn.start" }, ask]);
  const cards = (rows: readonly ViewItem[]) => rows.filter((r): r is Extract<ViewItem, { kind: "ask" }> => r.kind === "ask");
  const DISPLAY = 7;
  const open = async (events: Delivered[], set: (core: ReturnType<typeof standIn>) => void = () => {}) => {
    const core = standIn(events);
    set(core);
    let n = 0;
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: DISPLAY, commandId: () => `press-${++n}` });
    await settle();
    return { core, feed };
  };

  it("draws an ask of this run as a card with its choices and the generation the core stamped, and answers it once through the core", async () => {
    const { core, feed } = await open(waiting(approval("r1", 4)));
    const [card] = cards(feed.getSnapshot().rows);
    expect(card).toMatchObject({ itemId: "approval-r1", requestId: "r1", state: "open", presentationVersion: 4, title: "Run a command on this Mac?" });
    expect(card!.options.map((o) => o.id)).toEqual(["deny", "once", "session"]);
    expect([...feed.getSnapshot().asks]).toEqual(["approval-r1"]);
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once")).toBe("accepted");
    // the session, the display the window was shown the lane under, the exact ask and its generation, and who decided is the person here
    expect(core.answers).toEqual([{ command_id: "press-1", request_id: "r1", option: "once", seen_revision: 1, ask_gen: 4, by: "local:owner" }]);
    expect(core.calls.filter((c) => c.startsWith("core_lane_answer"))).toEqual(["core_lane_answer:s1:7:r1:4:once"]);
    // drawn settled with what was chosen, as main's card reads once its answer was taken, and no longer answerable here
    expect(cards(feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "once", label: "Approved" }] });
    expect(feed.getSnapshot().asks.size).toBe(0);
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "deny")).toBe("unavailable");
    expect(core.answers).toHaveLength(1);
  });

  it("sends a doubled press once: a second press while the first is going is no second answer", async () => {
    let release!: () => void;
    const { core, feed } = await open(waiting(approval("r1", 4)), (c) => {
      c.receipt = () => new Promise<CoreReceipt>((done) => (release = () => done({ status: "accepted" })));
    });
    const first = feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once");
    expect(feed.getSnapshot().answers.answering).toEqual(["approval-r1:4"]);
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once")).toBe("unavailable");
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "deny")).toBe("unavailable");
    release();
    expect(await first).toBe("accepted");
    expect(core.answers).toHaveLength(1);
    expect(feed.getSnapshot().answers.answering).toEqual([]);
  });

  it.each([
    [{ status: "refused", code: "already_decided", decided_by: "phone:dev-7", option: "deny" }, "elsewhere"],
    [{ status: "refused", code: "superseded" }, "gone"],
    [{ status: "refused", code: "not_found" }, "gone"],
    [{ status: "refused", code: "expired" }, "gone"],
    [{ status: "refused", code: "not_shown" }, "not_taken"],
    [{ status: "refused", code: "invalid" }, "not_taken"],
    [{ status: "undelivered", why: "the agent's input closed" }, "undelivered"],
  ] as [CoreReceipt, string][])("says what the core answered %o, keyed to the ask's generation, and sends nothing again by itself", async (receipt, note) => {
    const { core, feed } = await open(waiting(approval("r1", 4)), (c) => (c.receipt = () => receipt));
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once")).toBe(note);
    expect(feed.getSnapshot().answers.notes).toEqual({ "approval-r1:4": note });
    // the card is not drawn settled: what settled it was not this window's answer
    expect(cards(feed.getSnapshot().rows)[0]!.state).toBe("open");
    expect(core.answers).toHaveLength(1);
  });

  it("tells a refusal before the core read the press from an answer that went and was lost, and never retries either", async () => {
    for (const [thrown, note] of [[NOT_SHOWN, "not_taken"], ["no such session", "gone"], [new Error("ipc channel closed"), "unconfirmed"]] as const) {
      const { core, feed } = await open(waiting(approval("r1", 4)), (c) => (c.receipt = () => Promise.reject(thrown)));
      expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once")).toBe(note);
      await settle();
      expect(core.answers).toHaveLength(1);
    }
  });

  it("binds a press to the ask the agent opened again under the same request id, never the old one", async () => {
    const { core, feed } = await open(waiting(approval("r1", 4)));
    // the card the person saw, of generation 4
    const seen = shownOf(feed, "approval-r1");
    expect(seen).toEqual({ renderReceipt: "core-4", presentationVersion: 4 });
    core.keep("s1", { event: "prompt.expired", request_id: "r1", reason: "cancelled" });
    core.keep("s1", approval("r1", 9, "rm -rf ~"));
    const [card] = cards(feed.getSnapshot().rows);
    expect(card).toMatchObject({ presentationVersion: 9, state: "open" });
    expect(card!.exactAction).toContain("rm -rf ~");
    // Item 265b: a press made on the card of generation 4 is no answer to generation 9, whose command the person never saw. Nothing goes to
    // the core, and the card drawn now says the press was not taken.
    expect(await feed.answer("approval-r1", seen, "once")).toBe("unavailable");
    expect(core.answers).toEqual([]);
    expect(feed.getSnapshot().answers.notes).toEqual({ "approval-r1:9": "not_taken" });
    // a press on the card of generation 9 answers it, once, and clears the note
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "deny")).toBe("accepted");
    expect(core.answers).toHaveLength(1);
    expect(core.answers[0]).toMatchObject({ request_id: "r1", ask_gen: 9, option: "deny" });
    expect(feed.getSnapshot().answers.notes).toEqual({});
  });

  it("refuses a press on a question's old generation once the agent asked it again with other choices, with nothing sent (item 265b)", async () => {
    const { core, feed } = await open(waiting(question("q1", 5)));
    const seen = shownOf(feed, "clarify-q1");
    core.keep("s1", { event: "prompt.expired", request_id: "q1", reason: "cancelled" });
    core.keep("s1", { ...question("q1", 6), choices: ["hi", "hello"] });
    expect(shownOf(feed, "clarify-q1")).toEqual({ renderReceipt: "core-6", presentationVersion: 6 });
    // "c0" was "hello" on the card the person saw, and is "hi" now: it is not sent as either
    expect(await feed.answer("clarify-q1", seen, "c0")).toBe("unavailable");
    expect(await feed.answer("clarify-q1", { ...seen, renderReceipt: "core-6" }, "c0")).toBe("unavailable");
    expect(core.answers).toEqual([]);
  });

  it("answers a question with the choice exactly as the agent gave it, or the person's own words", async () => {
    const { core, feed } = await open(waiting(question("q1", 5)));
    expect(cards(feed.getSnapshot().rows)[0]).toMatchObject({ askKind: "clarification", itemId: "clarify-q1", state: "open" });
    expect(await feed.answer("clarify-q1", shownOf(feed, "clarify-q1"), "c9")).toBe("unavailable");
    expect(await feed.answer("clarify-q1", shownOf(feed, "clarify-q1"), "c1")).toBe("accepted");
    expect(core.answers[0]).toMatchObject({ request_id: "q1", option: "answer", answer: "hi", ask_gen: 5 });
    expect(cards(feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "answered", label: "hi" }] });
  });

  it("offers only the choices the ask offers", async () => {
    const { core, feed } = await open(waiting({ ...approval("r1", 4), choices: ["deny", "once"] }));
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "session")).toBe("unavailable");
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "always")).toBe("unavailable");
    expect(core.answers).toEqual([]);
  });

  it("answers no ask the core did not stamp, nor one whose turn is over, and leaves out one of an earlier run", async () => {
    const unstamped = await open(waiting(approval("r1", undefined)));
    expect(cards(unstamped.feed.getSnapshot().rows)).toEqual([]);
    expect(await unstamped.feed.answer("approval-r1", shownOf(unstamped.feed, "approval-r1"), "once")).toBe("unavailable");
    const over = await open(kept([...turn(1, "four"), { event: "turn.start" }, approval("r1", 4), { event: "turn.end", outcome: "interrupted" }]));
    expect(cards(over.feed.getSnapshot().rows)).toEqual([]);
    // an earlier run's ask, read from the file: its request id and generation are the core's numbers of another run
    const earlier = await open(
      [at(1, { event: "message", id: "m9", text: "this run" })].map((d) => ({ ...d, seq: 6 })),
      (c) => (c.older = [{ cursor: 3, session: "s1", seq: 4, at: T0, event: { event: "turn.start" } }, { cursor: 4, session: "s1", seq: 5, at: T0, event: approval("r1", 1) as Entry["event"] }]),
    );
    const rows = earlier.feed.getSnapshot().rows;
    expect(cards(rows)).toEqual([]);
    // left out as main's restore leaves it out: an ask of a run that is over can never be answered
    expect(rows.find((r) => r.itemId === "approval-r1")).toBeUndefined();
    expect(texts(rows)).toEqual(["this run"]);
    expect(earlier.feed.getSnapshot().asks.size).toBe(0);
    for (const f of [unstamped, over, earlier]) expect(f.core.answers).toEqual([]);
  });

  it("answers nothing when it was given no display, or after it stopped, and a receipt that comes after the stop changes nothing", async () => {
    const core = standIn(waiting(approval("r1", 4)));
    const blind = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(await blind.answer("approval-r1", shownOf(blind, "approval-r1"), "once")).toBe("unavailable");
    let release!: () => void;
    core.receipt = () => new Promise<CoreReceipt>((done) => (release = () => done({ status: "refused", code: "already_decided" })));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: DISPLAY });
    await settle();
    const before = feed.getSnapshot();
    const pressed = feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once");
    const going = feed.getSnapshot();
    feed.stop();
    release();
    await pressed;
    expect(feed.getSnapshot()).toBe(going);
    expect(going.answers.notes).toEqual({});
    expect(before.answers.answering).toEqual([]);
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once")).toBe("unavailable");
    expect(core.answers).toHaveLength(1);
  });

  // Item 265b: a multi-pick question and an interview, answered from the core as main's own card answers them (`chat/cards/answers.ts`).
  // The window draws positional ids (`c0`, `q0`) and labels with what does not show made visible; the core is sent the agent's own strings,
  // keyed by the agent's own question ids, so the agent reads the answer it would have read from main.
  const interview = (rid: string, gen: number, target: readonly string[] = ["Staging", "Prod\u200b"]): Record<string, unknown> => ({
    event: "clarify.request",
    request_id: rid,
    question: "",
    questions: [
      { qid: "target-env", question: "Where should it go?", choices: target },
      { qid: "checks", question: "Which checks?", choices: ["Lint", "Tests"], multi_select: true },
      { qid: "notes", question: "Anything else?" },
    ],
    ask_gen: gen,
  });
  const multiPick = (rid: string, gen: number, choices: readonly string[] = ["Lint", "Tests", "Types\u200b"]): Record<string, unknown> => ({
    event: "clarify.request",
    request_id: rid,
    question: "Which checks?",
    choices,
    multi_select: true,
    ask_gen: gen,
  });

  it("answers an interview with the agent's own choice strings, keyed by the agent's own question ids (item 265b)", async () => {
    const { core, feed } = await open(waiting(interview("iv1", 3)));
    const [card] = cards(feed.getSnapshot().rows);
    // drawn under the window's positional ids, with the character that does not show made visible
    expect(card!.questions!.map((q) => q.id)).toEqual(["q0", "q1", "q2"]);
    expect(card!.questions![0]!.options.map((o) => o.id)).toEqual(["c0", "c1", "other"]);
    expect(card!.questions![0]!.options[1]!.label).toBe(revealHidden("Prod\u200b"));
    expect(card!.questions![0]!.options[1]!.label).not.toBe("Prod\u200b");
    const press: ClarificationPayload = {
      answers: [
        { questionId: "q0", choiceIds: ["c1"], text: "" },
        { questionId: "q1", choiceIds: ["c1", "other"], text: "  E2E  " },
        { questionId: "q2", choiceIds: [], text: "" },
      ],
    };
    expect(await feed.answer("clarify-iv1", shownOf(feed, "clarify-iv1"), press)).toBe("accepted");
    expect(core.answers).toEqual([
      {
        command_id: "press-1",
        request_id: "iv1",
        option: "answer",
        answer: { "target-env": "Prod\u200b", checks: JSON.stringify(["Tests", "E2E"]), notes: null },
        seen_revision: 1,
        ask_gen: 3,
        by: "local:owner",
      },
    ]);
  });

  it("answers a multi-pick question with one JSON string of the agent's own choices and the person's words (item 265b)", async () => {
    const { core, feed } = await open(waiting(multiPick("m1", 2)));
    const [card] = cards(feed.getSnapshot().rows);
    expect(card).toMatchObject({ itemId: "clarify-m1", multi: true, state: "open" });
    expect(card!.options.map((o) => o.id)).toEqual(["c0", "c1", "c2", "other"]);
    expect(await feed.answer("clarify-m1", shownOf(feed, "clarify-m1"), { choiceIds: ["c0", "c2", "other"], text: "  docs  " })).toBe("accepted");
    expect(core.answers).toHaveLength(1);
    expect(core.answers[0]).toMatchObject({ request_id: "m1", option: "answer", ask_gen: 2 });
    // one string, as main's card sends it, never an array the agent's adapter would not read
    expect(core.answers[0]!.answer).toBe(JSON.stringify(["Lint", "Types\u200b", "docs"]));
  });

  it.each([
    ["a multi-pick question", multiPick("m1", 2, ["Lint", `token ${MASK}`]), "clarify-m1", { choiceIds: ["c0", "c1"], text: "" }, { choiceIds: ["c0"], text: "" }, JSON.stringify(["Lint"])],
    [
      "an interview",
      interview("iv1", 3, ["Staging", `Prod ${MASK}`]),
      "clarify-iv1",
      { answers: [{ questionId: "q0", choiceIds: ["c1"], text: "" }, { questionId: "q1", choiceIds: ["c0"], text: "" }] },
      { answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }, { questionId: "q1", choiceIds: ["c0"], text: "" }] },
      { "target-env": "Staging", checks: JSON.stringify(["Lint"]), notes: null },
    ],
  ] as [string, Record<string, unknown>, string, ClarificationPayload, ClarificationPayload, string | ClarifyAnswers][])(
    "refuses a press on a choice the journal masked in %s and sends nothing, while the choices it left whole still answer (item 265b)",
    async (_name, ask, itemId, masked, whole, said) => {
      const { core, feed } = await open(waiting(ask));
      // the mask is not the agent's choice: sent, it would answer with the mask and not with what the agent offered
      expect(await feed.answer(itemId, shownOf(feed, itemId), masked)).toBe("unavailable");
      expect(core.answers).toEqual([]);
      expect(feed.getSnapshot().answers.answering).toEqual([]);
      expect(await feed.answer(itemId, shownOf(feed, itemId), whole)).toBe("accepted");
      expect(core.answers).toHaveLength(1);
      expect(core.answers[0]!.answer).toEqual(said);
    },
  );

  it("leaves a choice the journal masked out of the drawn row, in a multi-pick question and in an interview's question (item 265b)", async () => {
    const asked = await open(waiting(interview("iv1", 3, ["Staging", `Prod ${MASK}`, "Dev"])));
    const [card] = cards(asked.feed.getSnapshot().rows);
    // the others keep their own ids, so a press on one names the same choice of the agent's
    expect(card!.questions![0]!.options.map((o) => o.id)).toEqual(["c0", "c2", "other"]);
    expect(card!.questions![1]!.options.map((o) => o.id)).toEqual(["c0", "c1", "other"]);
    expect(JSON.stringify(card)).not.toContain(MASK);
    const multi = await open(waiting(multiPick("m1", 2, [`token ${MASK}`, "Lint"])));
    const [picks] = cards(multi.feed.getSnapshot().rows);
    expect(picks!.options.map((o) => o.id)).toEqual(["c1", "other"]);
    expect(JSON.stringify(picks)).not.toContain(MASK);
  });

  it("draws an interview it answered settled with the count main's card says, and no longer answers it (item 265b)", async () => {
    const { core, feed } = await open(waiting(interview("iv1", 3)));
    const press: ClarificationPayload = { answers: [{ questionId: "q0", choiceIds: ["c0"], text: "" }, { questionId: "q2", choiceIds: ["other"], text: "ship it" }] };
    expect(await feed.answer("clarify-iv1", shownOf(feed, "clarify-iv1"), press)).toBe("accepted");
    const sent = core.answers[0]!.answer as ClarifyAnswers;
    expect(sent).toEqual({ "target-env": "Staging", checks: null, notes: "ship it" });
    const [card] = cards(feed.getSnapshot().rows);
    expect(card).toMatchObject({ state: "settled", options: [{ id: "answered", label: answersSummary(sent) }] });
    expect(card!.options[0]!.label).toBe("2 of 3");
    expect(feed.getSnapshot().asks.size).toBe(0);
    expect(await feed.answer("clarify-iv1", shownOf(feed, "clarify-iv1"), press)).toBe("unavailable");
    expect(core.answers).toHaveLength(1);
  });
});

describe("what came before this run, and a cut", () => {
  /** This run's entries of s1, numbered from seq `from`. */
  const thisRun = (from: number, events: Record<string, unknown>[]) => events.map((e, i) => ({ ...at(i + 1, e), seq: from + i }));
  const earlier = (n: number): Entry[] => Array.from({ length: n }, (_, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + i, event: { event: "message", id: `old-${i + 1}`, text: `old ${i + 1}` } }));
  const words = (rows: readonly ViewItem[]) => rows.map((r) => (r.kind === "text" ? r.text : `[${r.itemId}]`)).filter((w) => !w.startsWith("Worked"));

  it("reads one page of the journal before this run's first entry and draws it above, and says nothing more when it reached the start", async () => {
    const core = standIn(thisRun(4, [{ event: "message", id: "m1", text: "new" }]));
    core.older = earlier(3);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(core.calls).toContain("journal_read:4");
    expect(words(feed.getSnapshot().rows)).toEqual(["old 1", "old 2", "old 3", "new"]);
    expect(feed.getSnapshot()).toMatchObject({ older: "none", cut: false });
  });

  it("says older history shows in main when the page did not reach the start, and when the read failed, keeping what it has", async () => {
    const more = standIn(thisRun(11, [{ event: "message", id: "m1", text: "new" }]));
    more.older = earlier(10);
    more.page = 4;
    const a = createCoreFeed("s1", more.reader, { later: (f) => f() });
    await settle();
    expect(words(a.getSnapshot().rows)).toEqual(["old 7", "old 8", "old 9", "old 10", "new"]);
    expect(a.getSnapshot()).toMatchObject({ older: "in_main", cut: false });
    // the window reads one page, never a second by itself
    expect(more.calls.filter((c) => c.startsWith("journal_read"))).toEqual(["journal_read:11"]);

    const broken = standIn(thisRun(11, [{ event: "message", id: "m1", text: "new" }]));
    broken.readFails = true;
    const b = createCoreFeed("s1", broken.reader, { later: (f) => f() });
    await settle();
    expect(words(b.getSnapshot().rows)).toEqual(["new"]);
    expect(b.getSnapshot()).toMatchObject({ status: "live", older: "in_main" });
  });

  it("says nothing of older history for a session that begins in this run", async () => {
    const core = standIn(kept(turn(1, "four")));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot()).toMatchObject({ older: "none", cut: false });
  });

  it("says it was cut at a gap in the core's sequence, and not where the older page fills what the catch-up could not send", async () => {
    const gap = standIn([...thisRun(1, [{ event: "message", id: "m1", text: "a" }]), ...thisRun(3, [{ event: "message", id: "m3", text: "c" }]).map((d) => ({ ...d, cursor: 2 }))]);
    const a = createCoreFeed("s1", gap.reader, { later: (f) => f() });
    await settle();
    expect(a.getSnapshot().cut).toBe(true);

    const filled = standIn(thisRun(4, [{ event: "message", id: "m4", text: "d" }]));
    filled.missing = ["s1"];
    filled.older = earlier(3);
    const b = createCoreFeed("s1", filled.reader, { later: (f) => f() });
    await settle();
    expect(b.getSnapshot()).toMatchObject({ cut: false, older: "none" });
    expect(words(b.getSnapshot().rows)).toEqual(["old 1", "old 2", "old 3", "d"]);
  });

  it(`counts the older page in its ${FEED_ENTRIES} entries: past them the oldest go and it says older history shows in main`, async () => {
    const core = standIn(thisRun(11, Array.from({ length: FEED_ENTRIES - 9 }, (_, i) => ({ event: "message", id: `n${i}`, text: `n ${i}` }))));
    core.older = earlier(10);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot()).toMatchObject({ older: "in_main", cut: false });
    const atLimit = standIn(thisRun(11, Array.from({ length: FEED_ENTRIES - 10 }, (_, i) => ({ event: "message", id: `n${i}`, text: `n ${i}` }))));
    atLimit.older = earlier(10);
    const whole = createCoreFeed("s1", atLimit.reader, { later: (f) => f() });
    await settle();
    // no entry was dropped at the limit, but that many entries are more rows than the window draws, so the rest is in main's view
    expect(whole.getSnapshot()).toMatchObject({ older: "in_main", cut: false });
  });
});

describe("paging back through older history (item 221h)", () => {
  const thisRun = (from: number, events: Record<string, unknown>[]) => events.map((e, i) => ({ ...at(i + 1, e), seq: from + i }));
  const earlier = (n: number): Entry[] => Array.from({ length: n }, (_, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + i, event: { event: "message", id: `old-${i + 1}`, text: `old ${i + 1}` } }));
  const words = (rows: readonly ViewItem[]) => rows.map((r) => (r.kind === "text" ? r.text : `[${r.itemId}]`)).filter((w) => !w.startsWith("Worked"));
  const longHistory = (page: number, n = 10) => {
    const core = standIn(thisRun(n + 1, [{ event: "message", id: "m1", text: "new" }]));
    core.older = earlier(n);
    core.page = page;
    return core;
  };

  it("reads the page before the oldest one held on each press, puts it above, and stops at the journal's start", async () => {
    const core = longHistory(4);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot()).toMatchObject({ canOlder: true, olderRead: "idle", older: "in_main" });
    await feed.showOlder();
    expect(words(feed.getSnapshot().rows)).toEqual(["old 3", "old 4", "old 5", "old 6", "old 7", "old 8", "old 9", "old 10", "new"]);
    await feed.showOlder();
    expect(words(feed.getSnapshot().rows)).toEqual(["old 1", "old 2", ...["old 3", "old 4", "old 5", "old 6", "old 7", "old 8", "old 9", "old 10"], "new"]);
    expect(feed.getSnapshot()).toMatchObject({ canOlder: false, older: "none", cut: false });
    // each read names the oldest seq held, so no page is read twice
    expect(core.calls.filter((c) => c.startsWith("journal_read"))).toEqual(["journal_read:11", "journal_read:7", "journal_read:3"]);
    await feed.showOlder();
    expect(core.calls.filter((c) => c.startsWith("journal_read"))).toHaveLength(3);
  });

  it("draws no row twice when a page overlaps one already held", async () => {
    const core = longHistory(4);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    // a core that answers with entries it already gave: they are merged by seq and not held twice
    const read = core.reader.read;
    core.reader.read = async (session, before) => {
      const got = await read(session, before);
      return { ...got, entries: [...got.entries, ...core.older.filter((e) => e.seq >= 9)] };
    };
    await feed.showOlder();
    const ids = feed.getSnapshot().rows.map((r) => r.itemId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps what it shows when a page cannot be read, says so, and reads the same page again on the next press", async () => {
    const core = longHistory(4);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    const before = words(feed.getSnapshot().rows);
    core.readFails = true;
    await feed.showOlder();
    expect(feed.getSnapshot()).toMatchObject({ olderRead: "failed", canOlder: true, older: "in_main" });
    expect(words(feed.getSnapshot().rows)).toEqual(before);
    core.readFails = false;
    await feed.showOlder();
    expect(feed.getSnapshot().olderRead).toBe("idle");
    expect(words(feed.getSnapshot().rows)).toHaveLength(before.length + 4);
    expect(core.calls.filter((c) => c.startsWith("journal_read")).slice(-2)).toEqual(["journal_read:7", "journal_read:7"]);
  });

  it("lets a first page that failed at the start be read by a press, and never empties what is shown", async () => {
    const core = longHistory(4);
    core.readFails = true;
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot()).toMatchObject({ olderRead: "failed", canOlder: true, older: "in_main" });
    expect(words(feed.getSnapshot().rows)).toEqual(["new"]);
    core.readFails = false;
    await feed.showOlder();
    expect(words(feed.getSnapshot().rows).at(0)).toBe("old 7");
  });

  it("reads one page at a time: a second press while one is going reads nothing more", async () => {
    const core = longHistory(4);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    const read = core.reader.read;
    let release: () => void = () => {};
    core.reader.read = (session, before) => new Promise((resolve) => (release = () => resolve(read(session, before))));
    const first = feed.showOlder();
    expect(feed.getSnapshot()).toMatchObject({ olderRead: "reading", canOlder: false });
    await feed.showOlder();
    release();
    await first;
    // the first page, and the one press's page: the second press read nothing
    expect(core.calls.filter((c) => c.startsWith("journal_read"))).toEqual(["journal_read:11", "journal_read:7"]);
  });

  it("drops a page that comes after the feed stopped, and one that began under an earlier run of the app", async () => {
    const core = longHistory(4);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    const read = core.reader.read;
    let release: () => void = () => {};
    core.reader.read = (session, before) => new Promise((resolve) => (release = () => resolve(read(session, before))));
    const press = feed.showOlder();
    const seen = feed.getSnapshot().rows.length;
    feed.stop();
    release();
    await press;
    expect(feed.getSnapshot().rows).toHaveLength(seen);
    expect(await (async () => (await feed.showOlder(), core.calls.filter((c) => c.startsWith("journal_read")).length))()).toBe(2);
  });

  it(`reads no more than 3 pages, the first one included, and says the rest is in main; one past is refused`, async () => {
    const core = longHistory(2, 20);
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), pagesMax: 3 });
    await settle();
    await feed.showOlder();
    expect(feed.getSnapshot().canOlder).toBe(true);
    await feed.showOlder();
    expect(feed.getSnapshot()).toMatchObject({ canOlder: false, older: "in_main" });
    await feed.showOlder();
    expect(core.calls.filter((c) => c.startsWith("journal_read"))).toHaveLength(3);
    expect(words(feed.getSnapshot().rows)).toHaveLength(7);
  });

  it(`reads no page once ${FEED_ENTRIES} entries are held`, async () => {
    const core = standIn(thisRun(11, Array.from({ length: FEED_ENTRIES - 10 }, (_, i) => ({ event: "message", id: `n${i}`, text: `n ${i}` }))));
    core.older = earlier(10);
    core.page = 5;
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    expect(feed.getSnapshot().canOlder).toBe(false);
    await feed.showOlder();
    expect(core.calls.filter((c) => c.startsWith("journal_read"))).toHaveLength(1);
  });

  it("folds a turn that spans two pages as one turn, by the id the core gave it, and draws it once", async () => {
    const run = thisRun(7, [{ event: "message", id: "m9", text: "after" }]);
    const core = standIn(run);
    core.older = [
      { cursor: 1, session: "s1", seq: 1, at: T0, event: { event: "user.message", id: "local-1", text: "question" } },
      { cursor: 2, session: "s1", seq: 2, at: T0 + 1, event: { event: "turn.start", turn: 1, turn_id: "t1" } },
      { cursor: 3, session: "s1", seq: 3, at: T0 + 2, event: { event: "message", id: "m1", text: "first half" } },
      { cursor: 4, session: "s1", seq: 4, at: T0 + 3, event: { event: "message", id: "m2", text: "second half" } },
      { cursor: 5, session: "s1", seq: 5, at: T0 + 4, event: { event: "turn.end", outcome: "done", turn: 1 } },
      { cursor: 6, session: "s1", seq: 6, at: T0 + 5, event: { event: "message", id: "m3", text: "between" } },
    ];
    core.page = 3;
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    await settle();
    await feed.showOlder();
    const ids = feed.getSnapshot().rows.map((r) => r.itemId);
    expect(new Set(ids).size).toBe(ids.length);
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

  // Item 221g: main's store and the window's fold give a turn's rows the core's id, so the window keeps what only main holds (a stopped turn's
  // kept answer, from deltas no journal line holds) and draws nothing twice. Without the core's id the kept answer is left out, as before.
  const mainAndFold = (start: Record<string, unknown>) => {
    const key = "agent:s1";
    const events: Record<string, unknown>[] = [{ event: "user.message", id: "local-1", text: "go" }, start, { event: "delta", text: "Four lines so far\n" }, { event: "turn.end", outcome: "interrupted" }];
    let s: AppState = reduce(initialState(), { type: "chat.opened", bot: key, res: { session_id: key, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: T0 });
    s = reduce(s, { type: "local.user", bot: key, id: "local-1", text: "go", now: T0 } as Action);
    events.slice(1).forEach((ev, i) => {
      s = reduce(s, { type: "event", ev: { ...ev, bot: key } as unknown as BridgeEvent, now: T0 + (i + 1) * 100 } as Action);
    });
    const projected = projectLane(identity, { title: "", draft: "", shop: null, items: s.chats[key].items });
    if (!projected.ok || projected.value.view.kind !== "lane") throw new Error("not projected");
    const entries: Entry[] = events.filter((e) => e.event !== "delta").map((e, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + (i + 1) * 100, event: e as Entry["event"] }));
    return withCore(projected.value.view.items, rowsOf(entries)).map((r) => r.itemId);
  };
  it("keeps a stopped turn's answer only main holds, once, when the core named the turn", () => {
    const id = "ct-00000000000000ff-3";
    expect(mainAndFold({ event: "turn.start", turn: 3, turn_id: id })).toEqual(["local-1", id, `${id}-a`]);
  });
  it("reads a turn the core did not name as it did before the change", () => {
    const ids = mainAndFold({ event: "turn.start" });
    expect(ids.filter((i) => i.endsWith("-a"))).toEqual([]);
    expect(ids[0]).toBe("local-1");
    expect(ids).toHaveLength(2);
  });

  // Item 221k: a lane the terminal helper keeps, which ran across the update to the core's ids and then lost its connection to the helper
  // in the middle of a turn. Main's store names every turn by the core's id, the first included (a replay after the update named it); the
  // journal holds that turn from before the update, unnumbered, then the live rows, then what the lane did while the connection was down,
  // kept once at the reconnect, then the live rows again. Beside main's snapshot each turn is drawn once.
  it("draws each turn of a kept lane once beside main's snapshot, across the update and a reconnect in the middle of a turn", () => {
    const L = "cl-f2b67f72a1d3ee5f";
    const key = "agent:s1";
    const lane = (n: number, ev: Record<string, unknown>) => ({ ...ev, daemon_event: `lane-s1-0123456789abcdef:${n}` });
    const before = [{ event: "user.message", id: "local-1", text: "one" }, lane(1, { event: "turn.start" }), lane(2, { event: "message", id: "m1", text: "first" }), lane(3, { event: "turn.end", outcome: "done" })];
    const live = [{ event: "user.message", id: "local-2", text: "two" }, lane(4, { event: "turn.start", turn_id: `${L}-2` }), lane(5, { event: "message", id: "m2", text: "second" })];
    const missed = [lane(6, { event: "turn.end", outcome: "done", turn_id: `${L}-2` }), lane(7, { event: "turn.start", turn_id: `${L}-3` }), lane(8, { event: "message", id: "m3", text: "third" })];
    const after = [lane(9, { event: "turn.end", outcome: "done", turn_id: `${L}-3` })];
    const heard: Record<string, unknown>[] = [before[0]!, { ...before[1]!, turn_id: `${L}-1` }, before[2]!, { ...before[3]!, turn_id: `${L}-1` }, ...live, ...missed, ...after];
    let s: AppState = reduce(initialState(), { type: "chat.opened", bot: key, res: { session_id: key, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: T0 });
    heard.forEach((ev, i) => {
      const now = T0 + (i + 1) * 100;
      s = ev.event === "user.message" ? reduce(s, { type: "local.user", bot: key, id: ev.id, text: ev.text, now } as Action) : reduce(s, { type: "event", ev: { ...ev, bot: key } as unknown as BridgeEvent, now } as Action);
    });
    const projected = projectLane(identity, { title: "", draft: "", shop: null, items: s.chats[key].items });
    if (!projected.ok || projected.value.view.kind !== "lane") throw new Error("not projected");
    const journal: Entry[] = [...before, ...live, ...missed, ...after].map((e, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + (i + 1) * 100, event: e as Entry["event"] }));
    const ids = withCore(projected.value.view.items, rowsOf(journal)).map((r) => r.itemId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.startsWith("cl-") || id.startsWith("agent:"))).toEqual(["agent:journal-t1", `${L}-2`, `${L}-3`]);
    expect(ids.filter((id) => /^(local-|m)\d/.test(id))).toEqual(["local-1", "m1", "local-2", "m2", "m3"]);
  });

  // Item 221c: an ask the window draws from the core reads as main's card of it reads in main's projection, word for word and choice for choice.
  const asksOf = (events: Record<string, unknown>[]) => {
    const key = "agent:s1";
    let s: AppState = reduce(initialState(), { type: "chat.opened", bot: key, res: { session_id: key, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: T0 });
    events.forEach((ev, i) => {
      s = reduce(s, { type: "event", ev: { ...ev, bot: key } as unknown as BridgeEvent, now: T0 + (i + 1) * 100 } as Action);
    });
    const stamper = { live: () => ({ renderReceipt: "main", presentationVersion: 1 }), settled: () => ({ renderReceipt: "settled", presentationVersion: 1 }), pending: () => false, questions: true };
    const projected = projectLane(identity, { title: "", draft: "", shop: null, items: s.chats[key].items }, stamper);
    if (!projected.ok || projected.value.view.kind !== "lane") throw new Error("not projected");
    const entries: Entry[] = events.map((e, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + (i + 1) * 100, event: e as Entry["event"] }));
    // what both draw of a card, besides the stamp: main's is its receipt, the window's the core's generation
    const read = (rows: readonly ViewItem[]) => rows.filter((r) => r.kind === "ask").map(({ renderReceipt: _r, presentationVersion: _p, ...rest }) => rest);
    return { main: read(projected.value.view.items), window: read(rowsOf(entries, 0)) };
  };
  const asking = (ask: Record<string, unknown>) => [{ event: "user.message", id: "local-1", text: "go" }, { event: "turn.start" }, { event: "message", id: "m1", text: "I need to run this." }, ask];
  it.each([
    ["a command", { event: "approval.request", request_id: "r1", title: "Run this command?", command: "rm -rf ./build", cwd: "/home/you/app", choices: ["deny", "once", "session"], ask_gen: 2 }],
    ["a plan", { event: "approval.request", request_id: "r2", title: "Start working on this plan?", command: "", cwd: "/home/you/app", choices: ["deny", "once"], plan: "1. Read\n2. Write", ask_gen: 3 }],
    ["a command with a key in it", { event: "approval.request", request_id: "r3", title: "Run this command?", command: "curl -H 'Authorization: Bearer sk-live-0123456789abcdef0123456789' x", choices: ["deny", "once"], ask_gen: 4 }],
    ["a question with choices", { event: "clarify.request", request_id: "q1", question: "Which greeting should go in greet.txt?", choices: ["hello", "hi"], ask_gen: 5 }],
    ["a question with none", { event: "clarify.request", request_id: "q2", question: "What should the file say?", ask_gen: 6 }],
    ["a multi-pick question", { event: "clarify.request", request_id: "q3", question: "Which checks should run?", choices: ["Lint", "Tests"], multi_select: true, ask_gen: 7 }],
    [
      "an interview",
      {
        event: "clarify.request",
        request_id: "q4",
        question: "",
        questions: [
          { qid: "where", question: "Where should it go?", choices: ["Staging", "Prod"] },
          { qid: "checks", question: "Which checks?", choices: ["Lint", "Tests"], multi_select: true },
        ],
        ask_gen: 8,
      },
    ],
  ])("%s: both windows read the same card", (_name, ask) => {
    const { main, window } = asksOf(asking(ask));
    expect(main).toHaveLength(1);
    expect(window).toEqual(main);
  });
});

// CodeRabbit on #969 and #959: what the journal changed is not offered as an action, and a feed that kept only the newest rows says so.
describe("what the journal masked and what the rows could not hold", () => {
  const cards = (rows: readonly ViewItem[]) => rows.filter((r) => r.kind === "ask");
  const entries = (events: Record<string, unknown>[]): Entry[] => events.map((e, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + i, event: e as Entry["event"] }));

  it("draws an approval whose command the journal masked as words only, and one it left whole as a card", () => {
    const masked = rowsOf(entries([approval("r1", 2, `PASSWORD="${MASK}" echo ok`)]), 0);
    expect(cards(masked)).toHaveLength(0);
    expect(masked).toHaveLength(1);
    expect(masked[0]).toMatchObject({ kind: "text" });
    expect(cards(rowsOf(entries([approval("r2", 3)]), 0))).toHaveLength(1);
  });

  it("draws nothing for an ask whose item id the protocol cannot carry, as main's projection does, and an emoji's whole (item 265b)", () => {
    // An ask's item id is its request id's (`clarify-<request id>`, reducer.ts), so a lone surrogate in one is in both: no card and no
    // words, with a generation or without one. A surrogate pair is one character, and its ask is drawn.
    const ask = (requestId: string, gen?: number) => ({ event: "clarify.request", request_id: requestId, question: "Which one?", choices: ["A", "B"], ...(gen ? { ask_gen: gen } : {}) });
    expect(rowsOf(entries([ask("q\uD83D")]), 0)).toEqual([]);
    expect(rowsOf(entries([ask("q\uDE00", 3)]), 0)).toEqual([]);
    expect(rowsOf(entries([ask("q\uD83D\uDE00")]), 0)).toMatchObject([{ kind: "text", itemId: "clarify-q\uD83D\uDE00" }]);
    expect(cards(rowsOf(entries([ask("q\uD83D\uDE00", 4)]), 0))).toHaveLength(1);
  });

  it("leaves out a choice the journal masked, keeps the others answerable, and refuses a press on the masked one", async () => {
    const ask = { event: "clarify.request", request_id: "q1", question: "Which key?", choices: ["hello", MASK], ask_gen: 5 };
    const [card] = cards(rowsOf(entries([ask]), 0)) as Extract<ViewItem, { kind: "ask" }>[];
    expect(card.options.map((o) => o.id)).toEqual(["c0", "other"]);
    const core = standIn(kept([ask]));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 7 });
    await settle();
    expect(await feed.answer(card.itemId, shownOf(feed, card.itemId), "c1")).toBe("unavailable");
    expect(core.answers).toHaveLength(0);
    expect(await feed.answer(card.itemId, shownOf(feed, card.itemId), "c0")).toBe("accepted");
    expect(core.answers[0]).toMatchObject({ answer: "hello" });
  });

  it(`says older history shows in main when only the newest ${FEED_ROWS} rows are kept, and not when every row fits`, async () => {
    const messages = (n: number) => kept(Array.from({ length: n }, (_, i) => ({ event: "message", id: `m${i}`, text: `t ${i}` })));
    const over = createCoreFeed("s1", standIn(messages(FEED_ROWS + 1)).reader, { later: (f) => f() });
    await settle();
    expect(over.getSnapshot().rows).toHaveLength(FEED_ROWS);
    expect(over.getSnapshot()).toMatchObject({ older: "in_main", cut: false, canOlder: false });
    const fits = createCoreFeed("s1", standIn(messages(FEED_ROWS)).reader, { later: (f) => f() });
    await settle();
    expect(fits.getSnapshot()).toMatchObject({ older: "none" });
  });
});

describe("the lane's rows while main is not answering", () => {
  const text = (itemId: string, words = itemId): ViewItem => ({ kind: "text", itemId, text: words });
  const ask = (itemId: string): ViewItem => ({ kind: "ask", askKind: "approval", itemId, requestId: `r-${itemId}`, title: "t", exactAction: "a", options: [], state: "open" } as unknown as ViewItem);

  it("keeps main's older rows, draws the fold's from where they meet, and keeps main's asks after it", () => {
    const main = [text("r-old"), text("q1"), text("m1", "four so f"), ask("a1"), text("act-9")];
    const fold = [text("q1"), text("m1", "four so far, and more"), text("act-2"), text("q2")];
    expect(withCore(main, fold)).toEqual([text("r-old"), ...fold, ask("a1")]);
  });

  // item 221g: the core names a turn's rows alike for main and the fold
  const run = "ct-0123456789abcdef";
  it("keeps a turn's row only main holds right after the row it followed, and draws a row both hold once, from the fold", () => {
    const main = [text("q1"), text(`${run}-4`, "Working"), text(`${run}-4-a`, "four so f"), text("m-old"), text("q2"), text(`${run}-5`, "Reading")];
    const fold = [text("q1"), text(`${run}-4`, "Worked 3s"), text("q2"), text("m2")];
    expect(withCore(main, fold)).toEqual([text("q1"), text(`${run}-4`, "Worked 3s"), text(`${run}-4-a`, "four so f"), text("q2"), text(`${run}-5`, "Reading"), text("m2")]);
  });

  it("leaves out a row of main's own count after the meeting point, as before, and keeps one the core named only once", () => {
    const main = [text("q1"), text("lane-t9"), text(`${run}-7-a`, "kept")];
    const fold = [text("q1"), text("q1"), text("ct-0123456789abcdef-x")];
    const got = withCore(main, fold);
    expect(got.filter((r) => r.itemId === `${run}-7-a`)).toHaveLength(1);
    expect(got.some((r) => r.itemId === "lane-t9")).toBe(false);
  });

  // item 221k: a lane the terminal helper keeps has its turns named by the core as well, `cl-` and sixteen digits of the lane
  const lane = "cl-f2b67f72a1d3ee5f";
  it("keeps a kept lane's row only main holds from the first of the lane's turns the fold names as the core does", () => {
    // the lane ran across the update: the journal holds its first two turns from before it, which the fold names by its own count, while
    // main holds them under the core's names, which a replay gave them
    const main = [text("q1"), text(`${lane}-1`, "Worked 2s"), text("m1"), text("q2"), text(`${lane}-2`, "Worked 3s"), text("q3"), text(`${lane}-3`, "Worked 1s"), text(`${lane}-3-a`, "kept")];
    const fold = [text("q1"), text("agent:journal-t1", "Worked 2s"), text("m1"), text("q2"), text("agent:journal-t2", "Worked 3s"), text("q3"), text(`${lane}-3`, "Worked 1s")];
    expect(withCore(main, fold).map((r) => r.itemId)).toEqual(["q1", "agent:journal-t1", "m1", "q2", "agent:journal-t2", "q3", `${lane}-3`, `${lane}-3-a`]);
  });

  it("keeps each kept lane's rows by that lane's own numbered turns, its numbers compared whole", () => {
    const other = "cl-00000000000000bb";
    const main = [text("q1"), text(`${lane}-9`), text(`${lane}-10`, "Reading"), text(`${other}-1`, "Working"), text(`${run}-2-a`, "kept")];
    expect(withCore(main, [text("q1"), text(`${lane}-9`)]).map((r) => r.itemId)).toEqual(["q1", `${lane}-9`, `${lane}-10`, `${run}-2-a`]);
    // the fold's first numbered turn of the lane is its tenth, so main's ninth may be one the fold holds under its own count
    expect(withCore([text("q1"), text(`${lane}-9`, "Reading")], [text("q1"), text(`${lane}-10`)]).map((r) => r.itemId)).toEqual(["q1", `${lane}-10`]);
  });

  it("puts the fold after all of main's rows when they share none, and draws main's alone when the fold has nothing", () => {
    const main = [text("r-1"), text("r-2")];
    expect(withCore(main, [text("q1")])).toEqual([...main, text("q1")]);
    expect(withCore(main, [])).toBe(main);
  });

  it(`draws at most ${FEED_ROWS} rows, the newest`, () => {
    const main = Array.from({ length: FEED_ROWS }, (_, i) => text(`r-${i}`));
    const got = withCore(main, [text("new")]);
    expect(got).toHaveLength(FEED_ROWS);
    expect(got.at(-1)).toEqual(text("new"));
    expect(got[0]).toEqual(text("r-1"));
  });
});

describe("the window's send, stop and an ask settled elsewhere, through the core (items 221d and 221e)", () => {
  const cards = (rows: readonly ViewItem[]) => rows.filter((r): r is Extract<ViewItem, { kind: "ask" }> => r.kind === "ask");
  const waiting = (ask: Record<string, unknown>) => kept([...turn(1, "four"), { event: "user.message", id: "local-2", text: "clean up" }, { event: "turn.start" }, ask]);
  const open = async (events: Delivered[], shown: number | null = 7) => {
    const display = shown ?? undefined;
    const core = standIn(events);
    let n = 0;
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display, commandId: () => `press-${++n}` });
    await settle();
    return { core, feed };
  };

  it("holds a send in the core for main, with the session, the display and a command id of its own for each press", async () => {
    const { core, feed } = await open(kept(turn(1, "four")));
    expect(await feed.send("and now this")).toBe("held");
    expect(await feed.send("and now this")).toBe("held");
    expect(core.calls.filter((c) => c.startsWith("core_lane_send"))).toEqual(["core_lane_send:s1:7:and now this", "core_lane_send:s1:7:and now this"]);
    // two presses are two sends the person made knowingly, each under its own id; a retry of one id is the shell's to settle once
    expect(core.sends).toEqual(["press-1", "press-2"]);
  });

  it.each([
    [{ status: "refused", code: "full" } as LaneReceipt, "full"],
    [{ status: "refused", code: "not_taken" } as LaneReceipt, "not_sent"],
    [{ status: "refused", code: "gone" } as LaneReceipt, "not_sent"],
    [{ status: "refused", code: "in_progress" } as LaneReceipt, "not_sent"],
  ])("says what the core said of a send: %o is %s", async (receipt, said) => {
    const { core, feed } = await open(kept(turn(1, "four")));
    core.sent = () => receipt;
    expect(await feed.send("hello")).toBe(said);
  });

  it("says a send whose answer was lost could not be confirmed, and one the shell refused before the core read it was not sent", async () => {
    const { core, feed } = await open(kept(turn(1, "four")));
    core.sent = () => Promise.reject(new Error("the connection to the app was lost"));
    expect(await feed.send("hello")).toBe("unconfirmed");
    core.sent = () => Promise.reject(NOT_SHOWN);
    expect(await feed.send("hello")).toBe("not_sent");
    // and nothing was sent again by itself
    expect(core.sends).toEqual(["press-1", "press-2"]);
  });

  it("sends nothing with no display to name, no words, or once the feed has ended", async () => {
    const { core, feed } = await open(kept(turn(1, "four")), null);
    expect(await feed.send("hello")).toBe("unavailable");
    const live = await open(kept(turn(1, "four")));
    expect(await live.feed.send("  \n")).toBe("unavailable");
    live.feed.stop();
    expect(await live.feed.send("hello")).toBe("unavailable");
    expect(await live.feed.stopTurn()).toBe("unavailable");
    expect([...core.sends, ...live.core.sends]).toEqual([]);
  });

  // a turn the core numbered 5 runs: its start is stamped, and no end has come
  const running = () => kept([...turn(1, "four").map((e) => (e.event === "turn.start" || e.event === "turn.end" ? { ...e, turn: 4 } : e)), { event: "user.message", id: "local-2", text: "go on" }, { event: "turn.start", turn: 5 }]);

  it.each([
    [{ status: "stopped" } as LaneReceipt, "stopped"],
    [{ status: "refused", code: "not_running" } as LaneReceipt, "nothing_to_stop"],
    [{ status: "refused", code: "ended" } as LaneReceipt, "ended"],
    [{ status: "refused", code: "not_shown" } as LaneReceipt, "not_stopped"],
  ])("stops the turn it shows running, by its number, and says what the core said: %o is %s", async (receipt, said) => {
    const { core, feed } = await open(running());
    core.stopped = () => receipt;
    expect(await feed.stopTurn()).toBe(said);
    expect(core.calls.filter((c) => c.startsWith("core_lane_stop"))).toEqual(["core_lane_stop:s1:7:5"]);
  });

  it("names the newest turn it was shown, and asks nothing when it shows none running", async () => {
    const { core, feed } = await open(running());
    // the turn ended, and the next began: a Stop now names the next one
    core.keep("s1", { event: "turn.end", outcome: "done", turn: 5 });
    expect(await feed.stopTurn()).toBe("nothing_to_stop");
    core.keep("s1", { event: "turn.start", turn: 6 });
    expect(await feed.stopTurn()).toBe("stopped");
    expect(core.calls.filter((c) => c.startsWith("core_lane_stop"))).toEqual(["core_lane_stop:s1:7:6"]);
    // a chat that exited runs no turn, nor does one whose start the core never numbered
    expect(runningTurn(kept([{ event: "turn.start", turn: 2 }, { event: "exit", code: 0, error: "" }]))).toBeNull();
    expect(runningTurn(kept([{ event: "turn.start" }]))).toBeNull();
  });

  it("says a stop whose answer was lost could not be confirmed", async () => {
    const { core, feed } = await open(running());
    core.stopped = () => Promise.reject(new Error("lost"));
    expect(await feed.stopTurn()).toBe("unconfirmed");
  });

  it("draws an ask the core decided elsewhere settled with what was chosen, and answers it no more", async () => {
    const { core, feed } = await open(waiting(approval("r1", 4)));
    expect([...feed.getSnapshot().asks]).toEqual(["approval-r1"]);
    // main's card, or a phone, decided it while main's page was away: the core's line names the exact ask
    core.keep("s1", { event: "ask.decided", request_id: "r1", ask_gen: 4, option: "deny" });
    expect(cards(feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "deny" }] });
    expect(feed.getSnapshot().asks.size).toBe(0);
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once")).toBe("unavailable");
    expect(core.answers).toEqual([]);
  });

  it("leaves an ask open when the core's line names another generation or another ask", async () => {
    const { core, feed } = await open(waiting(approval("r1", 4)));
    core.keep("s1", { event: "ask.decided", request_id: "r1", ask_gen: 3, option: "deny" });
    core.keep("s1", { event: "ask.decided", request_id: "r2", ask_gen: 4, option: "deny" });
    expect(cards(feed.getSnapshot().rows)[0]).toMatchObject({ state: "open" });
    expect([...feed.getSnapshot().asks]).toEqual(["approval-r1"]);
  });

  // item 221i: Kit's words under a command, kept by the core from main's page as an `ask.says` line
  it("draws Kit's line under the command once the core keeps it for that ask and generation, and the plain card without it", async () => {
    const { core, feed } = await open(waiting(approval("r1", 4)));
    const text = () => cards(feed.getSnapshot().rows)[0]!.exactAction;
    expect(text()).not.toContain("Kit says");
    const plainOptions = cards(feed.getSnapshot().rows)[0]!.options;
    // a line for another generation, or another ask, is no line of this ask
    core.keep("s1", { event: "ask.says", request_id: "r1", ask_gen: 3, says: ["Kit says: old"] });
    core.keep("s1", { event: "ask.says", request_id: "r2", ask_gen: 4, says: ["Kit says: other"] });
    expect(text()).not.toContain("Kit says");
    core.keep("s1", { event: "ask.says", request_id: "r1", ask_gen: 4, says: ["Kit says: this runs the build", 7, "", "Kit key: .env"] });
    const lines = text().split("\n");
    // under the command, before the folder, with what is not a line of text dropped
    expect(lines.indexOf("Kit says: this runs the build")).toBe(lines.indexOf("rm -rf build") + 1);
    expect(lines).toContain("Kit key: .env");
    expect(lines.indexOf("Kit key: .env")).toBeLessThan(lines.findIndex((l) => l.includes("/home/you/app")));
    // words only: the buttons are the plain card's, and the ask is answered as before
    expect(cards(feed.getSnapshot().rows)[0]!.options).toEqual(plainOptions);
    expect(await feed.answer("approval-r1", shownOf(feed, "approval-r1"), "once")).toBe("accepted");
  });

  it("draws no line of Kit's for an ask the core decided, and keeps what a masked line left masked", async () => {
    const { core, feed } = await open(waiting(approval("r1", 4)));
    core.keep("s1", { event: "ask.says", request_id: "r1", ask_gen: 4, says: [`Runs a script with ${MASK}`, "x".repeat(SAYS_UNITS + 40), "b", "c", "d"] });
    const lines = cards(feed.getSnapshot().rows)[0]!.exactAction.split("\n");
    expect(lines).toContain(`Runs a script with ${MASK}`);
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(SAYS_UNITS);
    expect(lines.filter((l) => l === "b" || l === "c" || l === "d")).toEqual(["b", "c"]);
    core.keep("s1", { event: "ask.decided", request_id: "r1", ask_gen: 4, option: "deny" });
    expect(cards(feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled" });
    expect(JSON.stringify(cards(feed.getSnapshot().rows)[0])).not.toContain("Runs a script");
  });

  it("draws a question the core decided with the words it was answered with, and an approval decided with a choice it does not offer as words", async () => {
    const asked = await open(waiting(question("q1", 2)));
    asked.core.keep("s1", { event: "ask.decided", request_id: "q1", ask_gen: 2, option: "answer", answer: "hi" });
    expect(cards(asked.feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "answered", label: "hi" }] });
    expect(asked.feed.getSnapshot().asks.size).toBe(0);
    // a line from before item 221e keeps no words: the answer is said to be in main, never made up
    const older = await open(waiting(question("q1", 2)));
    older.core.keep("s1", { event: "ask.decided", request_id: "q1", ask_gen: 2, option: "answer" });
    expect(cards(older.feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "answered", label: "shown in the main window" }] });
    // a structured answer (several questions in one ask, item 221f) reads as main's card reads it, how many of how many, with none of
    // the answers' own words; a structure the window cannot read is said to be in main
    const interview = await open(waiting(question("q1", 2)));
    interview.core.keep("s1", { event: "ask.decided", request_id: "q1", ask_gen: 2, option: "answer", answer: { a: "Blue", b: null, c: "[\"x\"]" } });
    expect(cards(interview.feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "answered", label: "2 of 3" }] });
    const strange = await open(waiting(question("q1", 2)));
    strange.core.keep("s1", { event: "ask.decided", request_id: "q1", ask_gen: 2, option: "answer", answer: { a: 7 } });
    expect(cards(strange.feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "answered", label: "shown in the main window" }] });
    const odd = await open(waiting(approval("r1", 4)));
    odd.core.keep("s1", { event: "ask.decided", request_id: "r1", ask_gen: 4, option: "always" });
    expect(cards(odd.feed.getSnapshot().rows)).toEqual([]);
    expect(odd.feed.getSnapshot().asks.size).toBe(0);
  });

  it("reads its own answer as its own, not as one from elsewhere, when the core's line follows it", async () => {
    const { core, feed } = await open(waiting(question("q1", 2)));
    const [card] = cards(feed.getSnapshot().rows);
    expect(await feed.answer(card!.itemId, shownOf(feed, card!.itemId), card!.options[0]!.id)).toBe("accepted");
    core.keep("s1", { event: "ask.decided", request_id: "q1", ask_gen: 2, option: "answer" });
    // the words it chose are its own to show; the core's line, which keeps none, does not replace them
    expect(cards(feed.getSnapshot().rows)[0]).toMatchObject({ state: "settled", options: [{ id: "answered", label: "hello" }] });
    expect(feed.getSnapshot().answers.notes).toEqual({});
  });
});

// Item 221j: a running turn's streamed words, which the journal never keeps, read from the core beside it and drawn where the core heard them.
describe("the running turn's words in the window", () => {
  const ID = "ct-00000000000000aa-1";
  const running = (): Record<string, unknown>[] => [
    { event: "user.message", id: "local-1", text: "clean the build" },
    { event: "turn.start", turn: 1, turn_id: ID },
  ];
  const words = (text: string, after = 0, cut = false): Streamed => ({ turn_id: ID, after, text, cut });
  /** The rows that hold `text`, each by its id. */
  const holding = (rows: readonly ViewItem[], text: string) => rows.filter((r) => r.kind === "text" && r.text.includes(text)).map((r) => r.itemId);
  const entries = (events: Record<string, unknown>[]): Entry[] => events.map((e, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + i + 1, event: e as Entry["event"] }));

  it("draws them on the turn's row as main does, a whole line at a time, and nothing for another turn or a point not reached", () => {
    const all = entries(running());
    const rows = rowsOf(withStream(all, words("Reading the files.\nFound the script.\nNow runn")));
    expect(holding(rows, "Reading the files.\nFound the script.")).toEqual([ID]);
    // the line still being written is not shown, as in main's chat
    expect(holding(rows, "Now runn")).toEqual([]);
    // another turn's words, or words after a point the window has not heard yet, go nowhere
    expect(withStream(all, { ...words("x\n"), turn_id: "ct-00000000000000aa-9" })).toBe(all);
    expect(withStream(all, words("x\n", 1))).toBe(all);
    expect(withStream(all, null)).toBe(all);
    // past the core's limit the newest come with the mark above them
    const cut = rowsOf(withStream(all, words("newest line\nnext\n", 0, true)));
    expect(holding(cut, "…\nnewest line\nnext")).toEqual([ID]);
  });

  // crpm9a (CodeRabbit on #1055): a row holds half what the core keeps, and the row kept its first words, so a long answer being written
  // showed its oldest lines and never its newest. A running turn's row now keeps its newest whole lines, with the mark above them.
  it("keeps a long running answer's newest whole lines in its row, with the mark above them, and an ended turn's first words", () => {
    const older = "an older line of the answer\n";
    const long = `${older.repeat(2000)}the newest line\nstill being writ`;
    const row = (events: Record<string, unknown>[]) => rowsOf(withStream(entries(events), words(long))).find((r) => r.itemId === ID);
    const live = row(running());
    const text = live?.kind === "text" ? live.text : "";
    expect(text.startsWith(`…\n${older}`)).toBe(true);
    expect(text.endsWith(`${older}the newest line`)).toBe(true);
    expect(byteLength(text)).toBeLessThanOrEqual(LIMITS.textBytes);
    expect(byteLength(text)).toBeGreaterThan(LIMITS.textBytes - older.length - 4);
    // one line longer than a row: its newest characters, after the mark, on a whole character
    const wide = rowsOf(withStream(entries(running()), words(`${"ก".repeat(LIMITS.textBytes)}\n`))).find((r) => r.itemId === ID);
    const wideText = wide?.kind === "text" ? wide.text : "";
    expect([wideText.startsWith("…ก"), byteLength(wideText) <= LIMITS.textBytes, /^…ก+$/.test(wideText)]).toEqual([true, true, true]);
    // a turn that has ended keeps its first words, as every other row does
    const ended = rowsOf(entries([...running(), { event: "delta", text: long }, { event: "turn.end", outcome: "stopped" }])).find((r) => r.itemId === ID);
    expect(ended?.kind === "text" && ended.text.endsWith("…")).toBe(true);
  });

  it("goes in after the point the core counted, so words after a tool call are not drawn before it", () => {
    const all = entries([...running(), { event: "tool.start", tool_id: "t1", name: "read", detail: "build.sh" }, { event: "tool.end", tool_id: "t1", ok: true }]);
    const shown = withStream(all, words("It is the cache.\n", 1));
    expect(shown.map((e) => (e.event as { event: string }).event)).toEqual(["user.message", "turn.start", "tool.start", "tool.end", "delta"]);
    expect(holding(rowsOf(shown), "It is the cache.")).toEqual([ID]);
  });

  it("reads them while the lane is drawn from the core and a turn runs, and stops reading when either ends", async () => {
    vi.useFakeTimers();
    const core = standIn(kept(running()));
    core.streamNow = () => words("Reading the files.\n");
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 3 });
    await vi.advanceTimersByTimeAsync(0);
    // no one draws the feed (main answers): nothing is read
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS * 3);
    expect(core.streamReads).toEqual([]);
    const off = feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(core.streamReads).toEqual(["s1:3"]);
    expect(holding(feed.getSnapshot().rows, "Reading the files.")).toEqual([ID]);
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(core.streamReads).toHaveLength(2);
    // main answers again: the reads stop
    off();
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS * 3);
    expect(core.streamReads).toHaveLength(2);
    // drawn again, and the turn ends: one read in flight at most, then none
    feed.subscribe(() => {});
    core.keep("s1", { event: "turn.end", outcome: "done", turn: 1, turn_id: ID });
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS * 3);
    expect(core.streamReads).toHaveLength(2);
    feed.stop();
  });

  it("reads the words of a kept lane's turn that runs across a restart of the app, whose start is in the run before", async () => {
    vi.useFakeTimers();
    const LANE = "cl-f2b67f72a1d3ee5f-1";
    // this run holds only the markers of the lane's attach: the journal already held the turn's start, from the run before
    const core = standIn([{ ...at(1, { event: "session.kept", history_missing: false, adopted: true }), seq: 3 }, { ...at(2, { event: "session.live" }), seq: 4 }]);
    core.older = [
      { cursor: 1, session: "s1", seq: 1, at: T0, event: { event: "user.message", id: "local-1", text: "clean the build" } },
      { cursor: 2, session: "s1", seq: 2, at: T0 + 1, event: { event: "turn.start", turn_id: LANE } },
    ];
    core.streamNow = () => ({ turn_id: LANE, after: 0, text: "Still reading the files.\n", cut: false });
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 3 });
    feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(core.calls).toContain("journal_read:3");
    expect(core.streamReads).toEqual(["s1:3"]);
    expect(holding(feed.getSnapshot().rows, "Still reading the files.")).toEqual([LANE]);
    feed.stop();
  });

  it("reads no words of a chat of the app's own whose turn started in the run before, which ended it", async () => {
    vi.useFakeTimers();
    // the app stopped in the middle of the turn, so the journal holds its start and no end, and this run has not spoken of it
    const core = standIn([{ ...at(1, { event: "user.message", id: "local-2", text: "and the tests" }), seq: 3 }]);
    core.older = [
      { cursor: 1, session: "s1", seq: 1, at: T0, event: { event: "user.message", id: "local-1", text: "clean the build" } },
      { cursor: 2, session: "s1", seq: 2, at: T0 + 1, event: { event: "turn.start", turn_id: ID } },
    ];
    core.streamNow = () => words("Words of a turn long gone.\n");
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 3 });
    feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS * 3);
    expect(core.calls).toContain("journal_read:3");
    expect(core.streamReads).toEqual([]);
    expect(holding(feed.getSnapshot().rows, "Words of a turn long gone.")).toEqual([]);
    feed.stop();
  });

  it("reads nothing with no display to name", async () => {
    vi.useFakeTimers();
    const core = standIn(kept(running()));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f() });
    feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS * 3);
    expect(core.streamReads).toEqual([]);
    feed.stop();
  });

  it("gives way to the final words with no blink and no row drawn twice", async () => {
    vi.useFakeTimers();
    const core = standIn(kept(running()));
    core.streamNow = () => words("Reading the files.\nFound it.\n");
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 3 });
    feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(holding(feed.getSnapshot().rows, "Found it.")).toEqual([ID]);
    // the core moved the words into the message, and the window reads before its subscription brings the message: the words stay
    core.streamNow = () => null;
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(holding(feed.getSnapshot().rows, "Found it.")).toEqual([ID]);
    // the message comes: its row holds the words, and the turn's row no longer does
    core.keep("s1", { event: "message", id: "m1", text: "Reading the files.\nFound it." });
    expect(holding(feed.getSnapshot().rows, "Found it.")).toEqual(["m1"]);
    core.keep("s1", { event: "turn.end", outcome: "done", turn: 1, turn_id: ID });
    expect(holding(feed.getSnapshot().rows, "Found it.")).toEqual(["m1"]);
    feed.stop();
  });

  it("keeps a stopped turn's words as main's kept answer, under the row id main's store gives it, drawn once beside main's snapshot", async () => {
    vi.useFakeTimers();
    const core = standIn(kept(running()));
    core.streamNow = () => words("First step done.\nSecond half");
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 3 });
    feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    core.streamNow = () => null;
    core.keep("s1", { event: "turn.end", outcome: "interrupted", turn: 1, turn_id: ID });
    const rows = feed.getSnapshot().rows;
    expect(holding(rows, "First step done.")).toEqual([`${ID}-a`]);
    // main's snapshot from before it went holds the same kept answer: one row, the fold's
    const mainRows: ViewItem[] = [{ kind: "text", itemId: "local-1", text: "clean the build" }, { kind: "text", itemId: `${ID}-a`, text: "First step done." }];
    expect(holding(withCore(mainRows, rows), "First step done.")).toEqual([`${ID}-a`]);
    feed.stop();
  });

  it("drops a late answer from before the feed stopped, or from a read that was let go", async () => {
    vi.useFakeTimers();
    const core = standIn(kept(running()));
    let release: (s: Streamed | null) => void = () => {};
    core.streamNow = () => new Promise<Streamed | null>((done) => (release = done));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 3 });
    const off = feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(core.streamReads).toHaveLength(1);
    const late = release;
    // main answered again (no one draws the feed), then went once more: a new read goes out, and answers first
    off();
    feed.subscribe(() => {});
    core.streamNow = () => words("newer words\n");
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(holding(feed.getSnapshot().rows, "newer words")).toEqual([ID]);
    // the read that was let go answers last, with older words: they change nothing
    late(words("older words\n"));
    await vi.advanceTimersByTimeAsync(0);
    expect(holding(feed.getSnapshot().rows, "older words")).toEqual([]);
    expect(holding(feed.getSnapshot().rows, "newer words")).toEqual([ID]);
    // and an answer that comes after the feed stopped changes nothing either
    core.streamNow = () => new Promise<Streamed | null>((done) => (release = done));
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    const before = feed.getSnapshot();
    feed.stop();
    release(words("after the stop\n"));
    await vi.advanceTimersByTimeAsync(0);
    expect(feed.getSnapshot()).toBe(before);
  });

  it("keeps the words it had when a read fails", async () => {
    vi.useFakeTimers();
    const core = standIn(kept(running()));
    core.streamNow = () => words("Kept words.\n");
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 3 });
    feed.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    core.streamNow = () => Promise.reject(new Error(NOT_SHOWN));
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(holding(feed.getSnapshot().rows, "Kept words.")).toEqual([ID]);
    // and reads again after it
    core.streamNow = () => words("Kept words.\nMore.\n");
    await vi.advanceTimersByTimeAsync(STREAM_POLL_MS);
    expect(holding(feed.getSnapshot().rows, "Kept words.\nMore.")).toEqual([ID]);
    feed.stop();
  });
});

// Item 221l: a kept lane's running turn has a `cl-` row id and no numeric `turn`, and may start in an older page across a restart.
describe("coreFeed kept-lane Stop (item 221l)", () => {
  const CL1 = "cl-0123456789abcdef-1";
  const CL2 = "cl-0123456789abcdef-2";
  const CL3 = "cl-0123456789abcdef-3";

  it.each([
    [{ status: "stopped" } as LaneReceipt, "stopped"],
    [{ status: "refused", code: "not_running" } as LaneReceipt, "nothing_to_stop"],
    [{ status: "refused", code: "ended" } as LaneReceipt, "ended"],
    [{ status: "refused", code: "not_shown" } as LaneReceipt, "not_stopped"],
    [{ status: "refused", code: "not_taken" } as LaneReceipt, "not_stopped"],
    [{ status: "refused", code: "gone" } as LaneReceipt, "not_stopped"],
  ])("stops a kept lane's running turn by its cl- row id and maps %o to %s", async (receipt, said) => {
    const core = standIn(kept([{ event: "user.message", id: "local-1", text: "go" }, { event: "turn.start", turn_id: CL1 }]));
    core.stopped = () => receipt;
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 7 });
    await now();
    await now();
    expect(await feed.stopTurn()).toBe(said);
    expect(core.calls.filter((c) => c.startsWith("core_lane_stop"))).toEqual([`core_lane_stop:s1:7:${CL1}`]);
    feed.stop();
  });

  it("stops nothing after a kept turn ends or exits, and names the next kept turn once it begins", async () => {
    const core = standIn(kept([{ event: "turn.start", turn_id: CL1 }]));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 7 });
    await now();
    await now();
    core.keep("s1", { event: "turn.end", outcome: "done", turn_id: CL1 });
    expect(await feed.stopTurn()).toBe("nothing_to_stop");
    core.keep("s1", { event: "turn.start", turn_id: CL2 });
    expect(await feed.stopTurn()).toBe("stopped");
    core.keep("s1", { event: "exit", code: 0, error: "" });
    expect(await feed.stopTurn()).toBe("nothing_to_stop");
    expect(core.calls.filter((c) => c.startsWith("core_lane_stop"))).toEqual([`core_lane_stop:s1:7:${CL2}`]);
    feed.stop();
  });

  it("stops a kept lane's turn whose start sits in an older page across a restart, and ignores an older local turn", async () => {
    // Kept lane: turn started before this run of the app (in `older`), still running now.
    const core = standIn([]);
    core.older = [
      { cursor: 1, session: "s1", seq: 1, at: T0 + 1, event: { event: "user.message", id: "local-1", text: "long job" } as Entry["event"] },
      { cursor: 2, session: "s1", seq: 2, at: T0 + 2, event: { event: "turn.start", turn_id: CL3 } as Entry["event"] },
    ];
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 7 });
    await now();
    await now();
    await now();
    expect(await feed.stopTurn()).toBe("stopped");
    expect(core.calls.filter((c) => c.startsWith("core_lane_stop"))).toEqual([`core_lane_stop:s1:7:${CL3}`]);
    // Once this run records the turn's end, Stop asks nothing.
    core.keep("s1", { event: "turn.end", outcome: "interrupted", turn_id: CL3 });
    expect(await feed.stopTurn()).toBe("nothing_to_stop");
    expect(core.calls.filter((c) => c.startsWith("core_lane_stop"))).toHaveLength(1);
    feed.stop();

    // Local chat: a numeric turn left open in `older` ended with the previous app process and must never be stopped.
    const localCore = standIn([]);
    localCore.older = [
      { cursor: 1, session: "s1", seq: 1, at: T0 + 1, event: { event: "turn.start", turn: 4, turn_id: "ct-0123456789abcdef-4" } as Entry["event"] },
    ];
    const localFeed = createCoreFeed("s1", localCore.reader, { later: (f) => f(), display: 7 });
    await now();
    await now();
    await now();
    expect(await localFeed.stopTurn()).toBe("nothing_to_stop");
    expect(localCore.calls.filter((c) => c.startsWith("core_lane_stop"))).toEqual([]);
    localFeed.stop();
  });

  it("refuses malformed or non-cl row ids and does not reach past an unnumbered turn start into an older kept turn", async () => {
    const core = standIn(kept([{ event: "turn.start", turn_id: "cl-nothex-1" }]));
    const feed = createCoreFeed("s1", core.reader, { later: (f) => f(), display: 7 });
    await now();
    await now();
    expect(await feed.stopTurn()).toBe("nothing_to_stop");
    // A ct- turn_id without a numeric turn is not a kept lane turn.
    core.keep("s1", { event: "turn.start", turn_id: "ct-0123456789abcdef-1" });
    expect(await feed.stopTurn()).toBe("nothing_to_stop");
    // A kept turn start in older must not be matched behind an unnumbered newer turn.start in this run.
    const core2 = standIn([{ cursor: 3, session: "s1", seq: 3, at: T0 + 3, event: { event: "turn.start" } as Delivered["event"], replay: false }]);
    core2.older = [{ cursor: 1, session: "s1", seq: 1, at: T0 + 1, event: { event: "turn.start", turn_id: CL1 } as Entry["event"] }];
    const feed2 = createCoreFeed("s1", core2.reader, { later: (f) => f(), display: 7 });
    await now();
    await now();
    await now();
    expect(await feed2.stopTurn()).toBe("nothing_to_stop");
    expect([...core.calls, ...core2.calls].filter((c) => c.startsWith("core_lane_stop"))).toEqual([]);
    feed.stop();
    feed2.stop();
  });
});
