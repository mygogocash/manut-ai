// A conversation's header says what its answers used (item 247 review): a Connected thread's tally is kept under its own chat key,
// and the thread header, not the main chat's, is the one drawn for it, so it carries the cost line too.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getStore, initialState, reduce, type Action } from "../state/store";
import { ThreadChat } from "./ThreadChat";
import { threadKey } from "./types";
import type { Bot, BridgeEvent } from "../lib/protocol";

afterEach(() => vi.restoreAllMocks());

const draw = (events: BridgeEvent[]) => {
  let s = initialState();
  events.forEach((ev, i) => {
    s = reduce(s, { type: "event", ev, now: 1_800_000_000_000 + i * 500 } as Action);
  });
  vi.spyOn(getStore(), "getSnapshot").mockReturnValue({ ...s, ...getStore().actions } as never);
  const bot = { name: "buddy", display_name: "Manut", status: "online", running: false } as unknown as Bot;
  return renderToString(createElement(ThreadChat, { bot, thread: "t1" }));
};

describe("a thread's header", () => {
  const bot = threadKey("buddy", "t1");
  it("shows the cost line of what this conversation's answers reported", () => {
    const html = draw([
      { event: "turn.start", bot },
      { event: "message", bot, id: "m1", text: "Done." },
      { event: "turn.end", bot, outcome: "done", usage: { cost_satang: 9 } },
    ]);
    expect(html).toContain('data-testid="head-cost"');
    expect(html).toContain("฿0.09");
  });

  it("draws no cost line while nothing was reported", () => {
    expect(draw([])).not.toContain('data-testid="head-cost"');
  });
});
