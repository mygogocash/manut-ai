// Item 213 in the sessions store: a page that loads takes up the Claude Code and Codex chats the app's process still runs, where it
// used to stop them in its reset. A stand-in shell plays what `chat_adopt` sends (`agent_chat/adopt.rs`, whose own tests run the real
// record against a stand-in agent): 153h's markers with `local`, the replay, and `session.live`. The safety rule is the kept lane's: a
// replayed ask is one card that nothing answers by itself, and only one press reaches the agent.
import { beforeEach, expect, test, vi } from "vitest";
import { createStore, type BridgeLike, type HelpersAskItem, type ReachAskItem } from "../state/store";
import { createSessions } from "./sessions";
import { MockHost, type ChatEvent, type ChatInput, type HeldChat, type OutboxEffect, type OutboxKind, type OutboxReceipt, type SessionHost } from "./host";
import { MockCore, type KeyStore } from "./mockCore";
import type { SavedSession } from "../app/resume";
import { setLang, t as tr } from "../i18n";
import type { TurnNotice } from "./turnNotice";
import { laneOf, resetLanes } from "../code/laneStore";
import { resetHelpersAsks } from "../jobs/helperAsks";
import { resetReachAsks } from "../jobs/reachAsks";
import { createWorkflows } from "../workflows/runner";
import { setWorkflowSettings } from "../workflows/settings";
import type { WorkflowsHost } from "../workflows/host";
import { sha256Hex } from "../runtime/http/sha256";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) };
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
  resetLanes();
  resetHelpersAsks();
  resetReachAsks();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

/** The core's notices of chat 7's turn ends, by `chat_seq`, each given to the first page that asks and to none after it, as
 *  `Page::take_notice` gives them (`agent_chat/adopt.rs`, whose own tests hold the real one to this). */
interface Core {
  take: (id: number, seq: number) => Promise<TurnNotice | null>;
  asked: number[];
}
function core(notices: Record<number, TurnNotice>): Core {
  const left = new Map(Object.entries(notices).map(([seq, n]) => [Number(seq), n]));
  const asked: number[] = [];
  return {
    asked,
    take: async (id: number, seq: number) => {
      asked.push(seq);
      const n = id === 7 ? left.get(seq) : undefined;
      left.delete(seq);
      return n ?? null;
    },
  };
}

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
    /** `chat_adopt` refuses; "superseded" is the refusal of an adoption that began before a newer page load. */
    adoptFails?: boolean | "superseded";
    /** Runs right after the restore, before the reset is done. */
    before?: (sessions: ReturnType<typeof createSessions>) => void;
    /** The core's notices (item 216b), shared by every page that asks, as the one shell is. */
    core?: Core;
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
    if (options.adoptFails === "superseded") throw new Error("a newer page load began");
    if (options.adoptFails) throw new Error("the chat is already taken up");
    adopted.push([id, session]);
    sinks.set(id, on);
    on({ event: "session.kept", history_missing: options.missing === true, idle: false, adopted: true, local: true });
    for (const e of options.replay ?? []) on(e);
    on({ event: "session.live" });
    return id;
  };
  if (options.core) host.chatNotice = options.core.take;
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

test("an adoption a newer page load superseded does not stop the chat the newer page takes up", async () => {
  const t = await rig({ adoptFails: "superseded" });
  expect(t.closed).toEqual([]);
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
  expect(t.store.getState().chats["agent:s1"].turn).not.toBeNull();
});

test("mid-ask: one card, nothing answers it by itself, and one press reaches the agent once", async () => {
  const t = await rig({ replay: marked([{ event: "turn.start" }, ask]) });
  const items = t.store.getState().chats["agent:s1"].items.filter((item) => item.kind === "approval");
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ request_id: "standin-ask-1" });
  expect(t.inputs()).toEqual([]);
  expect(t.notify).not.toHaveBeenCalled();
  expect(t.watch).not.toHaveBeenCalled();
  const results = await Promise.all([t.store.actions.respondApproval("standin-ask-1", "once", "agent:s1"), t.store.actions.respondApproval("standin-ask-1", "once", "agent:s1")]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(t.inputs()).toHaveLength(1);
  expect(t.inputs()[0].input).toEqual({ kind: "approve", request_id: "standin-ask-1", choice: "once" });
});

const reloadLines = (t: Awaited<ReturnType<typeof rig>>) => t.store.getState().chats["agent:s1"].items.filter((i) => i.kind === "system" && i.text === tr("ss.turnEndedReloading"));

