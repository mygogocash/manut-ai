// The mock core (item 218c) against the rules the Rust core keeps (`journal.rs`, `agent_chat/adopt.rs`, `outbox.rs`, `turn_end.rs`).
// Each test names the Rust rule it holds the mock to. Storage is two in-memory stores: `process` (a reload keeps it, a restart drops it)
// and `disk` (both keep it), and a "page load" is a new `MockCore` over the same stores.
import { describe, expect, it } from "vitest";
import type { ChatEvent } from "./host";
import {
  CORE_DISK_KEY,
  CORE_PROCESS_KEY,
  CORE_TABLE_KEY,
  MOCK_CHATS,
  MOCK_CHAT_EVENTS,
  MOCK_JOURNAL_ENTRIES,
  MOCK_JOURNAL_PAGE,
  MOCK_JOURNAL_SESSIONS,
  MOCK_NOTICES,
  MOCK_NOTICE_TEXT,
  MOCK_PULL_COMMANDS,
  MOCK_PULL_OUTPUT,
  MOCK_QUEUE_MAX_PER_SESSION,
  MOCK_SESSION_EFFECTS,
  MOCK_STREAM_HOLD,
  MOCK_STREAM_HOLD_MAX,
  MOCK_STREAM_MAX,
  MOCK_TEST_COMMANDS,
  MOCK_TEST_OUTPUT,
  MockCore,
  pullCandidate,
  readStreams,
  testCandidate,
  type KeyStore,
} from "./mockCore";

const memory = (): KeyStore & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
};
const world = () => {
  const process = memory();
  const disk = memory();
  let t = 1_000;
  const page = () => new MockCore(process, disk, () => ++t);
  return { process, disk, page };
};
const end = (outcome = "done", extra: Record<string, unknown> = {}): ChatEvent => ({ ...extra, event: "turn.end", outcome });
const say = (text: string): ChatEvent => ({ event: "message", id: "m1", text });

