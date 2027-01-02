// What the line in a chat says of a job that was given out there (given.ts, item 383c3a): from the job as the runtime lists it, and never more
// than that. A job nobody can see is not said to go on, a job that is not listed is said to begin only while that can still be true, and
// "Nothing was sent" is said only where the runtime is certain of it.
import { describe, expect, it } from "vitest";
import type { JobRow, JobStage } from "../../runtime/mission";
import { givenNow, hearGiven, STARTING_MS, startGiven, stopNow, WATCHED_MS, worthReading, type GivenNow, type GivenTold } from "./given";

const NOW = 1_800_000_000_000;
const GIVEN = { member: "nam", ts: NOW / 1000 - 30 };
const row = (stage: JobStage, over: Partial<JobRow> = {}): JobRow => ({ id: "j1", title: "Replies", bot: "nam", stage, at: NOW / 1000 - 19, ...over });
const now = (r: JobRow | undefined, over: Partial<Parameters<typeof givenNow>[0]> = {}) => givenNow({ line: GIVEN, row: r, unseen: false, answered: null, nowMs: NOW, ...over });
/** The parts of the answer a case is about. */
const said = (n: GivenNow | null) => n && { who: n.who, say: n.say, dot: n.dot, face: n.face, way: n.way, stops: n.stops };

describe("a job that is listed", () => {
  it("is said to go on, since when, with the way to watch it and Stop", () => {
    expect(now(row("working"))).toEqual({ who: "nam", say: "given.working", dot: "run", face: "work", since: NOW - 19_000, took: null, way: "watch", stops: true, mark: "goes" });
  });

  it("is said to go on while a yes of the person's is carried out, which nobody stops half way", () => {
    expect(said(now(row("approved")))).toEqual({ who: "nam", say: "given.working", dot: "run", face: "work", way: "watch", stops: false });
  });

  const ends: [JobRow, ReturnType<typeof said>][] = [
    [row("proposed"), { who: "nam", say: "given.asks", dot: "ask", face: "ask", way: "look", stops: false }],
    [row("paused"), { who: "nam", say: "canvas.tag.paused", dot: null, face: "paused", way: "steps", stops: false }],
    [row("drafted"), { who: "nam", say: "given.drafted", dot: null, face: "done", way: "draft", stops: false }],
    [row("checked"), { who: "nam", say: "given.done", dot: null, face: "done", way: "steps", stops: false }],
    [row("sent"), { who: "nam", say: "job.step.sent", dot: null, face: "done", way: "steps", stops: false }],
    [row("partly"), { who: "nam", say: "job.step.partly", dot: null, face: "idle", way: "steps", stops: false }],
    [row("failed"), { who: "nam", say: "given.failed", dot: "bad", face: "idle", way: "why", stops: false }],
    [row("unconfirmed"), { who: "nam", say: "given.unconfirmed", dot: "ask", face: "idle", way: "steps", stops: false }],
    [row("cancelled", { unsent: true }), { who: "nam", say: "given.stopped", dot: null, face: "idle", way: "steps", stops: false }],
    // the runtime cannot tell, so the line does not say that nothing went out
    [row("cancelled"), { who: "nam", say: "canvas.tag.stopped", dot: null, face: "idle", way: "steps", stops: false }],
  ];
  it.each(ends)("says how it stands, with one way on: $stage", (r, expected) => {
    const n = now(r);
    expect(said(n)).toEqual(expected);
    // the clock is for work that goes on
    expect(n?.since).toBeNull();
    expect(n?.mark).toBe(r.stage);
  });

  it("says how long it took once it has ended, where the runtime knows", () => {
    expect(now(row("drafted", { tookSeconds: 40 }))?.took).toBe(40);
    expect(now(row("drafted", { tookSeconds: null }))?.took).toBeNull();
    expect(now(row("drafted"))?.took).toBeNull();
    // a run that went on after an earlier one ended has a time of its own, which is not how long the job took
    expect(now(row("working", { tookSeconds: 40 }))?.took).toBeNull();
    expect(now(row("proposed", { tookSeconds: 40 }))?.took).toBeNull();
  });

  it("names whom it went on to, when the member it was given to passed it on", () => {
    expect(said(now(row("working", { bot: "pim" })))).toMatchObject({ who: "pim", say: "given.working" });
    expect(said(now(row("drafted", { bot: "pim" })))).toMatchObject({ who: "pim", say: "given.drafted" });
  });

  it("is still getting started while no run of it has begun, which the runtime lists under Manut", () => {
    expect(now(row("working", { bot: "buddy" }))).toEqual({ who: "nam", say: "canvas.starting", dot: "run", face: "work", since: null, took: null, way: "watch", stops: true, mark: "goes" });
    // one that ended without a run is still the member's it was given to: Manut did none of it
    expect(said(now(row("cancelled", { bot: "buddy", unsent: true })))).toMatchObject({ who: "nam", say: "given.stopped" });
  });

  it("read by Show older is told as it stood then: how it ended, and never that it goes on, waits or is held", () => {
    for (const stage of ["working", "approved", "proposed", "paused"] as const) expect(now(row(stage, { older: true })), stage).toBeNull();
    expect(said(now(row("drafted", { older: true })))).toMatchObject({ say: "given.drafted", way: "draft" });
  });

  it("shows plain status copy when run history older than 30 days was pruned on the service (383h)", () => {
    for (const older of [undefined, true as const]) {
      const n = now(row("checked", { bot: "buddy", historyPruned: true, ...(older ? { older } : {}) }));
      expect(n).toEqual({
        who: "nam",
        say: "given.pruned",
        dot: null,
        face: null,
        since: null,
        took: null,
        way: null,
        stops: false,
        mark: null,
      });
      expect(worthReading(GIVEN, row("checked", { bot: "buddy", historyPruned: true, ...(older ? { older } : {}) }), false, NOW)).toBe(false);
    }
  });
});

