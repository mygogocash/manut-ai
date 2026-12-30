import { describe, expect, it } from "vitest";
import { MAX_TEXT_CHARS, memoryMailStorage } from "../src/index";
import { Desk, OWNER, WORKSPACE, member, sent } from "./helpers";

const open = () => new Desk(memoryMailStorage());

describe("an answer goes back to whoever asked", () => {
  it("in the same step as the end of the turn, and once however often the turn is ended", () => {
    const desk = open();
    const question = desk.ask("nam", "nam-job", ["ton"], "How much is a gluten-free cake?");
    const { turnId } = desk.begin("ton");
    const first = desk.mail.finishTurn("ton", turnId, { status: "completed", text: " 60 baht \n" });
    expect(first).toMatchObject({ ended: true, waitsFor: [], answer: { deliveries: [{ to: "nam", status: "queued", position: 1 }] } });
    expect(desk.mail.finishTurn("ton", turnId, { status: "completed", text: "70 baht" })).toEqual({ ended: false });
    expect(desk.mail.finishTurn("ton", turnId, { status: "failed", reason: "late" })).toEqual({ ended: false });
    expect(desk.mail.queue("nam").deliveries).toMatchObject([{
      text: "60 baht", outcome: "completed", outcomeReason: null, cut: false, replyTo: question.messageId, talkId: question.talkId,
      from: { kind: "member", memberId: "ton" },
    }]);
  });

  /// The case OpenBot gets wrong. Its relay sends back whatever the asked helper's first turn ends with, so here Nam would
  /// be told "I have asked Pim" and never the price.
  it("only when the work is done, when the one who was asked has to ask somebody else", () => {
    const desk = open();
    const question = desk.ask("nam", "nam-job", ["ton"], "How much is a gluten-free cake?");
    const ton = desk.begin("ton");
    desk.ask("ton", ton.turnId, ["pim"], "What does the flour cost?");
    expect(desk.say("ton", ton.turnId, "I have asked Pim.")).toEqual({ waitsFor: ["pim"], answer: null });
    expect(desk.waiting("nam")).toEqual([]);

    const pim = desk.begin("pim");
    expect(desk.say("pim", pim.turnId, "The flour is 40 baht.").answer?.deliveries[0]?.to).toBe("ton");
    expect(desk.waiting("nam")).toEqual([]);

    const again = desk.begin("ton");
    expect(again.read.text).toBe("The flour is 40 baht.");
    desk.say("ton", again.turnId, "The cake is 60 baht.");
    expect(desk.waiting("nam")).toEqual(["The cake is 60 baht."]);
    expect(desk.mail.queue("nam").deliveries[0]).toMatchObject({ replyTo: question.messageId });
    expect(desk.waiting("pim")).toEqual([]);
  });

  it("only after everyone it asked has answered and been read", () => {
    const desk = open();
    desk.ask("nam", "nam-job", ["manut"], "What do we sell most?");
    const manut = desk.begin("manut");
    desk.ask("manut", manut.turnId, ["ton", "pim"], "Your numbers, please.");
    expect(desk.say("manut", manut.turnId, "Asked both.").waitsFor).toEqual(["ton", "pim"]);

    desk.say("ton", desk.begin("ton").turnId, "Cakes");
    // Pim answers before Manut has read what Ton said, and Pim's answer still counts as one to read.
    desk.say("pim", desk.begin("pim").turnId, "Bread");
    const first = desk.begin("manut");
    expect(first.read.text).toBe("Cakes");
    expect(desk.say("manut", first.turnId, "One so far.")).toEqual({ waitsFor: ["pim"], answer: null });
    expect(desk.waiting("nam")).toEqual([]);
    const second = desk.begin("manut");
    expect(second.read.text).toBe("Bread");
    expect(desk.say("manut", second.turnId, "Cakes, then bread.").waitsFor).toEqual([]);
    expect(desk.waiting("nam")).toEqual(["Cakes, then bread."]);
  });

  it("from each member of several that were asked at once", () => {
    const desk = open();
    const question = desk.ask("manut", "manut-job", ["nam", "ton"], "What is new?");
    desk.say("ton", desk.begin("ton").turnId, "Two orders");
    desk.say("nam", desk.begin("nam").turnId, "Three chats");
    expect(desk.mail.queue("manut").deliveries).toMatchObject([
      { text: "Two orders", from: { memberId: "ton" }, replyTo: question.messageId },
      { text: "Three chats", from: { memberId: "nam" }, replyTo: question.messageId },
    ]);
  });

  it("and never to an answer, so a circle of members ends", () => {
    const desk = open();
    desk.ask("nam", "nam-job", ["ton"], "Can we open on Monday?");
    const ton = desk.begin("ton");
    desk.ask("ton", ton.turnId, ["pim"], "Can we?");
    desk.say("ton", ton.turnId, "Asking Pim.");
    const pim = desk.begin("pim");
    desk.ask("pim", pim.turnId, ["nam"], "Can we?");
    desk.say("pim", pim.turnId, "Asking Nam.");

    const nam = desk.begin("nam");
    expect(desk.say("nam", nam.turnId, "I do not know.").answer?.deliveries[0]?.to).toBe("pim");
    expect(desk.say("pim", desk.begin("pim").turnId, "Nam does not know.").answer?.deliveries[0]?.to).toBe("ton");
    expect(desk.say("ton", desk.begin("ton").turnId, "Nobody knows.").answer?.deliveries[0]?.to).toBe("nam");
    const last = desk.begin("nam");
    expect(last.read.text).toBe("Nobody knows.");
    expect(desk.say("nam", last.turnId, "Then we ask the owner.")).toEqual({ waitsFor: [], answer: null });
    for (const memberId of ["nam", "ton", "pim"]) expect(desk.mail.queue(memberId).total).toBe(0);
  });

  /// The mail never drops a question and keeps its answer, but a record can be older than the rules that read it.
  it("and to nobody when the question it answers is no longer there", () => {
    const storage = memoryMailStorage();
    const desk = new Desk(storage);
    desk.ask("nam", "nam-job", ["ton"], "How much is it?");
    desk.say("ton", desk.begin("ton").turnId, "60 baht");
    storage.transaction((kv) => {
      const record = kv.get(`team-mail:${WORKSPACE}`) as { messages: unknown[] };
      kv.put(`team-mail:${WORKSPACE}`, { ...record, messages: record.messages.slice(1) });
    });
    const { turnId, read } = desk.begin("nam");
    expect(read.text).toBe("60 baht");
    expect(desk.say("nam", turnId, "Thank you.")).toEqual({ waitsFor: [], answer: null });
    expect(desk.mail.unfinished()).toEqual([]);
    for (const memberId of ["nam", "ton"]) expect(desk.mail.queue(memberId).total).toBe(0);
  });

  it("and not to a person, whose answer is in the chat", () => {
    const desk = open();
    sent(desk.mail.send({ key: "send-1", from: OWNER, to: ["nam"], text: "What is new?" }));
    const nam = desk.begin("nam");
    desk.ask("nam", nam.turnId, ["ton"], "What is new?");
    expect(desk.say("nam", nam.turnId, "I will ask Ton.")).toEqual({ waitsFor: ["ton"], answer: null });
    desk.say("ton", desk.begin("ton").turnId, "Two orders");
    expect(desk.say("nam", desk.begin("nam").turnId, "Two orders came in.")).toEqual({ waitsFor: [], answer: null });
  });
});

