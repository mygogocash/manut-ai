// The finished answer is announced (item 324): once per turn, after it ends, and never for answers already there.
import { describe, expect, it } from "vitest";
import { lastAnswerOf, startWatch, watchAnswers, type AnswerSay, type AnswerWatch } from "./answered";

describe("the chat's last answer", () => {
  const u = (id: string) => ({ id, kind: "user" });
  const a = (id: string) => ({ id, kind: "assistant" });
  const s = (id: string) => ({ id, kind: "system" });

  it("is the newest answer, whose row says the turn's cost when it answers the person", () => {
    expect(lastAnswerOf([a("hi"), u("u1"), a("a1"), s("note")])).toEqual({ id: "a1", cost: true });
    expect(lastAnswerOf([u("u1"), a("a1"), u("u2"), a("a2")])).toEqual({ id: "a2", cost: true });
  });

  it("says no cost under an opening greeting, which no turn made", () => {
    expect(lastAnswerOf([a("hi")])).toEqual({ id: "hi", cost: false });
    expect(lastAnswerOf([a("hi"), u("u1")])).toEqual({ id: "hi", cost: false });
  });

  it("is none in a chat with no answer", () => {
    expect(lastAnswerOf([])).toEqual({ id: undefined, cost: false });
    expect(lastAnswerOf([u("u1")])).toEqual({ id: undefined, cost: false });
  });

  it("suppresses cost-not-reported only when this turn's activity, matching turn usage, or given-work line covers cost (383o)", () => {
    const act = (id: string, usage?: { cost_satang?: number; input_tokens?: number; output_tokens?: number }) => ({
      id,
      kind: "activity",
      turn: { ...(usage ? { usage } : {}) },
    });
    const given = (id: string, jobId?: string) => ({ id, kind: "given", ...(jobId ? { job: { id: jobId } } : {}) });

    // Activity line in this turn already reports a price or tokens -> no "cost not reported" under the answer.
    expect(lastAnswerOf([u("u1"), act("t1", { cost_satang: 3 }), a("a1")])).toEqual({ id: "a1", cost: false });
    expect(lastAnswerOf([u("u1"), act("t1", { input_tokens: 900, output_tokens: 100 }), a("a1")])).toEqual({ id: "a1", cost: false });
    // Activity line with NO reported usage still reports missing cost.
    expect(lastAnswerOf([u("u1"), act("t1"), a("a1")])).toEqual({ id: "a1", cost: true });
    // Earlier turn reported usage, but the newest turn did NOT -> newest answer still reports missing cost even with stale lastTurn.
    expect(
      lastAnswerOf([u("u1"), act("t1", { cost_satang: 5 }), a("a1"), u("u2"), a("a2")], {
        lastTurn: { id: "t1", usage: { cost_satang: 5 } },
      }),
    ).toEqual({ id: "a2", cost: true });
    // Matching lastTurn covers an answer with no separate activity usage when no newer turn is running.
    expect(lastAnswerOf([u("u1"), a("a1")], { lastTurn: { id: "t1", usage: { cost_satang: 4 } } })).toEqual({ id: "a1", cost: false });
    expect(
      lastAnswerOf([u("u1"), a("a1")], { lastTurn: { id: "t1", usage: { cost_satang: 4 } }, hasRunningTurn: true }),
    ).toEqual({ id: "a1", cost: true });
    // Given-work line in the SAME turn suppresses "cost not reported", but a given-work line in a LATER turn never hides Turn 1's missing cost.
    expect(lastAnswerOf([u("u1"), given("g1"), a("a1")])).toEqual({ id: "a1", cost: false });
    expect(lastAnswerOf([u("u1"), a("a1"), given("g1")])).toEqual({ id: "a1", cost: false });
    expect(lastAnswerOf([u("u1"), a("a1"), u("u2"), given("g2")])).toEqual({ id: "a1", cost: true });
    // Assistant bubble linked to a job whose given-work line already exists suppresses "cost not reported"; unrelated job does not.
    expect(lastAnswerOf([u("u1"), given("g1", "j1"), u("u2"), { id: "a2", kind: "assistant", job: { id: "j1" } }])).toEqual({
      id: "a2",
      cost: false,
    });
    expect(lastAnswerOf([u("u1"), given("g1", "j1"), u("u2"), { id: "a2", kind: "assistant", job: { id: "j2" } }])).toEqual({
      id: "a2",
      cost: true,
    });
  });
});

/** Runs the watch through states of [chat, last answer, running] from a chat opened on `open`, returning what each said. */
function run(open: [string, string | undefined, boolean], ...steps: [string, string | undefined, boolean][]): AnswerSay[] {
  let w: AnswerWatch = startWatch(...open);
  return steps.map(([chat, last, running]) => {
    const next = watchAnswers(w, chat, last, running);
    w = next.watch;
    return next.say;
  });
}

describe("the finished answer's word", () => {
  it("is said once the turn ends with a new answer, and once only", () => {
    expect(run(["kami", "a1", false], ["kami", "a1", true], ["kami", "a2", true], ["kami", "a2", false], ["kami", "a2", false])).toEqual([
      "quiet",
      null,
      "answered",
      null,
    ]);
  });

  it("is said for an answer that lands just after its turn ended", () => {
    expect(run(["kami", "a1", false], ["kami", "a1", true], ["kami", "a1", false], ["kami", "a2", false])).toEqual(["quiet", null, "answered"]);
  });

  it("is said for a chat's first answer", () => {
    expect(run(["kami", undefined, false], ["kami", undefined, true], ["kami", "a1", false])).toEqual(["quiet", "answered"]);
  });

  it("is never said for the history a chat opens with, or history that loads after it opened", () => {
    expect(run(["kami", undefined, false], ["kami", "a7", false], ["kami", "a7", false])).toEqual([null, null]);
    // the next turn is measured from that history: its own answer is said
    expect(run(["kami", undefined, false], ["kami", "a7", false], ["kami", "a7", true], ["kami", "a8", false])).toEqual([null, "quiet", "answered"]);
  });

  it("is never said for another chat's answers when the person switches to it", () => {
    expect(run(["kami", "a1", false], ["kami", "a1", true], ["friren", "f9", false], ["friren", "f9", false])).toEqual(["quiet", "quiet", null]);
  });

  it("is not said while the turn still runs, even as its answer is written", () => {
    expect(run(["kami", "a1", true], ["kami", "a2", true], ["kami", "a3", true])).toEqual([null, null]);
  });

  it("is not said when a turn ends with no new answer (stopped before any words)", () => {
    expect(run(["kami", "a1", false], ["kami", "a1", true], ["kami", "a1", false])).toEqual(["quiet", null]);
  });

  it("goes quiet as each turn starts, so the next answer is news again", () => {
    expect(run(["kami", "a1", false], ["kami", "a1", true], ["kami", "a2", false], ["kami", "a2", true], ["kami", "a3", false])).toEqual([
      "quiet",
      "answered",
      "quiet",
      "answered",
    ]);
  });
});
