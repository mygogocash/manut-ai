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