describe("a job that is not listed", () => {
  it("is getting started while the line is new, with nothing to press", () => {
    expect(now(undefined)).toEqual({ who: "nam", say: "canvas.starting", dot: "run", face: "work", since: null, took: null, way: null, stops: false, mark: "goes" });
  });

  it("is not spoken of once it should have been listed", () => {
    const at = (ms: number) => ({ line: { member: "nam", ts: (NOW - ms) / 1000 } });
    expect(now(undefined, at(STARTING_MS - 1_000))).not.toBeNull();
    expect(now(undefined, at(STARTING_MS))).toBeNull();
    expect(now(undefined, at(30 * 86_400_000))).toBeNull();
  });
});

describe("while nobody can see how the work goes", () => {
  it("says that, with no clock and no dot, and keeps the way to it and Stop, which is kept until it can go", () => {
    expect(now(row("working"), { unseen: true })).toEqual({ who: "nam", say: "given.lost", dot: null, face: null, since: null, took: null, way: "watch", stops: true, mark: null });
    expect(now(row("working", { bot: "buddy" }), { unseen: true })).toMatchObject({ who: "nam", say: "given.lost", stops: true });
    expect(now(undefined, { unseen: true })).toMatchObject({ who: "nam", say: "given.lost", way: null, stops: false });
  });

  it("still says how a job ended, and what waited, as it was last seen", () => {
    for (const stage of ["drafted", "checked", "failed", "cancelled", "proposed", "paused"] as const) expect(said(now(row(stage), { unseen: true })), stage).toEqual(said(now(row(stage))));
  });
});

describe("a Stop that was answered while the list still has the job from before it", () => {
  it("says what was answered, and offers no second Stop", () => {
    expect(now(row("working"), { answered: "stopped" })).toEqual({ who: "nam", say: "canvas.tag.stopped", dot: null, face: "idle", since: null, took: null, way: "steps", stops: false, mark: null });
    expect(now(row("working"), { answered: "already" })).toMatchObject({ say: "job.stopAlready", since: null, way: "steps", stops: false });
    expect(now(row("working"), { answered: "stopped", unseen: true })).toMatchObject({ say: "canvas.tag.stopped", stops: false });
    // the person's yes came between the press and the answer: the Stop was answered all the same
    expect(now(row("approved"), { answered: "stopped" })).toMatchObject({ say: "canvas.tag.stopped", way: "steps", stops: false });
  });

  it("gives way to the list as soon as that says how the job ended", () => {
    expect(said(now(row("cancelled", { unsent: true }), { answered: "stopped" }))).toMatchObject({ say: "given.stopped" });
    expect(said(now(row("drafted"), { answered: "already" }))).toMatchObject({ say: "given.drafted", way: "draft" });
  });
});