describe("whoever asked is told when no answer comes", () => {
  it.each([
    [{ status: "failed", reason: "budget_exceeded" }, "budget_exceeded"],
    [{ status: "interrupted", reason: "stopped" }, "stopped"],
    // An error's own words can hold anything, a customer's name or a key, so only a code is kept.
    [{ status: "failed", reason: "TypeError: cannot read the order of Khun Somchai" }, "unknown"],
    [{ status: "failed", reason: "" }, "unknown"],
  ] as const)("with how it ended: %o", (end, reason) => {
    const desk = open();
    desk.ask("nam", "nam-job", ["ton"], "How much is it?");
    const { turnId, read } = desk.begin("ton");
    expect(desk.mail.finishTurn("ton", turnId, end)).toMatchObject({ ended: true, answer: { deliveries: [{ to: "nam" }] } });
    expect(desk.mail.delivery(read.id)).toMatchObject({ status: end.status, reason });
    expect(desk.mail.queue("nam").deliveries).toMatchObject([{ text: "", outcome: end.status, outcomeReason: reason }]);
    expect(JSON.stringify(desk.mail.exchanges("nam"))).not.toContain("Somchai");
  });

  it("when the turn never got as far as beginning", () => {
    const desk = open();
    desk.ask("nam", "nam-job", ["ton"], "How much is it?");
    desk.mail.startNext("ton", "ton-1");
    expect(desk.mail.finishTurn("ton", "ton-1", { status: "failed", reason: "not_connected" })).toMatchObject({ ended: true });
    expect(desk.mail.queue("nam").deliveries).toMatchObject([{ outcome: "failed", outcomeReason: "not_connected" }]);
  });

  it("when a person takes the question out of the queue", () => {
    const desk = open();
    const question = desk.ask("nam", "nam-job", ["ton"], "How much is it?");
    expect(desk.mail.cancel("ton", question.deliveries[0]!.id)).toMatchObject({ ok: true, answer: { deliveries: [{ to: "nam" }] } });
    // Pressing it twice is the same as once: nothing is refused, and Nam is told once.
    expect(desk.mail.cancel("ton", question.deliveries[0]!.id)).toEqual({ ok: true, waitsFor: [], answer: null });
    expect(desk.mail.queue("nam").deliveries).toMatchObject([{ outcome: "cancelled", text: "", from: { memberId: "ton" } }]);
    expect(desk.mail.waitsFor("nam", "nam-job")).toEqual(["ton"]);
    desk.say("nam", desk.begin("nam").turnId, "Never mind.");
    expect(desk.mail.waitsFor("nam", "nam-job")).toEqual([]);
  });

  /// Ton had asked Pim for Nam. With Pim's answer gone Ton will not be started again, so somebody has to tell Nam.
  it("when a person takes out the answer that somebody in between was waiting for", () => {
    const desk = open();
    const question = desk.ask("nam", "nam-job", ["ton"], "How much is a cake?");
    const ton = desk.begin("ton");
    desk.ask("ton", ton.turnId, ["pim"], "And the flour?");
    desk.say("ton", ton.turnId, "Asking Pim.");
    const answer = desk.say("pim", desk.begin("pim").turnId, "40 baht").answer!;
    expect(desk.mail.cancel("ton", answer.deliveries[0]!.id)).toMatchObject({ ok: true, answer: { deliveries: [{ to: "nam" }] } });
    expect(desk.mail.queue("nam").deliveries).toMatchObject([{ outcome: "cancelled", replyTo: question.messageId }]);
    expect(desk.mail.queue("ton").total).toBe(0);
  });

  /// Here Ton is still at work on Nam's question, so the end of that work is what Nam hears.
  it("and only once, when that answer is taken out before the one in between has finished", () => {
    const desk = open();
    const question = desk.ask("nam", "nam-job", ["ton"], "How much is a cake?");
    const ton = desk.begin("ton");
    desk.ask("ton", ton.turnId, ["pim"], "And the flour?");
    const answer = desk.say("pim", desk.begin("pim").turnId, "40 baht").answer!;
    expect(desk.mail.cancel("ton", answer.deliveries[0]!.id)).toEqual({ ok: true, waitsFor: [], answer: null });
    expect(desk.mail.queue("nam").total).toBe(0);
    expect(desk.say("ton", ton.turnId, "60 baht").answer?.deliveries[0]?.to).toBe("nam");
    expect(desk.mail.queue("nam").deliveries).toMatchObject([{ text: "60 baht", outcome: "completed", replyTo: question.messageId }]);
  });

  it("once the others it was waiting for have answered, when its own turn failed in between", () => {
    const desk = open();
    desk.ask("nam", "nam-job", ["ton"], "How much is a cake?");
    const ton = desk.begin("ton");
    desk.ask("ton", ton.turnId, ["pim"], "And the flour?");
    expect(desk.mail.finishTurn("ton", ton.turnId, { status: "failed", reason: "model_unavailable" }))
      .toMatchObject({ ended: true, waitsFor: ["pim"], answer: null });
    desk.say("pim", desk.begin("pim").turnId, "40 baht");
    desk.say("ton", desk.begin("ton").turnId, "60 baht");
    expect(desk.waiting("nam")).toEqual(["60 baht"]);
  });
});