describe("the journal", () => {
  it("numbers each entry in its session across runs and in the process by cursor, and keeps no delta and no replay", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    a.record(id, { event: "delta", text: "par" });
    a.record(id, { event: "message", id: "m1", text: "x", replay: true });
    a.record(id, say("whole"));
    const got = a.journalRead("s1").entries;
    expect(got.map((e) => [e.seq, e.cursor, e.event.event])).toEqual([[1, 1, "turn.start"], [2, 2, "message"]]);
    // a restart: the cursor starts over and the sequence goes on from the file
    MockCore.restart(w.process);
    const b = w.page();
    const id2 = b.start("claude", "s1", () => undefined);
    b.record(id2, { event: "turn.start" });
    expect(b.journalRead("s1").entries.map((e) => [e.seq, e.cursor])).toEqual([[1, 1], [2, 2], [3, 1]]);
  });

  it("masks a secret in an entry and leaves ids alone", () => {
    const w = world();
    const c = w.page();
    const id = c.start("claude", "s1", () => undefined);
    c.record(id, { event: "message", id: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", text: "key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 here" });
    const e = c.journalRead("s1").entries[0].event;
    expect(String(e.text)).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(e.id).toBe("sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("keeps the newest MOCK_JOURNAL_ENTRIES, and the sequence goes on past the cut", () => {
    const w = world();
    const c = w.page();
    const id = c.start("claude", "s1", () => undefined);
    for (let i = 0; i < MOCK_JOURNAL_ENTRIES + 1; i++) c.record(id, { event: "turn.start" });
    const all = JSON.parse(w.disk.map.get(CORE_DISK_KEY)!).s1.entries as { seq: number }[];
    expect(all).toHaveLength(MOCK_JOURNAL_ENTRIES);
    expect(all[0].seq).toBe(2);
    expect(all[all.length - 1].seq).toBe(MOCK_JOURNAL_ENTRIES + 1);
  });

  it("keeps a file for MOCK_JOURNAL_SESSIONS sessions and no event of one more, never dropping another's", () => {
    const w = world();
    const c = w.page();
    for (let n = 1; n <= MOCK_JOURNAL_SESSIONS + 1; n++) {
      const id = c.start("claude", `s${n}`, () => undefined);
      c.record(id, { event: "turn.start" });
      c.close(id);
    }
    expect(Object.keys(JSON.parse(w.disk.map.get(CORE_DISK_KEY)!))).toHaveLength(MOCK_JOURNAL_SESSIONS);
    expect(c.journalRead(`s${MOCK_JOURNAL_SESSIONS + 1}`).entries).toEqual([]);
    expect(c.journalRead("s1").entries).toHaveLength(1);
  });

  it("reads a long journal page by page, each page ending before the one it follows, and says when older ones exist", () => {
    const w = world();
    const c = w.page();
    const id = c.start("claude", "s1", () => undefined);
    for (let i = 0; i < MOCK_JOURNAL_PAGE + 1; i++) c.record(id, { event: "turn.start" });
    const first = c.journalRead("s1");
    expect(first.entries).toHaveLength(MOCK_JOURNAL_PAGE);
    expect(first.entries[0].seq).toBe(2);
    expect(first.more).toBe(true);
    const next = c.journalRead("s1", first.entries[0].seq);
    expect(next.entries.map((e) => e.seq)).toEqual([1]);
    expect(next.more).toBe(false);
  });

  it("is an error and never an empty journal when its file cannot be read, and an event is not kept over it", () => {
    const w = world();
    const c = w.page();
    const id = c.start("claude", "s1", () => undefined);
    w.disk.setItem(CORE_DISK_KEY, "{not json");
    expect(() => c.journalRead("s1")).toThrow();
    c.record(id, { event: "turn.start" });
    expect(w.disk.map.get(CORE_DISK_KEY)).toBe("{not json");
  });

  it("forgets the sessions not in keep, and reads a name that is no session's as empty", () => {
    const w = world();
    const c = w.page();
    for (const s of ["s1", "s2"]) c.record(c.start("claude", s, () => undefined), { event: "turn.start" });
    c.journalPrune(["s2"]);
    expect(c.journalRead("s1").entries).toEqual([]);
    expect(c.journalRead("s2").entries).toHaveLength(1);
    expect(c.journalRead("../x").entries).toEqual([]);
  });
});

describe("a chat's record and its adoption", () => {
  it("replays the record between session.kept and session.live, every event marked a replay, once a page has loaded", () => {
    const w = world();
    const a = w.page();
    const seen: ChatEvent[] = [];
    const id = a.start("claude", "s1", (e) => seen.push(e));
    a.record(id, { event: "turn.start" });
    a.record(id, say("hello"));
    expect(seen.map((e) => e.event)).toEqual(["turn.start", "message"]);
    const b = w.page();
    expect(b.list()).toEqual([{ id, session: "s1", agent: "claude", exited: false }]);
    const replay = b.adopt(id, "s1", () => undefined);
    expect(replay.map((e) => e.event)).toEqual(["session.kept", "turn.start", "message", "session.live"]);
    expect(replay[0]).toMatchObject({ history_missing: false, adopted: true, local: true });
    expect(replay.slice(1, 3).every((e) => e.replay === true && typeof e.daemon_event === "string")).toBe(true);
  });

  it("refuses an adoption while a page listens, and a session that is not the chat's", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    expect(() => a.adopt(id, "s1", () => undefined)).toThrow("already taken up");
    const b = w.page();
    expect(() => b.adopt(id, "s2", () => undefined)).toThrow("no such session");
    b.adopt(id, "s1", () => undefined);
    expect(() => b.adopt(id, "s1", () => undefined)).toThrow("already taken up");
  });

  it("sends nothing to a page that has been left, and the chat goes on live to the page that adopted it", () => {
    const w = world();
    const old: ChatEvent[] = [];
    const a = w.page();
    const id = a.start("claude", "s1", (e) => old.push(e));
    const b = w.page();
    const now: ChatEvent[] = [];
    b.adopt(id, "s1", (e) => now.push(e));
    b.record(id, { event: "turn.start" });
    expect(old).toEqual([]);
    expect(now.map((e) => e.event)).toEqual(["turn.start"]);
  });

  it("a replayed event changes nothing: not the journal, the chat's numbering, the outbox or the notices (CodeRabbit on #947)", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, say("once"));
    a.record(id, end("done"));
    const b = w.page();
    const marked = b.adopt(id, "s1", () => undefined).filter((e) => e.replay === true);
    expect(marked.length).toBeGreaterThan(1);
    const journal = JSON.stringify(b.journalRead("s1"));
    const work = JSON.stringify(b.takeWork("s1", true));
    const stored = w.process.map.get(CORE_PROCESS_KEY);
    for (const e of marked) b.record(id, e, true);
    for (const e of marked) b.record(id, e);
    expect(JSON.stringify(b.journalRead("s1"))).toBe(journal);
    expect(JSON.stringify(b.takeWork("s1", true))).toBe(work);
    expect(w.process.map.get(CORE_PROCESS_KEY)).toBe(stored);
    // the next live event is numbered as if no replay had come
    expect(b.record(id, say("next")).chat_seq).toBe(3);
  });

  it("keeps the exit of a chat in the journal, as the Rust core writes one (CodeRabbit on #947)", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    a.exit(id, null, "");
    expect(a.journalRead("s1").entries.map((e) => e.event.event)).toEqual(["turn.start", "exit"]);
  });

  it("replays one version of an ask that was updated while open (CodeRabbit on #947)", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "approval.request", request_id: "r1", v: 1 });
    a.record(id, { event: "approval.request", request_id: "r1", v: 2 });
    const asks = w.page().adopt(id, "s1", () => undefined).filter((e) => e.event === "approval.request");
    expect(asks.map((e) => e.v)).toEqual([2]);
  });

  it("does not give a notice or finish work when the write that records it fails, so a reload can still do both (CodeRabbit on #947)", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const e = a.record(id, end("done"));
    const seq = e.chat_seq as number;
    const b = w.page();
    const ids = (b.takeWork("s1") ?? []).map((x) => x.id);
    expect(ids.length).toBeGreaterThan(0);
    const real = w.process.setItem;
    w.process.setItem = () => {
      throw new Error("quota");
    };
    expect(() => b.takeNotice(id, seq)).toThrow();
    expect(() => b.doneWork(ids)).toThrow();
    w.process.setItem = real;
    expect(b.takeNotice(id, seq)).not.toBeNull();
    expect(b.takeWork("s1", true).map((x) => x.id)).toEqual(ids);
  });

  it("replays an ask only while it is open, and an exit after session.live", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "approval.request", request_id: "r1" });
    a.record(id, { event: "approval.request", request_id: "r2" });
    a.record(id, { event: "approval.resolved", request_id: "r1" });
    a.exit(id, 2, "gone");
    const replay = w.page().adopt(id, "s1", () => undefined);
    expect(replay.filter((e) => e.event === "approval.request").map((e) => e.request_id)).toEqual(["r2"]);
    expect(replay.map((e) => e.event).slice(-2)).toEqual(["session.live", "exit"]);
    expect(replay[replay.length - 1]).toMatchObject({ code: 2, error: "gone" });
    expect(w.page().list()[0].exited).toBe(true);
  });

  // Item 221c: as the Rust core does before any page hears an ask, so a lane's window can bind its press to the exact ask.
  it("stamps each ask with its generation, the same for an ask emitted again while it waits and a new one for a request id used again", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const first = a.record(id, { event: "approval.request", request_id: "r1" });
    const question = a.record(id, { event: "clarify.request", request_id: "q1" });
    const again = a.record(id, { event: "approval.request", request_id: "r1" });
    a.record(id, { event: "approval.resolved", request_id: "r1" });
    const reused = a.record(id, { event: "approval.request", request_id: "r1" });
    expect([first.ask_gen, question.ask_gen, again.ask_gen, reused.ask_gen]).toEqual([1, 2, 1, 3]);
    // the journal keeps the stamp, and so does the replay a page that loads is given
    expect(a.journalRead("s1").entries.filter((e) => e.event.event === "approval.request").map((e) => e.event.ask_gen)).toEqual([1, 1, 3]);
    expect(w.page().adopt(id, "s1", () => undefined).filter((e) => e.event === "approval.request").map((e) => e.ask_gen).at(-1)).toBe(3);
    // a page that loads goes on counting, as the app's process does
    const b = w.page();
    expect(b.record(id, { event: "clarify.request", request_id: "q2" }).ask_gen).toBe(4);
  });

  it("past MOCK_CHAT_EVENTS says its history is missing and replays only open asks and the ends whose work waits", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "approval.request", request_id: "r1" });
    for (let i = 0; i < MOCK_CHAT_EVENTS; i++) a.record(id, { event: "turn.start" });
    const replay = w.page().adopt(id, "s1", () => undefined);
    expect(replay[0]).toMatchObject({ history_missing: true });
    expect(replay.map((e) => e.event)).toEqual(["session.kept", "approval.request", "session.live"]);
  });

  it("starts no more than MOCK_CHATS, and a closed chat's record goes", () => {
    const w = world();
    const a = w.page();
    for (let i = 1; i <= MOCK_CHATS; i++) a.start("claude", `s${i}`, () => undefined);
    expect(() => a.start("claude", "s99", () => undefined)).toThrow(`${MOCK_CHATS} chats`);
    a.close(1);
    expect(a.list()).toHaveLength(MOCK_CHATS - 1);
    a.closeAll(["s2"]);
    expect(a.list().map((c) => c.session)).toEqual(["s2"]);
  });

  it("is gone with the process on a restart, and the journal stays", () => {
    const w = world();
    const a = w.page();
    a.record(a.start("claude", "s1", () => undefined), say("kept"));
    MockCore.restart(w.process);
    const b = w.page();
    expect(b.list()).toEqual([]);
    expect(b.journalRead("s1").entries).toHaveLength(1);
    expect(w.process.map.has(CORE_PROCESS_KEY)).toBe(true);
  });
});

