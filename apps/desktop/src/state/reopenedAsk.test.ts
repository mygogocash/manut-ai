// An ask the core opens again under a request id a page already shows (an adapter may reuse one, a restart is where it is expected)
// is a new ask: the card takes its content and its `ask_gen` stamp together, so a press on it is accepted by the core, and never the
// old stamp on the new words. Also the tail of a journal fill, which must not lose a message because the fill's own older half put
// one with the same page-issued id above.
import { expect, it } from "vitest";
import { initialState, reduce, type Action, type AppState } from "./store";
import type { BridgeEvent } from "../lib/protocol";

const BOT = "agent:s1";
const opened = (): AppState =>
  reduce(initialState(), { type: "chat.opened", bot: BOT, res: { session_id: BOT, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
const event = (s: AppState, ev: Record<string, unknown>): AppState => reduce(s, { type: "event", ev: { ...ev, bot: BOT } as unknown as BridgeEvent, now: 2000 } as Action);
const approvals = (s: AppState) => s.chats[BOT]!.items.filter((i) => i.kind === "approval");
const clarifies = (s: AppState) => s.chats[BOT]!.items.filter((i) => i.kind === "clarify");

it("an approval reopened with another stamp replaces the card's content and stamp together, and the same stamp changes nothing", () => {
  const ask = (gen: number, title: string) => ({ event: "approval.request", request_id: "r1", title, command: "", choices: ["deny", "once"], ask_gen: gen });
  let s = event(opened(), ask(1, "Allow Write?"));
  s = event(s, ask(1, "Allow Write?"));
  expect(approvals(s)).toHaveLength(1);
  s = event(s, ask(2, "Allow Delete?"));
  expect(approvals(s)).toHaveLength(1);
  expect(approvals(s)[0]).toMatchObject({ title: "Allow Delete?", ask_gen: 2 });
});

it("a question reopened with another stamp replaces the card whole", () => {
  const ask = (gen: number, question: string) => ({ event: "clarify.request", request_id: "q1", question, ask_gen: gen });
  let s = event(opened(), ask(5, "Which file?"));
  s = event(s, ask(6, "Which folder?"));
  expect(clarifies(s)).toHaveLength(1);
  expect(clarifies(s)[0]).toMatchObject({ question: "Which folder?", ask_gen: 6 });
});

it("a tail message keeps its place when only the same fill's older half holds an id like it", () => {
  let s = opened();
  s = reduce(s, { type: "local.user", bot: BOT, id: "r-kept", text: "held", now: 3 } as Action);
  const known = s.chats[BOT]!.items.map((i) => i.id);
  // the fill's older half puts an earlier prompt above, and the tail holds a later prompt the page numbered the same way
  s = reduce(s, { type: "chat.older", bot: BOT, messages: [{ id: "r-local-s1", role: "user", text: "first question", ts: 1 }], older: null });
  s = reduce(s, { type: "chat.newer", bot: BOT, messages: [{ id: "r-local-s1", role: "user", text: "second question", ts: 5 }], known });
  const texts = s.chats[BOT]!.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text);
  expect(texts).toEqual(["first question", "held", "second question"]);
  // a message the chat already showed before the fill is still not drawn twice
  s = reduce(s, { type: "chat.newer", bot: BOT, messages: [{ id: "r-kept", role: "user", text: "held", ts: 3 }], known });
  expect(s.chats[BOT]!.items.filter((i) => i.id === "r-kept")).toHaveLength(1);
});