describe("what an answer says", () => {
  it("is cut at the limit by whole letters, and marked", () => {
    const desk = open();
    desk.ask("nam", "nam-job", ["ton"], "Tell me everything.");
    desk.say("ton", desk.begin("ton").turnId, "🍞".repeat(MAX_TEXT_CHARS + 1));
    const [long] = desk.mail.queue("nam").deliveries;
    expect(long?.cut).toBe(true);
    expect(long?.text === "🍞".repeat(MAX_TEXT_CHARS)).toBe(true);

    desk.ask("nam", "nam-other", ["pim"], "And you?");
    desk.say("pim", desk.begin("pim").turnId, "ข".repeat(MAX_TEXT_CHARS));
    const whole = desk.mail.queue("nam").deliveries[1];
    expect(whole?.cut).toBe(false);
    expect(whole?.text).toHaveLength(MAX_TEXT_CHARS);
  });

  it("can be nothing at all, and still says that the work is done", () => {
    const desk = open();
    desk.ask("nam", "nam-job", ["ton"], "Anything?");
    desk.say("ton", desk.begin("ton").turnId, " \n ");
    expect(desk.mail.queue("nam").deliveries).toMatchObject([{ text: "", outcome: "completed", cut: false }]);
  });
});

describe("a job of a member's own, which the mail did not start", () => {
  it("can ask whom it waits for until every answer has been read", () => {
    const desk = open();
    expect(desk.mail.waitsFor("nam", "nam-job")).toEqual([]);
    desk.ask("nam", "nam-job", ["ton"], "How much is it?");
    desk.ask("nam", "nam-job", ["pim"], "Is there a picture?");
    expect(desk.mail.waitsFor("nam", "nam-job")).toEqual(["ton", "pim"]);
    desk.say("ton", desk.begin("ton").turnId, "60 baht");
    expect(desk.mail.waitsFor("nam", "nam-job")).toEqual(["ton", "pim"]);
    const next = desk.begin("nam");
    // The turn that reads an answer is part of the job in which the question was asked.
    expect(desk.mail.waitsFor("nam", next.turnId)).toEqual(["ton", "pim"]);
    desk.say("nam", next.turnId, "Noted.");
    expect(desk.mail.waitsFor("nam", "nam-job")).toEqual(["pim"]);
    desk.say("pim", desk.begin("pim").turnId, "Here.");
    expect(desk.say("nam", desk.begin("nam").turnId, "Done.").waitsFor).toEqual([]);
    expect(desk.mail.waitsFor("nam", "nam-job")).toEqual([]);
    // Another member's turn, or another job, is not mixed up with it.
    expect(desk.mail.waitsFor("ton", "nam-job")).toEqual([]);
  });
});

describe("a call that arrives late from a turn", () => {
  it("sends nothing before the work has begun or once it is over", () => {
    const desk = open();
    desk.ask("nam", "nam-job", ["ton"], "How much is it?");
    const late = (key: string) => desk.mail.send({ key, from: member("ton", "ton-1"), to: ["pim"], text: "And the flour?" });
    desk.mail.startNext("ton", "ton-1");
    expect(late("call-1")).toEqual({ ok: false, reason: "turn_not_running" });
    desk.mail.markRunning("ton", "ton-1");
    expect(late("call-2")).toMatchObject({ ok: true, first: true });
    desk.mail.finishTurn("ton", "ton-1", { status: "interrupted", reason: "stopped" });
    expect(late("call-3")).toEqual({ ok: false, reason: "turn_not_running" });
    // What was sent in time is still what it was, for a caller that asks again.
    expect(late("call-2")).toMatchObject({ ok: true, first: false });
    expect(desk.mail.queue("pim").total).toBe(1);
  });
});
