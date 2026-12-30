// Which turns ended stopped or failed, where their line goes and what it says (item 324, the flow's "Watch a turn run, queue, stop").
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import type { TimelineItem } from "../../state/store";
import { endWords, hearEnds, lostFromView, replayTarget, startHeard, turnEnds, type TurnEnd } from "./turnEnd";

const item = (over: Record<string, unknown>) => ({ ts: 1, ...over }) as unknown as TimelineItem;
const user = (id: string, text: string, over: Record<string, unknown> = {}) => item({ kind: "user", id, text, ...over });
const bot = (id: string, text: string, over: Record<string, unknown> = {}) => item({ kind: "assistant", id, text, ...over });
const run = (id: string, outcome: string, over: Record<string, unknown> = {}) =>
  item({ kind: "activity", id: `act-${id}`, turn: { id, startedAt: 1, outcome, status: "", steps: [], skills: [], streaming: "", ...over } });
const ask = (id: string, over: Record<string, unknown> = {}) => item({ kind: "approval", id, request_id: id, title: "Post it", command: "post", choices: [], ...over });

afterEach(() => setLang("en"));

describe("turnEnds", () => {
  it("finds nothing in a chat whose turns finished, or ended some other way", () => {
    expect(turnEnds([])).toEqual(new Map());
    expect(turnEnds([user("u1", "hi"), run("t1", "done"), bot("a1", "hello")]).size).toBe(0);
    expect(turnEnds([user("u1", "hi"), run("t1", "ended"), bot("a1", "hello")]).size).toBe(0);
    expect(turnEnds([user("u1", "hi"), item({ kind: "activity", id: "act", turn: { id: "t1", startedAt: 1, status: "", steps: [], skills: [], streaming: "" } })]).size).toBe(0);
  });

  it("puts a stopped turn's line after the turn's last row, answer or not", () => {
    const kept = turnEnds([user("u1", "hi"), run("t1", "interrupted"), bot("a1", "Half an", { partial: "stopped" })]);
    expect([...kept.keys()]).toEqual(["a1"]);
    expect(kept.get("a1")).toMatchObject({ kind: "stopped", allowed: 0, kept: true });
    const bare = turnEnds([user("u1", "hi"), run("t1", "interrupted")]);
    expect([...bare.keys()]).toEqual(["act-t1"]);
    expect(bare.get("act-t1")).toMatchObject({ kind: "stopped", kept: false });
  });

  it("counts the asks the person allowed in the turn, and not the denied, expired or still open ones", () => {
    const ends = turnEnds([
      user("u1", "post it"),
      run("t1", "interrupted"),
      ask("p1", { resolved: "once" }),
      ask("p2", { resolved: "session" }),
      ask("p3", { resolved: "always" }),
      ask("p4", { resolved: "deny" }),
      ask("p5", { resolved: "once", expired: "timeout" }),
      ask("p6"),
    ]);
    expect(ends.get("p6")).toMatchObject({ kind: "stopped", allowed: 3 });
  });

  it("still counts an ask allowed before a steer moved the activity row below it", () => {
    // liveBeside puts the running turn's row under the steered message, so the answered ask now comes before it
    const ends = turnEnds([user("u1", "post it"), ask("p1", { resolved: "once" }), user("u2", "and also this", { steered: true }), run("t1", "interrupted")]);
    expect(ends.get("act-t1")).toMatchObject({ kind: "stopped", allowed: 1 });
  });

  it("does not count an ask raised before the turn started, which the backward scan reaches", () => {
    // an approval raised while no turn ran is `outside`; the turn's row comes after the person's message and it
    const ends = turnEnds([ask("p0", { resolved: "once", outside: true }), user("u1", "post it"), run("t1", "interrupted")]);
    expect(ends.get("act-t1")).toMatchObject({ kind: "stopped", allowed: 0 });
    const between = turnEnds([user("u1", "post it"), ask("p1", { resolved: "once", outside: true }), run("t1", "interrupted")]);
    expect(between.get("act-t1")).toMatchObject({ allowed: 0 });
  });

  it("does not count an earlier turn's ask a second time when that turn's own row comes first", () => {
    const ends = turnEnds([user("u1", "one"), run("t1", "interrupted"), ask("p1", { resolved: "once" }), run("t2", "interrupted")]);
    expect(ends.get("p1")).toMatchObject({ allowed: 1 });
    expect(ends.get("act-t2")).toMatchObject({ allowed: 0 });
  });

  it("counts asks turn by turn, so one turn's allowed actions never become another's", () => {
    const ends = turnEnds([
      user("u1", "one"),
      run("t1", "interrupted"),
      ask("p1", { resolved: "once" }),
      user("u2", "two"),
      run("t2", "interrupted"),
    ]);
    expect(ends.get("p1")).toMatchObject({ allowed: 1 });
    expect(ends.get("act-t2")).toMatchObject({ allowed: 0 });
  });

  it("does not end a turn at a message the person typed while it ran: what came after it was still the turn's", () => {
    // a message typed mid-turn is a held row the moment it is typed, so an ask allowed after it is in the list after it
    const held = turnEnds([user("u1", "post it"), run("t1", "interrupted"), user("u2", "and then this", { held: true }), ask("p1", { resolved: "once" })]);
    expect([...held.keys()]).toEqual(["p1"]);
    expect(held.get("p1")).toMatchObject({ kind: "stopped", allowed: 1 });
    expect(endWords(held.get("p1") as TurnEnd, true)).toBe("You stopped this turn. You approved 1 action, and it may already have gone out.");
    // queued, dropped and a steer that got no answer wait the same way
    for (const over of [{ wait: "queued" }, { wait: "dropped" }, { steerUnknown: true }, { steered: true }]) {
      const ends = turnEnds([user("u1", "post it"), run("t1", "interrupted"), user("u2", "more", over), ask("p1", { resolved: "once" })]);
      expect(ends.get("p1"), JSON.stringify(over)).toMatchObject({ allowed: 1 });
    }
  });

  it("puts the line after the turn's last row, and not after a message that only waits", () => {
    const ends = turnEnds([user("u1", "hi"), run("t1", "interrupted"), bot("a1", "Half an", { partial: "stopped" }), user("u2", "and this", { held: true })]);
    expect([...ends.keys()]).toEqual(["a1"]);
    expect(ends.get("a1")).toMatchObject({ kept: true });
    // with nothing of the turn's after its activity row, the line is that row's
    const bare = turnEnds([user("u1", "hi"), run("t1", "interrupted"), user("u2", "and this", { held: true })]);
    expect([...bare.keys()]).toEqual(["act-t1"]);
  });

  it("still ends a turn at a message that was sent, which starts the next one", () => {
    const ends = turnEnds([user("u1", "one"), run("t1", "interrupted"), user("u2", "two"), ask("p2", { resolved: "once" })]);
    expect(ends.get("act-t1")).toMatchObject({ allowed: 0 });
  });

  it("says a failed turn's own words, and whether any answer was kept", () => {
    const half = turnEnds([user("u1", "hi"), run("t1", "error", { error: "rate limit" }), bot("a1", "The first", { partial: "failed" })]);
    expect(half.get("a1")).toMatchObject({ kind: "failed", kept: true, why: "rate limit" });
    const none = turnEnds([user("u1", "hi"), run("t1", "error", { error: "  " })]);
    expect(none.get("act-t1")).toMatchObject({ kind: "failed", kept: false });
    expect(none.get("act-t1")).not.toHaveProperty("why");
  });

  it("does not say the person stopped a turn that was cut short for a reason, such as the connection going", () => {
    // the store ends what ran as interrupted with "Connection lost" when the bridge goes (state/reducer.ts, the conn case)
    const lost = turnEnds([user("u1", "hi"), run("t1", "interrupted", { error: "Connection lost" })]);
    expect(lost.get("act-t1")).toMatchObject({ kind: "failed", kept: false, why: "Connection lost" });
    expect(endWords(lost.get("act-t1") as TurnEnd, true)).toBe("No answer came: Connection lost");
    // a stop with no reason, and one whose reason is only spaces, is still the person's
    expect(turnEnds([user("u1", "hi"), run("t1", "interrupted", { error: "  " })]).get("act-t1")).toMatchObject({ kind: "stopped" });
  });

  describe("Try again", () => {
    it("is not offered for a turn lost from view: the runtime may still be on it, and a second send would start another", () => {
      expect(turnEnds([user("u1", "hi"), run("t1", "interrupted", { error: "Connection lost" })]).get("act-t1")).not.toHaveProperty("retry");
    });

    it("is the person's message, for a failed last turn that kept nothing", () => {
      expect(turnEnds([user("u1", "Post the sale"), run("t1", "error", { error: "offline" })]).get("act-t1")?.retry).toBe("Post the sale");
    });

    it("is left to the answer row when words were kept, so the person sees one, not two", () => {
      expect(turnEnds([user("u1", "hi"), run("t1", "error"), bot("a1", "The first", { partial: "failed" })]).get("a1")).not.toHaveProperty("retry");
    });

    it("is not offered for a stopped turn, which the person ended on purpose", () => {
      expect(turnEnds([user("u1", "hi"), run("t1", "interrupted")]).get("act-t1")).not.toHaveProperty("retry");
    });

    it("is not offered while a message of the person's waits behind the turn", () => {
      expect(turnEnds([user("u1", "Post the sale"), run("t1", "error", { error: "offline" }), user("u2", "then", { held: true })]).get("act-t1")).not.toHaveProperty("retry");
    });

    it("is offered for the chat's last turn alone, however many failed before it", () => {
      const ends = turnEnds([user("u1", "one"), run("t1", "error"), user("u2", "two"), run("t2", "error"), user("u3", "three"), run("t3", "error")]);
      expect([...ends].map(([id, end]) => [id, end.retry])).toEqual([
        ["act-t1", undefined],
        ["act-t2", undefined],
        ["act-t3", "three"],
      ]);
    });

    it("is not offered once the chat has moved on", () => {
      const ends = turnEnds([user("u1", "one"), run("t1", "error"), user("u2", "two"), run("t2", "done"), bot("a2", "ok")]);
      expect(ends.get("act-t1")).not.toHaveProperty("retry");
    });

    it("is not offered for a message that cannot be one plain turn again", () => {
      for (const over of [{ error: "offline" }, { wait: "queued" }, { held: true }, { steered: true }, { steerUnknown: true }, { files: [{ name: "a.png" }] }, { kept: [{ name: "a.png" }] }]) {
        expect(turnEnds([user("u1", "hi", over), run("t1", "error")]).get("act-t1"), JSON.stringify(over)).not.toHaveProperty("retry");
      }
      expect(turnEnds([user("u1", "hi", { kept: [] }), run("t1", "error")]).get("act-t1")?.retry).toBe("hi");
      expect(turnEnds([user("u1", "  "), run("t1", "error")]).get("act-t1")).not.toHaveProperty("retry");
    });
  });
});

