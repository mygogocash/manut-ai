// Item 213 in the sessions store: a page that loads takes up the Claude Code and Codex chats the app's process still runs, where it
// used to stop them in its reset. A stand-in shell plays what `chat_adopt` sends (`agent_chat/adopt.rs`, whose own tests run the real
// record against a stand-in agent): 153h's markers with `local`, the replay, and `session.live`. The safety rule is the kept lane's: a
// replayed ask is one card that nothing answers by itself, and only one press reaches the agent.
import { beforeEach, expect, test, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { MockHost, type ChatEvent, type ChatInput, type HeldChat, type OutboxEffect, type SessionHost } from "./host";
import type { SavedSession } from "../app/resume";
import { setLang, t as tr } from "../i18n";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const SESSION = "11111111-2222-4333-8444-555555555555";
const ask: ChatEvent = { event: "approval.request", request_id: "standin-ask-1", title: "Allow Write to change note.txt?", command: "", choices: ["deny", "once", "session"] };
const saved = (over: Partial<SavedSession> = {}): SavedSession => ({ id: "s1", agent: "claude", cwd: "/w/project", startedAt: 1, running: true, view: "chat", agentSession: SESSION, ...over });
const marked = (events: ChatEvent[]) => events.map((e, i) => ({ ...e, replay: true, daemon_event: `chat-7:${i + 1}` }));
/** The work the core raises at a turn's end (`session_core/turn_end.rs`), as `core_outbox_take` hands it over. */
const work = (turn: number, outcome = "done", session = "s1"): OutboxEffect[] =>
  (["finished", "agent_title", "branch", ...(outcome === "done" ? ["title_run" as const] : [])] as const).map((kind) => ({
    id: `${session}:${turn}:${kind}`, session, turn, kind, class: "reads", outcome, state: "taken", payload: null, answer: null,
  }));
const ids = (effects: OutboxEffect[]) => effects.map((e) => e.id);

beforeEach(() => {
  setLang("en");
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

/** A shell that still runs chat 7 for session s1 and plays `replay` to the page that takes it up, before it answers with the id (the
 *  channel's messages come before the invoke's answer). */
async function rig(
  options: {
    replay?: ChatEvent[];
    held?: HeldChat[];
    saved?: SavedSession[];
    missing?: boolean;
    /** The first `chat_list` fails, as a shell that cannot answer it does; later ones answer. */
    listFails?: boolean;
    /** `chat_adopt` refuses. */
    adoptFails?: boolean;
    /** Runs right after the restore, before the reset is done. */
    before?: (sessions: ReturnType<typeof createSessions>) => void;
    /** The turn-end work the core's outbox holds when the page takes the chat up. */
    outbox?: OutboxEffect[];
  } = {},
) {
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"] };
  const host: SessionHost = new MockHost(g);
  const resets: (string[] | undefined)[] = [];
  const sinks = new Map<number, (e: ChatEvent) => void>();
  const adopted: [number, string][] = [];
  host.reset = async (keep?: string[]) => { resets.push(keep); };
  let lists = 0;
  host.chatList = async () => {
    if (options.listFails && lists++ === 0) throw new Error("no answer");
    return options.held ?? [{ id: 7, session: "s1", agent: "claude", exited: false }];
  };
  // the chats the page stops in the shell (a stand-in's own close is counted too, for chats this page started)
  const closed: number[] = [];
  const close = host.chatClose.bind(host);
  host.chatClose = async (id: number) => { closed.push(id); await close(id).catch(() => undefined); };
  host.chatAdopt = async (id: number, session: string, on: (e: ChatEvent) => void) => {
    if (options.adoptFails) throw new Error("the chat is already taken up");
    adopted.push([id, session]);
    sinks.set(id, on);
    on({ event: "session.kept", history_missing: options.missing === true, idle: false, adopted: true, local: true });
    for (const e of options.replay ?? []) on(e);
    on({ event: "session.live" });
    return id;
  };
  // the core's outbox (item 219): what `outbox` holds is handed over once, as `core_outbox_take` marks each effect taken, and the
  // ids the page says it ran are recorded
  const outbox: OutboxEffect[] = [...(options.outbox ?? [])];
  const takes: string[] = [];
  const done: string[] = [];
  host.outboxTake = async (session: string) => {
    takes.push(session);
    const mine = outbox.filter((e) => e.session === session);
    outbox.splice(0, outbox.length, ...outbox.filter((e) => e.session !== session));
    return mine;
  };
  host.outboxDone = async (ids: string[]) => { done.push(...ids); };
  // what the page writes to the chat it took up: the person's own answers and messages, and nothing else
  const written: { id: number; input: ChatInput }[] = [];
  host.chatInput = async (id: number, input: ChatInput) => { written.push({ id, input }); };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  const notify = vi.fn();
  const watch = vi.fn();
  sessions.setNotify(notify);
  sessions.onChatEvent(watch);
  sessions.restore(options.saved ?? [saved()]);
  options.before?.(sessions);
  await vi.waitFor(() => expect(resets).toHaveLength(1));
  for (let i = 0; i < 4; i++) await new Promise<void>((done) => setTimeout(done, 0));
  const calls = () => g.__manutSessionCalls ?? [];
  const inputs = () => [...calls().filter((c) => c.op === "chat.input"), ...written];
  const starts = () => calls().filter((c) => c.op === "chat.start");
  return { host, sessions, store, notify, watch, resets, outbox, takes, done, adopted, sinks, inputs, starts, closed };
}

// The reset keeps each of these chats running before anything proves it will be taken up. One that is not taken up is closed in the
// shell, so its paused row is the only life it has and a Resume never starts a second agent on the same conversation.
test("a kept chat is closed in the shell when the list of chats fails", async () => {
  const t = await rig({ listFails: true });
  expect(t.adopted).toEqual([]);
  expect(t.sessions.getState().list.find((r) => r.id === "s1")).toMatchObject({ status: "exited", paused: true });
  expect(t.closed).toEqual([7]);
});

test("a kept chat is closed in the shell when its adoption is refused", async () => {
  const t = await rig({ adoptFails: true });
  expect(t.sessions.getState().list.find((r) => r.id === "s1")).toMatchObject({ status: "exited", paused: true });
  expect(t.closed).toEqual([7]);
  expect(t.starts()).toEqual([]);
});

test("a kept chat is closed in the shell when its row went before it could be taken up", async () => {
  const t = await rig({ before: (sessions) => sessions.close("s1") });
  expect(t.adopted).toEqual([]);
  expect(t.sessions.getState().list.find((r) => r.id === "s1")).toBeUndefined();
  expect(t.closed).toEqual([7]);
});

test("a chat taken up is not closed", async () => {
  const t = await rig();
  expect(t.adopted).toEqual([[7, "s1"]]);
  expect(t.closed).toEqual([]);
});

test("a running Claude Code chat is named to the reset and taken up, never stopped and started again", async () => {
  const t = await rig({ replay: marked([{ event: "session.info", agent_session: SESSION, model: "stand-in" }, { event: "turn.start" }]) });
  expect(t.resets).toEqual([["s1"]]);
  expect(t.adopted).toEqual([[7, "s1"]]);
  expect(t.starts()).toEqual([]);
  const row = t.sessions.getState().list.find((r) => r.id === "s1")!;
  expect(row).toMatchObject({ status: "running" });
  expect(row.paused).toBeUndefined();
  // the shell keeps nothing of it in the terminal helper: a later Resume starts it as any chat
  expect(row.daemonKept).toBeUndefined();
  expect(t.store.getState().chats["agent:s1"]!.turn).not.toBeNull();
});

test("mid-ask: one card, nothing answers it by itself, and one press reaches the agent once", async () => {
  const t = await rig({ replay: marked([{ event: "turn.start" }, ask]) });
  const items = t.store.getState().chats["agent:s1"]!.items.filter((item) => item.kind === "approval");
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ request_id: "standin-ask-1" });
  expect(t.inputs()).toEqual([]);
  expect(t.notify).not.toHaveBeenCalled();
  expect(t.watch).not.toHaveBeenCalled();
  const results = await Promise.all([t.store.actions.respondApproval("standin-ask-1", "once", "agent:s1"), t.store.actions.respondApproval("standin-ask-1", "once", "agent:s1")]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(t.inputs()).toHaveLength(1);
  expect(t.inputs()[0]!.input).toEqual({ kind: "approve", request_id: "standin-ask-1", choice: "once" });
});

const reloadLines = (t: Awaited<ReturnType<typeof rig>>) => t.store.getState().chats["agent:s1"]!.items.filter((i) => i.kind === "system" && i.text === tr("ss.turnEndedReloading"));

test("a turn that ended during the reload: its work is taken from the outbox once, the line shown, nothing else run", async () => {
  // item 219: the core raised the turn's work as it ended; the replay is state only, and the page takes the work once it is live
  const end = { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ids(work(4)) };
  const t = await rig({ outbox: work(4), replay: marked([{ event: "turn.start" }, { event: "delta", text: "Done." }, { event: "message", id: "m1", text: "Done." }, end]) });
  await vi.waitFor(() => expect(t.done).toHaveLength(4));
  const chat = t.store.getState().chats["agent:s1"]!;
  expect(chat.turn).toBeNull();
  expect(chat.lastTurn?.outcome).toBe("done");
  expect(t.takes).toEqual(["s1"]);
  expect(reloadLines(t)).toHaveLength(1);
  // the turn no page heard end notifies here, once; the row says it finished
  expect(t.notify).toHaveBeenCalledTimes(1);
  expect(t.notify.mock.calls[0]![0]).toMatchObject({ event: "turn.end", outcome: "done", bot: "agent:s1" });
  expect(t.sessions.getState().unseen["s1"]).toBe("end");
  // each effect said done once it ran; no helper, workflow or held message hears a replay, and nothing was sent
  expect(t.done).toEqual(ids(work(4)));
  expect(t.watch).not.toHaveBeenCalled();
  expect(t.inputs()).toEqual([]);
  // the next turn ends live: its work is taken from the outbox at once, with no line, and the workflow hears it
  t.outbox.push(...work(9));
  t.sinks.get(7)!({ event: "turn.start" });
  t.sinks.get(7)!({ event: "turn.end", outcome: "done", chat_seq: 9, outbox: ids(work(9)) });
  await vi.waitFor(() => expect(t.done).toHaveLength(8));
  expect(t.done.slice(4)).toEqual(ids(work(9)));
  expect(reloadLines(t)).toHaveLength(1);
  expect(t.watch).toHaveBeenCalled();
});

test("a turn end whose work the old page finished is replayed as state only", async () => {
  const t = await rig({ replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 2, outbox: ids(work(2)) }]) });
  await vi.waitFor(() => expect(t.takes).toEqual(["s1"]));
  expect(t.notify).not.toHaveBeenCalled();
  expect(t.done).toEqual([]);
  expect(reloadLines(t)).toHaveLength(0);
});

