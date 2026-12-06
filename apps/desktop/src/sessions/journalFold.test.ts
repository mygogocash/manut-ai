// Item 217: a journal folded into a chat's messages. The real agent streams (state/__fixtures__/real-agent-replay.json, each one
// recorded through its Rust adapter) are what a journal holds of a chat, less the streamed `delta` pieces the core never keeps, so
// folding them must give exactly the messages the live chat showed.
import { describe, expect, it } from "vitest";
import replays from "../state/__fixtures__/real-agent-replay.json";
import { initialState, reduce, type Action, type AppState } from "../state/store";
import type { BridgeEvent } from "../lib/protocol";
import { foldJournal, journalHeldIds, newerThan, olderThan } from "./journalFold";
import type { Entry } from "./journalProtocol.gen";

type Replay = { name: string; agent: string; events: Record<string, unknown>[] };
const T0 = 1_800_000_000_000;

const entries = (events: Record<string, unknown>[]): Entry[] =>
  events.map((event, i) => ({ cursor: i + 1, session: "s1", seq: i + 1, at: T0 + (i + 1) * 100, event: event as Entry["event"] }));

/** What the live chat showed: every event through the reducer, deltas included, as the page heard them. */
function live(events: Record<string, unknown>[]) {
  const key = "agent:s1";
  let s: AppState = reduce(initialState(), { type: "chat.opened", bot: key, res: { session_id: key, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: T0 });
  events.forEach((ev, i) => {
    s = reduce(s, { type: "event", ev: { ...ev, bot: key } as unknown as BridgeEvent, now: T0 + (i + 1) * 100 } as Action);
  });
  return s.chats[key].messages.filter((m) => m.text).map((m) => ({ id: m.id, role: m.role, text: m.text }));
}

describe("a journal folded into a chat", () => {
  for (const r of replays as Replay[]) {
    it(`${r.name}: the journal, without its deltas, draws the messages the live chat showed`, () => {
      const kept = r.events.filter((e) => e.event !== "delta");
      expect(foldJournal(entries(kept)).map(({ id, role, text }) => ({ id, role, text }))).toEqual(live(r.events));
    });
  }

  it("draws what the person sent with the agent's answers, in order, each at the time it was kept", () => {
    const got = foldJournal(entries([
      { event: "user.message", id: "local-1", text: "what is 2+2?" },
      { event: "turn.start" },
      { event: "message", id: "m1", text: "4" },
      { event: "turn.end", outcome: "done" },
      { event: "user.message", id: "local-2", text: "and 3+3?" },
      { event: "turn.start" },
      { event: "message", id: "m2", text: "6" },
      { event: "turn.end", outcome: "done" },
    ]));
    expect(got.map((m) => [m.role, m.id, m.text])).toEqual([
      ["user", "local-1", "what is 2+2?"],
      ["assistant", "m1", "4"],
      ["user", "local-2", "and 3+3?"],
      ["assistant", "m2", "6"],
    ]);
    expect(got[0].ts).toBe((T0 + 100) / 1000);
  });

  it("keeps two answers apart that two process runs numbered alike, the newest under the id the chat holds", () => {
    const got = foldJournal(entries([
      { event: "turn.start" },
      { event: "message", id: "pi-m1", text: "first run" },
      { event: "message", id: "pi-m1", text: "first run, updated" },
      { event: "turn.end", outcome: "done" },
      { event: "exit", code: 0 },
      { event: "turn.start" },
      { event: "message", id: "pi-m1", text: "second run" },
      { event: "turn.end", outcome: "done" },
    ]));
    expect(got.map((m) => [m.id, m.text])).toEqual([["pi-m1#4", "first run, updated"], ["pi-m1", "second run"]]);
    expect(olderThan(got, ["pi-m1"]).map((m) => m.text)).toEqual(["first run, updated"]);
  });

  it("keeps an earlier answer's id when a cut takes its first chunk, so a snapshot's anchor is still found", () => {
    const all = entries([
      { event: "turn.start" },
      { event: "message", id: "pi-m1", text: "first run, part one" },
      { event: "message", id: "pi-m1", text: "first run, updated" },
      { event: "turn.end", outcome: "done" },
      { event: "exit", code: 0 },
      { event: "turn.start" },
      { event: "message", id: "pi-m1", text: "second run" },
      { event: "turn.end", outcome: "done" },
    ]);
    const whole = foldJournal(all);
    // compaction removes by sequence: the first chunk goes, the second stays
    const cut = foldJournal(all.filter((e) => e.seq !== 2));
    expect(cut.map((m) => m.id)).toEqual(whole.map((m) => m.id));
    expect(olderThan(cut, journalHeldIds(["r-pi-m1#4", "r-pi-m1"])).map((m) => m.id)).toEqual([]);
  });

  it("leaves out asks of a run that is over, the exit and the session's notes, and a person's message with no id", () => {
    const got = foldJournal(entries([
      { event: "session.info", model: "x" },
      { event: "user.message", id: "", text: "lost" },
      { event: "turn.start" },
      { event: "approval.request", request_id: "r1", title: "Allow Write?", choices: ["deny", "once"] },
      { event: "exit", code: 1, error: "gone" },
    ]));
    expect(got).toEqual([]);
  });

  it("puts above a restored chat only what comes before the first message it shows", () => {
    const folded = foldJournal(entries([
      { event: "user.message", id: "a", text: "1" },
      { event: "message", id: "b", text: "2" },
      { event: "user.message", id: "c", text: "3" },
      { event: "message", id: "d", text: "4" },
    ]));
    expect(olderThan(folded, ["c", "d"]).map((m) => m.id)).toEqual(["a", "b"]);
    expect(olderThan(folded, ["a", "b", "c", "d"])).toEqual([]);
    expect(olderThan(folded, []).map((m) => m.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("finds a chat's own messages by their whole run when an earlier run of the app used the same ids", () => {
    // two runs of the app, each numbering the person's messages from local-s1; the snapshot is of the second
    const folded = foldJournal(entries([
      { event: "user.message", id: "local-s1", text: "old 1" },
      { event: "message", id: "m1", text: "old answer 1" },
      { event: "user.message", id: "local-s2", text: "old 2" },
      { event: "message", id: "m2", text: "old answer 2" },
      { event: "user.message", id: "local-s1", text: "new 1" },
      { event: "message", id: "m3", text: "new answer 1" },
      { event: "user.message", id: "local-s2", text: "new 2" },
    ]));
    expect(olderThan(folded, ["local-s1", "m3", "local-s2"]).map((m) => m.text)).toEqual(["old 1", "old answer 1", "old 2", "old answer 2"]);
  });

  it("leaves out a steer the agent refused, and only the one the drop followed, not a later message that reused its id", () => {
    const got = foldJournal(entries([
      { event: "user.message", id: "local-1", text: "refused steer" },
      { event: "message.dropped", id: "local-1" },
      { event: "user.message", id: "local-2", text: "taken steer" },
      { event: "message.taken", id: "local-2" },
      { event: "user.message", id: "local-1", text: "same id, new run" },
    ]));
    expect(got.map((m) => m.text)).toEqual(["taken steer", "same id, new run"]);
  });

  it("anchors on the first id the journal can hold, so a leading attachment bubble keeps the older history", () => {
    const folded = foldJournal(entries([
      { event: "user.message", id: "old", text: "old" },
      { event: "message", id: "m1", text: "kept" },
    ]));
    const held = journalHeldIds(["local-f7", "r-r-m1"]);
    expect(held).toEqual(["m1"]);
    expect(olderThan(folded, held).map((m) => m.text)).toEqual(["old"]);
    // the unfiltered ids found no anchor: this is what lost the history before
    expect(olderThan(folded, ["local-f7", "m1"])).toEqual([]);
  });

  it("puts nothing above a chat whose messages the page of the journal does not reach", () => {
    const folded = foldJournal(entries([
      { event: "user.message", id: "x", text: "newer than the chat" },
      { event: "message", id: "y", text: "newer still" },
    ]));
    expect(olderThan(folded, ["not-here"])).toEqual([]);
  });
});

describe("newerThan", () => {
  it("gives what comes after the last message a chat shows, and nothing when none is shared", () => {
    const folded = foldJournal(entries([
      { event: "user.message", id: "a", text: "1" },
      { event: "message", id: "b", text: "2" },
      { event: "user.message", id: "c", text: "3" },
      { event: "message", id: "d", text: "4" },
    ]));
    expect(newerThan(folded, ["a", "b", "c"]).map((m) => m.id)).toEqual(["d"]);
    expect(newerThan(folded, ["a", "b", "c", "d"])).toEqual([]);
    expect(newerThan(folded, [])).toEqual([]);
  });
});

describe("compaction and the suffix of a renamed answer", () => {
  const run = (text: string) => [
    { event: "turn.start" },
    { event: "message", id: "acp-m1", text },
    { event: "turn.end", outcome: "done" },
  ];
  const all = entries([...run("one"), ...run("two"), ...run("three")]);

  it("keeps the id of a middle run when compaction drops the run before it", () => {
    const ids = foldJournal(all).map((m) => m.id);
    const middle = ids[1]!;
    expect(ids[2]).toBe("acp-m1");
    // the first run is compacted away; entries keep the sequence they were journalled with
    const after = foldJournal(all.slice(3)).map((m) => m.id);
    expect(after).toEqual([middle, "acp-m1"]);
  });

  it("draws the journal below a chat that holds nothing of it, once compaction removed every message the chat held", () => {
    const folded = foldJournal(entries([{ event: "user.message", id: "x", text: "1" }, { event: "message", id: "y", text: "2" }]));
    expect(newerThan(folded, ["gone-1", "gone-2"]).map((m) => m.id)).toEqual(["x", "y"]);
    expect(olderThan(folded, ["gone-1", "gone-2"])).toEqual([]);
  });

  it("draws nothing below a chat from a journal older than it, and what was kept after the chat's newest message", () => {
    // journal appends failed while snapshot saves went on: the journal holds only messages older than the snapshot's
    const folded = foldJournal(entries([{ event: "user.message", id: "x", text: "1" }, { event: "message", id: "y", text: "2" }]));
    expect(newerThan(folded, ["s-1", "s-2"], T0 / 1000 + 10)).toEqual([]);
    // a journal that was compacted past the snapshot holds newer messages only, and all of them go below
    expect(newerThan(folded, ["s-1", "s-2"], T0 / 1000).map((m) => m.id)).toEqual(["x", "y"]);
    // an anchor found settles it, whatever the boundary says
    expect(newerThan(folded, ["x"], T0 / 1000 + 10).map((m) => m.id)).toEqual(["y"]);
  });
});

describe("journalHeldIds and a recovered prompt's suffix", () => {
  it("strips the time suffix a recovered prompt's repeated id carries, so the next restore still finds its anchor", () => {
    expect(journalHeldIds(["r-local-s1~1800000001000", "r-m3"])).toEqual(["local-s1", "m3"]);
    // message times are seconds with a fraction, and the writer uses them as they are
    expect(journalHeldIds(["r-local-s1~1800000001.5", "r-m3"])).toEqual(["local-s1", "m3"]);
  });
});
