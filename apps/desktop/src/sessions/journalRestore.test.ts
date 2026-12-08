// Item 217 in the sessions store: a chat the app starts again draws its whole conversation from the core's journal, not only the
// snapshot's last 40 messages. A stand-in shell answers `journal_read` with what `session_core/journal.rs` keeps (its own tests run the
// real journal, and `adopt.rs`'s run it with a stand-in agent). What the journal adds goes above the chat as messages only, so a fold
// never runs a dial, watcher, title or notification, and a chat taken up from the app's process is drawn by its own replay instead.
import { beforeEach, expect, test, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { MockHost, type ChatEvent, type HeldChat, type JournalRead, type SessionHost } from "./host";
import type { SavedSession } from "../app/resume";
import type { Entry } from "./journalProtocol.gen";
import { setLang } from "../i18n";
import { SENT_FILES_KEY } from "./attach";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const T0 = 1_800_000_000_000;

const nextTurn = () =>
  typeof setImmediate === "function"
    ? new Promise<void>((done) => setImmediate(done))
    : new Promise<void>((done) => setTimeout(done, 0));

/** Polls an in-process assertion on each event-loop turn instead of vi.waitFor's 50 ms default interval. */
async function waitUntil(check: () => void, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let spins = 0;
  for (;;) {
    try {
      check();
      return;
    } catch (err) {
      if (Date.now() >= deadline) throw err;
      await (spins++ < 50 ? nextTurn() : new Promise<void>((done) => setTimeout(done, 1)));
    }
  }
}

beforeEach(() => {
  setLang("en");
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

/** A conversation of `n` exchanges as the journal keeps it: the person's message, the turn, the agent's answer. */
function journal(session: string, n: number): Entry[] {
  const events: Entry["event"][] = [];
  for (let i = 1; i <= n; i++) {
    events.push({ event: "user.message", id: `local-${i}`, text: `question ${i}` }, { event: "turn.start" }, { event: "message", id: `m${i}`, text: `answer ${i}` }, { event: "turn.end", outcome: "done" });
  }
  return events.map((event, i) => ({ cursor: i + 1, session, seq: i + 1, at: T0 + i * 1000, event }));
}

/** The snapshot's copy of the newest `keep` exchanges of the same conversation. */
const snapshot = (n: number, keep: number) =>
  Array.from({ length: keep }, (_, k) => n - keep + 1 + k).flatMap((i) => [
    { id: `local-${i}`, role: "user" as const, text: `question ${i}`, ts: 1 },
    { id: `m${i}`, role: "assistant" as const, text: `answer ${i}`, ts: 1 },
  ]);

async function rig(saved: SavedSession[], options: { setup?: (host: SessionHost) => void; held?: HeldChat[]; read?: (session: string, before?: number) => Promise<JournalRead>; filesGate?: Promise<void> } = {}) {
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"] };
  const host: SessionHost = new MockHost(g);
  host.reset = async () => undefined;
  // Hold file reads behind an explicit gate when a test verifies that the chat opens after the journal has been read.
  if (options.filesGate) host.readFile = async () => { await options.filesGate; return new Uint8Array([1, 2, 3]); };
  options.setup?.(host);
  const reads: string[] = [];
  const prunes: string[][] = [];
  host.journalRead = async (session: string, before?: number) => {
    reads.push(session);
    return options.read ? options.read(session, before) : { entries: journal(session, 30), more: false };
  };
  host.journalPrune = async (keep: string[]) => { prunes.push(keep); };
  host.chatList = async () => options.held ?? [];
  host.chatAdopt = async (id: number, _session: string, on: (e: ChatEvent) => void) => {
    on({ event: "session.kept", history_missing: false, idle: false, adopted: true, local: true });
    on({ event: "session.live" });
    return id;
  };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  const notify = vi.fn();
  sessions.setNotify(notify);
  sessions.restore(saved);
  const texts = (id: string) => (store.getState().chats[sessions.chatKey(id) ?? ""]?.messages ?? []).map((m) => m.text);
  const ids = (id: string) => (store.getState().chats[sessions.chatKey(id) ?? ""]?.messages ?? []).map((m) => m.id);
  return { host, sessions, store, notify, reads, prunes, texts, ids };
}

const row = (over: Partial<SavedSession> = {}): SavedSession => ({ id: "s1", agent: "claude", cwd: "/w/project", startedAt: 1, running: false, view: "chat", messages: snapshot(30, 20), ...over });

test("a chat the app started again shows its whole conversation, the journal's older messages above the snapshot's, in order", async () => {
  const t = await rig([row()]);
  await waitUntil(() => expect(t.texts("s1")).toHaveLength(60));
  const want = Array.from({ length: 30 }, (_, k) => [`question ${k + 1}`, `answer ${k + 1}`]).flat();
  expect(t.texts("s1")).toEqual(want);
  expect(new Set(t.ids("s1")).size).toBe(60);
  expect(t.ids("s1").every((id) => id.startsWith("r-")), "a restored message's ids, which a new run of the agent never gives").toBe(true);
  expect(t.prunes).toEqual([["s1"]]);
  expect(t.notify).not.toHaveBeenCalled();
});

test("a chat restored twice does not draw the journal's messages again: ids that carry the r- of two restores still match", async () => {
  const twice = row({ messages: snapshot(30, 20).map((m) => ({ ...m, id: `r-r-${m.id}` })) });
  const t = await rig([twice]);
  await waitUntil(() => expect(t.reads).toEqual(["s1"]));
  await waitUntil(() => expect(t.texts("s1")).toHaveLength(60));
  expect(new Set(t.ids("s1")).size).toBe(60);
});

test("a journal that holds nothing older, or a read that fails, leaves the snapshot's messages as they were", async () => {
  const same = await rig([row({ messages: snapshot(3, 3) })], { read: async (s) => ({ entries: journal(s, 3), more: false }) });
  await waitUntil(() => expect(same.reads).toEqual(["s1"]));
  await nextTurn();
  expect(same.texts("s1")).toHaveLength(6);
  const failed = await rig([row({ messages: snapshot(30, 2) })], { read: async () => { throw new Error("no journal"); } });
  await waitUntil(() => expect(failed.reads).toEqual(["s1"]));
  await nextTurn();
  expect(failed.texts("s1")).toHaveLength(4);
});

test("a chat taken up from the app's process is drawn by its replay, not the journal; one that could not be is filled from it", async () => {
  const running = row({ running: true, agentSession: "11111111-2222-4333-8444-555555555555" });
  const taken = await rig([running], { held: [{ id: 7, session: "s1", agent: "claude", exited: false }] });
  await waitUntil(() => expect(taken.sessions.getState().list[0]?.status).toBe("running"));
  await nextTurn();
  expect(taken.reads).toEqual([]);
  const gone = await rig([running], { held: [] });
  await waitUntil(() => expect(gone.texts("s1")).toHaveLength(60));
  expect(gone.reads).toEqual(["s1"]);
});

test("a row kept in the terminal helper is not read from the journal: the helper's replay brings its history", async () => {
  const t = await rig([row({ id: "s3", daemonKept: true })]);
  await waitUntil(() => expect(t.prunes).toHaveLength(1));
  await nextTurn();
  expect(t.reads).toEqual([]);
});

test("the first send after a restore never reuses the id of a restored message", async () => {
  const saved = row({ messages: [{ id: "local-s1", role: "user", text: "old question", ts: 1 }, { id: "local-s2", role: "user", text: "older still", ts: 1 }] });
  const t = await rig([saved], { read: async () => ({ entries: [], more: false }) });
  await t.sessions.send("s1", "new question");
  const mine = t.ids("s1").filter((id) => id.startsWith("local-s"));
  expect(new Set(mine).size, `ids: ${t.ids("s1").join(",")}`).toBe(t.ids("s1").filter((id) => id.startsWith("local-s")).length);
  expect(t.ids("s1")).toContain("local-s3");
});

// CodeRabbit on #422: a journal larger than one page is read back through its cursor, not only its newest page.
test("a journal of several pages draws every page, newest first by cursor, and stops when a page does not reach further back", async () => {
  const all = journal("s1", 30);
  const page = (before?: number): JournalRead => {
    const upto = all.filter((e) => before === undefined || e.seq < before);
    const entries = upto.slice(-40);
    return { entries, more: entries.length < upto.length };
  };
  const t = await rig([row()], { read: async (_s, before) => page(before) });
  await waitUntil(() => expect(t.texts("s1")).toHaveLength(60));
  expect(t.reads.length).toBe(3);
  const stuck = await rig([row()], { read: async () => ({ entries: all.slice(-40), more: true }) });
  await waitUntil(() => expect(stuck.reads.length).toBe(2));
  expect(stuck.texts("s1").length).toBeLessThan(60);
});

// CodeRabbit on #422: a chat restored with saved files opens only after its files are read back, and the journal's older messages go
// above that chat, not nowhere because the journal answered first.
test("a chat restored with sent files still gets the journal's older messages when the journal answers before its files are read", async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  const book = { s1: { "1": { ts: 1, text: "question 29", files: [{ name: "a.png", size: 3, kind: "image", path: "/saved/a.png" }] } } };
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => (k === SENT_FILES_KEY ? JSON.stringify(book) : null), setItem: () => {}, removeItem: () => {} };
  const t = await rig([row()], { setup: (h) => { h.readFile = async () => { await gate; return new Uint8Array([1, 2, 3]); }; } });
  await waitUntil(() => expect(t.reads).toEqual(["s1"]));
  await nextTurn();
  release();
  await waitUntil(() => expect(t.texts("s1").filter((x) => x.startsWith("question") || x.startsWith("answer")).length).toBeGreaterThanOrEqual(60));
});

test("a chat restored a second time still finds its older messages: the restore's prefix is not stacked", async () => {
  // what the first restart left in the snapshot: every id already carries the restore's `r-`
  const again = row({ messages: snapshot(30, 20).map((m) => ({ ...m, id: `r-${m.id}` })) });
  const t = await rig([again]);
  await waitUntil(() => expect(t.texts("s1")).toHaveLength(60));
  expect(new Set(t.ids("s1")).size).toBe(60);
  expect(t.ids("s1").every((id) => /^r-(?!r-)/.test(id)), "one prefix, however many restarts").toBe(true);
});

test("a chat with saved sent files is filled from the journal after its files are read, not before", async () => {
  let releaseFiles!: () => void;
  const filesGate = new Promise<void>((done) => { releaseFiles = done; });
  const book = { s1: { "1": { ts: 1, text: "a picture", files: [{ name: "a.png", size: 3, kind: "image", path: "/w/a.png" }] } } };
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => (k === "manut.sessions.files" ? JSON.stringify(book) : null), setItem: () => {}, removeItem: () => {} };
  (globalThis.URL as { createObjectURL?: unknown }).createObjectURL = () => "blob:a";
  const t = await rig([row()], { filesGate });
  await waitUntil(() => expect(t.reads).toEqual(["s1"]));
  // Release file reads only after journalRead has already answered, matching the slow-file ordering deterministically.
  releaseFiles();
  await waitUntil(() => expect(t.texts("s1")).toContain("question 1"));
  expect(t.texts("s1")).toHaveLength(61);
});