test("a turn that ended during the reload: its work is taken from the outbox once, no caveat line shown, nothing else run", async () => {
  // item 219 / 219a: the core raised the turn's work as it ended; the replay is state only, and the page takes the work once it is live
  const end = { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ids(work(4)) };
  const t = await rig({ outbox: work(4), replay: marked([{ event: "turn.start" }, { event: "delta", text: "Done." }, { event: "message", id: "m1", text: "Done." }, end]) });
  await vi.waitFor(() => expect(t.done).toHaveLength(4));
  const chat = t.store.getState().chats["agent:s1"];
  expect(chat.turn).toBeNull();
  expect(chat.lastTurn?.outcome).toBe("done");
  expect(t.takes).toEqual(["s1"]);
  expect(reloadLines(t)).toHaveLength(0);
  // the turn no page heard end notifies here, once; the row says it finished
  expect(t.notify).toHaveBeenCalledTimes(1);
  expect(t.notify.mock.calls[0][0]).toMatchObject({ event: "turn.end", outcome: "done", bot: "agent:s1" });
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
  expect(reloadLines(t)).toHaveLength(0);
  expect(t.watch).toHaveBeenCalled();
});

// Item 216b: the core keeps one notice per turn end and gives it once, so the notification of a turn fires once however many pages
// see its end. Here the page that had the chat live took it, and the page that loads next is offered it too (its replay was made
// before the take): only the first take gets it. The page's hook hears every event and `noteFor` picks what to say, so these count
// only the two that say a turn's work: a message and a turn's end.
const told = (notify: { mock: { calls: unknown[][] } }) => notify.mock.calls.map((c) => c[0] as ChatEvent).filter((e) => e.event === "message" || e.event === "turn.end");
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise<void>((done) => setTimeout(done, 0));
};

test("a notification fires once across a reload, and a message the core numbered is not told by itself", async () => {
  const c = core({ 4: { outcome: "done", text: "All three files are fixed." } });
  const live = await rig({ core: c });
  const send = live.sinks.get(7)!;
  send({ event: "turn.start" });
  send({ event: "message", id: "m1", text: "Looking at the files.", chat_seq: 2 });
  send({ event: "message", id: "m2", text: "All three files are fixed.", chat_seq: 3 });
  expect(told(live.notify)).toEqual([]);
  send({ event: "turn.end", outcome: "done", chat_seq: 4 });
  await vi.waitFor(() => expect(told(live.notify)).toHaveLength(1));
  expect(told(live.notify)[0]).toMatchObject({ event: "message", text: "All three files are fixed.", bot: "agent:s1" });

  const reloaded = await rig({ core: c, replay: marked([{ event: "turn.start" }, { event: "message", id: "m2", text: "All three files are fixed.", chat_seq: 3 }, { event: "turn.end", outcome: "done", chat_seq: 4, notice: true }]) });
  await vi.waitFor(() => expect(c.asked).toEqual([4, 4]));
  await settle();
  expect(told(reloaded.notify)).toEqual([]);
  expect(told(live.notify)).toHaveLength(1);
});

test("a turn's end with no notice left, or one the person stopped, tells nothing", async () => {
  const c = core({ 6: { outcome: "interrupted", text: "Half way." } });
  const t = await rig({ core: c, replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 4 }]) });
  expect(c.asked).toEqual([]);
  t.sinks.get(7)!({ event: "turn.start" });
  t.sinks.get(7)!({ event: "turn.end", outcome: "interrupted", chat_seq: 6 });
  await vi.waitFor(() => expect(c.asked).toEqual([6]));
  await settle();
  expect(told(t.notify)).toEqual([]);
});

test("a host that keeps no notices notifies as before", async () => {
  const t = await rig();
  t.sinks.get(7)!({ event: "turn.start" });
  t.sinks.get(7)!({ event: "message", id: "m1", text: "Done." });
  expect(told(t.notify)).toEqual([expect.objectContaining({ event: "message", text: "Done." })]);
});

test("a turn end whose work the old page finished is replayed as state only", async () => {
  const t = await rig({ replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 2, outbox: ids(work(2)) }]) });
  await vi.waitFor(() => expect(t.takes).toEqual(["s1"]));
  expect(t.notify).not.toHaveBeenCalled();
  expect(t.done).toEqual([]);
  expect(reloadLines(t)).toHaveLength(0);
});

// Items 216b and 219 together: a turn that ended during the reload has both a notice in the core and work in the outbox. The
// page works the end once, with no temporary reload caveat line, and the notification is the core's, so the outbox's late path adds no second one.
test("a turn that ended during the reload with a notice in the core is worked once and told once, by the core's notice", async () => {
  const c = core({ 4: { outcome: "done", text: "Done." } });
  const t = await rig({ core: c, outbox: work(4), replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 4, notice: true, outbox: ids(work(4)) }]) });
  await vi.waitFor(() => expect(t.done).toHaveLength(4));
  await vi.waitFor(() => expect(c.asked).toEqual([4]));
  await settle();
  expect(told(t.notify)).toEqual([expect.objectContaining({ text: "Done." })]);
  expect(reloadLines(t)).toHaveLength(0);
});