describe("when the list is worth reading again in a moment", () => {
  const worth = (r: JobRow | undefined, line = GIVEN, failed = false) => worthReading(line, r, failed, NOW);

  it("is while a job of a line goes on or is not listed yet, and not for one that ended or waits", () => {
    expect(worth(row("working"))).toBe(true);
    expect(worth(row("approved"))).toBe(true);
    expect(worth(undefined)).toBe(true);
    for (const stage of ["proposed", "paused", "sent", "checked", "failed", "unconfirmed", "cancelled", "partly", "drafted"] as const) expect(worth(row(stage)), stage).toBe(false);
  });

  it("ends for a job that is never listed, one from an older page, and one that has gone on for long", () => {
    expect(worth(undefined, { member: "nam", ts: (NOW - STARTING_MS) / 1000 })).toBe(false);
    expect(worth(row("working", { older: true }))).toBe(false);
    expect(worth(row("working", { at: (NOW - WATCHED_MS + 1_000) / 1000 }))).toBe(true);
    // the runtime reads by itself about once a minute, which is often enough for work of that length
    expect(worth(row("working", { at: (NOW - WATCHED_MS) / 1000 }))).toBe(false);
  });

  it("goes on after a read that failed however long the job has gone on, or the line would keep saying that it cannot be seen", () => {
    const long = row("working", { at: (NOW - WATCHED_MS * 6) / 1000 });
    expect(worth(long)).toBe(false);
    expect(worth(long, GIVEN, true)).toBe(true);
    // with nothing of it to see again, it is left alone
    expect(worth(row("drafted"), GIVEN, true)).toBe(false);
    expect(worth({ ...long, older: true }, GIVEN, true)).toBe(false);
    expect(worth(undefined, { member: "nam", ts: (NOW - STARTING_MS) / 1000 }, true)).toBe(false);
  });
});

describe("how a Stop of the person's stands", () => {
  it("is on its way, kept, being tried once more, or refused, and nothing once it was answered", () => {
    expect(stopNow({ kept: false, going: false, status: null })).toBeNull();
    expect(stopNow({ kept: false, going: true, status: null })).toEqual({ kind: "going" });
    expect(stopNow({ kept: true, going: false, status: null })).toEqual({ kind: "kept" });
    expect(stopNow({ kept: false, going: false, status: { kind: "retrying" } })).toEqual({ kind: "retrying" });
    // its second try is on its way: it is still the second try
    expect(stopNow({ kept: false, going: true, status: { kind: "retrying" } })).toEqual({ kind: "retrying" });
    expect(stopNow({ kept: false, going: false, status: { kind: "error", message: "No answer" } })).toEqual({ kind: "failed", error: "No answer" });
    expect(stopNow({ kept: false, going: false, status: { kind: "note", note: "stopped" } })).toBeNull();
  });
});