describe("a turn end's notice", () => {
  it("numbers a message and a turn end, gives the notice once, and marks a replayed end whose notice waits", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    const m = a.record(id, say("the answer"));
    const e = a.record(id, end());
    expect(typeof m.chat_seq).toBe("number");
    const seq = e.chat_seq as number;
    const b = w.page();
    const replay = b.adopt(id, "s1", () => undefined);
    expect(replay.find((x) => x.event === "turn.end")).toMatchObject({ replay: true, notice: true });
    expect(b.takeNotice(id, seq)).toEqual({ outcome: "done", text: "the answer" });
    expect(b.takeNotice(id, seq)).toBeNull();
    // a page after it is not offered the notice again
    b.close(id);
  });

  it("a replayed end carries no notice mark once taken, and an end replayed twice gives the notice once", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const seq = a.record(id, end("done"), true).chat_seq as number;
    const b = w.page();
    expect(b.takeNotice(id, seq)).not.toBeNull();
    const c = w.page();
    const replay = c.adopt(id, "s1", () => undefined);
    expect(replay.find((x) => x.event === "turn.end")!.notice).toBeUndefined();
    expect(c.takeNotice(id, seq)).toBeNull();
  });

  it("keeps the newest MOCK_NOTICES and clips the text at MOCK_NOTICE_TEXT", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const seqs: number[] = [];
    for (let i = 0; i < MOCK_NOTICES + 1; i++) seqs.push(a.record(id, end()).chat_seq as number);
    expect(a.takeNotice(id, seqs[0])).toBeNull();
    expect(a.takeNotice(id, seqs[1])).not.toBeNull();
    a.record(id, say("x".repeat(MOCK_NOTICE_TEXT + 1)));
    const s = a.record(id, end()).chat_seq as number;
    expect(a.takeNotice(id, s)!.text).toHaveLength(MOCK_NOTICE_TEXT);
  });

  it("carries the error of a turn that failed", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const s = a.record(id, end("error", { error: "boom" })).chat_seq as number;
    expect(a.takeNotice(id, s)).toEqual({ outcome: "error", error: "boom", text: "" });
  });
});