test("a turn that was stopped during the reload is not marked finished and runs no title, with no caveat line", async () => {
  const t = await rig({ outbox: work(4, "interrupted"), replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "interrupted", chat_seq: 4, outbox: ids(work(4, "interrupted")) }]) });
  await vi.waitFor(() => expect(t.done).toHaveLength(3));
  expect(t.sessions.getState().unseen["s1"]).toBeUndefined();
  expect(reloadLines(t)).toHaveLength(0);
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
  expect(t.store.getState().chats["agent:s1"].items.filter((item) => item.kind === "approval")).toHaveLength(1);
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
  const id = t.inputs().map((c) => (c as { input?: { id?: string } }).input?.id).find((i): i is string => typeof i === "string");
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

// The page's counter for its own message ids starts at 0 after a load, while the chat it takes up still holds the `local-s1` it sent
// before: the reducer updates every user message with the id an event names, so a reused id would show the new message's queued or
// failed state on the old row.
test("a message sent after a chat is taken up never reuses the id of a retained one", async () => {
  const t = await rig({ saved: [saved({ messages: [{ id: "local-s1", role: "user", text: "before the load", ts: 1 }, { id: "local-s2", role: "user", text: "and this", ts: 2 }] })] });
  await t.sessions.send("s1", "after the load");
  const sent = t.inputs().map((c) => ("input" in c ? c.input : undefined)).filter((i) => i && "id" in i && typeof i.id === "string").map((i) => (i as { id: string }).id);
  expect(sent).toHaveLength(1);
  expect(["local-s1", "local-s2"]).not.toContain(sent[0]);
});

// CodeRabbit on #422: main's start calls the store's reset before the restore has named the chats to keep. That reset must wait for the
// restore, or it stops the very chats the restore then tries to take up.
test("a reset asked for before the restore waits for it, and keeps the chats the restore names", async () => {
  const host: SessionHost = new MockHost({ __manutMockAgents: ["claude", "codex"] });
  const resets: (string[] | undefined)[] = [];
  host.reset = async (keep?: string[]) => { resets.push(keep); };
  host.chatList = async () => [{ id: 7, session: "s1", agent: "claude", exited: false }];
  host.chatAdopt = async (id: number, _session: string, on: (e: ChatEvent) => void) => { on({ event: "session.kept", history_missing: false, idle: false, adopted: true, local: true }); on({ event: "session.live" }); return id; };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  await sessions.reset();
  expect(resets).toEqual([]);
  sessions.restore([saved()]);
  await vi.waitFor(() => expect(resets).toEqual([["s1"]]));
});

test("a restore whose list the core could not give prunes nothing, and one whose list is known empty prunes the journals too", async () => {
  const run = async (listKnown: boolean) => {
    const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude"] };
    const host: SessionHost = new MockHost(g);
    const pruned: string[][] = [];
    host.journalPrune = async (keep: string[]) => { pruned.push(keep); };
    const sessions = createSessions(host, () => createStore(bridge));
    if (listKnown) sessions.restore([]);
    else sessions.restore([], false, undefined, false);
    for (let i = 0; i < 4; i++) await new Promise<void>((done) => setTimeout(done, 0));
    return { pruned, calls: (g.__manutSessionCalls ?? []).map((c) => c.op).filter((op) => op === "file.prune" || op === "history.prune") };
  };
  expect(await run(false)).toEqual({ pruned: [], calls: [] });
  const known = await run(true);
  expect(known.pruned).toEqual([[]]);
  expect(known.calls).toContain("file.prune");
});

test("a chat being taken up keeps the place it held until it is adopted or closed, so waiting issues do not start over the cap", async () => {
  const held = await rig({ saved: [saved({ placeHeld: true })], replay: marked([{ event: "turn.start" }]) });
  expect(held.sessions.savedPlaceHeld("s1")).toBe(true);
  const refused = await rig({ saved: [saved({ placeHeld: true })], adoptFails: true });
  expect(refused.sessions.savedPlaceHeld("s1")).toBe(false);
});

// CodeRabbit on #422: the replay of an adopted lead chat draws it again from the saved messages, which must not cost it the Land and
// Report to Kit card the restore put back.
test("an adopted lead keeps its helper restart card when the replay draws its chat again", async () => {
  const rounds = { roundsThisMessage: 1, rounds: [{ id: "round-1", helpers: [], dropped: { breaker: 0, person: 0 } }] };
  const messages = [{ id: "local-1", role: "user" as const, text: "start", ts: 1 }, { id: "m1", role: "assistant" as const, text: "ok", ts: 1 }];
  const t = await rig({ saved: [saved({ messages, helperRounds: rounds })], replay: marked([{ event: "turn.start" }]) });
  expect(t.store.getState().chats["agent:s1"].items.filter((i) => i.kind === "helpersRestart")).toHaveLength(1);
});

