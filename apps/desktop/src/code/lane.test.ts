// What a lane learns from the events of its session, the state the owner reads from that, and the line under its row
// (src/code/lane.ts). The test outputs are the ones testRun.test.ts reads (__fixtures__/test-output).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DICT, LANGS, setLang, t } from "../i18n";
import { COMMAND_MAX, OUTPUT_KEEP, editedLine, emptyLane, failedNames, keptOutput, laneFactsOf, laneLine, laneStatus, laneTag, laneTests, noteLane, passedOf, resultLine, testState, type LaneRecord, type LaneStatus } from "./lane";

const out = (name: string) => readFileSync(join(__dirname, "__fixtures__", "test-output", `${name}.txt`), "utf8");

type Ev = { event: string; [k: string]: unknown };
const start = (id: string, detail: string, name = "terminal"): Ev => ({ event: "tool.start", tool_id: id, name, detail });
const end = (id: string, ok: boolean, output?: string): Ev => ({ event: "tool.end", tool_id: id, name: "", ok, ms: 5, ...(output === undefined ? {} : { output }) });
const feed = (events: Ev[], from: LaneRecord = emptyLane()): LaneRecord => events.reduce((lane, ev, i) => noteLane(lane, ev, 1_000 + i), from);
/** A run of `command` that ended with `output`, as the lane saw it. */
const ran = (command: string, ok: boolean, output?: string): Ev[] => [start("t1", command), end("t1", ok, output)];

describe("the facts a lane's state is read from, from its session's record (item 167b)", () => {
  const rec = (over: { status?: "running" | "failed" | "exited"; error?: string } = {}) => ({ status: "running" as const, ...over });
  const passed = feed(ran("pnpm test", true, out("vitest-pass")));

  it("takes a turn running, the asks that wait and the lane's tests as they are", () => {
    expect(laneFactsOf(rec(), emptyLane(), false, 0)).toEqual({ ended: false, working: false, asks: 0, reverted: false, test: "none" });
    expect(laneFactsOf(rec(), passed, true, 2)).toEqual({ ended: false, working: true, asks: 2, reverted: false, test: "passed" });
  });

  it("reads a session that could not start, or ended in an error, as ended, and one that ended by itself as not", () => {
    expect(laneFactsOf(rec({ status: "failed" }), emptyLane(), false, 0).ended).toBe(true);
    expect(laneFactsOf(rec({ status: "exited", error: "boom" }), emptyLane(), false, 0).ended).toBe(true);
    expect(laneFactsOf(rec({ status: "exited" }), emptyLane(), false, 0).ended).toBe(false);
  });

  it("reads a rewind as reverted until a turn starts", () => {
    const back = feed([{ event: "rewound" }], passed);
    expect(laneFactsOf(rec(), back, false, 0)).toMatchObject({ reverted: true, test: "none" });
    expect(laneFactsOf(rec(), feed([{ event: "turn.start" }], back), false, 0).reverted).toBe(false);
  });
});

