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
  // CodeRabbit on #428: two sibling rows never share one id, which the timeline uses as a React key and as `data-row`
  const ids = s.chats[BOT]!.items.map((i) => i.id);
  expect(new Set(ids).size).toBe(ids.length);
  // a message the chat already showed before the fill is still not drawn twice
  s = reduce(s, { type: "chat.newer", bot: BOT, messages: [{ id: "r-kept", role: "user", text: "held", ts: 3 }], known });
  expect(s.chats[BOT]!.items.filter((i) => i.id === "r-kept")).toHaveLength(1);
});

// CodeRabbit on #428: a completion carries the generation of the ask it answered, so a late one never closes the card of a reopened ask.
it("a late completion of the old ask leaves the reopened approval and question open, and one of the same generation closes it", () => {
  const ask = (gen: number) => ({ event: "approval.request", request_id: "r1", title: "Allow?", command: "", choices: ["deny", "once"], ask_gen: gen });
  let s = event(event(opened(), ask(1)), ask(2));
  s = reduce(s, { type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once", ask_gen: 1 });
  expect(approvals(s)[0]).not.toHaveProperty("resolved");
  s = reduce(s, { type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once", ask_gen: 2 });
  expect(approvals(s)[0]).toMatchObject({ resolved: "once" });

  const q = (gen: number) => ({ event: "clarify.request", request_id: "q1", question: "Which?", ask_gen: gen });
  let t = event(event(opened(), q(5)), q(6));
  t = reduce(t, { type: "clarify.resolved", bot: BOT, request_id: "q1", answer: "a", ask_gen: 5 });
  expect(clarifies(t)[0]).not.toHaveProperty("answer");
  t = reduce(t, { type: "clarify.resolved", bot: BOT, request_id: "q1", answer: "b", ask_gen: 6 });
  expect(clarifies(t)[0]).toMatchObject({ answer: "b" });
});

it("an unstamped completion still closes an unstamped card", () => {
  let s = event(opened(), { event: "approval.request", request_id: "r2", title: "Allow?", command: "", choices: ["deny", "once"] });
  s = reduce(s, { type: "approval.resolved", bot: BOT, request_id: "r2", choice: "deny" });
  expect(approvals(s)[0]).toMatchObject({ resolved: "deny" });
});

it("a question reopened with new context shows the new words, in place of the old context", () => {
  const writes = (text: string) => [
    { event: "turn.start" },
    { event: "delta", text },
    { event: "tool.start", tool_id: "t", name: "clarify", detail: "" },
  ];
  const ask = (gen: number) => ({ event: "clarify.request", request_id: "q1", question: "Which?", ask_gen: gen });
  let s = opened();
  for (const ev of [...writes("Old context."), ask(1), ...writes("New context."), ask(2)]) s = event(s, ev);
  const notes = s.chats[BOT]!.items.filter((i) => i.id === "clarify-note-q1");
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ text: "New context." });
  expect(clarifies(s)).toHaveLength(1);
});

// CodeRabbit on #428: a reopened question with no context of its own never sits beside the old question's context row.
it("a question reopened with no context drops the old question's context row", () => {
  const ask = (gen: number) => ({ event: "clarify.request", request_id: "q1", question: "Which?", ask_gen: gen });
  let s = opened();
  for (const ev of [{ event: "turn.start" }, { event: "delta", text: "Old context." }, { event: "tool.start", tool_id: "t", name: "clarify", detail: "" }, ask(1), ask(2)]) s = event(s, ev);
  expect(s.chats[BOT]!.items.filter((i) => i.id === "clarify-note-q1")).toHaveLength(0);
  expect(clarifies(s)).toHaveLength(1);
});

// CodeRabbit on #428 (rule: a late event names the generation it closes): an undelivered expiry carries the press's `ask_gen`, so the
// failed press never marks the card of an ask that reused its request id as expired. One with no generation keeps closing by id.
it("an undelivered expiry of the old ask leaves the reopened approval and question open, and one of the same generation closes it", () => {
  const ask = (gen: number) => ({ event: "approval.request", request_id: "r1", title: "Allow?", command: "", choices: ["deny", "once"], ask_gen: gen });
  const expired = (id: string, gen?: number) => ({ event: "prompt.expired", request_id: id, reason: "cancelled", undelivered: true, ...(gen === undefined ? {} : { ask_gen: gen }) });
  let s = event(event(opened(), ask(1)), ask(2));
  s = event(s, expired("r1", 1));
  expect(approvals(s)[0]).not.toHaveProperty("expired");
  s = event(s, expired("r1", 2));
  expect(approvals(s)[0]).toMatchObject({ expired: "cancelled" });

  const q = (gen: number) => ({ event: "clarify.request", request_id: "q1", question: "Which?", ask_gen: gen });
  let t = event(event(opened(), q(5)), q(6));
  t = event(t, expired("q1", 5));
  expect(clarifies(t)[0]).not.toHaveProperty("expired");
  t = event(t, expired("q1"));
  expect(clarifies(t)[0]).toMatchObject({ expired: "cancelled" });
});