test("a turn that was stopped during the reload is not marked finished and runs no title, but still says so once", async () => {
  const t = await rig({ outbox: work(4, "interrupted"), replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "interrupted", chat_seq: 4, outbox: ids(work(4, "interrupted")) }]) });
  await vi.waitFor(() => expect(t.done).toHaveLength(3));
  expect(t.sessions.getState().unseen["s1"]).toBeUndefined();
  expect(reloadLines(t)).toHaveLength(1);
  expect(t.notify).toHaveBeenCalledTimes(1);
});

test("the Rewind point of a turn whose end the core worked is the core's, and the page asks for none", async () => {
  const t = await rig();
  const end = vi.spyOn(t.host.turnFiles!, "end");
  const take = vi.spyOn(t.host.turnFiles!, "take");
  await t.sessions.send("s1", "hello");
  const sink = t.sinks.get(7)!;
  sink({ event: "turn.start" });
  sink({ event: "turn.end", outcome: "done", chat_seq: 3, outbox: ids(work(3)) });
  await vi.waitFor(() => expect(t.takes).toEqual(["s1", "s1"]));
  expect(take).toHaveBeenCalled();
  // the page queues its own Rewind calls, so it is given a moment to make one
  await new Promise<void>((done) => setTimeout(done, 20));
  expect(end).not.toHaveBeenCalled();
});