describe("what is said aloud", () => {
  const told = (over: Partial<GivenTold> = {}): GivenTold => ({ id: "m1", fresh: false, mark: "goes", stop: null, quiet: false, ...over });
  /** What is said as the lines of one chat go through these states, one list for each. */
  const heard = (...states: GivenTold[][]) => {
    let was = startGiven("fold:buddy:1");
    return states.map((lines) => {
      const next = hearGiven(was, "fold:buddy:1", lines);
      was = next.heard;
      return next.say;
    });
  };

  it("is each change once, and never how things stood when the chat was opened", () => {
    expect(heard([told({ mark: "drafted" })], [told({ mark: "drafted" })])).toEqual([[], []]);
    expect(heard([told()], [told({ mark: "proposed" })], [told({ mark: "proposed" })], [told()], [told({ mark: "sent" })])).toEqual([[], [{ id: "m1", of: "now" }], [], [{ id: "m1", of: "now" }], [{ id: "m1", of: "now" }]]);
  });

  it("is whom a request went to, once, when that comes as the answer to what the person just sent", () => {
    const fresh = (over: Partial<GivenTold> = {}) => told({ fresh: true, mark: null, ...over });
    const to = { id: "m1", of: "to" };
    // and no more once the chat is read again, when the line is one of the chat's like any other
    expect(heard([], [fresh()], [fresh()], [told()])).toEqual([[], [to], [], []]);
    // how things stood when it came is not said beside it, what changes after is
    expect(heard([], [fresh({ mark: "goes" })], [fresh({ mark: "drafted" })])).toEqual([[], [to], [{ id: "m1", of: "now" }]]);
    // each of two that came at one moment
    expect(heard([], [fresh(), fresh({ id: "m2" })])).toEqual([[], [to, { id: "m2", of: "to" }]]);
    // a line that was in the chat before, read with it or with older messages, is no answer to anything now
    expect(heard([], [told()])).toEqual([[], []]);
  });

  it("is nothing of a request that was answered while the person was not in the chat: its line is there to read", () => {
    const fresh = told({ fresh: true });
    expect(heard([fresh], [fresh])).toEqual([[], []]);
    // the same view of the app going from one chat to another
    const there = hearGiven(startGiven("a"), "a", []);
    const here = hearGiven(there.heard, "b", [fresh]);
    expect(here.say).toEqual([]);
    expect(hearGiven(here.heard, "b", [fresh, told({ id: "m2", fresh: true })]).say).toEqual([{ id: "m2", of: "to" }]);
  });

  it("is nothing of a job nobody can see, nor of its being seen again as it was", () => {
    expect(heard([told()], [told({ mark: null })], [told()])).toEqual([[], [], []]);
    // what happened meanwhile is news
    expect(heard([told()], [told({ mark: null })], [told({ mark: "drafted" })])).toEqual([[], [], [{ id: "m1", of: "now" }]]);
    // the first thing known of a line is how things stood
    expect(heard([told({ mark: null })], [told({ mark: "drafted" })])).toEqual([[], []]);
  });

  it("is all that changed at one moment, each line of it", () => {
    const two = (a: GivenTold["mark"], b: GivenTold["mark"]) => [told({ mark: a }), told({ id: "m2", mark: b })];
    expect(heard(two("goes", "goes"), two("drafted", "failed"))).toEqual([[], [{ id: "m1", of: "now" }, { id: "m2", of: "now" }]]);
  });

  it("is a Stop that is kept, tried again or refused, again when it happens again, and not that one is on its way", () => {
    const stops = (...kinds: GivenTold["stop"][]) => heard(...kinds.map((stop) => [told({ stop })])).map((s) => s.length);
    expect(stops(null, "going", "retrying", "failed", "going", "retrying", "failed")).toEqual([0, 0, 1, 1, 0, 1, 1]);
    expect(stops(null, "kept", "kept", null, "kept")).toEqual([0, 1, 0, 0, 1]);
    // kept before the chat was opened: the line shows it, and it was said when it was pressed
    expect(stops("kept", "kept", null)).toEqual([0, 0, 0]);
  });

  it("leaves a Stop to the canvas that is open on its job, which says it itself, and does not repeat it as that closes", () => {
    expect(heard([told()], [told({ stop: "kept", quiet: true })], [told({ stop: "kept" })])).toEqual([[], [], []]);
    // how the job stands is the line's to say in either case
    expect(heard([told()], [told({ mark: "drafted", quiet: true })])).toEqual([[], [{ id: "m1", of: "now" }]]);
  });

  it("starts anew in another chat, and for a line that was not there before", () => {
    const first = hearGiven(startGiven("a"), "a", [told()]);
    const second = hearGiven(first.heard, "b", [told({ mark: "drafted" })]);
    expect(second.say).toEqual([]);
    expect(hearGiven(second.heard, "b", [told({ mark: "drafted" }), told({ id: "m2", mark: "failed", stop: "failed" })]).say).toEqual([]);
  });
});