describe("the outbox", () => {
  const kinds = (xs: { kind: string }[]) => xs.map((x) => x.kind);

  it("raises the finished mark, the title, the branch and a title run for an end that finished, named session:turn:kind", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const e = a.record(id, end("done"));
    const turn = e.chat_seq as number;
    expect(e.outbox).toEqual([`s1:${turn}:finished`, `s1:${turn}:agent_title`, `s1:${turn}:branch`, `s1:${turn}:title_run`]);
    const taken = a.takeWork("s1");
    expect(kinds(taken)).toEqual(["finished", "agent_title", "branch", "title_run"]);
    expect(taken.every((x) => x.state === "taken" && x.class === "reads")).toBe(true);
    expect(a.takeWork("s1")).toEqual([]);
  });

  it("raises no title run for an end that did not finish", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, end("interrupted"));
    expect(kinds(a.takeWork("s1"))).toEqual(["finished", "agent_title", "branch"]);
  });

  it("forgets what is done, and only that", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const e = a.record(id, end("done"));
    a.takeWork("s1");
    a.doneWork([(e.outbox as string[])[0]]);
    // a page that went before finishing the rest leaves the rest to the next page; the one done is not handed over again
    expect(w.page().takeWork("s1").map((x) => x.kind)).toEqual(["agent_title", "branch", "title_run"]);
  });

  it("hands what a page took and never finished to the next page, and the same page's lost take again only on `again`", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, end("done"));
    expect(a.takeWork("s1")).toHaveLength(4);
    expect(a.takeWork("s1")).toEqual([]);
    expect(a.takeWork("s1", true)).toHaveLength(4);
    const b = w.page();
    expect(b.takeWork("s1")).toHaveLength(4);
  });

  it("holds the work of an end that happened while no page listened until a page takes it, once", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, end("done"), true);
    const b = w.page();
    expect(b.takeWork("s1")).toHaveLength(4);
    b.doneWork(b.takeWork("s1", true).map((x) => x.id));
    expect(w.page().takeWork("s1")).toEqual([]);
  });

  it("is gone with the process on a restart", () => {
    const w = world();
    const a = w.page();
    a.record(a.start("claude", "s1", () => undefined), end("done"));
    MockCore.restart(w.process);
    expect(w.page().takeWork("s1")).toEqual([]);
  });

  it("holds MOCK_SESSION_EFFECTS for a session and drops the oldest past it", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    // 4 effects an end that finished: 17 ends make 68, 4 past the bound
    for (let i = 0; i < MOCK_SESSION_EFFECTS / 4 + 1; i++) a.record(id, end("done"));
    const got = a.takeWork("s1");
    expect(got).toHaveLength(MOCK_SESSION_EFFECTS);
    expect(got[0].kind).toBe("finished");
    expect(got.map((x) => x.turn)).not.toContain(1);
  });
});