// CodeRabbit on #526: switching a restored issue lane to Terminal closes its chat and ends its turn in the store, which the queue does
// not watch, so the place the lane held stayed counted against the Mac's limit until the person stopped or closed it.
test("switching a restored issue lane to its terminal gives its held place back, and a refused close keeps it", async () => {
  const t = await rig({ saved: [saved({ placeHeld: true })], replay: marked([{ event: "turn.start" }]) });
  const room = () => t.sessions.taskLaneCounts(100).now;
  const withPlace = room();
  const close = t.host.chatClose.bind(t.host);
  t.host.chatClose = async () => { throw new Error("close refused"); };
  await t.sessions.setView("s1", "terminal");
  expect(t.sessions.getState().list.find((r) => r.id === "s1")?.view).toBe("chat");
  expect(room()).toBe(withPlace);
  t.host.chatClose = close;
  await t.sessions.setView("s1", "terminal");
  expect(t.sessions.getState().list.find((r) => r.id === "s1")?.view).toBe("terminal");
  expect(room()).toBe(withPlace + 1);
});

// CodeRabbit on #428: a take that failed is tried again, and says so, since the core may have marked work taken before the reply was lost.
test("an outbox take that fails stays pending and is tried again, asking for what the lost reply may have claimed", async () => {
  const t = await rig();
  const calls: [string, boolean | undefined][] = [];
  t.host.outboxTake = async (session: string, again?: boolean) => {
    calls.push([session, again]);
    if (calls.length === 1) throw new Error("reply lost");
    return work(3);
  };
  await t.sessions.send("s1", "hello");
  const sink = t.sinks.get(7)!;
  sink({ event: "turn.start" });
  sink({ event: "turn.end", outcome: "done", chat_seq: 3, outbox: ids(work(3)) });
  await vi.waitFor(() => expect(t.done).toEqual(ids(work(3))), { timeout: 3000 });
  expect(calls).toEqual([["s1", false], ["s1", true]]);
});

test("the finished mark of a turn is not set after a newer turn has started while its work was being taken", async () => {
  const t = await rig();
  let give: (e: OutboxEffect[]) => void = () => {};
  t.host.outboxTake = () => new Promise<OutboxEffect[]>((done) => { give = done; });
  await t.sessions.send("s1", "hello");
  const sink = t.sinks.get(7)!;
  sink({ event: "turn.start" });
  sink({ event: "turn.end", outcome: "done", chat_seq: 3, outbox: ids(work(3)) });
  // the next turn begins before the take answers
  sink({ event: "turn.start" });
  give(work(3));
  await vi.waitFor(() => expect(t.done).toEqual(ids(work(3))));
  expect(t.sessions.getState().unseen["s1"]).toBeUndefined();
});

// CodeRabbit on #428: the retry of a failed take follows the session's row, so an agent that exits before the timer runs still has its
// final title and branch reads recovered.
test("a failed outbox take is tried again after the agent exited, since its row and its work remain", async () => {
  const t = await rig();
  const calls: [string, boolean | undefined][] = [];
  t.host.outboxTake = async (session: string, again?: boolean) => {
    calls.push([session, again]);
    if (calls.length === 1) throw new Error("reply lost");
    return work(3);
  };
  await t.sessions.send("s1", "hello");
  const sink = t.sinks.get(7)!;
  sink({ event: "turn.start" });
  sink({ event: "turn.end", outcome: "done", chat_seq: 3, outbox: ids(work(3)) });
  sink({ event: "exit", code: 0 });
  await vi.waitFor(() => expect(calls).toEqual([["s1", false], ["s1", true]]), { timeout: 3000 });
});

// CodeRabbit on #726: a refused close's drain records a replayed event's ordinal, so a later reconnect skips that event as seen. The
// drain must therefore draw the chat again from the saved messages first, as the live path does, or the restored chat keeps what it was
// restored with and the replayed message lands on top of it.
test("a refused close's drain draws an adopted chat again from its saved messages before the first replayed event", async () => {
  const messages = [{ id: "local-1", role: "user" as const, text: "start", ts: 1 }, { id: "m1", role: "assistant" as const, text: "ok", ts: 1 }];
  const t = await rig({ saved: [saved({ messages })] });
  const sink = t.sinks.get(7)!;
  let refuse: (e: Error) => void = () => {};
  t.host.chatClose = () => new Promise<void>((_, reject) => { refuse = reject; });
  const switching = t.sessions.setView("s1", "terminal");
  sink({ event: "message", id: "m2", text: "newer", replay: true, daemon_event: "chat-7:1" });
  refuse(new Error("close refused"));
  await switching;
  // the reconnect's next replayed event comes on the live path: it must not be the first of the process, which would reset the chat and
  // drop the message the drain applied
  sink({ event: "message", id: "m3", text: "newest", replay: true, daemon_event: "chat-7:2" });
  const texts = t.store.getState().chats["agent:s1"].messages.map((m) => m.text);
  expect(texts).toEqual(["start", "ok", "newer", "newest"]);
});

