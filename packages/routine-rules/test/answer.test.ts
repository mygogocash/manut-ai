import { describe, expect, it } from "vitest";
import { createRoutine, MAX_ROUTINE_ANSWER_CHARS, proposedTiming, readRoutineAnswer, routineAnswerOf } from "../src/index";

// The strict reader of a model's answer (item 237t2). Each shape it takes is listed once, and each it refuses beside it.

const text = (value: unknown) => JSON.stringify(value);

describe("the shapes it takes", () => {
  const taken: Array<[string, unknown]> = [
    ["daily", { action: "send", trigger: { kind: "daily", at: "09:00" } }],
    ["weekly", { action: "brief", trigger: { kind: "weekly", weekdays: [1, 3, 5], at: "16:30" } }],
    ["monthly on a day", { action: "pay", trigger: { kind: "monthly", day: 28, at: "00:00" } }],
    ["monthly on the last day", { action: "draft", trigger: { kind: "monthly", day: "last", at: "23:59" } }],
    ["a night window", { action: "reply", trigger: { kind: "window", from: "22:00", to: "08:00" } }],
    ["unclear when", { unclear: "when" }],
    ["unclear what", { unclear: "what" }],
  ];
  for (const [name, value] of taken) {
    it(name, () => expect(readRoutineAnswer(text(value))).toEqual(value));
  }

  it("takes every kind of work in the list", () => {
    for (const action of ["brief", "draft", "reply", "send", "pay", "delete"]) {
      expect(readRoutineAnswer(text({ action, trigger: { kind: "daily", at: "09:00" } }))).toMatchObject({ action });
    }
  });

  it("takes white space around the object, and keys in any order", () => {
    expect(readRoutineAnswer(`\n  ${text({ trigger: { at: "09:00", kind: "daily" }, action: "send" })}  \n`))
      .toEqual({ action: "send", trigger: { kind: "daily", at: "09:00" } });
  });

  it("puts weekdays in order", () => {
    expect(readRoutineAnswer(text({ action: "send", trigger: { kind: "weekly", weekdays: [5, 1], at: "09:00" } })))
      .toEqual({ action: "send", trigger: { kind: "weekly", weekdays: [1, 5], at: "09:00" } });
  });
});

describe("the shapes it refuses", () => {
  const daily = { kind: "daily", at: "09:00" };
  const refused: Array<[string, unknown]> = [
    ["an empty answer", ""],
    ["white space only", "   "],
    ["not a string", 42],
    ["text before the JSON", `Sure! ${text({ action: "send", trigger: daily })}`],
    ["text after the JSON", `${text({ action: "send", trigger: daily })} Hope that helps.`],
    ["a code fence", "```json\n" + text({ action: "send", trigger: daily }) + "\n```"],
    ["broken JSON", '{"action": "send", "trigger": {"kind": "daily", "at": "09:00"}'],
    ["a JSON array", text([{ action: "send", trigger: daily }])],
    ["a JSON string", text('{"action":"send"}')],
    ["an extra field", text({ action: "send", trigger: daily, asksFirst: false })],
    ["a name from the model", text({ action: "send", trigger: daily, name: "Something else" })],
    ["an extra field in the timing", text({ action: "send", trigger: { ...daily, timeZone: "UTC" } })],
    ["an extra field beside unclear", text({ unclear: "when", action: "send" })],
    ["an unclear outside the list", text({ unclear: "everything" })],
    ["a kind of work outside the list", text({ action: "transfer", trigger: daily })],
    ["a kind of work in capitals", text({ action: "Send", trigger: daily })],
    ["no kind of work", text({ trigger: daily })],
    ["no timing", text({ action: "send" })],
    ["a stock trigger", text({ action: "send", trigger: { kind: "stockBelow", threshold: 3 } })],
    ["an unknown timing", text({ action: "send", trigger: { kind: "hourly", at: "09:00" } })],
    ["an hour out of range", text({ action: "send", trigger: { kind: "daily", at: "24:00" } })],
    ["minutes out of range", text({ action: "send", trigger: { kind: "daily", at: "09:60" } })],
    ["a clock without its leading zero", text({ action: "send", trigger: { kind: "daily", at: "9:00" } })],
    ["a weekday out of range", text({ action: "send", trigger: { kind: "weekly", weekdays: [7], at: "09:00" } })],
    ["a weekday that is not whole", text({ action: "send", trigger: { kind: "weekly", weekdays: [1.5], at: "09:00" } })],
    ["no weekdays", text({ action: "send", trigger: { kind: "weekly", weekdays: [], at: "09:00" } })],
    ["a weekday twice", text({ action: "send", trigger: { kind: "weekly", weekdays: [1, 1], at: "09:00" } })],
    ["a day of the month past the 28th", text({ action: "send", trigger: { kind: "monthly", day: 31, at: "09:00" } })],
    ["day zero", text({ action: "send", trigger: { kind: "monthly", day: 0, at: "09:00" } })],
    ["a window that starts where it ends", text({ action: "reply", trigger: { kind: "window", from: "22:00", to: "22:00" } })],
    ["a prototype key", '{"action":"send","trigger":{"kind":"daily","at":"09:00"},"__proto__":{"asksFirst":false}}'],
  ];
  for (const [name, value] of refused) {
    it(name, () => expect(readRoutineAnswer(value)).toBeNull());
  }

  it("takes an answer at its limit and refuses one character past it", () => {
    const answer = text({ action: "send", trigger: { kind: "daily", at: "09:00" } });
    const atLimit = answer + " ".repeat(MAX_ROUTINE_ANSWER_CHARS - answer.length);
    expect(atLimit.length).toBe(MAX_ROUTINE_ANSWER_CHARS);
    expect(readRoutineAnswer(atLimit)).not.toBeNull();
    expect(readRoutineAnswer(`${atLimit} `)).toBeNull();
  });

  it("refuses an object that is not a plain one", () => {
    expect(routineAnswerOf(new Map())).toBeNull();
    expect(routineAnswerOf(Object.assign(Object.create({ action: "send" }), { trigger: { kind: "daily", at: "09:00" } }))).toBeNull();
  });
});

describe("the package decides", () => {
  it("makes a reply routine ask first whatever the model wanted, since the answer has no say in it", () => {
    const answer = readRoutineAnswer(text({ action: "reply", trigger: { kind: "window", from: "22:00", to: "08:00" } }));
    if (!answer || "unclear" in answer) throw new Error("not read");
    const made = createRoutine({ id: "p", name: "Answer messages at night", action: answer.action, trigger: proposedTiming(answer.action, answer.trigger) });
    expect(made).toMatchObject({ ok: true, routine: { asksFirst: true, trigger: { kind: "window" } } });
  });

  it("runs any other work said for the night once, at the window's start", () => {
    expect(proposedTiming("send", { kind: "window", from: "22:00", to: "08:00" })).toEqual({ kind: "daily", at: "22:00" });
    expect(proposedTiming("reply", { kind: "window", from: "22:00", to: "08:00" })).toEqual({ kind: "window", from: "22:00", to: "08:00" });
    expect(proposedTiming("send", { kind: "daily", at: "09:00" })).toEqual({ kind: "daily", at: "09:00" });
  });
});