describe("a pull request's link", () => {
  const ran = (command: string, output = "https://github.com/o/r/pull/7\n"): ChatEvent => ({ event: "tool.end", command, output });

  it("carries the commands that ran gh pr create or glab mr create, in a link effect, and no other command", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    a.record(id, ran("git status"));
    a.record(id, ran("cd x && gh pr create --fill"));
    a.record(id, { ...ran("glab mr create"), ok: false });
    a.record(id, { ...ran("gh pr create"), declined: true });
    const e = a.record(id, end("done"));
    const link = a.takeWork("s1").find((x) => x.kind === "pull_link")!;
    expect(e.outbox).toContain(link.id);
    expect(link.payload).toEqual({ commands: [{ event: "tool.end", command: "cd x && gh pr create --fill", output: "https://github.com/o/r/pull/7\n" }] });
  });

  it("raises none for a turn with no such command, and starts a turn's commands over", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, ran("gh pr create"));
    a.record(id, { event: "turn.start" });
    a.record(id, end("done"));
    expect(a.takeWork("s1").map((x) => x.kind)).not.toContain("pull_link");
  });

  it("carries at most MOCK_PULL_COMMANDS and the last MOCK_PULL_OUTPUT of each output", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    for (let i = 0; i < MOCK_PULL_COMMANDS + 1; i++) a.record(id, ran(`gh pr create --title ${i}`));
    a.record(id, end("done"));
    const commands = (a.takeWork("s1").find((x) => x.kind === "pull_link")!.payload as { commands: { command: string }[] }).commands;
    expect(commands).toHaveLength(MOCK_PULL_COMMANDS);
    expect(commands[MOCK_PULL_COMMANDS - 1].command).toContain(`--title ${MOCK_PULL_COMMANDS - 1}`);
    const long = "a".repeat(MOCK_PULL_OUTPUT + 1);
    expect(pullCandidate(ran("gh pr create", `${long}END`))!.output).toHaveLength(MOCK_PULL_OUTPUT);
    expect(String(pullCandidate(ran("gh pr create", `${long}END`))!.output).endsWith("END")).toBe(true);
  });
});

describe("the stand-in agent a page goes on with", () => {
  it("numbers its answers on from the highest the record holds, and gives the conversation id it reported", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined, "/home/you/code/x");
    a.record(id, { event: "session.info", agent_session: "conv-1" });
    a.record(id, { event: "message", id: "m1", text: "a" });
    a.record(id, { event: "message", id: "m7", text: "b" });
    a.record(id, { event: "message", id: "other", text: "c" });
    expect(a.lastMessage(id)).toBe(7);
    expect(a.agentSession(id)).toBe("conv-1");
    expect(a.where(id)).toEqual({ cwd: "/home/you/code/x", agent: "claude" });
    expect(a.chatOf("s1")).toBe(id);
    expect(a.chatOf("s2")).toBeUndefined();
  });
});

describe("what the person sent", () => {
  it("joins the journal and never a chat's record", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.userMessage(id, "hello there", "local-s1");
    expect(a.journalRead("s1").entries.map((e) => e.event)).toEqual([{ event: "user.message", id: "local-s1", text: "hello there" }]);
    expect(w.page().adopt(id, "s1", () => undefined).map((e) => e.event)).toEqual(["session.kept", "session.live"]);
  });
});

describe("an ask decided (item 221d)", () => {
  it("joins the journal once, naming the ask's generation, and an ask with no record adds nothing", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const asked = a.record(id, { event: "approval.request", request_id: "r1" });
    a.decided(id, "r1", "deny");
    a.decided(id, "r9", "deny");
    const lines = a.journalRead("s1").entries.map((e) => e.event).filter((e) => e.event === "ask.decided");
    expect(lines).toEqual([{ event: "ask.decided", request_id: "r1", ask_gen: asked.ask_gen, option: "deny" }]);
  });
});

describe("the page's words for an ask (item 221i)", () => {
  it("are kept once for the open ask of that generation, masked, and never for a settled or another ask", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    const asked = a.record(id, { event: "approval.request", request_id: "r1" });
    const key = "ghp_notreallyatokenbutlongenough0123456789";
    const gen = asked.ask_gen as number;
    expect(a.says("s1", "r1", gen + 1, ["x"])).toBe("gone");
    expect(a.says("s1", "r1", gen, ["", " "])).toBe("empty");
    expect(a.says("s1", "r1", gen, [`Runs it with ${key}`])).toBe("kept");
    expect(a.says("s1", "r1", gen, ["again"])).toBe("already");
    const kept = a.journalRead("s1").entries.map((e) => e.event).filter((e) => e.event === "ask.says");
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toContain(key);
    a.decided(id, "r1", "deny");
    expect(a.says("s1", "r1", gen, ["late"])).toBe("gone");
  });
});