test("a chat that could not be taken up also shows the answer the journal kept after the snapshot was saved", async () => {
  const running = row({ running: true, agentSession: "11111111-2222-4333-8444-555555555555" });
  const t = await rig([running], { held: [], read: async (s) => ({ entries: journal(s, 31), more: false }) });
  await waitUntil(() => expect(t.texts("s1")).toHaveLength(62));
  const want = Array.from({ length: 31 }, (_, k) => [`question ${k + 1}`, `answer ${k + 1}`]).flat();
  expect(t.texts("s1")).toEqual(want);
  expect(new Set(t.ids("s1")).size).toBe(62);
});

// CodeRabbit on #428: ids the journal recovered after the snapshot are taken before the next send, and a Resume waits for the recovery.
const tailJournal = (session: string): Entry[] =>
  [
    { event: "user.message", id: "local-s1", text: "old question" },
    { event: "message", id: "m1", text: "old answer" },
    { event: "user.message", id: "local-s2", text: "asked after the snapshot" },
    { event: "message", id: "m2", text: "answered after the snapshot" },
  ].map((event, i) => ({ cursor: i + 1, session, seq: i + 1, at: T0 + i * 1000, event: event as Entry["event"] }));
const tailRow = () => row({ running: true, agentSession: "11111111-2222-4333-8444-555555555555", messages: [{ id: "local-s1", role: "user", text: "old question", ts: 1 }, { id: "m1", role: "assistant", text: "old answer", ts: 1 }] });