// ---- Item 219a: remaining turn-end follow-up effects in the core outbox ---------------------------------------------------

const memStore = (): KeyStore => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
};

/** Wire a `rig` with a real `MockCore` outbox (`post`, `take`, `settle`, `done`) so card and workflow outbox lifecycles run
 *  through the exact same rules as Rust's `session_core/outbox.rs`. */
async function outboxRig(
  options: {
    process?: KeyStore;
    disk?: KeyStore;
    replay?: ChatEvent[];
    saved?: SavedSession[];
    held?: HeldChat[];
    missing?: boolean;
    seed?: (mc: MockCore) => void;
    beforeRestore?: (sessions: ReturnType<typeof createSessions>, store: ReturnType<typeof createStore>) => void;
  } = {},
) {
  const process = options.process ?? memStore();
  const disk = options.disk ?? memStore();
  const mc = new MockCore(process, disk);
  options.seed?.(mc);
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"] };
  const host: SessionHost = new MockHost(g);
  const resets: (string[] | undefined)[] = [];
  const sinks = new Map<number, (e: ChatEvent) => void>();
  host.reset = async (keep?: string[]) => { resets.push(keep); };
  host.chatList = async () => options.held ?? [{ id: 7, session: "s1", agent: "claude", exited: false }];
  host.chatAdopt = async (id: number, _session: string, on: (e: ChatEvent) => void) => {
    sinks.set(id, on);
    on({ event: "session.kept", history_missing: options.missing === true, idle: false, adopted: true, local: true });
    for (const e of options.replay ?? []) on(e);
    on({ event: "session.live" });
    return id;
  };
  const written: { id: number; input: ChatInput }[] = [];
  host.chatInput = async (id: number, input: ChatInput) => { written.push({ id, input }); };
  const posted: { session: string; turn: number; kind: OutboxKind; payload: unknown }[] = [];
  const settled: { id: string; answer: string; receipt: OutboxReceipt }[] = [];
  const done: string[] = [];
  host.outboxTake = async (session: string, again?: boolean) => mc.takeWork(session, again);
  host.outboxDone = async (ids: string[]) => {
    done.push(...ids);
    mc.doneWork(ids);
  };
  host.outboxPost = async (session: string, turn: number, kind: OutboxKind, outcome: string, payload?: unknown) => {
    posted.push({ session, turn, kind, payload });
    return mc.postWork(session, turn, kind, outcome, payload);
  };
  host.outboxSettle = async (id: string, commandId: string, answer: string) => {
    const receipt = mc.settleWork(id, commandId, answer);
    settled.push({ id, answer, receipt });
    return receipt;
  };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  await sessions.loadAgents();
  options.beforeRestore?.(sessions, store);
  sessions.restore(options.saved ?? [saved()]);
  await vi.waitFor(() => expect(resets).toHaveLength(1));
  await settle();
  return { process, disk, mc, host, sessions, store, sinks, written, posted, settled, done };
}

test("item 219a: test_lines restores lane test results and trailing stale change past the 16 MiB replay bound", async () => {
  const tl: OutboxEffect = {
    id: "s1:4:test_lines",
    session: "s1",
    turn: 4,
    kind: "test_lines",
    class: "reads",
    outcome: "done",
    state: "taken",
    payload: {
      events: [
        { event: "tool.end", command: "pnpm test", output: "Tests  3 passed (3)", ok: true },
        { event: "tool.diff" },
      ],
    },
    answer: null,
  };
  const t = await rig({
    missing: true,
    outbox: [...work(4), tl],
    replay: marked([{ event: "turn.end", outcome: "done", chat_seq: 4, outbox: ids([...work(4), tl]) }]),
  });
  await vi.waitFor(() => expect(t.done).toContain("s1:4:test_lines"));
  const lane = laneOf("agent:s1");
  expect(lane.run?.read).toEqual({ kind: "passed", passed: 3 });
  expect(lane.changed).toBe(true);
});

test("item 219a: test_lines does not clobber a lane run already reconstructed from replay within 16 MiB", async () => {
  const tl: OutboxEffect = {
    id: "s1:4:test_lines",
    session: "s1",
    turn: 4,
    kind: "test_lines",
    class: "reads",
    outcome: "done",
    state: "taken",
    payload: {
      events: [{ event: "tool.end", command: "pnpm test", output: "Tests  9 passed (9)", ok: true }],
    },
    answer: null,
  };
  const t = await rig({
    missing: false,
    outbox: [...work(4), tl],
    replay: marked([
      { event: "turn.start" },
      { event: "tool.end", command: "pnpm test", output: "Tests  1 passed (1)", ok: true },
      { event: "tool.diff", files: [{ path: "src/a.ts" }] },
      { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ids([...work(4), tl]) },
    ]),
  });
  await vi.waitFor(() => expect(t.done).toContain("s1:4:test_lines"));
  const lane = laneOf("agent:s1");
  expect(lane.run?.read).toEqual({ kind: "passed", passed: 1 });
  expect(lane.changed).toBe(true);
});