// Item 221j: the running turn's words, kept beside the journal as `agent_chat/stream.rs` keeps them, for a lane's window while main is away.
describe("the running turn's words", () => {
  it("are kept masked for a numbered turn, start again at each message, tool call or question, and go at its end, the exit, the close and a restart", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    a.record(id, { event: "delta", text: "Reading " });
    a.record(id, { event: "delta", text: "the key sk-ant-api03-AbCdEfGhIj" });
    a.record(id, { event: "delta", text: "KlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl\n" });
    const kept = readStreams(w.disk).s1;
    expect(kept.turn_id).toMatch(/^ct-[0-9a-f]{16}-1$/);
    expect(kept.text.startsWith("Reading the key ")).toBe(true);
    expect(kept.text).not.toContain("AbCdEfGhIjKlMn");
    expect([kept.after, kept.cut]).toEqual([0, false]);
    // never in the journal
    expect(a.journalRead("s1").entries.some((e) => e.event.event === "delta")).toBe(false);
    a.record(id, { event: "tool.start", tool_id: "t1", name: "read" });
    expect(readStreams(w.disk).s1).toBeUndefined();
    a.record(id, { event: "delta", text: "after" });
    expect(readStreams(w.disk).s1).toMatchObject({ after: 1, text: "after" });
    // a reload of main keeps them, as the app's process does
    const b = w.page();
    expect(readStreams(w.disk).s1).toMatchObject({ after: 1, text: "after" });
    b.record(id, end());
    expect(readStreams(w.disk).s1).toBeUndefined();
    b.record(id, { event: "turn.start" });
    b.record(id, { event: "delta", text: "x" });
    b.exit(id, 0, "");
    expect(readStreams(w.disk).s1).toBeUndefined();
    const id2 = b.start("claude", "s2", () => undefined);
    b.record(id2, { event: "turn.start" });
    b.record(id2, { event: "delta", text: "y" });
    b.close(id2);
    expect(readStreams(w.disk).s2).toBeUndefined();
    const id3 = b.start("claude", "s3", () => undefined);
    b.record(id3, { event: "turn.start" });
    b.record(id3, { event: "delta", text: "z" });
    MockCore.restart(w.process);
    w.page();
    expect(readStreams(w.disk)).toEqual({});
  });

  it("keeps the newest MOCK_STREAM_MAX, from a whole line, and says it was cut one past it", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    const line = `${"a".repeat(63)}\n`;
    a.record(id, { event: "delta", text: line.repeat(MOCK_STREAM_MAX / line.length) });
    expect([readStreams(w.disk).s1.text.length, readStreams(w.disk).s1.cut]).toEqual([MOCK_STREAM_MAX, false]);
    a.record(id, { event: "delta", text: "b" });
    const cut = readStreams(w.disk).s1;
    expect([cut.text.length <= MOCK_STREAM_MAX, cut.cut, cut.text.startsWith("a"), cut.text.endsWith("\nb")]).toEqual([true, true, true, true]);
  });

  // crpm9a (CodeRabbit on #1055): the words a turn streams were kept whole in the process state, which every record saves, however long
  // the answer. Now the newest MOCK_STREAM_HOLD_MAX are held and older lines settled, masked, bounded by MOCK_STREAM_MAX, as the shell does.
  it("keeps the process state bounded however long the answer streams, with a key split across pieces still masked", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    const line = "plain words of an answer\n";
    for (let i = 0; i < 40; i++) a.record(id, { event: "delta", text: line.repeat(MOCK_STREAM_HOLD / line.length) });
    a.record(id, { event: "delta", text: "the key sk-ant-api03-AbCdEfGhIj" });
    a.record(id, { event: "delta", text: "KlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl\n" });
    const saved = JSON.parse(w.process.getItem(CORE_PROCESS_KEY)!) as { chats: { session: string; stream?: { settled: string; raw: string } }[] };
    const stream = saved.chats.find((c) => c.session === "s1")?.stream;
    expect(stream?.raw.length).toBeLessThanOrEqual(MOCK_STREAM_HOLD_MAX);
    expect(JSON.stringify(stream).length).toBeLessThan(MOCK_STREAM_MAX + MOCK_STREAM_HOLD_MAX + 1024);
    const kept = readStreams(w.disk).s1;
    expect(kept.cut).toBe(true);
    expect(kept.text.length).toBeLessThanOrEqual(MOCK_STREAM_MAX);
    expect(kept.text).toContain("the key ");
    expect(kept.text).not.toContain("AbCdEfGhIjKlMn");
  });

  // crpm9a (CodeRabbit on #1092): its two deltas. The login line was settled before its password came, and the password, masked with
  // nothing before it, was written where the window reads. A settle now leaves MOCK_SETTLE_LINES whole lines after it, the login's
  // among them, so nothing the window can read holds the password.
  it("masks a password that comes after a settle with its login, in everything the window reads", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    a.record(id, { event: "delta", text: `${"plain words of an answer\n".repeat(1024)}machine example.com login alice\n${" ".repeat(8193)}` });
    a.record(id, { event: "delta", text: "password hunter2secret\n" });
    expect(readStreams(w.disk).s1.text).toContain("password ••••");
    expect([...w.disk.map.values()].some((v) => v.includes("hunter2secret"))).toBe(false);
  });
});