describe("what a lane learns from its events", () => {
  it("knows nothing before anything happened", () => {
    expect(testState(emptyLane())).toBe("none");
  });

  it("reads a test run that passed from its output", () => {
    const lane = feed(ran("pnpm test", true, out("vitest-pass")));
    expect(testState(lane)).toBe("passed");
    expect(lane.run?.read).toEqual({ kind: "passed", passed: 2 });
  });

  it("reads a test run that failed, with how many and which", () => {
    const lane = feed(ran("pnpm test", false, out("vitest-fail")));
    expect(testState(lane)).toBe("failed");
    expect(lane.run?.read).toMatchObject({ kind: "failed", failed: 1, total: 5, names: ["promptpay > locks the amount into the QR"] });
  });

  it("keeps, with the failing test's name, the lines in which the runner said what was wrong", () => {
    const lane = feed(ran("pnpm test", false, out("vitest-fail")));
    const read = lane.run?.read;
    expect(read?.kind === "failed" ? read.wrong : null).toEqual([
      {
        name: "promptpay > locks the amount into the QR",
        lines: ["AssertionError: expected '59.00' to be '590.00' // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"'],
      },
    ]);
  });

  it("is running tests from the step's start until its end", () => {
    const running = feed([start("t1", "vitest run")]);
    expect(testState(running)).toBe("running");
    expect(testState(feed([end("t1", true, out("vitest-pass"))], running))).toBe("passed");
  });

  it("keeps no step that runs no tests", () => {
    const lane = feed([...ran("pnpm build", true, "built in 2s"), ...ran("git status", true, out("vitest-pass"))]);
    expect(testState(lane)).toBe("none");
    expect(lane.run).toBeUndefined();
  });

  it("reads a run from the whole command the step's end carries, when the start's was cut short", () => {
    // the shell cuts a step's detail to 160 characters, and a long folder before the tests can take them away
    const cut = `cd /Users/fon/work/northlight-portal/apps/storefront/packages/checkout/src/components/payments/promptpay/qr && ${"x".repeat(60)}…`;
    const whole = "cd /Users/fon/work/northlight-portal/apps/storefront && pnpm exec vitest run src/checkout.test.ts";
    expect(testState(feed([start("t1", cut)]))).toBe("none");
    const lane = feed([start("t1", cut), { ...end("t1", true, out("vitest-pass")), command: whole }]);
    expect(testState(lane)).toBe("passed");
    expect(lane.run?.read).toEqual({ kind: "passed", passed: 2 });
    // the runner the whole command names limits the reading, as it would have from the start
    expect(feed([start("t1", cut), { ...end("t1", true, out("cargo-pass")), command: whole }]).run?.read).toMatchObject({ kind: "unknown" });
  });

  it("keeps no step whose whole command runs no tests, and the same object for a step that is no command", () => {
    const lane = feed(ran("pnpm test", true, out("vitest-pass")));
    expect(feed([start("t2", "pnpm build"), { ...end("t2", true, "built"), command: "pnpm build" }], lane)).toEqual(lane);
    expect(noteLane(lane, { ...end("t9", true, "text") }, 9_999)).toBe(lane);
    expect(noteLane(lane, { ...end("t9", true, "text"), command: "ls" }, 9_999)).toBe(lane);
  });

  it("reads no run its words send to another folder than the lane's own", () => {
    const where = { root: "/Users/fon/.manut/lanes/northlight-portal/promptpay-qr", home: "/Users/fon" };
    const dev = "cd /Users/fon/work/northlight-portal && pnpm test";
    const at = (events: Ev[]) => events.reduce((lane, ev, i) => noteLane(lane, ev, 1_000 + i, where), emptyLane());
    // in the developer's folder: never running, never a result
    expect(testState(at([start("t1", dev)]))).toBe("none");
    expect(at(ran(dev, true, out("vitest-pass"))).run).toBeUndefined();
    // a start that looked like the lane's, whose whole command at the end went elsewhere: the step goes, with no result
    const cut = "pnpm test …";
    expect(at([start("t1", cut)]).steps).toEqual({ t1: cut });
    expect(at([start("t1", cut), { ...end("t1", true, out("vitest-pass")), command: `pnpm test; ${dev}` }])).toEqual(emptyLane());
    // in its own folder, as before
    expect(at(ran("cd apps/web && pnpm test", true, out("vitest-pass"))).run?.read).toEqual({ kind: "passed", passed: 2 });
    // with no folder known, every run is read as before
    expect(feed(ran(dev, true, out("vitest-pass"))).run?.read).toEqual({ kind: "passed", passed: 2 });
  });

  it("counts no run for a step the person refused, which never ran", () => {
    const refused = feed([start("t1", "pnpm test"), { event: "tool.end", tool_id: "t1", name: "", ok: false, ms: 0, declined: true }]);
    expect(testState(refused)).toBe("none");
    expect(refused.run).toBeUndefined();
    // an earlier result stands, since nothing ran since
    const before = feed(ran("pnpm test", true, out("vitest-pass")));
    const after = feed([start("t2", "pnpm test"), { event: "tool.end", tool_id: "t2", name: "", ok: false, ms: 0, declined: true }], before);
    expect(testState(after)).toBe("passed");
  });

  it("is only a terminal step that runs tests, not a file tool whose detail happens to say so", () => {
    expect(testState(feed([start("t1", "pnpm test", "read_file")]))).toBe("none");
  });

  it("leaves a run it could not read unknown, whether the shell sent its output or not", () => {
    expect(testState(feed(ran("pnpm test", true, "all done")))).toBe("unknown");
    const none = feed(ran("pnpm test", true));
    expect(testState(none)).toBe("unknown");
    expect(none.run?.read).toEqual({ kind: "unknown", why: "no_output" });
  });

  it("never reads a pass whose command ended with an error as a pass", () => {
    expect(testState(feed(ran("pnpm test && pnpm lint", false, out("vitest-pass"))))).toBe("unknown");
  });

  it("reads the output as the runner the command names", () => {
    // the Go output has no vitest summary, and the command says it is Go
    expect(feed(ran("go test ./...", true, out("go-pass"))).run?.read).toEqual({ kind: "passed", passed: null });
    // a command that names vitest is not read for another runner's summary that a test printed
    expect(feed(ran("vitest run", true, out("cargo-pass"))).run?.read).toMatchObject({ kind: "unknown" });
  });

  it("is the last run that counts", () => {
    const failed = feed(ran("pnpm test", false, out("vitest-fail")));
    const fixed = feed([start("t2", "pnpm test"), end("t2", true, out("vitest-pass"))], failed);
    expect(testState(fixed)).toBe("passed");
  });

  it("reads a replayed run as a live one, marked as replayed, and keeps the time of the last end it saw over a replayed one (item 267)", () => {
    const replay = (events: Ev[]) => events.map((ev) => ({ ...ev, replay: true }));
    const back = feed(replay([...ran("pnpm test", true, out("vitest-pass")), { event: "turn.end", outcome: "done" }]));
    expect(testState(back)).toBe("passed");
    expect(back.run?.replayed).toBe(true);
    expect(laneTests(back).last?.replayed).toBe(true);
    expect(back.endedAt).toBeUndefined();
    // a live run and a live end are as they always were
    const live = feed([...ran("pnpm test", true, out("vitest-pass")), { event: "turn.end", outcome: "done" }]);
    expect(live.run?.replayed).toBeUndefined();
    expect(laneTests(live).last?.replayed).toBeUndefined();
    expect(live.endedAt).toBe(1_002);
    // a replayed end after a live one (a reconnect) leaves no time, never the earlier turn's, and never the read time
    expect(noteLane(live, { event: "turn.end", outcome: "done", replay: true }, 9_999).endedAt).toBeUndefined();
  });

  it("ends a run the turn ended on, and ignores that run's late end", () => {
    const stopped = feed([start("t1", "pnpm test"), { event: "turn.end", outcome: "interrupted" }]);
    expect(testState(stopped)).toBe("none");
    expect(testState(feed([end("t1", true, out("vitest-pass"))], stopped))).toBe("none");
  });

  it("makes a result old when a file changes after the run", () => {
    const passed = feed(ran("pnpm test", true, out("vitest-pass")));
    expect(testState(passed)).toBe("passed");
    for (const change of [{ event: "tool.diff", tool_id: "e1", files: [] }, start("e1", "src/a.ts +3 -1", "patch"), { event: "subagent", id: "s1", state: "running", diff: [{ path: "a.ts" }] }]) {
      expect(testState(feed([change], passed)), JSON.stringify(change)).toBe("stale");
    }
    // a failed result is old as well, and a subagent that changed nothing changes nothing
    expect(testState(feed([{ event: "tool.diff", tool_id: "e1", files: [] }], feed(ran("pnpm test", false, out("vitest-fail")))))).toBe("stale");
    expect(testState(feed([{ event: "subagent", id: "s1", state: "running" }], passed))).toBe("passed");
  });

  it("is fresh again after a run that follows the change", () => {
    const changed = feed([...ran("pnpm test", true, out("vitest-pass")), { event: "tool.diff", tool_id: "e1", files: [] }]);
    expect(testState(feed([start("t2", "pnpm test"), end("t2", true, out("vitest-pass"))], changed))).toBe("passed");
  });

  it("is edited before any run without that being a stale result", () => {
    expect(testState(feed([start("e1", "a.ts +1", "patch")]))).toBe("none");
  });

  it("makes a run's result old when a file began to change while it was running", () => {
    // the run began before the change, and its output does not say whether it saw the change: it is not of the code as it is
    const change = [start("e1", "src/a.ts +3 -1", "patch"), { event: "tool.diff", tool_id: "e1", files: [] }, { event: "subagent", id: "s1", state: "running", diff: [{ path: "a.ts" }] }];
    for (const c of change) {
      const lane = feed([start("t1", "pnpm test"), c, end("t1", true, out("vitest-pass"))]);
      expect(testState(lane), JSON.stringify(c)).toBe("stale");
      expect(laneStatus(laneFactsOf({ status: "running" }, lane, false, 0)), JSON.stringify(c)).not.toBe("checked");
      expect(laneTests(lane).stale, JSON.stringify(c)).toBe(true);
      // the result is kept as it is for a change after the run, and no mark of the run is left behind
      expect(lane.run?.read).toEqual({ kind: "passed", passed: 2 });
      expect(lane.edited).toBeUndefined();
    }
    // a failed run is old as well
    expect(testState(feed([start("t1", "pnpm test"), change[0], end("t1", false, out("vitest-fail"))]))).toBe("stale");
    // a change that finished before the run began is no reason: the run saw it
    expect(testState(feed([...change.slice(0, 2), start("t1", "pnpm test"), end("t1", true, out("vitest-pass"))]))).toBe("passed");
    // and a run that has the change while it runs is old whether or not an earlier result was already old
    const earlier = feed([...ran("pnpm test", true, out("vitest-pass")), change[0]]);
    expect(testState(earlier)).toBe("stale");
    expect(testState(feed([start("t2", "pnpm test"), end("t2", true, out("vitest-pass"))], earlier))).toBe("passed");
    expect(testState(feed([start("t2", "pnpm test"), change[1], end("t2", true, out("vitest-pass"))], earlier))).toBe("stale");
  });

  it("marks only the runs that were in flight when the file began to change, each once, and leaves none behind", () => {
    // run 1 began before the change and run 2 after it
    const both = feed([start("t1", "pnpm test"), start("e1", "a.ts +1", "patch"), start("e2", "b.ts +1", "patch"), start("t2", "pnpm test")]);
    expect(both.edited).toEqual(["t1"]);
    // the one that began after the change is of the code as it is, whatever the other says, and the other's mark stays while it runs
    expect(feed([end("t2", true, out("vitest-pass"))], both)).toMatchObject({ changed: false, edited: ["t1"], run: { read: { kind: "passed" } } });
    // a later change marks the run that was still in flight and not the one marked already
    expect(feed([{ event: "tool.diff", tool_id: "e1", files: [] }], both).edited).toEqual(["t1", "t2"]);
    // a change of a lane that has no run in flight and is already old is no news, so the record is the same object
    const old = feed([...ran("pnpm test", true, out("vitest-pass")), start("e1", "a.ts +1", "patch")]);
    expect(noteLane(old, start("e2", "b.ts +1", "patch"), 9_999)).toBe(old);
    // a run that is refused, stopped with its turn or taken back leaves no mark either
    const refused = feed([start("t1", "pnpm test"), start("e1", "a.ts +1", "patch"), { event: "tool.end", tool_id: "t1", name: "", ok: false, ms: 0, declined: true }]);
    expect(refused.edited).toBeUndefined();
    expect(refused.steps).toEqual({});
    expect(feed([{ event: "turn.end", outcome: "interrupted" }], feed([start("t1", "pnpm test"), start("e1", "a.ts +1", "patch")])).edited).toBeUndefined();
    expect(feed([{ event: "rewound" }], feed([start("t1", "pnpm test"), start("e1", "a.ts +1", "patch")])).edited).toBeUndefined();
  });

  it("knows a command that its end reads as a test run was in flight when a file began to change, though its start read as none", () => {
    // an ACP step with no line is titled by its description, and the command comes with its end
    const checks = (change: Ev[]) => feed([start("s1", "Run project checks"), ...change, { ...end("s1", true, out("vitest-pass")), command: "pnpm test" }]);
    const lane = checks([start("e1", "a.ts +3 -1", "patch")]);
    expect(testState(lane)).toBe("stale");
    expect(laneStatus(laneFactsOf({ status: "running" }, lane, false, 0))).not.toBe("checked");
    expect(lane.run?.read).toEqual({ kind: "passed", passed: 2 });
    // no mark of it is left behind
    expect(lane.edited).toBeUndefined();
    expect(lane.shells).toBeUndefined();
    // a change that finished before the step began is no reason: the run saw it
    expect(testState(feed([start("e1", "a.ts +3 -1", "patch"), start("s1", "Run project checks"), { ...end("s1", true, out("vitest-pass")), command: "pnpm test" }]))).toBe("passed");
    // a command that is no test run leaves the record as it was, and no mark, whether or not a file changed while it ran
    const base = feed(ran("pnpm test", true, out("vitest-pass")));
    expect(feed([start("s2", "pnpm build"), { ...end("s2", true, "built"), command: "pnpm build" }], base)).toEqual(base);
    const built = feed([start("s2", "pnpm build"), start("e1", "a.ts +3 -1", "patch"), { ...end("s2", true, "built"), command: "pnpm build" }], base);
    expect([built.edited, built.shells]).toEqual([undefined, undefined]);
    // a command still in flight when its turn ends, or the lane is rewound, leaves nothing either
    const open = feed([start("s1", "ls"), start("e1", "a.ts +3 -1", "patch")]);
    expect([open.edited, open.shells]).toEqual([["s1"], ["s1"]]);
    for (const ev of [{ event: "turn.end", outcome: "interrupted" }, { event: "rewound" }]) {
      const after = feed([ev], open);
      expect([after.edited, after.shells], ev.event).toEqual([undefined, undefined]);
    }
  });

  it("does not leave a test run in flight when its end's command, cut short, no longer reads as one", () => {
    // ACP puts the normalized `pnpm test` on the step's start and caps the command it puts on its end
    const lane = feed([start("t1", "pnpm test"), { ...end("t1", true, out("vitest-pass")), command: "te" }]);
    expect(lane.steps).toEqual({});
    expect(testState(lane)).toBe("none");
    expect(lane.run).toBeUndefined();
  });

  it("takes a rewound turn's results away, and says it was reverted until the next turn starts", () => {
    const rewound = feed([...ran("pnpm test", true, out("vitest-pass")), { event: "rewound" }]);
    expect(testState(rewound)).toBe("none");
    expect(rewound.revertedAt).toBe(1_000 + 2);
    expect(feed([{ event: "turn.start" }], rewound).revertedAt).toBeUndefined();
  });

  it("knows a Rewind put the files back, and the agent's own rewind of the last message did not", () => {
    const own = feed([...ran("pnpm test", true, out("vitest-pass")), { event: "rewound" }]);
    expect(own.revertedFiles).toBeUndefined();
    const rewind = feed([...ran("pnpm test", true, out("vitest-pass")), { event: "rewound", id: "m-2", text: "Thai date format" }]);
    expect(rewind.revertedFiles).toBe(true);
    expect(rewind.revertedAt).toBe(1_000 + 2);
    expect(testState(rewind)).toBe("none");
    expect(feed([{ event: "rewound", id: "" }]).revertedFiles).toBeUndefined();
    const next = feed([{ event: "turn.start" }], rewind);
    expect(next.revertedAt).toBeUndefined();
    expect(next.revertedFiles).toBeUndefined();
  });

  it("knows Bring it back put the files back, and reads by its tests again until the next turn starts", () => {
    const rewound = feed([...ran("pnpm test", true, out("vitest-pass")), { event: "rewound", id: "m-2", text: "Thai date format" }]);
    const back = feed([{ event: "files.back" }], rewound);
    // no longer reverted: the files are as they were before the rewind
    expect(back.revertedAt).toBeUndefined();
    expect(back.revertedFiles).toBeUndefined();
    expect(back.backAt).toBe(1_000);
    // what the rewind took away stays away: the files that came back are of no run
    expect(testState(back)).toBe("none");
    // a turn that starts ends it, and a new rewind starts over
    expect(feed([{ event: "turn.start" }], back).backAt).toBeUndefined();
    const again = feed([{ event: "rewound", id: "m-1" }], back);
    expect(again.backAt).toBeUndefined();
    expect(again.revertedFiles).toBe(true);
    // a lane that was not reverted has no files to bring back: nothing changes
    const plain = feed(ran("pnpm test", true, out("vitest-pass")));
    expect(noteLane(plain, { event: "files.back" }, 9_999)).toBe(plain);
  });

  it("leaves the record as it was for an event it does not use", () => {
    const lane = feed(ran("pnpm test", true, out("vitest-pass")));
    for (const ev of [{ event: "delta", text: "hi" }, { event: "message", id: "m", text: "done" }, { event: "approval.request", request_id: "r" }, { event: "turn.start" }, { event: "session.info" }]) {
      expect(noteLane(lane, ev, 9_999), ev.event).toBe(lane);
    }
  });

  it("keeps when the last turn ended, however it ended, for the line of a lane the person has not looked at (item 167b)", () => {
    const lane = feed(ran("pnpm test", true, out("vitest-pass")));
    expect(lane.endedAt).toBeUndefined();
    const done = noteLane(lane, { event: "turn.end", outcome: "done" }, 9_999);
    // it keeps what the lane learned: the run, and that it passed
    expect(done).toMatchObject({ endedAt: 9_999, changed: false, run: lane.run });
    expect(testState(done)).toBe("passed");
    // a later turn that ended says its own time; a stopped one counts too, and ends a run still in flight
    expect(noteLane(done, { event: "turn.end", outcome: "interrupted" }, 12_000).endedAt).toBe(12_000);
    const running = feed([start("t2", "pnpm test")]);
    expect(noteLane(running, { event: "turn.end", outcome: "interrupted" }, 5)).toMatchObject({ steps: {}, endedAt: 5 });
    // an error end is remembered as one, and a later good end forgets it
    const errored = noteLane(done, { event: "turn.end", outcome: "error" }, 13_000);
    expect(errored).toMatchObject({ endedAt: 13_000, endedInError: true });
    expect(noteLane(errored, { event: "turn.end", outcome: "done" }, 14_000).endedInError).toBeUndefined();
    // a turn the person stopped is remembered as that, so Manut's updates do not call it a finished job, and a later end forgets it
    const stopped = noteLane(done, { event: "turn.end", outcome: "interrupted" }, 15_000);
    expect(stopped).toMatchObject({ endedAt: 15_000, endedInterrupted: true });
    expect(noteLane(stopped, { event: "turn.end", outcome: "done" }, 16_000).endedInterrupted).toBeUndefined();
    // a turn that stopped at the person's plan's limit (item 293) is remembered as that, and any later end forgets it; the mark
    // counts only on an error end
    const limited = noteLane(done, { event: "turn.end", outcome: "error", planLimit: true }, 17_000);
    expect(limited).toMatchObject({ endedAt: 17_000, endedInError: true, endedAtLimit: true });
    expect(noteLane(limited, { event: "turn.end", outcome: "done" }, 18_000).endedAtLimit).toBeUndefined();
    expect(noteLane(done, { event: "turn.end", outcome: "done", planLimit: true }, 19_000).endedAtLimit).toBeUndefined();
    // a new turn does not take it away: the line is only read while the person has not looked, and the next turn clears that
    expect(noteLane(done, { event: "turn.start" }, 20_000).endedAt).toBe(9_999);
  });

  it("keeps a key that a failing test's name holds out of what it keeps", () => {
    const name = ` FAIL  a.test.ts > sends sk-FAKE0000000000000000TEST to the api\n      Tests  1 failed (1)\n`;
    const lane = feed(ran("vitest run", false, name));
    expect(JSON.stringify(lane)).not.toContain("sk-FAKE0000000000000000TEST");
    expect(failedNames(lane).names[0]).toContain("••••");
  });

  it("keeps a private key that a failing test printed over several lines out of the lines that say what was wrong", () => {
    // made-up: the body of a key is lines of base64 that no one of them shows to be a key, only the whole block with its BEGIN and END
    // lines does, so the output is masked as a whole before the lines that say what was wrong are taken from it
    const body = ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj", "MBfPpvQ0D3x0sZ9Bz8w1Hn4KkqkQw3mJc0Y2t5Lx9Zr1pXo7VdEw8uYtGfRaN2sbQ", "ZzYyXxWwVvUuTtSsRrQqPpOoNnMmLlKkJjIiHhGgFfEeDdCcBbAa0123456789ab"];
    const output = [
      " FAIL  a.test.ts > loads the signing key",
      "AssertionError: expected '-----BEGIN PRIVATE KEY-----",
      ...body,
      "-----END PRIVATE KEY-----' to be undefined",
      "",
      " ❯ a.test.ts:3:5",
      "",
      "      Tests  1 failed (1)",
      "",
    ].join("\n");
    const lane = feed(ran("vitest run", false, output));
    const record = JSON.stringify(lane);
    for (const line of body) expect(record).not.toContain(line.slice(0, 24));
    expect(record).not.toContain("BEGIN PRIVATE KEY");
    const read = lane.run?.read;
    expect(read).toMatchObject({ kind: "failed", names: ["loads the signing key"] });
    expect(read?.kind === "failed" ? read.wrong : null).toEqual([{ name: "loads the signing key", lines: ["AssertionError: expected '••••' to be undefined"] }]);
    // and it is not the whole run that went unread: its count and its name are as they would be without the key
    expect(read).toMatchObject({ failed: 1, total: 1 });
  });
});

describe("the state the owner reads", () => {
  const base = { ended: false, working: false, asks: 0, reverted: false, test: "none" as const };
  const status = (over: Partial<Parameters<typeof laneStatus>[0]>): LaneStatus => laneStatus({ ...base, ...over });

  it("says Checked only when the last run passed", () => {
    expect(status({ test: "passed" })).toBe("checked");
    for (const test of ["none", "stale", "unknown", "running"] as const) expect(status({ test }), test).not.toBe("checked");
  });

  it("says Tests failed for a run that failed, and Not confirmed for one that could not be read", () => {
    expect(status({ test: "failed" })).toBe("tests_failed");
    expect(status({ test: "unknown" })).toBe("unconfirmed");
  });

  it("says Not run yet when no test ran, and Tests out of date (stale) when the code changed after the last one (G-23)", () => {
    expect(status({ test: "none" })).toBe("not_run");
    expect(status({ test: "stale" })).toBe("stale");
  });

  it("says Working while a turn runs, whatever the last run said, and Needs you before that", () => {
    expect(status({ working: true, test: "passed" })).toBe("working");
    expect(status({ working: true, test: "running" })).toBe("working");
    expect(status({ working: true, asks: 1, test: "passed" })).toBe("needs_you");
    expect(status({ asks: 2 })).toBe("needs_you");
  });

  it("says Reverted until the next turn, and Failed for a session that ended in an error", () => {
    expect(status({ reverted: true })).toBe("reverted");
    expect(status({ reverted: true, test: "passed" })).toBe("reverted");
    expect(status({ ended: true, test: "passed" })).toBe("failed");
    expect(status({ ended: true, reverted: true })).toBe("failed");
  });

  it("gives each state a tag, in the canvas's colours", () => {
    const tags: [LaneStatus, string, string][] = [
      ["needs_you", "ss.needsYou", "warn"],
      ["working", "ss.working", "run"],
      ["checked", "lane.tag.checked", "ok"],
      ["tests_failed", "lane.tag.testsFailed", "err"],
      ["failed", "lane.tag.failed", "err"],
      ["reverted", "lane.tag.reverted", ""],
      ["unconfirmed", "lane.tag.unconfirmed", ""],
      ["stale", "lane.tag.stale", ""],
      ["not_run", "lane.tag.notRun", ""],
    ];
    for (const [s, key, tone] of tags) expect(laneTag(s), s).toEqual({ key, tone });
    expect(t("lane.tag.stale")).toBe("Tests out of date");
  });

  it("says how many tests passed in a Checked tag, as the canvas's one tag does (item 250)", () => {
    expect(laneTag("checked", 14)).toEqual({ key: "lane.tag.checkedN", vars: { n: 14 }, tone: "ok" });
    expect(laneTag("checked", 1)).toEqual({ key: "lane.tag.checked1", tone: "ok" });
    // a run that gave no count says only Checked, and a count nobody gave is not made up
    expect(laneTag("checked", null)).toEqual({ key: "lane.tag.checked", tone: "ok" });
    expect(laneTag("checked")).toEqual({ key: "lane.tag.checked", tone: "ok" });
    // no other state says a count, whatever it is handed
    for (const s of ["needs_you", "working", "tests_failed", "failed", "reverted", "unconfirmed", "stale", "not_run"] as const) expect(laneTag(s, 14), s).toEqual(laneTag(s));
    expect(t("lane.tag.checkedN", { n: 14 })).toBe("Checked: 14 tests passed");
    expect(t("lane.tag.checked1")).toBe("Checked: 1 test passed");
  });

  it("reads the count from the run that passed, and from no other", () => {
    expect(passedOf(feed(ran("pnpm test", true, out("vitest-pass"))))).toBe(2);
    // the runner gave no count
    expect(passedOf(feed(ran("go test ./...", true, out("go-pass"))))).toBeNull();
    // a run that failed, one that could not be read, and no run at all have none to say
    expect(passedOf(feed(ran("pnpm test", false, out("vitest-fail"))))).toBeUndefined();
    expect(passedOf(feed(ran("pnpm test", true, "all done")))).toBeUndefined();
    expect(passedOf(emptyLane())).toBeUndefined();
  });
});

describe("the line under a lane's row", () => {
  const withRun = (command: string, ok: boolean, output: string, more: Ev[] = []) => feed([...ran(command, ok, output), ...more]);
  const line = (status: LaneStatus, lane: LaneRecord, over: Partial<Parameters<typeof laneLine>[0]> = {}) => laneLine({ status, lane, branch: true, ...over });

  it("says where Kit works, and that nothing is live", () => {
    expect(line("working", emptyLane())).toEqual({ key: "lane.line.working" });
    expect(line("working", emptyLane(), { branch: false })).toEqual({ key: "lane.line.workingHere" });
  });

  it("says what Kit asks", () => {
    expect(line("needs_you", emptyLane(), { ask: "Which year should customers see?" })).toEqual({ key: "lane.line.asks", vars: { ask: "Which year should customers see?" } });
  });

  it("says what Kit did to get a Checked: the files it edited and the tests it ran, as the canvas does (item 250)", () => {
    const two = withRun("pnpm test", true, out("vitest-pass"));
    expect(line("checked", two, { files: 3 })).toEqual({ key: "lane.line.editedNRanN", vars: { files: 3, tests: 2 } });
    expect(line("checked", two, { files: 1 })).toEqual({ key: "lane.line.edited1RanN", vars: { tests: 2 } });
    // a lane that changed no file says only what it ran
    expect(line("checked", two)).toEqual({ key: "lane.line.ranN", vars: { tests: 2 } });
    expect(line("checked", two, { files: 0 })).toEqual({ key: "lane.line.ranN", vars: { tests: 2 } });
    const one = withRun("vitest run", true, " Test Files  1 passed (1)\n      Tests  1 passed (1)\n");
    expect(line("checked", one, { files: 3 })).toEqual({ key: "lane.line.editedNRan1", vars: { files: 3 } });
    expect(line("checked", one, { files: 1 })).toEqual({ key: "lane.line.edited1Ran1" });
    expect(line("checked", one)).toEqual({ key: "lane.line.ran1" });
    // a run that gave no count is not given one
    const none = withRun("go test ./...", true, out("go-pass"));
    expect(line("checked", none, { files: 3 })).toEqual({ key: "lane.line.editedNRanSome", vars: { files: 3 } });
    expect(line("checked", none, { files: 1 })).toEqual({ key: "lane.line.edited1RanSome" });
    expect(line("checked", none)).toEqual({ key: "lane.line.ranSome" });
    // a Checked state with no passing run to read (only a test's own fixture can make one) falls back to the plain words
    expect(line("checked", emptyLane(), { files: 3 })).toEqual({ key: "lane.line.checkedSome" });
  });

  it("writes that line as the canvas's sentence, with 1 and many each said their own way", () => {
    const words = (tests: number | null, files: number) => {
      const said = editedLine(tests, files);
      return t(said.key, said.vars);
    };
    expect(words(14, 3)).toBe("Edited 3 files and ran 14 tests.");
    expect(words(14, 1)).toBe("Edited 1 file and ran 14 tests.");
    expect(words(1, 3)).toBe("Edited 3 files and ran 1 test.");
    expect(words(1, 1)).toBe("Edited 1 file and ran 1 test.");
    expect(words(null, 3)).toBe("Edited 3 files and ran the tests.");
    expect(words(null, 1)).toBe("Edited 1 file and ran the tests.");
    expect(words(14, 0)).toBe("Ran 14 tests.");
    expect(words(1, 0)).toBe("Ran 1 test.");
    expect(words(null, 0)).toBe("Ran the tests.");
  });

  it("says how many tests failed of how many, as the canvas does", () => {
    expect(line("tests_failed", withRun("pnpm test", false, out("vitest-fail")))).toEqual({ key: "lane.line.failedOf", vars: { failed: 1, total: 5 } });
    expect(line("tests_failed", withRun("vitest run", false, " FAIL  a.test.ts > a > b\n      Tests  1 failed (1)\n"))).toEqual({ key: "lane.line.failedOf", vars: { failed: 1, total: 1 } });
    expect(line("tests_failed", withRun("go test ./...", false, out("go-fail")))).toEqual({ key: "lane.line.failed1" });
    expect(line("tests_failed", withRun("go test -v ./...", false, `${out("go-fail-verbose")}--- FAIL: TestB (0.00s)\n`))).toEqual({ key: "lane.line.failedOf", vars: { failed: 2, total: 5 } });
    expect(line("tests_failed", withRun("go test ./...", false, out("go-build-failed")))).toEqual({ key: "lane.line.failedSome" });
    expect(line("tests_failed", withRun("go test ./...", false, `${out("go-fail")}--- FAIL: TestB (0.00s)\n--- FAIL: TestC (0.00s)\n`))).toEqual({ key: "lane.line.failedN", vars: { n: 3 } });
  });

  it("says that it could not read a run, and that nothing is marked as passed", () => {
    expect(line("unconfirmed", withRun("pnpm test", true, "all done"))).toEqual({ key: "lane.line.unconfirmed" });
  });

  it("says the code changed after the last run, and nothing for a lane that has run no test", () => {
    const changed = withRun("pnpm test", true, out("vitest-pass"), [{ event: "tool.diff", tool_id: "e", files: [] }]);
    expect(line("stale", changed)).toEqual({ key: "lane.line.stale" });
    expect(line("not_run", emptyLane())).toBeNull();
  });

  it("says when the turn was reverted, and that the files stay", () => {
    expect(line("reverted", emptyLane(), { time: "09:40" })).toEqual({ key: "lane.line.reverted", vars: { time: "09:40" } });
  });

  it("says the files are back after a Rewind that put them back", () => {
    const lane = { ...emptyLane(), revertedAt: 1, revertedFiles: true };
    expect(line("reverted", lane, { time: "09:40" })).toEqual({ key: "lane.line.revertedFiles", vars: { time: "09:40" } });
  });

  it("says the files were brought back and the chat was not, until the next turn", () => {
    const lane = { ...emptyLane(), backAt: 1 };
    expect(line("not_run", lane, { time: "10:02" })).toEqual({ key: "lane.line.broughtBack", vars: { time: "10:02" } });
    // the lane then reads by its tests (Not run yet), not as Reverted
    expect(laneStatus({ ended: false, working: false, asks: 0, reverted: false, test: testState(lane) })).toBe("not_run");
    // once a turn started, nothing is said
    expect(line("not_run", emptyLane(), { time: "10:02" })).toBeNull();
  });

  it("leaves a failed session's own words to the row", () => {
    expect(line("failed", emptyLane(), { error: "boom" })).toBeNull();
  });

  it("is in every language, with the same slots", () => {
    const keys = ["lane.title", "lane.who", "lane.open", "lane.madeFrom", "lane.madeFromIn", "lane.moved", "lane.testing", "lane.tag.checked", "lane.tag.testsFailed", "lane.tag.reverted", "lane.tag.failed", "lane.tag.unconfirmed", "lane.tag.notRun", "lane.line.working", "lane.line.workingHere", "lane.line.asks", "lane.line.checked1", "lane.line.checkedN", "lane.line.checkedSome", "lane.line.failedOf", "lane.line.failed1", "lane.line.failedN", "lane.line.failedSome", "lane.line.reverted", "lane.line.revertedFiles", "lane.line.broughtBack", "lane.line.unconfirmed", "lane.line.stale", "lane.answer", "lane.back", "lane.moreNames"] as const;
    for (const l of LANGS) for (const k of keys) expect(DICT[l][k].trim(), `${l} ${k}`).not.toBe("");
  });
});

describe("the command a lane keeps beside its last finished run", () => {
  const KEY = "sk-FAKE0000000000000000TEST";

  it("is the command the step began with, or the whole one when the step's end carries it", () => {
    expect(feed(ran("pnpm test", true, out("vitest-pass"))).run?.command).toBe("pnpm test");
    const cut = "cd /Users/fon/work/northlight-portal/apps/storefront/packages/checkout/src/components/payments/promptpay/qr && xxxxxxxxxxxxxxxxxxxxxxxxxxx…";
    const whole = "cd /Users/fon/work/northlight-portal/apps/storefront && pnpm exec vitest run src/checkout.test.ts";
    const lane = feed([start("t1", cut), { ...end("t1", true, out("vitest-pass")), command: whole }]);
    expect(lane.run?.command).toBe(whole);
  });

  it("is the last run's: a later run replaces it, and a rewound turn takes it away", () => {
    const first = feed(ran("pnpm test", false, out("vitest-fail")));
    const second = feed([start("t2", "pnpm exec vitest run src/a.test.ts"), end("t2", true, out("vitest-pass"))], first);
    expect(second.run?.command).toBe("pnpm exec vitest run src/a.test.ts");
    expect(feed([{ event: "rewound" }], second).run).toBeUndefined();
  });

  it("is kept for a run that could not be read, and for a refused one it is not", () => {
    expect(feed(ran("pnpm test", true, "all done")).run?.command).toBe("pnpm test");
    const refused = feed([start("t1", "pnpm test"), { event: "tool.end", tool_id: "t1", name: "", ok: false, ms: 0, declined: true }]);
    expect(refused.run).toBeUndefined();
  });

  it("hides a key in it, whether the step's start or its end carried the command", () => {
    const start1 = feed(ran(`API_KEY=${KEY} pnpm test`, true, out("vitest-pass")));
    expect(start1.run?.command).toContain("pnpm test");
    expect(start1.run?.command).toContain("••••");
    expect(JSON.stringify(start1)).not.toContain(KEY);
    const atEnd = feed([start("t1", "pnpm test"), { ...end("t1", true, out("vitest-pass")), command: `pnpm test --token ${KEY}` }]);
    expect(atEnd.run?.command).toContain("pnpm test");
    expect(JSON.stringify(atEnd)).not.toContain(KEY);
  });

  it("hides a key before the command is cut, so a cut cannot leave the front of one that the masker does not know", () => {
    // the key starts at character 151, and the cut at 159 falls inside it, leaving `sk-FAKE0`: the masker needs 8 characters after
    // `sk-` to know a key, so a command cut first and masked after would show it
    const long = `${"a".repeat(150)} ${KEY} and a tail of more words`;
    const lane = feed(ran(`${long} && pnpm test`, true, out("vitest-pass")));
    expect(lane.run?.command).not.toContain("sk-FAKE");
    expect(lane.run?.command).toContain("••••");
    // the same cut, for a command with no key in it
    const words = `pnpm exec vitest run ${"src/checkout/very/long/path/to/a/test.test.ts ".repeat(8)}`;
    const cut = feed(ran(words, true, out("vitest-pass"))).run?.command ?? "";
    expect(cut.length).toBe(COMMAND_MAX);
    expect(cut.endsWith("…")).toBe(true);
    expect(words.startsWith(cut.slice(0, -1))).toBe(true);
  });

  it("is one line, whatever line breaks and spaces the command had", () => {
    expect(feed(ran("cd app\n  && pnpm   test", true, out("vitest-pass"))).run?.command).toBe("cd app && pnpm test");
  });

  it("keeps the end of the run's output for the Tests view, with any key in it hidden (item 250)", () => {
    const noisy = `${out("vitest-pass")}\nprinted by a test: ${KEY} and more words\n`;
    const lane = feed(ran("pnpm test", true, noisy));
    // the record never holds the key, wherever the output put it
    expect(JSON.stringify(lane)).not.toContain(KEY);
    expect(lane.run?.output).toContain("printed by a test: ••••");
    expect(lane.run?.output).toContain("Tests  2 passed (2)");
    expect(Object.keys(lane.run ?? {}).sort()).toEqual(["at", "command", "output", "read"]);
  });

  it("keeps no output for a step that handed on none, and keeps the last run's only", () => {
    expect(feed(ran("pnpm test", true)).run).not.toHaveProperty("output");
    expect(feed(ran("pnpm test", true, "   \n")).run).not.toHaveProperty("output");
    const first = feed(ran("pnpm test", false, out("vitest-fail")));
    const second = feed([start("t2", "pnpm test"), end("t2", true, out("vitest-pass"))], first);
    expect(second.run?.output).toContain("Tests  2 passed (2)");
    expect(second.run?.output).not.toContain("590.00");
  });

  it("leaves the kept output as it was for a step the person refused, and for a run made in another folder", () => {
    const before = feed(ran("pnpm test", true, out("vitest-pass")));
    const refused = feed([start("t2", "pnpm test"), { event: "tool.end", tool_id: "t2", name: "", ok: false, ms: 0, declined: true, output: "never ran" }], before);
    expect(refused.run).toEqual(before.run);
    const where = { root: "/Users/fon/.manut/lanes/northlight-portal/promptpay-qr", home: "/Users/fon" };
    const dev = [start("t3", "cd /Users/fon/work/northlight-portal && pnpm test"), end("t3", true, "output of the developer's own run")];
    const elsewhere = dev.reduce((lane, ev, i) => noteLane(lane, ev, 2_000 + i, where), before);
    expect(elsewhere.run).toEqual(before.run);
    expect(JSON.stringify(elsewhere)).not.toContain("developer's own run");
  });
});

describe("what a lane keeps of a run's output (item 250)", () => {
  const KEY = "sk-FAKE0000000000000000TEST";

  it("is empty for no output, and keeps a short one as it is, without its colours and its trailing blank lines", () => {
    expect(keptOutput(undefined)).toBe("");
    expect(keptOutput("")).toBe("");
    expect(keptOutput("  \n\n")).toBe("");
    expect(keptOutput("a\nb\n\n")).toBe("a\nb");
    expect(keptOutput("\u001b[31mred\u001b[0m\r\nnext\rlast")).toBe("red\nnext\nlast");
  });

  it("hides a key in it, wherever the output put it", () => {
    const kept = keptOutput(`before ${KEY} after\nthe key ${KEY} again`);
    expect(kept).not.toContain(KEY);
    expect(kept).not.toContain("sk-");
    expect(kept).toContain("••••");
  });

  it("cuts a line that is too long, and hides a key before the cut, so a cut cannot leave the front of one the masker does not know", () => {
    // the key starts at character 396 of its line, and the cut at 399 falls inside it: `sk-F` is too short for the masker to know
    const line = `${"x".repeat(395)} ${KEY} and a tail of more words`;
    const kept = keptOutput(line);
    expect(kept).not.toContain("sk-");
    expect(kept.length).toBe(399 + 1);
    expect(kept.endsWith("…")).toBe(true);
    // a line that is not too long is whole
    expect(keptOutput("y".repeat(400))).toBe("y".repeat(400));
  });

  it("keeps the end of a long output from the start of a line, and says the front was cut", () => {
    const lines = Array.from({ length: 2_000 }, (_, i) => `line ${i}`);
    const kept = keptOutput(lines.join("\n"));
    expect(kept.length).toBeLessThanOrEqual(OUTPUT_KEEP + 2);
    expect(kept.startsWith("…\n")).toBe(true);
    expect(kept.endsWith("line 1999")).toBe(true);
    const first = kept.split("\n")[1];
    expect(first).toMatch(/^line \d+$/);
    expect(lines).toContain(first);
    // an output that fits is not marked as cut
    expect(keptOutput(lines.slice(0, 100).join("\n")).startsWith("…")).toBe(false);
  });

  it("never lets a key through a cut at any place in the output", () => {
    const filler = Array.from({ length: 199 }, () => "b".repeat(59)).join("\n");
    for (let more = 0; more < 60; more++) {
      const kept = keptOutput(`${"c".repeat(59)}\npre ${KEY} post\n${filler}\n${"d".repeat(more)}`);
      for (let i = 0; i + 6 <= KEY.length; i++) expect(kept, `${more}: ${KEY.slice(i, i + 6)}`).not.toContain(KEY.slice(i, i + 6));
    }
  });
});

describe("what a finished run said, in the lane's words", () => {
  it("counts the tests that passed, and the ones that failed of all of them, and says when the result could not be read", () => {
    expect(resultLine({ kind: "passed", passed: 14 })).toEqual({ key: "lane.line.checkedN", vars: { n: 14 } });
    expect(resultLine({ kind: "passed", passed: 1 })).toEqual({ key: "lane.line.checked1" });
    expect(resultLine({ kind: "passed", passed: null })).toEqual({ key: "lane.line.checkedSome" });
    expect(resultLine({ kind: "failed", failed: 1, total: 14, names: [] })).toEqual({ key: "lane.line.failedOf", vars: { failed: 1, total: 14 } });
    expect(resultLine({ kind: "failed", failed: 3, total: null, names: [] })).toEqual({ key: "lane.line.failedN", vars: { n: 3 } });
    expect(resultLine({ kind: "failed", failed: 1, total: null, names: [] })).toEqual({ key: "lane.line.failed1" });
    expect(resultLine({ kind: "failed", failed: null, total: null, names: [] })).toEqual({ key: "lane.line.failedSome" });
    expect(resultLine({ kind: "unknown", why: "exit" })).toEqual({ key: "lane.line.unconfirmed" });
  });
});

describe("the facts of the Tests view beside a lane", () => {
  const KEY = "sk-FAKE0000000000000000TEST";
  const later = (lane: LaneRecord, ...events: Ev[]) => events.reduce((l, ev, i) => noteLane(l, ev, 5_000 + i), lane);

  it("has nothing for a lane that ran no test", () => {
    expect(laneTests(emptyLane())).toEqual({ running: [], last: null, stale: false });
  });

  it("says how many tests passed, when the run finished and the command that ran it", () => {
    const t1 = laneTests(feed(ran("pnpm test", true, out("vitest-pass"))));
    expect(t1).toEqual({
      running: [],
      last: { say: { key: "lane.line.checkedN", vars: { n: 2 } }, tone: "ok", names: [], more: 0, output: expect.stringContaining("Tests  2 passed (2)"), at: 1_001, command: "pnpm test" },
      stale: false,
    });
  });

  it("carries what the runner said was wrong under each failing test, and the end of what the run printed (item 250)", () => {
    const last = laneTests(feed(ran("pnpm test", false, out("vitest-fail")))).last;
    expect(last?.wrong).toEqual([
      {
        name: "promptpay > locks the amount into the QR",
        lines: ["AssertionError: expected '59.00' to be '590.00' // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"'],
      },
    ]);
    expect(last?.output).toContain("Tests  1 failed | 3 passed | 1 skipped (5)");
    // the runner's colours are not kept: the Expected line reads as it printed, without its escapes
    expect(last?.output).toContain('Expected: "590.00"');
    expect(last?.output).not.toContain("\u001b");
    // a run that passed has no wrong value to carry, and one that handed on no output has no output
    expect(laneTests(feed(ran("pnpm test", true, out("vitest-pass")))).last).not.toHaveProperty("wrong");
    expect(laneTests(feed(ran("pnpm test", false))).last).not.toHaveProperty("output");
  });

  it("hides a key in the wrong value and in the output, as it does in a test's name", () => {
    const leaky = out("vitest-fail").replaceAll("59.00", KEY);
    const last = laneTests(feed(ran("pnpm test", false, leaky))).last;
    expect(JSON.stringify(last)).not.toContain(KEY);
    expect(last?.wrong?.[0].lines.join("\n")).toContain("expected '••••' to be '590.00'");
    expect(last?.output).toContain("••••");
    // the names and the wrong values are masked the same way, so the view can pair them
    expect(last?.wrong?.[0].name).toBe(last?.names[0]);
  });

  it("says how many failed of how many, and names the tests the run named, with how many more there were", () => {
    const t1 = laneTests(feed(ran("pnpm test", false, out("vitest-fail"))));
    expect(t1.last).toMatchObject({ say: { key: "lane.line.failedOf", vars: { failed: 1, total: 5 } }, tone: "err", names: ["promptpay > locks the amount into the QR"], more: 0 });
    const many = Array.from({ length: 12 }, (_, i) => ` FAIL  a.test.ts > case ${i}`).join("\n");
    const t2 = laneTests(feed(ran("vitest run", false, `${many}\n      Tests  12 failed (14)\n`)));
    expect(t2.last?.names).toHaveLength(10);
    expect(t2.last?.more).toBe(2);
    // a failure that named no test names none, and counts no more
    expect(laneTests(feed(ran("go test ./...", false, out("go-build-failed")))).last).toMatchObject({ names: [], more: 0 });
  });

  it("hides a key that a failing test's name holds", () => {
    const named = ` FAIL  a.test.ts > sends ${KEY} to the api\n      Tests  1 failed (1)\n`;
    const t1 = laneTests(feed(ran("vitest run", false, named)));
    expect(t1.last?.names[0]).toContain("••••");
    expect(JSON.stringify(t1)).not.toContain(KEY);
  });

  it("says in a word why a run could not be read, and marks no pass", () => {
    const why = (output: string | undefined, ok = true, command = "pnpm test") => laneTests(feed(ran(command, ok, output))).last;
    expect(why(undefined)).toMatchObject({ say: { key: "lane.line.unconfirmed" }, tone: "", why: "lane.pane.why.no_output" });
    expect(why("all done")).toMatchObject({ why: "lane.pane.why.no_summary" });
    expect(why("ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\n")).toMatchObject({ why: "lane.pane.why.no_tests" });
    expect(why(` Test Files  1 passed (1)\n      Tests  3 passed (3)\n     Errors  1 error\n`)).toMatchObject({ why: "lane.pane.why.errors" });
    expect(why(out("vitest-pass"), false)).toMatchObject({ why: "lane.pane.why.exit" });
    // a run that passed or failed gives no reason
    expect(why(out("vitest-pass"))).not.toHaveProperty("why");
    expect(why(out("vitest-fail"), false)).not.toHaveProperty("why");
  });

  it("says a file changed since, and keeps the result of the run it changed after", () => {
    const passed = feed(ran("pnpm test", true, out("vitest-pass")));
    const changed = later(passed, { event: "tool.diff", tool_id: "e1", files: [] });
    expect(laneTests(changed)).toMatchObject({ stale: true, last: { say: { key: "lane.line.checkedN" }, tone: "ok", command: "pnpm test" } });
    // a run after the change is of the code as it is
    expect(laneTests(later(changed, start("t2", "pnpm test"), end("t2", true, out("vitest-pass")))).stale).toBe(false);
    // no run, no result to be old
    expect(laneTests(later(emptyLane(), { event: "tool.diff", tool_id: "e1", files: [] }))).toEqual({ running: [], last: null, stale: false });
  });

  it("lists the runs in flight with their commands hidden of keys, beside the last result", () => {
    const passed = feed(ran("pnpm test", true, out("vitest-pass")));
    const running = later(passed, start("t2", `API_KEY=${KEY} vitest run`), start("t3", "go test ./..."));
    const t1 = laneTests(running);
    expect(t1.running).toHaveLength(2);
    expect(t1.running[1]).toBe("go test ./...");
    expect(t1.running[0]).toContain("vitest run");
    expect(JSON.stringify(t1)).not.toContain(KEY);
    expect(t1.last?.command).toBe("pnpm test");
    // the run's end moves it from one to the other
    expect(laneTests(later(running, end("t2", true, out("vitest-pass")))).running).toEqual(["go test ./..."]);
  });

  it("forgets the result of a rewound turn, and a run in flight that the turn's end cut off", () => {
    const passed = feed(ran("pnpm test", true, out("vitest-pass")));
    expect(laneTests(later(passed, { event: "rewound", id: "m-1" })).last).toBeNull();
    expect(laneTests(later(passed, start("t2", "pnpm test"), { event: "turn.end", outcome: "interrupted" })).running).toEqual([]);
  });

  it("is in every language, with the same slots", () => {
    const keys = ["lane.pane.title", "lane.pane.diff", "lane.pane.preview", "lane.pane.tests", "lane.pane.diff.none", "lane.pane.tests.none", "lane.pane.tests.running", "lane.pane.tests.at", "lane.pane.tests.stale", "lane.pane.tests.output", "lane.pane.why.no_output", "lane.pane.why.no_summary", "lane.pane.why.no_tests", "lane.pane.why.errors", "lane.pane.why.exit"] as const;
    for (const l of LANGS) for (const k of keys) expect(DICT[l][k].trim(), `${l} ${k}`).not.toBe("");
  });
});

describe("the failing tests a row names", () => {
  afterEach(() => setLang("en"));

  it("lists the first three, and counts the rest", () => {
    const names = Array.from({ length: 6 }, (_, i) => ` FAIL  a.test.ts > case ${i}`).join("\n");
    const lane = feed(ran("vitest run", false, `${names}\n      Tests  6 failed (9)\n`));
    expect(failedNames(lane)).toEqual({ names: ["case 0", "case 1", "case 2"], more: 3 });
  });

  it("names none for a run that did not fail, or that gave no names", () => {
    expect(failedNames(emptyLane())).toEqual({ names: [], more: 0 });
    expect(failedNames(feed(ran("pnpm test", true, out("vitest-pass"))))).toEqual({ names: [], more: 0 });
    expect(failedNames(feed(ran("go test ./...", false, out("go-build-failed"))))).toEqual({ names: [], more: 0 });
  });

  it("is not named once the code has changed since", () => {
    const lane = feed([...ran("pnpm test", false, out("vitest-fail")), { event: "tool.diff", tool_id: "e", files: [] }]);
    expect(failedNames(lane)).toEqual({ names: [], more: 0 });
  });

  it("says its words in the owner's language", () => {
    setLang("zh");
    expect(t("lane.line.failedOf", { failed: 1, total: 14 })).toBe("14 个测试中有 1 个未通过。没有任何内容上线。");
    expect(t("lane.line.editedNRanN", { files: 3, tests: 14 })).toBe("改了 3 个文件，并运行了 14 个测试。");
    expect(t("lane.tag.checkedN", { n: 14 })).toBe("已检查：14 个测试通过");
    setLang("ko");
    expect(t(laneTag("checked").key)).toBe("확인됨");
    expect(t("lane.tag.checkedN", { n: 14 })).toBe("확인됨: 테스트 14개 통과");
    expect(t("lane.line.editedNRanN", { files: 3, tests: 14 })).toBe("파일 3개를 바꾸고 테스트 14개를 실행했어요.");
    setLang("ja");
    expect(t("lane.line.checkedN", { n: 14 })).toBe("テスト 14 件が成功しました。");
    expect(t("lane.tag.checkedN", { n: 14 })).toBe("確認済み: テスト 14 件成功");
    expect(t("lane.line.editedNRanN", { files: 3, tests: 14 })).toBe("ファイル 3 件を変更し、テスト 14 件を実行しました。");
  });
});
