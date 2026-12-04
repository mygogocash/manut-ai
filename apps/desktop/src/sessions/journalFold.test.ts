// Item 217: a journal folded into a chat's messages. The real agent streams (state/__fixtures__/real-agent-replay.json, each one
// recorded through its Rust adapter) are what a journal holds of a chat, less the streamed `delta` pieces the core never keeps, so
// folding them must give exactly the messages the live chat showed.
import { describe, expect, it } from "vitest";
import replays from "../state/__fixtures__/real-agent-replay.json";
import { initialState, reduce, type Action, type AppState } from "../state/store";
import type { BridgeEvent } from "../lib/protocol";
import { foldJournal, newerThan, olderThan } from "./journalFold";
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
    expect(got.map((m) => [m.id, m.text])).toEqual([["pi-m1#1", "first run, updated"], ["pi-m1", "second run"]]);
    expect(olderThan(got, ["pi-m1"]).map((m) => m.text)).toEqual(["first run, updated"]);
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