describe("cards, acting effects and test lines (item 219a)", () => {
  it("shows an unsettled card again across reloads, settles it once, and marks an interrupted carry-out uncertain", () => {
    const w = world();
    const a = w.page();
    const id = a.postWork("s1", 4, "start_helpers", "done", { ask: { id: "s1:4:start_helpers" } });
    expect(id).toBe("s1:4:start_helpers");
    // posting the same effect again keeps the first
    expect(a.postWork("s1", 4, "start_helpers", "done", { ask: { id: "different" } })).toBe(id);
    const firstTake = a.takeWork("s1");
    expect(firstTake).toHaveLength(1);
    expect(firstTake[0]).toMatchObject({ id, class: "card", state: "taken", answer: null });
    // an unsettled card is never removed by doneWork
    a.doneWork([id]);
    // reload before settling: card goes back to waiting and is shown to the new page
    const b = w.page();
    const secondTake = b.takeWork("s1");
    expect(secondTake).toHaveLength(1);
    expect(secondTake[0]).toMatchObject({ id, class: "card", state: "taken", answer: null });
    // settle once with idempotent receipt and refusal on a second press
    expect(b.settleWork(id, "cmd-1", "start")).toEqual({ status: "accepted", answer: "start" });
    expect(b.settleWork(id, "cmd-1", "start")).toEqual({ status: "accepted", answer: "start" });
    expect(b.settleWork(id, "cmd-2", "notNow")).toEqual({ status: "refused", code: "already_decided", answer: "start" });
    // reload before doneWork: settled card whose carrying-out did not finish comes back uncertain with its answer
    const c = w.page();
    const thirdTake = c.takeWork("s1");
    expect(thirdTake).toHaveLength(1);
    expect(thirdTake[0]).toMatchObject({ id, class: "card", state: "uncertain", answer: "start" });
    c.doneWork([id]);
    expect(w.page().takeWork("s1")).toEqual([]);
  });

  it("keeps an untaken acting effect waiting across reloads and turns an interrupted taken one uncertain", () => {
    const w = world();
    const a = w.page();
    const id = a.postWork("s1", 4, "workflow_step", "done", { run: "r1", file: "nightly.json", step: 1, text: "Step 2" });
    // page reloads before taking: next page still receives it as taken
    const b = w.page();
    const taken = b.takeWork("s1");
    expect(taken).toHaveLength(1);
    expect(taken[0]).toMatchObject({ id, class: "acts", state: "taken" });
    // retake never hands an acting effect over twice to the same page
    expect(b.takeWork("s1", true)).toEqual([]);
    // page reloads after taking before doneWork: next page receives it as uncertain, never taken again
    const c = w.page();
    const unsure = c.takeWork("s1");
    expect(unsure).toHaveLength(1);
    expect(unsure[0]).toMatchObject({ id, class: "acts", state: "uncertain" });
    c.doneWork([id]);
    expect(w.page().takeWork("s1")).toEqual([]);
  });

  it("raises test_lines for test commands with trailing change markers and bounds command count and output", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });
    a.record(id, { event: "tool.end", command: "ls", output: "a" });
    a.record(id, { event: "tool.end", command: "pnpm test", output: "2 passed", ok: true });
    a.record(id, { event: "tool.diff", files: [{ path: "a.ts" }] });
    a.record(id, { event: "tool.diff", files: [{ path: "b.ts" }] });
    const ended = a.record(id, end("done"));
    const tl = a.takeWork("s1").find((x) => x.kind === "test_lines")!;
    expect(ended.outbox).toContain(tl.id);
    expect(tl.payload).toEqual({
      events: [{ event: "tool.end", command: "pnpm test", output: "2 passed", ok: true }, { event: "tool.diff" }],
    });
    // bounded command count and truncated output tail
    a.record(id, { event: "turn.start" });
    for (let i = 0; i < MOCK_TEST_COMMANDS + 2; i++) {
      a.record(id, { event: "tool.end", command: `pnpm test ${i}`, output: "ok", ok: true });
    }
    a.record(id, end("done"));
    const evs = (a.takeWork("s1").find((x) => x.kind === "test_lines")!.payload as { events: { command: string }[] }).events;
    expect(evs).toHaveLength(MOCK_TEST_COMMANDS);
    expect(evs[evs.length - 1].command).toBe(`pnpm test ${MOCK_TEST_COMMANDS + 1}`);
    const long = "z".repeat(MOCK_TEST_OUTPUT + 50);
    const trimmed = testCandidate({ event: "tool.end", command: "vitest run", output: `${long}TAIL`, ok: true })!;
    expect(String(trimmed.output)).toHaveLength(MOCK_TEST_OUTPUT);
    expect(String(trimmed.output).endsWith("TAIL")).toBe(true);
  });
});