test("work the core hands over that acts or waits on the person is left in the outbox, never run by the page", async () => {
  const step: OutboxEffect = { id: "s1:4:workflow_step", session: "s1", turn: 4, kind: "workflow_step", class: "acts", outcome: "done", state: "uncertain", payload: null, answer: null };
  const t = await rig({ outbox: [step], replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 4, outbox: [] }]) });
  await vi.waitFor(() => expect(t.takes).toEqual(["s1"]));
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(t.done).toEqual([]);
  expect(t.watch).not.toHaveBeenCalled();
  expect(t.inputs()).toEqual([]);
});

test("past the bound: Running without history, its ask still shows, and a press answers it once while a message is refused", async () => {
  const t = await rig({ missing: true, replay: marked([ask]) });
  const row = t.sessions.getState().list.find((r) => r.id === "s1")!;
  expect(row.historyMissing).toBe(true);
  expect(t.store.getState().chats["agent:s1"]!.items.filter((item) => item.kind === "approval")).toHaveLength(1);
  const results = await Promise.all([t.store.actions.respondApproval("standin-ask-1", "once", "agent:s1"), t.store.actions.respondApproval("standin-ask-1", "once", "agent:s1")]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(t.inputs()).toHaveLength(1);
  // a message is not an answer: the chat without its history takes none, as a kept lane's does
  await t.sessions.send("s1", "hello");
  expect(t.inputs()).toHaveLength(1);
});

test("a message sent in an adopted chat never takes the id of one it restored", async () => {
  // A restored row keeps its saved ids, and the new page counts its own from zero: the first message must not be `local-s1` again.
  const t = await rig({ saved: [saved({ messages: [{ id: "local-s1", role: "user", text: "earlier", ts: 1 }, { id: "local-s4", role: "user", text: "later", ts: 2 }] })] });
  await t.sessions.send("s1", "hello");
  const id = (t.inputs().map((c) => (c as { input?: { id?: string } }).input?.id).find((i) => typeof i === "string")) as string | undefined;
  expect(id).toBeDefined();
  expect(["local-s1", "local-s4"]).not.toContain(id);
});

test("a chat the shell no longer has waits for Resume, as every chat did after a load before", async () => {
  const t = await rig({ held: [] });
  expect(t.adopted).toEqual([]);
  expect(t.starts()).toEqual([]);
  expect(t.sessions.getState().list.find((r) => r.id === "s1")).toMatchObject({ status: "exited", paused: true });
});

test("helper lanes, other agents and a restart that starts nothing are not named to the reset", async () => {
  const t = await rig({ saved: [saved({ id: "s2", helperOf: { lead: "s9", job: "j1", round: "r1", index: 1 } }), saved({ id: "s3", agent: "opencode" })], held: [] });
  expect(t.resets).toEqual([undefined]);
  expect(t.adopted).toEqual([]);
});
