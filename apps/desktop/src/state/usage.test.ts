import { describe, expect, it } from "vitest";
import { initialState, reduce, type Action, type AppState } from "./store";
import type { BridgeEvent } from "../lib/protocol";
import { addUsage, readUsage, usageTokens } from "./usage";

const T0 = 1_800_000_000_000;

function run(state: AppState, evs: BridgeEvent[]): AppState {
  let s = state;
  evs.forEach((ev, i) => {
    s = reduce(s, { type: "event", ev, now: T0 + i * 500 } as Action);
  });
  return s;
}

const turn = (bot: string, end: Partial<Extract<BridgeEvent, { event: "turn.end" }>> = {}): BridgeEvent[] => [
  { event: "turn.start", bot },
  { event: "message", bot, id: `m-${Math.random()}`, text: "Done." },
  { event: "turn.end", bot, outcome: "done", ...end },
];

describe("reading what a turn used (item 247)", () => {
  it("takes only whole, non-negative counts, and nothing at all as no report", () => {
    expect(readUsage({ input_tokens: 1200, output_tokens: 40, cost_satang: 3 })).toEqual({ input_tokens: 1200, output_tokens: 40, cost_satang: 3 });
    expect(readUsage({ cost_satang: 0 })).toEqual({ cost_satang: 0 });
    // a float, a negative, a string or a number past the safe range is not a count
    expect(readUsage({ input_tokens: 1.5, output_tokens: -1, cost_satang: "3" })).toBeNull();
    expect(readUsage({ cost_satang: 2 ** 60 })).toBeNull();
    expect(readUsage({ input_tokens: 10, cost_satang: 0.25 })).toEqual({ input_tokens: 10 });
    for (const raw of [undefined, null, 3, "x", [], {}]) expect(readUsage(raw)).toBeNull();
  });

  it("counts tokens only when some were reported", () => {
    expect(usageTokens({ input_tokens: 100, output_tokens: 20 })).toBe(120);
    expect(usageTokens({ output_tokens: 20 })).toBe(20);
    expect(usageTokens({ cost_satang: 4 })).toBeNull();
  });

  it("adds a turn to the tally, keeping cost and tokens apart, and never past a safe integer", () => {
    let s = addUsage(undefined, { input_tokens: 100, output_tokens: 20 });
    expect(s).toEqual({ turns: 1, tokens: 120 });
    s = addUsage(s, { cost_satang: 3 });
    expect(s).toEqual({ turns: 2, tokens: 120, costSatang: 3 });
    s = addUsage(s, { cost_satang: 4, input_tokens: 5 });
    expect(s).toEqual({ turns: 3, tokens: 125, costSatang: 7 });
    expect(addUsage({ turns: 1, costSatang: Number.MAX_SAFE_INTEGER }, { cost_satang: 1 }).costSatang).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("a chat's turns and what they used", () => {
  it("keeps each turn's usage on its activity line and adds it to the chat's tally", () => {
    let s = run(initialState(), turn("buddy", { usage: { cost_satang: 3 } }));
    s = run(s, turn("buddy", { usage: { cost_satang: 2, input_tokens: 900, output_tokens: 100 } }));
    const chat = s.chats.buddy;
    expect(chat.spent).toEqual({ turns: 2, costSatang: 5, tokens: 1000 });
    expect(chat.lastTurn?.usage).toEqual({ cost_satang: 2, input_tokens: 900, output_tokens: 100 });
    const lines = chat.items.filter((i) => i.kind === "activity");
    expect(lines.map((i) => (i.kind === "activity" ? i.turn.usage : null))).toEqual([{ cost_satang: 3 }, { cost_satang: 2, input_tokens: 900, output_tokens: 100 }]);
  });

  it("a turn that reported nothing, or nothing readable, adds nothing and is not called free", () => {
    let s = run(initialState(), turn("buddy"));
    expect(s.chats.buddy.spent).toBeUndefined();
    s = run(s, turn("buddy", { usage: { cost_satang: -4 } as never }));
    expect(s.chats.buddy.spent).toBeUndefined();
    expect(s.chats.buddy.lastTurn?.usage).toBeUndefined();
  });

  it("a usage that comes with no turn running is dropped, as every other late turn event is", () => {
    const s = run(initialState(), [{ event: "turn.end", bot: "buddy", outcome: "done", usage: { cost_satang: 9 } }]);
    expect(s.chats.buddy?.spent).toBeUndefined();
  });

  it("a stopped turn's usage, reported after its end, joins that turn and the tally, once, and never a later turn (review of #382)", () => {
    const stopped: BridgeEvent[] = [{ event: "turn.start", bot: "buddy" }, { event: "delta", bot: "buddy", text: "Once upon" }, { event: "turn.end", bot: "buddy", outcome: "interrupted" }];
    let s = run(initialState(), [...stopped, { event: "turn.usage", bot: "buddy", usage: { cost_satang: 4 } }]);
    expect(s.chats.buddy.spent).toEqual({ turns: 1, costSatang: 4 });
    expect(s.chats.buddy.lastTurn?.usage).toEqual({ cost_satang: 4 });
    // a second report for the same turn is not added again
    s = run(s, [{ event: "turn.usage", bot: "buddy", usage: { cost_satang: 4 } }]);
    expect(s.chats.buddy.spent).toEqual({ turns: 1, costSatang: 4 });
    // a later turn running takes none of it
    const later = run(run(initialState(), stopped), [{ event: "turn.start", bot: "buddy" }, { event: "turn.usage", bot: "buddy", usage: { cost_satang: 4 } }]);
    expect(later.chats.buddy.spent).toBeUndefined();
    // nor does a turn that ended on its own
    expect(run(initialState(), [...turn("buddy"), { event: "turn.usage", bot: "buddy", usage: { cost_satang: 4 } }]).chats.buddy.spent).toBeUndefined();
  });

  it("a replayed turn keeps its usage on its line but is not in the since-opened tally, and a live one still is (review of #382)", () => {
    const replayed: BridgeEvent[] = [
      { event: "turn.start", bot: "buddy", replay: true },
      { event: "turn.end", bot: "buddy", outcome: "done", usage: { cost_satang: 6 }, replay: true },
    ];
    let s = run(initialState(), replayed);
    expect(s.chats.buddy.spent).toBeUndefined();
    expect(s.chats.buddy.lastTurn?.usage).toEqual({ cost_satang: 6 });
    s = run(s, turn("buddy", { usage: { cost_satang: 2 } }));
    expect(s.chats.buddy.spent).toEqual({ turns: 1, costSatang: 2 });
    // a replayed late report of a stopped turn is kept on the line and left out of the tally too
    const stopped = run(initialState(), [
      { event: "turn.start", bot: "buddy", replay: true },
      { event: "turn.end", bot: "buddy", outcome: "interrupted", replay: true },
      { event: "turn.usage", bot: "buddy", usage: { cost_satang: 5 }, replay: true },
    ]);
    expect(stopped.chats.buddy.spent).toBeUndefined();
    expect(stopped.chats.buddy.lastTurn?.usage).toEqual({ cost_satang: 5 });
  });

  it("a folder chat keeps its own tally, apart from its member's main chat", () => {
    const s = run(initialState(), [
      { event: "turn.start", bot: "kit", session: "lane-1" },
      { event: "turn.end", bot: "kit", session: "lane-1", outcome: "done", usage: { input_tokens: 40, output_tokens: 2 } },
    ]);
    const lane = Object.entries(s.chats).find(([k]) => k !== "kit" && k.includes("lane-1"));
    expect(lane?.[1].spent).toEqual({ turns: 1, tokens: 42 });
    expect(s.chats.kit?.spent).toBeUndefined();
  });
});