describe("steer queue and durable session commands (items 218b and 219b)", () => {
  it("holds waiting items in FIFO order, enforces bounds, #1122 turn_ended, steer/now rules, and #1180 sign-out clear", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    a.record(id, { event: "turn.start" });

    expect(a.queueHold("s1", "l1", "first")).toEqual({ status: "held", id: "l1" });
    expect(a.queueHold("s1", "l1", "dup")).toEqual({ status: "refused", code: "duplicate" });
    expect(a.queueHold("../bad", "l2", "nope")).toEqual({ status: "refused", code: "invalid" });
    expect(a.queueHold("s1", "l2", "second", ["/tmp/a.png"])).toEqual({ status: "held", id: "l2" });
    expect(a.queueHold("s1", "l3", "third")).toEqual({ status: "held", id: "l3" });

    // Edit/delete removes from queue and returns text
    expect(a.queuePick(id, "s1", "l3", "edit", true).outcome).toEqual({ status: "removed", text: "third" });

    // Steer with image moves to front instead of steering
    expect(a.queuePick(id, "s1", "l2", "steer", true)).toEqual({ outcome: { status: "front" } });
    expect(a.queueList("s1").map((x) => x.id)).toEqual(["l2", "l1"]);

    // Steer plain text while running removes and returns steerText
    expect(a.queuePick(id, "s1", "l1", "steer", true)).toEqual({ outcome: { status: "steered" }, steerText: "first" });

    // Send now moves to front and marks interrupt; duplicate Send now returns front without second interrupt
    expect(a.queueHold("s1", "l4", "fourth")).toEqual({ status: "held", id: "l4" });
    expect(a.queuePick(id, "s1", "l4", "now", true)).toEqual({ outcome: { status: "interrupt" }, interrupt: true });
    expect(a.queuePick(id, "s1", "l2", "now", true)).toEqual({ outcome: { status: "front" } });
    expect(a.onTurnEndQueue("s1", true)).toMatchObject({ kind: "send", item: { id: "l2", text: "second" } });

    // Real stop drops all waiting items
    expect(a.onTurnEndQueue("s1", true)).toEqual({ kind: "drop", ids: ["l4"] });

    // #1122: when no turn runs, now/steer returns turn_ended with text without sending or interrupting
    a.record(id, end("done"));
    expect(a.queueHold("s1", "l5", "late click")).toEqual({ status: "held", id: "l5" });
    expect(a.queuePick(id, "s1", "l5", "now", true)).toEqual({ outcome: { status: "turn_ended", text: "late click" } });
    expect(a.queueList("s1")).toEqual([]);

    // #1180 sign-out clears everything, bumps generation, and emits message.dropped
    a.record(id, { event: "turn.start" });
    expect(a.queueHold("s1", "l6", "private")).toEqual({ status: "held", id: "l6" });
    const dropped = a.queueClear();
    expect(dropped).toEqual([{ session: "s1", id: "l6" }]);
    expect(a.queueList("s1")).toEqual([]);
    expect(a.isSteerGenCurrent(0)).toBe(false);

    // Per-session bound enforced
    for (let i = 1; i <= MOCK_QUEUE_MAX_PER_SESSION; i++) {
      expect(a.queueHold("s1", `cap-${i}`, `msg ${i}`)).toEqual({ status: "held", id: `cap-${i}` });
    }
    expect(a.queueHold("s1", "cap-over", "too many")).toEqual({ status: "refused", code: "full" });
  });

  it("replays away-drained user.message to the adopting page and persists targeted session commands with masking", () => {
    const w = world();
    const a = w.page();
    const id = a.start("claude", "s1", () => undefined);
    // Detach page (reload), record away user message, then adopt
    const b = w.page();
    b.recordAwayUserMessage(id, "local-s2", "drained sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
    const replay = b.adopt(id, "s1", () => undefined);
    const replayedUser = replay.find((e) => e.event === "user.message");
    expect(replayedUser).toBeDefined();
    expect(replayedUser?.id).toBe("local-s2");
    expect(String(replayedUser?.text)).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");

    // Targeted session commands persist immediately under CORE_TABLE_KEY, mask secrets, and journal session.*
    const secret = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    b.sessionCommand(10, { kind: "upsert", record: { id: "s1", agent: "claude", cwd: "/w/app", startedAt: 1, view: "chat", running: true, title: `fix ${secret}` } });
    b.sessionCommand(11, { kind: "upsert", record: { id: "s2", agent: "codex", cwd: "/w/app", startedAt: 2, view: "chat", running: false } });
    b.sessionCommand(12, { kind: "patch", id: "s1", patch: { title: null, model: "sonnet" } });
    b.sessionCommand(13, { kind: "move", id: "s2", to: "s1", after: true });
    b.sessionCommand(14, { kind: "set_hold", hold: true });

    expect(w.disk.map.get(CORE_TABLE_KEY)).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    const read = b.sessionsRead();
    expect(read.saved).toBe(true);
    expect(read.list.map((r) => (r as { id: string }).id)).toEqual(["s1", "s2"]);
    expect((read.list[0] as Record<string, unknown>).title).toBeUndefined();
    expect((read.list[0] as Record<string, unknown>).model).toBe("sonnet");
    expect(b.manualHold()).toBe(true);

    b.sessionCommand(15, { kind: "remove", id: "s2" });
    expect(b.sessionsRead().list.map((r) => (r as { id: string }).id)).toEqual(["s1"]);
    const events = b.journalRead("s1").entries.map((e) => e.event.event);
    expect(events).toContain("session.created");
    expect(events).toContain("session.updated");
    const s2Events = b.journalRead("s2").entries.map((e) => e.event.event);
    expect(s2Events).toEqual(["session.created", "session.moved", "session.removed"]);
  });
});