test("item 219a: Start helpers card survives reload via outbox, settles once, and never repeats when uncertain", async () => {
  const lane = { name: "kit/qr", base: "main", dir: "/w/.manut/lanes/p/qr", worktree: "/w/.manut/lanes/p/qr" };
  const helperMsg = `Sure.\n\n\`\`\`manut-helpers\n${JSON.stringify({ title: "Write tests", brief: "Add unit tests." })}\n\`\`\``;
  const process = memStore();
  const disk = memStore();

  // Turn with a helper block ended during reload: Finished in outbox triggers fromTurnEnd -> outboxPost("start_helpers")
  const t1 = await outboxRig({
    process,
    disk,
    saved: [saved({ lane, helpers: true })],
    seed: (mc) => {
      mc.postWork("s1", 4, "finished", "done");
    },
    replay: marked([
      { event: "turn.start" },
      { event: "message", id: "m1", text: helperMsg, chat_seq: 3 },
      { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ["s1:4:finished"] },
    ]),
  });
  await vi.waitFor(() => expect(t1.posted.some((p) => p.kind === "start_helpers")).toBe(true));
  await settle();
  const cards1 = t1.store.getState().chats["agent:s1"].items.filter((i): i is HelpersAskItem => i.kind === "helpersAsk");
  expect(cards1).toHaveLength(1);
  expect(cards1[0].id).toBe("s1:4:start_helpers");
  expect(cards1[0].done).toBeUndefined();

  // Reload while card is still open: shown again from outbox, never marked done until person settles once
  resetHelpersAsks();
  const t2 = await outboxRig({
    process,
    disk,
    saved: [saved({ lane, helpers: true })],
    replay: marked([
      { event: "turn.start" },
      { event: "message", id: "m1", text: helperMsg, chat_seq: 3 },
      { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ["s1:4:finished"] },
    ]),
  });
  await vi.waitFor(() =>
    expect(t2.store.getState().chats["agent:s1"].items.filter((i): i is HelpersAskItem => i.kind === "helpersAsk")).toHaveLength(1),
  );
  expect(t2.done).not.toContain("s1:4:start_helpers");
  const approved: unknown[] = [];
  t2.sessions.whenHelperRoundApproved((r) => approved.push(r));
  const [a1, a2] = await Promise.all([
    t2.sessions.answerHelpers("s1", "s1:4:start_helpers", true),
    t2.sessions.answerHelpers("s1", "s1:4:start_helpers", true),
  ]);
  expect([a1.ok, a2.ok].filter(Boolean)).toHaveLength(1);
  expect(approved).toHaveLength(1);
  expect(t2.done).toContain("s1:4:start_helpers");

  // Uncertain card (settled before reload, carry-out interrupted): shows collapsed settled without ever approving a round
  resetHelpersAsks();
  const p3 = memStore();
  const d3 = memStore();
  const prev = new MockCore(p3, d3);
  prev.postWork("s1", 6, "start_helpers", "done", { ask: { ...cards1[0].ask, id: "s1:6:start_helpers" } });
  prev.settleWork("s1:6:start_helpers", "cmd-old", "start");
  const approved3: unknown[] = [];
  const t3 = await outboxRig({
    process: p3,
    disk: d3,
    saved: [saved({ lane, helpers: true })],
    beforeRestore: (ss) => ss.whenHelperRoundApproved((r) => approved3.push(r)),
    replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 6, outbox: [] }]),
  });
  await vi.waitFor(() => expect(t3.done).toContain("s1:6:start_helpers"));
  const cards3 = t3.store.getState().chats["agent:s1"].items.filter((i): i is HelpersAskItem => i.kind === "helpersAsk");
  expect(cards3).toHaveLength(1);
  expect(cards3[0].done).toBe("gone");
  expect(approved3).toEqual([]);
});

