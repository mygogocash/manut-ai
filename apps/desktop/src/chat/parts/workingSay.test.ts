import { describe, expect, it } from "vitest";
import { WORKING_SAY_MS, sayWorking, startWorkingSay } from "./workingSay";

describe("the working line said at most every 5 seconds", () => {
  it("says the first line at once and the same line never twice", () => {
    const a = sayWorking(startWorkingSay("c"), "c", "Running ls", 1_000);
    expect(a.say).toBe("Running ls");
    expect(sayWorking(a.state, "c", "Running ls", 9_000)).toMatchObject({ say: null, wait: 0 });
  });

  it("holds a changed line until 5 seconds have passed, to the millisecond, and says it then", () => {
    const a = sayWorking(startWorkingSay("c"), "c", "one", 0);
    const early = sayWorking(a.state, "c", "two", WORKING_SAY_MS - 1);
    expect(early).toMatchObject({ say: null, wait: 1 });
    expect(early.state).toBe(a.state);
    const due = sayWorking(a.state, "c", "two", WORKING_SAY_MS);
    expect(due.say).toBe("two");
    expect(due.state.at).toBe(WORKING_SAY_MS);
  });

  it("says only the newest of several lines that came in the wait", () => {
    const a = sayWorking(startWorkingSay("c"), "c", "one", 0);
    sayWorking(a.state, "c", "two", 1_000);
    sayWorking(a.state, "c", "three", 2_000);
    expect(sayWorking(a.state, "c", "four", 6_000).say).toBe("four");
  });

  it("forgets a turn that ended, so the next turn's first line is not held", () => {
    const a = sayWorking(startWorkingSay("c"), "c", "one", 0);
    const ended = sayWorking(a.state, "c", "", 100);
    expect(ended).toMatchObject({ say: null, wait: 0 });
    expect(sayWorking(ended.state, "c", "next turn", 200).say).toBe("next turn");
  });

  it("starts again in another chat", () => {
    const a = sayWorking(startWorkingSay("c"), "c", "one", 0);
    expect(sayWorking(a.state, "d", "other", 10).say).toBe("other");
  });

  it("a clock set backwards waits no longer than the interval", () => {
    const a = sayWorking(startWorkingSay("c"), "c", "one", 100_000);
    const b = sayWorking(a.state, "c", "two", 0);
    expect(b.wait).toBe(WORKING_SAY_MS);
    // the retry the caller schedules after that wait says the line: the silence is bounded by the interval, not by the old reading
    expect(sayWorking(b.state, "c", "two", WORKING_SAY_MS).say).toBe("two");
  });
});