describe("replayTarget: the answer that offers Regenerate, or Try again when it was cut short", () => {
  const lost = () => run("t1", "interrupted", { error: "Connection lost" });

  it("is the last answer of a turn that finished, that the person stopped, or that failed outright", () => {
    expect(replayTarget([user("u1", "hi"), run("t1", "done"), bot("a1", "hello")])).toEqual({ answer: "a1", text: "hi" });
    expect(replayTarget([user("u1", "hi"), run("t1", "interrupted"), bot("a1", "Half an", { partial: "stopped" })])).toEqual({ answer: "a1", text: "hi" });
    expect(replayTarget([user("u1", "hi"), run("t1", "error", { error: "offline" }), bot("a1", "The first", { partial: "failed" })])).toEqual({ answer: "a1", text: "hi" });
  });

  it("is none for an answer whose turn was lost from view, as no Try again goes on that turn's own line", () => {
    const items = [user("u1", "hi"), lost(), bot("a1", "Half an", { partial: "stopped" })];
    expect(lostFromView(items, "a1")).toBe(true);
    expect(replayTarget(items)).toBeNull();
    expect(turnEnds(items).get("a1")).not.toHaveProperty("retry");
  });

  it("looks at the answer's own turn only: an earlier turn that was lost does not take a later answer's control", () => {
    expect(replayTarget([user("u1", "one"), lost(), user("u2", "two"), run("t2", "done"), bot("a2", "ok")])).toEqual({ answer: "a2", text: "two" });
    // nor when the later turn left no activity row of its own
    expect(replayTarget([user("u1", "one"), lost(), user("u2", "two"), bot("a2", "ok")])).toEqual({ answer: "a2", text: "two" });
  });

  it("goes back past a message that only waits to the turn it was typed in, and past an answer that is not found to nothing", () => {
    expect(lostFromView([user("u1", "hi"), lost(), user("u2", "then", { held: true }), bot("a1", "Half an")], "a1")).toBe(true);
    expect(lostFromView([user("u1", "hi"), lost()], "nothing")).toBe(false);
  });
});

