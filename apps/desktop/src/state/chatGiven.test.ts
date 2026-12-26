// The line where a request in a chat with Manut was given to a member of the team (item 383c3a), as the store holds it: a row of its own,
// never an answer with no words. It keeps its place in a conversation read back, read again or read further up, tells the person their
// message was read, and nothing that looks for words (the chats' second lines, a title, History's search) meets an empty one.
import { expect, it } from "vitest";
import type { ChatOpenResult } from "../lib/protocol";
import { createStore, initialState, reduce, type AppState, type BridgeLike, type MessageItem } from "./store";

const T0 = 1_800_000_000_000;
const KEY = "fold:buddy:cht-1";
type Row = ChatOpenResult["messages"][number];
const m = (n: number): Row => ({ id: `cht-1/m${n}`, role: n % 2 ? "user" : "assistant", text: `${n % 2 ? "Question" : "Answer"} ${Math.ceil(n / 2)}`, ts: T0 / 1000 + n });
const task = (n: number) => `worker-task-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Manut's message `n` of the conversation where the owner's before it was given out. */
const line = (n: number, member = "nam", kind = "reply"): Row => ({ ...m(n), text: "", job: { id: task(n), draft: false }, given: { kind, member } });
const read = (messages: Row[], older?: string): ChatOpenResult => ({ session_id: "cht-1", messages, running: false, model: "", provider: "", reasoning: "", ...(older ? { older } : {}) });
const open = (s: AppState, res: ChatOpenResult) => reduce(s, { type: "chat.opened", bot: KEY, res, now: T0 });
const items = (s: AppState) => s.chats[KEY].items;
const kinds = (s: AppState) => items(s).map((i) => i.kind);
const GIVEN = (n: number, member = "nam", work = "reply") => ({ kind: "given", id: `cht-1/m${n}`, ts: T0 / 1000 + n, job: { id: task(n), draft: false }, work, member });

it("holds the line as a row of its own, in its place, with the job, the work and the member, and as no message", () => {
  const s = open(initialState(), read([m(1), line(2), m(3), m(4)]));
  expect(kinds(s)).toEqual(["user", "given", "user", "assistant"]);
  expect(items(s)[1]).toEqual(GIVEN(2));
  expect(s.chats[KEY].messages.map((x) => x.id)).toEqual(["cht-1/m1", "cht-1/m3", "cht-1/m4"]);
});

it("says the person's message was read when it was given out, as an answer to it would", () => {
  const s = open(initialState(), read([m(1), line(2)]));
  expect((items(s)[0] as MessageItem).readAt).toBe(T0 + 2_000);
});

it("shows the line once when the conversation is read again, and a line newer than the read is kept until a read has it", () => {
  let s = open(initialState(), read([m(1), line(2)]));
  s = open(s, read([m(1), line(2)]));
  expect(kinds(s)).toEqual(["user", "given"]);
  // the read left before the second line was made: its row stays, at the end, as a message this app just showed does
  s = open(s, read([m(1), line(2), m(3), line(4, "pim", "post")]));
  s = open(s, read([m(1), line(2)]));
  expect(items(s).map((i) => i.id)).toEqual(["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4"]);
  expect(items(s)[3]).toEqual(GIVEN(4, "pim", "post"));
  s = open(s, read([m(1), line(2), m(3), line(4, "pim", "post"), m(5), m(6)]));
  expect(items(s).map((i) => i.id)).toEqual(["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4", "cht-1/m5", "cht-1/m6"]);
});

it("lets go of an older line with the page it came with, when the conversation is read again from its newest page", () => {
  let s = open(initialState(), read([m(5), m(6)], "m5"));
  s = reduce(s, { type: "chat.older", bot: KEY, messages: [m(3), line(4)], older: "m3" });
  expect(items(s)[1]).toEqual(GIVEN(4));
  expect(kinds(s)).toEqual(["user", "given", "user", "assistant"]);
  s = open(s, read([m(5), m(6)], "m5"));
  expect(items(s).map((i) => i.id)).toEqual(["cht-1/m5", "cht-1/m6"]);
});

it("brings the line with a page of older messages once, however often the page lands", () => {
  let s = open(initialState(), read([m(5), m(6)], "m5"));
  for (let i = 0; i < 2; i += 1) s = reduce(s, { type: "chat.older", bot: KEY, messages: [m(3), line(4)], older: "m3" });
  expect(kinds(s)).toEqual(["user", "given", "user", "assistant"]);
  expect(s.chats[KEY].messages.map((x) => x.id)).toEqual(["cht-1/m3", "cht-1/m5", "cht-1/m6"]);
});

it("takes an answer that names a job for the answer it is, and the person's own row for theirs, whatever else the row says", () => {
  const s = open(initialState(), read([
    { ...m(1), given: { kind: "reply", member: "nam" }, job: { id: task(1), draft: false } },
    { ...m(2), job: { id: task(2), draft: true, who: "Nam" } },
    m(3),
    // words that were written are shown, and are never lost to a line that says something else
    { ...m(4), job: { id: task(4), draft: false }, given: { kind: "reply", member: "nam" } },
    // and a member with no job is nothing to open or stop
    m(5),
    { ...m(6), text: "", given: { kind: "reply", member: "nam" } },
    // a file sent without a word is the person's own message still
    { ...m(7), text: "", files: [{ name: "prices.txt", chars: 12 }], job: { id: task(7), draft: false }, given: { kind: "reply", member: "nam" } },
  ]));
  expect(kinds(s)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant", "user"]);
  expect((items(s)[1] as MessageItem).job).toEqual({ id: task(2), draft: true, who: "Nam" });
  expect((items(s)[3] as MessageItem).text).toBe("Answer 2");
});

it("pairs a message on its way with its own twin in the history, not with the line that follows it", () => {
  let s = reduce(initialState(), { type: "local.user", bot: KEY, id: "local-1", text: "Question 1", now: T0 + 1_000 });
  s = open(s, read([m(1), line(2)]));
  expect(items(s).map((i) => i.id)).toEqual(["cht-1/m1", "cht-1/m2"]);
});

it("leaves the line out of a conversation read whole for History's search, which looks through words", async () => {
  const pages: Record<string, { messages: Row[]; older: string | null }> = { m3: { messages: [m(1), line(2)], older: null } };
  const bridge = {
    connect: async () => {},
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async (op: string, params: { before?: string }) => (op === "thread.open" ? read([m(3), line(4), m(5), m(6)], "m3") : op === "thread.older" ? pages[params.before!] : {})) as BridgeLike["request"],
  } as BridgeLike;
  expect((await createStore(bridge).actions.readThread("buddy", "cht-1")).map((x) => x.id)).toEqual(["cht-1/m1", "cht-1/m3", "cht-1/m5", "cht-1/m6"]);
});
