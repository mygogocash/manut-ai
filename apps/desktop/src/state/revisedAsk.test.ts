// An ask whose words can be changed (item 237n): its card keeps the words and the revision the runtime sent, takes a later revision in
// place while it waits, and ignores a replay, an older revision and anything that arrives once it has settled or ended.
import { expect, it } from "vitest";
import type { BridgeEvent } from "../lib/protocol";
import { initialState, reduce, type Action, type AppState, type ApprovalItem } from "./store";

const BOT = "nam";
const opened = (): AppState => reduce(initialState(), { type: "chat.opened", bot: BOT, res: { session_id: BOT, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
const event = (s: AppState, ev: Record<string, unknown>): AppState => reduce(s, { type: "event", ev: { ...ev, bot: BOT } as unknown as BridgeEvent, now: 2000 } as Action);
const ask = (revision: unknown, words: unknown, more: Record<string, unknown> = {}) => ({ event: "approval.request", request_id: "r1", title: "Send a reply", command: `Reply: "${String(words)}"`, choices: ["once", "deny"], revision, words, ...more });
const card = (s: AppState) => s.chats[BOT]!.items.find((i): i is ApprovalItem => i.kind === "approval")!;

it("keeps the words, the revision and Ask again from the event, and takes a later revision in place", () => {
  let s = event(opened(), ask(1, "First.", { ask_again: true }));
  expect(card(s)).toMatchObject({ words: "First.", revision: 1, askAgain: true, command: 'Reply: "First."' });
  s = event(s, ask(2, "Second."));
  expect(s.chats[BOT]!.items.filter((i) => i.kind === "approval")).toHaveLength(1);
  expect(card(s)).toMatchObject({ words: "Second.", revision: 2, command: 'Reply: "Second."', askAgain: true });
});

it("ignores a replay and an older revision, and the app's own change once the event already brought it", () => {
  let s = event(opened(), ask(1, "First."));
  s = event(s, ask(3, "Third."));
  s = event(s, ask(2, "Second."));
  s = event(s, ask(3, "Third, replayed in other words."));
  s = reduce(s, { type: "approval.revised", bot: BOT, request_id: "r1", revision: 3, words: "Late.", command: "Late." });
  expect(card(s)).toMatchObject({ words: "Third.", revision: 3 });
});

it("leaves a settled or ended card as it was", () => {
  let s = event(opened(), ask(1, "First."));
  s = reduce(s, { type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once" });
  s = event(s, ask(2, "Second."));
  s = reduce(s, { type: "approval.revised", bot: BOT, request_id: "r1", revision: 2, words: "Second.", command: "Second." });
  expect(card(s)).toMatchObject({ words: "First.", revision: 1, resolved: "once" });
  let e = event(opened(), ask(1, "First."));
  e = event(e, { event: "prompt.expired", request_id: "r1", reason: "timeout" });
  e = event(e, ask(2, "Second."));
  expect(card(e)).toMatchObject({ words: "First.", revision: 1, expired: "timeout" });
});

it("offers no Change for an ask whose revision or words are not what the protocol says", () => {
  for (const [revision, words] of [
    [0, "w"],
    [1.5, "w"],
    ["1", "w"],
    [1, undefined],
    [1, 7],
    [undefined, "w"],
  ] as const) {
    const s = event(opened(), ask(revision, words));
    expect(card(s).revision).toBeUndefined();
    expect(card(s).words).toBeUndefined();
  }
});