test("item 219a: Kit reach card survives reload via outbox, settles once, and uncertain yes never re-sends", async () => {
  const reachEntry = { n: 1, ref: { kind: "session" as const, id: "s2" }, link: "link-s2", title: "Target", scope: {} };
  const reachMsg = `Sending.\n\n\`\`\`manut-send\n${JSON.stringify({ chat: "Target", message: "Ship it" })}\n\`\`\``;
  const s1Saved = saved({ id: "s1", reach: [reachEntry] });
  const s2Saved = saved({ id: "s2", linkId: "link-s2", cwd: "/w/other" });
  const heldBoth: HeldChat[] = [
    { id: 7, session: "s1", agent: "claude", exited: false },
    { id: 8, session: "s2", agent: "claude", exited: false },
  ];
  const process = memStore();
  const disk = memStore();

  // Turn with a reach block ended during reload -> posted to outbox and shown
  const t1 = await outboxRig({
    process,
    disk,
    saved: [s1Saved, s2Saved],
    held: heldBoth,
    seed: (mc) => {
      mc.postWork("s1", 4, "finished", "done");
    },
    replay: marked([
      { event: "turn.start" },
      { event: "message", id: "m1", text: reachMsg, chat_seq: 3 },
      { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ["s1:4:finished"] },
    ]),
  });
  await vi.waitFor(() => expect(t1.posted.some((p) => p.kind === "reach")).toBe(true));
  await settle();
  const cards1 = t1.store.getState().chats["agent:s1"].items.filter((i): i is ReachAskItem => i.kind === "reachAsk");
  expect(cards1).toHaveLength(1);
  expect(cards1[0].id).toBe("s1:4:reach");

  // Reload before decision: card returns open; concurrent presses settle once and route message once
  resetReachAsks();
  const t2 = await outboxRig({
    process,
    disk,
    saved: [s1Saved, s2Saved],
    held: heldBoth,
    replay: marked([
      { event: "turn.start" },
      { event: "message", id: "m1", text: reachMsg, chat_seq: 3 },
      { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ["s1:4:finished"] },
    ]),
  });
  await vi.waitFor(() =>
    expect(t2.store.getState().chats["agent:s1"].items.filter((i): i is ReachAskItem => i.kind === "reachAsk")).toHaveLength(1),
  );
  expect(t2.done).not.toContain("s1:4:reach");
  const [r1, r2] = await Promise.all([
    t2.sessions.answerReach("s1", "s1:4:reach", true),
    t2.sessions.answerReach("s1", "s1:4:reach", true),
  ]);
  expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
  expect(t2.done).toContain("s1:4:reach");
  const sentToTarget = t2.written.filter((w) => w.id === 8 && w.input.kind === "send");
  expect(sentToTarget).toHaveLength(1);

  // Uncertain yes (settled before reload, carry-out interrupted): shows settled error and never sends again
  resetReachAsks();
  const p3 = memStore();
  const d3 = memStore();
  const prev = new MockCore(p3, d3);
  prev.postWork("s1", 6, "reach", "done", { ask: { ...cards1[0].ask, id: "s1:6:reach" } });
  prev.settleWork("s1:6:reach", "cmd-old", "yes");
  const t3 = await outboxRig({
    process: p3,
    disk: d3,
    saved: [s1Saved, s2Saved],
    held: heldBoth,
    replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 6, outbox: [] }]),
  });
  await vi.waitFor(() => expect(t3.done).toContain("s1:6:reach"));
  const cards3 = t3.store.getState().chats["agent:s1"].items.filter((i): i is ReachAskItem => i.kind === "reachAsk");
  expect(cards3).toHaveLength(1);
  expect(cards3[0]).toMatchObject({ done: "yes", error: tr("reach.notSent") });
  expect(t3.written.filter((w) => w.id === 8)).toEqual([]);
});