describe("hearEnds: which endings a screen reader is told", () => {
  const stopped = (id: string) => turnEnds([user("u", "hi"), run(id, "interrupted")]);
  const both = (...ids: string[]) => new Map(ids.flatMap((id) => [...stopped(id)]));

  it("says an ending that comes while the person is here, once", () => {
    let heard = startHeard("kami", true, new Map());
    let look = hearEnds(heard, "kami", true, stopped("t1"));
    expect(look.say).toHaveLength(1);
    heard = look.heard;
    look = hearEnds(heard, "kami", true, stopped("t1"));
    expect(look.say).toHaveLength(0);
  });

  it("does not say the endings already there when the chat opened, they are history", () => {
    const heard = startHeard("kami", true, stopped("t1"));
    expect(hearEnds(heard, "kami", true, stopped("t1")).say).toHaveLength(0);
    // a later one is said, the earlier still is not
    expect(hearEnds(heard, "kami", true, both("t1", "t2")).say).toHaveLength(1);
  });

  it("does not say the endings in a history that arrives after the chat opened, and says nothing while it is read", () => {
    let heard = startHeard("kami", false, new Map());
    // read in part, or not at all: the rows may already be there, and nothing is said yet
    let look = hearEnds(heard, "kami", false, stopped("t1"));
    expect(look.say).toHaveLength(0);
    heard = look.heard;
    // the history arrives with that ending in it: heard, not said
    look = hearEnds(heard, "kami", true, stopped("t1"));
    expect(look.say).toHaveLength(0);
    heard = look.heard;
    // an ending after that is said
    look = hearEnds(heard, "kami", true, both("t1", "t2"));
    expect(look.say).toHaveLength(1);
    expect(look.say[0]).toMatchObject({ kind: "stopped" });
  });

  it("starts again for another chat, whose history is its own", () => {
    const heard = startHeard("kami", true, stopped("t1"));
    // the same box shows another chat: its endings are history to it, and it is not said that kami's went
    expect(hearEnds(heard, "friren", true, stopped("t9")).say).toHaveLength(0);
    // another chat that has not arrived yet says nothing until it does
    const next = hearEnds(heard, "buddy", false, stopped("t9")).heard;
    expect(next.chat).toBe("buddy");
    expect(hearEnds(next, "buddy", true, stopped("t9")).say).toHaveLength(0);
  });
});