test("a message the journal recovered after the snapshot reserves its id, so a later send never reuses it", async () => {
  const t = await rig([tailRow()], { held: [], read: async (s) => ({ entries: tailJournal(s), more: false }) });
  await waitUntil(() => expect(t.texts("s1")).toContain("asked after the snapshot"));
  await t.sessions.send("s1", "a new question");
  expect(t.texts("s1")).toContain("a new question");
  const mine = t.ids("s1").filter((id) => /local-s\d/.test(id));
  expect(t.ids("s1")).not.toContain("local-s2");
  expect(new Set(mine).size).toBe(mine.length);
});

test("a Resume waits for the journal recovery, so the recovered exchange is never drawn under what is sent next", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((done) => { release = done; });
  const t = await rig([tailRow()], { held: [], read: async (s) => { await gate; return { entries: tailJournal(s), more: false }; } });
  await waitUntil(() => expect(t.sessions.getState().list.find((r) => r.id === "s1")?.paused).toBe(true));
  const resumed = t.sessions.resume("s1");
  for (let i = 0; i < 4; i++) await nextTurn();
  // the recovery has not finished, so the row has not started again
  expect(t.sessions.getState().list.find((r) => r.id === "s1")?.paused).toBe(true);
  release();
  await resumed;
  expect(t.texts("s1").slice(0, 4)).toEqual(["old question", "old answer", "asked after the snapshot", "answered after the snapshot"]);
});

