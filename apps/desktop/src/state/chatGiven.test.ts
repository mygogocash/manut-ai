// The line where a request in a chat with Manut was given to a member of the team (item 383c3a), as the store holds it: a row of its own,
// never an answer with no words. It keeps its place in a conversation read back, read again or read further up, tells the person their
// message was read, and nothing that looks for words (the chats' second lines, a title, History's search) meets an empty one. And as a send
// brings it (item 383c3c): under the very message that asked, once, and in no chat that does not have that message.
import { describe, expect, it } from "vitest";
import type { ChatOpenResult, SentGiven } from "../lib/protocol";
import { UNKEPT_LINE } from "../threads/types";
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

describe("a message that a member of the team has the work of (item 383c3c)", () => {
  const typed = (s: AppState, id: string, text: string, at = T0, bot = KEY) => reduce(s, { type: "local.user", bot, id, text, now: at });
  const sent = (s: AppState, id: string, given: SentGiven, bot = KEY, at = T0 + 4_000) => reduce(s, { type: "send.ok", bot, id, now: at, given });
  const NOTE = "My team shows the work.";

  it("has the line right under it, marked as put here just now, and what else there is to know under that, above what was typed since", () => {
    let s = typed(initialState(), "local-1", "Question 1");
    s = typed(s, "local-2", "And thank you", T0 + 500);
    s = sent(s, "local-1", { line: line(2), note: NOTE });
    expect(items(s)).toEqual([
      { kind: "user", id: "local-1", ts: T0 / 1000, text: "Question 1", readAt: T0 + 4_000 },
      { ...GIVEN(2), fresh: true },
      { kind: "system", id: "cht-1/m2-note", ts: T0 / 1000 + 2, text: NOTE },
      { kind: "user", id: "local-2", ts: T0 / 1000 + 0.5, text: "And thank you" },
    ]);
    expect(s.chats[KEY].messages.map((x) => x.id)).toEqual(["local-1", "local-2"]);
  });

  it("keeps the line no older than itself, whatever this computer's clock and the service's say", () => {
    const s = sent(typed(initialState(), "local-1", "Question 1", T0 + 60_000), "local-1", { line: line(2), note: NOTE });
    expect(items(s).map((i) => i.ts)).toEqual([T0 / 1000 + 60, T0 / 1000 + 60, T0 / 1000 + 60]);
    // a read that left before the message was kept puts the rows it does not have by their times
    expect(items(open(s, read([]))).map((i) => i.id)).toEqual(["local-1", "cht-1/m2", "cht-1/m2-note"]);
  });

  it("is counted with what reading it cost, when that is known", () => {
    const asked = typed(initialState(), "local-1", "Question 1");
    expect(sent(asked, "local-1", { line: line(2), cost_satang: 2 }).chats[KEY].spent).toEqual({ turns: 1, costSatang: 2 });
    expect(sent(asked, "local-1", { line: line(2) }).chats[KEY].spent).toBeUndefined();
  });

  it("no longer waits for a turn, so what is held behind it may go", () => {
    let s = reduce(typed(initialState(), "local-1", "Question 1"), { type: "local.user", bot: KEY, id: "local-2", text: "Question 2", now: T0, held: true });
    s = reduce(s, { type: "queue.take", bot: KEY, id: "local-2", now: T0 + 1 });
    expect(s.chats[KEY].pendingTurn).toBe("local-2");
    expect(sent(s, "local-1", { line: line(2) }).chats[KEY].pendingTurn).toBe("local-2");
    expect(sent(s, "local-2", { line: line(4) }).chats[KEY].pendingTurn).toBeNull();
  });

  it("is unread like an answer in a chat that is not the open one, and only there", () => {
    const asked = (bot: string) => typed({ ...initialState(), selectedBot: "buddy" }, "local-1", "Question 1", T0, bot);
    expect(sent(asked("buddy"), "local-1", { line: line(2) }, "buddy").unread).toEqual({});
    expect(sent({ ...asked("buddy"), selectedBot: "nam" }, "local-1", { line: line(2) }, "buddy").unread).toEqual({ buddy: 1 });
  });

  it("gives way to the chat's own two rows once it is read again, and the line is told as any other then", () => {
    let s = sent(typed(initialState(), "local-1", "Question 1"), "local-1", { line: line(2), cost_satang: 2 });
    s = open(s, read([m(1), line(2)]));
    expect(items(s).map((i) => i.id)).toEqual(["cht-1/m1", "cht-1/m2"]);
    expect(items(s)[1]).toEqual(GIVEN(2));
  });

  it("brings nothing twice when a read of the chat already has both, and is counted all the same", () => {
    let s = typed(initialState(), "local-1", "Question 1");
    s = open(s, read([m(1), line(2)]));
    const before = items(s);
    s = sent(s, "local-1", { line: line(2), cost_satang: 2 });
    expect(items(s)).toEqual(before);
    expect(s.unread).toEqual({});
    expect(s.chats[KEY].spent).toEqual({ turns: 1, costSatang: 2 });
  });

  it("has a line of its own when it is the same request as one the chat has already", () => {
    let s = open(initialState(), read([m(1), line(2)]));
    s = sent(typed(s, "local-1", "Question 1", T0 + 9_000), "local-1", { line: line(2) });
    expect(items(s).map((i) => i.id)).toEqual(["cht-1/m1", "cht-1/m2", "local-1", `${UNKEPT_LINE}${task(2)}`]);
    expect(items(s)[3]).toMatchObject({ kind: "given", job: { id: task(2) }, member: "nam" });
    // and asked a third time, the line is there
    s = sent(typed(s, "local-2", "Question 1", T0 + 10_000), "local-2", { line: line(2) });
    expect(kinds(s)).toEqual(["user", "given", "user", "given", "user"]);
  });

  it("is put, counted and new to read once, however often its answer is told, also once the chat was read again", () => {
    const given = { line: line(2), note: NOTE, cost_satang: 2 };
    const asked = typed({ ...initialState(), selectedBot: "nam" }, "local-1", "Question 1", T0, "buddy");
    const once = sent(asked, "local-1", given, "buddy");
    expect([once.unread, once.chats.buddy.spent]).toEqual([{ buddy: 1 }, { turns: 1, costSatang: 2 }]);
    expect(sent(once, "local-1", given, "buddy")).toEqual(once);
    // the chat's own two rows have taken the place of the message this app sent and of its line
    const again = open(sent(typed(initialState(), "local-1", "Question 1"), "local-1", given), read([m(1), line(2)]));
    expect(sent(again, "local-1", given)).toEqual(again);
    // a second message that came to the same job has a line and a cost of its own, once
    const both = sent(typed(again, "local-2", "Question 1", T0 + 9_000), "local-2", given);
    expect([kinds(both), both.chats[KEY].spent]).toEqual([["user", "given", "system", "user", "given", "system"], { turns: 2, costSatang: 4 }]);
    expect(sent(sent(both, "local-2", given), "local-1", given)).toEqual(both);
  });

  it("is remembered as told for the newest fifty of a chat", () => {
    let s = initialState();
    for (let n = 0; n <= 50; n += 1) s = sent(typed(s, `local-${n}`, `Request ${n}`), `local-${n}`, { line: { ...line(2), id: `cht-1/a${n}`, job: { id: task(n), draft: false } }, cost_satang: 2 });
    expect(s.chats[KEY].gave).toHaveLength(50);
    expect(s.chats[KEY].gave).toContain("local-50");
    expect(s.chats[KEY].gave).not.toContain("local-0");
  });

  it("brings nothing to a chat that does not have the message: its workspace is no longer shown, or its chat was closed", () => {
    const asked = typed(initialState(), "local-1", "Question 1");
    const left = reduce(asked, { type: "shop.switched" });
    const answered = sent(left, "local-1", { line: line(2), note: NOTE, cost_satang: 2 });
    expect(items(answered)).toEqual([]);
    expect([answered.unread, answered.chats[KEY].spent]).toEqual([{}, undefined]);
    const closed = reduce(asked, { type: "chat.forget", bot: KEY });
    expect(sent(closed, "local-1", { line: line(2) })).toBe(closed);
  });

  it("keeps a line the chat itself could not keep for as long as its message is here, since no read brings it back", () => {
    const own = `${UNKEPT_LINE}${task(9)}`;
    let s = open(initialState(), read([m(1), m(2)]));
    s = sent(typed(s, "local-1", "Question 9", T0 + 3_000), "local-1", { line: { ...line(9), id: own, role: "assistant", ts: T0 / 1000 + 4 }, note: NOTE });
    s = open(s, read([m(1), m(2), m(7), m(8)]));
    expect(items(s).map((i) => i.id)).toEqual(["cht-1/m1", "cht-1/m2", "local-1", own, `${own}-note`, "cht-1/m7", "cht-1/m8"]);
  });

  it("shows nothing for an answer that names no member, which is no line, and still counts the message as read", () => {
    const s = sent(typed(initialState(), "local-1", "Question 1"), "local-1", { line: { ...m(2), text: "" }, note: NOTE });
    expect(items(s)).toEqual([{ kind: "user", id: "local-1", ts: T0 / 1000, text: "Question 1", readAt: T0 + 4_000 }]);
  });
});