test("item 219a: workflow_step runs once via outbox, uncertain stops resume_unsure, deferred taken waits for check, late end advances", async () => {
  const wfObj = {
    name: "Nightly",
    project: "/w/project",
    agent: "claude",
    steps: [
      "Step 1",
      { if: "ALL GREEN", yes: 3, no: 4 },
      "Step 3 green",
      "Step 4 red",
    ],
  };
  const wfText = JSON.stringify(wfObj);
  const digest = sha256Hex(wfText);
  const wfHost = (): WorkflowsHost => ({
    kind: "mock",
    read: async () => ({ path: "/w/.manut/workflows", state: "ok", more: 0, files: [{ name: "nightly.json", text: wfText }] }),
    allowed: async () => ({ "nightly.json": { digest, project: "/w/project", at: 1 } }),
    allow: async () => ({ ok: true }),
    disallow: async () => {},
    project: async () => ({ real: "/w/project" }),
    folder: async () => "/w/.manut/workflows",
    write: async () => ({ ok: true, path: "/w/.manut/workflows/nightly.json" }),
    replace: async () => ({ ok: true, path: "/w/.manut/workflows/nightly.json" }),
    remove: async () => ({ ok: true }),
    rename: async () => ({ ok: true, path: "/w/.manut/workflows/nightly.json" }),
  });
  const installStorage = (run: Record<string, unknown>) => {
    const map = new Map<string, string>([["manut.workflows.runs", JSON.stringify([run])]]);
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, String(v)),
      removeItem: (k: string) => void map.delete(k),
    };
    setWorkflowSettings({ on: true });
  };

  // 1) Uncertain workflow_step after reload -> stops run with resume_unsure, marks done, never sends step again
  installStorage({ id: "r-unsure", file: "nightly.json", name: "Nightly", by: "person", at: 1, steps: 4, reached: 1, done: 1, state: "running", session: "s1", digest });
  const p1 = memStore();
  const d1 = memStore();
  const prev1 = new MockCore(p1, d1);
  prev1.postWork("s1", 4, "workflow_step", "done", { run: "r-unsure", file: "nightly.json", step: 2, text: "Step 3 green" });
  prev1.takeWork("s1"); // claimed by old page before reload -> becomes uncertain on new page
  const t1 = await outboxRig({
    process: p1,
    disk: d1,
    saved: [saved({ workflow: "Nightly" })],
    replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 4, outbox: [] }]),
  });
  const wf1 = createWorkflows({ sessions: () => t1.sessions, store: () => t1.store, host: wfHost() });
  wf1.start();
  try {
    await vi.waitFor(() => expect(wf1.getState().runs[0]).toMatchObject({ id: "r-unsure", state: "stopped", why: "resume_unsure" }));
    await vi.waitFor(() => expect(t1.done).toContain("s1:4:workflow_step"));
    expect(t1.written.filter((w) => w.input.kind === "send")).toEqual([]);
  } finally {
    wf1.stop();
  }

  // 2) Deferred taken workflow_step (posted before reload, never taken before reload) -> waits for resumeLeftovers then sends once + marks done
  const p2 = memStore();
  const d2 = memStore();
  const prev2 = new MockCore(p2, d2);
  prev2.postWork("s1", 4, "workflow_step", "done", { run: "r-defer", file: "nightly.json", step: 1, text: "Step 2 deferred" });
  const wf2Obj = { name: "Nightly", project: "/w/project", agent: "claude", steps: ["Step 1", "Step 2 deferred"] };
  const wf2Text = JSON.stringify(wf2Obj);
  const wf2Digest = sha256Hex(wf2Text);
  installStorage({ id: "r-defer", file: "nightly.json", name: "Nightly", by: "person", at: 1, steps: 2, reached: 1, done: 1, state: "running", session: "s1", digest: wf2Digest });
  const t2 = await outboxRig({
    process: p2,
    disk: d2,
    saved: [saved({ workflow: "Nightly" })],
    replay: marked([{ event: "turn.start" }, { event: "turn.end", outcome: "done", chat_seq: 4, outbox: [] }]),
  });
  const wf2 = createWorkflows({
    sessions: () => t2.sessions,
    store: () => t2.store,
    host: { ...wfHost(), read: async () => ({ path: "/w/.manut/workflows", state: "ok", more: 0, files: [{ name: "nightly.json", text: wf2Text }] }), allowed: async () => ({ "nightly.json": { digest: wf2Digest, project: "/w/project", at: 1 } }) },
  });
  wf2.start();
  try {
    await vi.waitFor(() => expect(t2.written.filter((w) => w.input.kind === "send")).toHaveLength(1));
    expect(t2.written[0].input).toMatchObject({ kind: "send", text: "Step 2 deferred" });
    await vi.waitFor(() => expect(t2.done).toContain("s1:4:workflow_step"));
  } finally {
    wf2.stop();
  }

  // 3) Turn that ended during reload (`Finished` in outbox) -> advances past `if` using replayed answer, posts workflow_step once, sends matching branch
  installStorage({ id: "r-late", file: "nightly.json", name: "Nightly", by: "person", at: 1, steps: 4, reached: 1, done: 0, state: "running", session: "s1", digest });
  const p3 = memStore();
  const d3 = memStore();
  const t3 = await outboxRig({
    process: p3,
    disk: d3,
    saved: [saved({ workflow: "Nightly" })],
    seed: (mc) => {
      mc.postWork("s1", 4, "finished", "done");
    },
    replay: marked([
      { event: "turn.start" },
      { event: "message", id: "m1", text: "ALL GREEN", chat_seq: 3 },
      { event: "turn.end", outcome: "done", chat_seq: 4, outbox: ["s1:4:finished"] },
    ]),
  });
  const wf3 = createWorkflows({ sessions: () => t3.sessions, store: () => t3.store, host: wfHost() });
  wf3.start();
  try {
    await vi.waitFor(() => expect(t3.written.filter((w) => w.input.kind === "send")).toHaveLength(1));
    expect(t3.written[0].input).toMatchObject({ kind: "send", text: "Step 3 green" });
    expect(t3.posted.some((p) => p.kind === "workflow_step")).toBe(true);
    await vi.waitFor(() => expect(t3.done).toContain("s1:4:workflow_step"));
  } finally {
    wf3.stop();
  }
});