// CodeRabbit on #428: the page's ids start over each run, so a journal can hold `local-s1` above the chat's anchor and again below it.
test("a recovered prompt that reuses an id the journal drew above the chat gets an id of its own, and both stay", async () => {
  const events: Entry["event"][] = [
    { event: "user.message", id: "local-s1", text: "first run, first question" },
    { event: "message", id: "m1", text: "first run, answer" },
    { event: "user.message", id: "local-s2", text: "anchor question" },
    { event: "message", id: "m2", text: "anchor answer" },
    { event: "user.message", id: "local-s1", text: "second run, first question" },
    { event: "message", id: "m3", text: "second run, answer" },
  ];
  const read = async (session: string): Promise<JournalRead> => ({ entries: events.map((event, i) => ({ cursor: i + 1, session, seq: i + 1, at: T0 + i * 1000, event })), more: false });
  const held = [{ id: "local-s2", role: "user" as const, text: "anchor question", ts: 1 }, { id: "m2", role: "assistant" as const, text: "anchor answer", ts: 1 }];
  const t = await rig([row({ running: true, agentSession: "11111111-2222-4333-8444-555555555555", messages: held })], { held: [], read });
  await waitUntil(() => expect(t.texts("s1")).toContain("second run, first question"));
  expect(t.texts("s1")).toEqual(["first run, first question", "first run, answer", "anchor question", "anchor answer", "second run, first question", "second run, answer"]);
  expect(new Set(t.ids("s1")).size).toBe(6);
});