describe("endWords", () => {
  const stopped = (allowed: number, kept = false): TurnEnd => ({ kind: "stopped", allowed, kept });
  const failed = (kept: boolean, why?: string): TurnEnd => ({ kind: "failed", allowed: 0, kept, ...(why ? { why } : {}) });

  it("says nothing was sent only in a member's chat, and only when no ask was allowed", () => {
    expect(endWords(stopped(0), true)).toBe("You stopped this turn. Nothing was sent.");
    expect(endWords(stopped(0), false)).toBe("You stopped this turn.");
  });

  it("says how many actions the person approved and that an approved action may already have gone out, one or more, in either kind of chat", () => {
    for (const member of [true, false]) {
      expect(endWords(stopped(1), member)).toBe("You stopped this turn. You approved 1 action, and it may already have gone out.");
      expect(endWords(stopped(3), member)).toBe("You stopped this turn. You approved 3 actions, and they may already have gone out.");
    }
  });

  it("never says that an approved action was sent, since the app holds no receipt of what one did", () => {
    for (const n of [1, 2, 10]) {
      const words = endWords(stopped(n), true);
      // the count is of approvals, and the only word about delivery is the maybe: take it out and none is left
      expect(words, String(n)).toContain(`approved ${n} action`);
      expect(words, String(n)).toContain("may already have gone out");
      expect(words.replace("may already have gone out", ""), String(n)).not.toMatch(/gone out|sent|delivered/i);
    }
  });

  it("says why a failed turn stopped, and says so plainly when the runtime gave no reason", () => {
    expect(endWords(failed(true, "rate limit"), true)).toBe("This answer stopped halfway: rate limit");
    expect(endWords(failed(true), true)).toBe("This answer stopped halfway.");
    expect(endWords(failed(false, "rate limit"), true)).toBe("No answer came: rate limit");
    expect(endWords(failed(false), true)).toBe("No answer came.");
  });

  it("speaks ja, ko and zh, with the count in every language", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      for (const e of [stopped(0), stopped(1), stopped(4), failed(true, "x"), failed(false)]) {
        const words = endWords(e, true);
        expect(words, `${lang} ${e.kind}`).not.toMatch(/\{|\}/);
        expect(words, `${lang} ${e.kind}`).not.toBe("");
      }
      expect(endWords(stopped(4), true), lang).toContain("4");
    }
  });
});

describe("what turnEnd.ts leaves alone", () => {
  it("only reads the chat's rows: it sends, approves and settles nothing", () => {
    const mine = readFileSync(new URL("./turnEnd.ts", import.meta.url), "utf8");
    const line = readFileSync(new URL("./TurnEndLine.tsx", import.meta.url), "utf8");
    for (const src of [mine, line]) expect(src).not.toMatch(/approv\w*\(|bridge|request\(|invoke\(|\.send\(/);
  });
});
