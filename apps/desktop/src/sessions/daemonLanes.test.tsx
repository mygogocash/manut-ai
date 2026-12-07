import { beforeEach, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { DaemonLaneAsks } from "./daemonLaneAsks";
import { boxStops, KeptHistory } from "./KeptHistory";
import { MockHost, type ChatEvent } from "./host";
import type { AgentId } from "./agents";
import { buildResume, parseResume, type SavedMsg, type SavedSession } from "../app/resume";
import { setLang } from "../i18n";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const ask: ChatEvent = { event: "approval.request", request_id: "agent-request-17", title: "Run?", command: "ls", choices: ["once", "deny"] };
const lines: ChatEvent[] = [
  { event: "session.info", agent_session: "11111111-2222-4333-8444-555555555555", model: "stand-in" },
  { event: "turn.start", turn_id: "turn-1" }, ask,
];
const saved: SavedSession = { id: "s1", agent: "claude", cwd: "/w/project", startedAt: 1, running: true, view: "chat", daemonKept: true,
  agentSession: "11111111-2222-4333-8444-555555555555", effort: "high" };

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

async function rig(options: { agent?: AgentId; missing?: boolean; idle?: boolean; enabled?: boolean; noKept?: boolean; manual?: boolean; events?: ChatEvent[]; messages?: SavedMsg[]; exit?: number } = {}) {
  const g: ConstructorParameters<typeof MockHost>[0] = {
    __manutMockAgents: ["claude", "codex", ...(options.agent ? [options.agent] : [])], __manutMockDaemonOn: options.enabled !== false,
    __manutMockKeptChats: options.noKept ? {} : { s1: { history_missing: options.missing, idle: options.idle, exit: options.exit, events: options.missing ? [] : options.events ?? [...lines, ...lines] } },
  };
  const host = new MockHost(g);
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  const notify = vi.fn();
  const watch = vi.fn();
  sessions.setNotify(notify);
  sessions.onChatEvent(watch);
  sessions.restore([{ ...saved, ...(options.agent ? { agent: options.agent } : {}), ...(options.messages ? { messages: options.messages } : {}) }], options.manual);
  if (options.enabled !== false && !options.manual) await waitUntil(() => expect(g.__manutSessionCalls?.filter((c) => c.op === "chat.start").length).toBe(options.idle ? 2 : 1));
  await nextTurn();
  const calls = () => g.__manutSessionCalls ?? [];
  const inputs = () => calls().filter((c) => c.op === "chat.input");
  return { host, sessions, store, notify, watch, calls, inputs, g };
}

test("S3: replay twice rebuilds one exact agent request, writes nothing, and settles one press through approval-core", async () => {
  const t = await rig();
  const items = t.store.getState().chats["agent:s1"]!.items.filter((item) => item.kind === "approval");
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ request_id: "agent-request-17", id: "approval-agent-request-17" });
  expect(t.inputs()).toEqual([]);
  expect(t.notify).not.toHaveBeenCalled();
  expect(t.watch).not.toHaveBeenCalled();
  const results = await Promise.all([t.store.actions.respondApproval("agent-request-17", "once", "agent:s1"), t.store.actions.respondApproval("agent-request-17", "once", "agent:s1")]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(t.inputs()).toHaveLength(1);
  expect(t.inputs()[0]!.input).toEqual({ kind: "approve", request_id: "agent-request-17", choice: "once" });
});

// Item 268: oh-my-pi, an ACP agent (OpenCode) and a custom agent are kept in the helper as Claude Code and Codex are. The page's side
// is the same for each: the lane is handed back, its one open card is rebuilt, and one press reaches the agent once.
test.each<AgentId>(["omp", "opencode", "my-agent"])("item 268: a kept %s lane is handed back with its one open card, answered once", async (agent) => {
  const t = await rig({ agent });
  expect(t.calls().filter((c) => c.op === "chat.start").map((c) => c.agent)).toEqual([agent]);
  const items = t.store.getState().chats["agent:s1"]!.items.filter((item) => item.kind === "approval");
  expect(items).toHaveLength(1);
  expect(t.inputs()).toEqual([]);
  const results = await Promise.all([t.store.actions.respondApproval("agent-request-17", "once", "agent:s1"), t.store.actions.respondApproval("agent-request-17", "once", "agent:s1")]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(t.inputs()).toHaveLength(1);
});

test("a kept lead lane's replay keeps the restored helper-round card the reset would have taken", async () => {
  const lane = { name: "kit/a", base: "main", dir: "/w/l/a", worktree: "/w/l/a" };
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"], __manutMockDaemonOn: true, __manutMockKeptChats: { s1: { events: lines.map((e, i) => ({ ...e, daemon_event: `lane-s1-fixture:${i + 1}`, replay: true })) } } };
  const store = createStore(bridge);
  const sessions = createSessions(new MockHost(g), () => store);
  const rounds = { roundsThisMessage: 1, rounds: [{ id: "r1", dropped: { breaker: 0, person: 0 }, helpers: [{ index: 0, title: "Tests", ended: "done" as const, words: "Added the tests." }] }] };
  sessions.restore([{ ...saved, lane, helperRounds: rounds, messages: [{ id: "a1", role: "assistant", text: "Earlier", ts: 1 }] }]);
  await waitUntil(() => expect(g.__manutSessionCalls?.filter((c) => c.op === "chat.start").length).toBe(1));
  await nextTurn();
  const items = store.getState().chats["agent:s1"]!.items;
  expect(items.filter((i) => i.kind === "helpersRestart")).toHaveLength(1);
  expect(items.some((i) => i.kind === "assistant" && i.text === "Earlier")).toBe(true);
});

test("replaying a decided request into another adapter never reopens or resends it", async () => {
  const asks = new DaemonLaneAsks();
  const deliver = vi.fn(async () => {});
  asks.observe("s1", ask);
  await asks.settle("s1", "agent-request-17", "once", deliver);
  asks.observe("s1", { ...ask, replay: true });
  await expect(asks.settle("s1", "agent-request-17", "once", deliver)).rejects.toMatchObject({ code: "already_decided" });
  expect(deliver).toHaveBeenCalledTimes(1);
  asks.observe("s2", ask);
  await asks.settle("s2", "agent-request-17", "deny", deliver);
  expect(deliver).toHaveBeenCalledTimes(2);
});

test("S3: a replayed question has one card and approval-core lets exactly one answer reach the agent", async () => {
  const question: ChatEvent = { event: "clarify.request", request_id: "question-17", question: "Which branch?", choices: ["main", "dev"] };
  const t = await rig({ events: [{ event: "turn.start" }, question, question] });
  const items = t.store.getState().chats["agent:s1"]!.items.filter((item) => item.kind === "clarify");
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ request_id: "question-17", question: "Which branch?" });
  expect(t.inputs()).toEqual([]);
  await Promise.all([t.store.actions.respondClarify("question-17", "main", "agent:s1"), t.store.actions.respondClarify("question-17", "dev", "agent:s1")]);
  expect(t.inputs()).toHaveLength(1);
  expect(t.inputs()[0]!.input).toEqual({ kind: "clarify", request_id: "question-17", answer: "main" });
});

test("S3: stable native event ordinals replay saved answers and a partial turn twice without duplicate text or tools", async () => {
  const raw: ChatEvent[] = [
    { event: "turn.start" }, { event: "delta", text: "Finished answer" }, { event: "message", id: "a1", text: "Finished answer" }, { event: "turn.end", outcome: "done" },
    { event: "turn.start" }, { event: "delta", text: "Working now" }, { event: "tool.start", tool_id: "t1", name: "terminal", detail: "ls" }, ask,
  ];
  const events = raw.map((event, index) => ({ ...event, daemon_event: `lane-s1-fixture:${index + 1}` }));
  const t = await rig({ events: [...events, ...events, events[5]!], messages: [{ id: "a1", role: "assistant", text: "Finished answer", ts: 1 }] });
  const chat = t.store.getState().chats["agent:s1"]!;
  expect(chat.items.filter((item) => item.kind === "assistant" && item.text === "Finished answer")).toHaveLength(1);
  expect(chat.turn?.streaming).toBe("Working now");
  expect(chat.turn?.steps.filter((step) => step.id === "t1")).toHaveLength(1);
  expect(chat.items.filter((item) => item.kind === "activity")).toHaveLength(2);
  expect(chat.items.filter((item) => item.kind === "approval")).toHaveLength(1);
  expect(t.inputs()).toEqual([]);
});

test("an ask with no choice approval-core knows is left to the adapter, never made unanswerable", async () => {
  const asks = new DaemonLaneAsks();
  asks.observe("s1", { ...ask, choices: [] });
  asks.observe("s1", { ...ask, request_id: "odd-17", choices: ["later"] });
  expect(asks.has("s1", "agent-request-17")).toBe(false);
  expect(asks.has("s1", "odd-17")).toBe(false);
  asks.observe("s1", ask);
  expect(asks.has("s1", "agent-request-17")).toBe(true);
});

test("an uncertain reply is never resent by a repeated press or replay", async () => {
  const asks = new DaemonLaneAsks();
  const deliver = vi.fn(async () => { throw new Error("connection lost"); });
  asks.observe("s1", ask);
  await expect(asks.settle("s1", "agent-request-17", "once", deliver)).rejects.toThrow("connection lost");
  asks.observe("s1", ask);
  await expect(asks.settle("s1", "agent-request-17", "once", deliver)).rejects.toMatchObject({ code: "already_decided" });
  expect(deliver).toHaveBeenCalledTimes(1);
});

test("S9: mid-turn missing history keeps running until explicit Resume closes it before continuing its conversation", async () => {
  const t = await rig({ missing: true });
  expect(t.sessions.getState().list[0]).toMatchObject({ status: "running", historyMissing: true });
  expect(t.calls().filter((c) => c.op === "chat.close")).toEqual([]);
  expect(t.inputs()).toEqual([]);
  await t.sessions.resumeHistory("s1");
  const actions = t.calls().filter((c) => c.op === "chat.start" || c.op === "chat.close");
  expect(actions.map((c) => c.op)).toEqual(["chat.start", "chat.close", "chat.start"]);
  expect(actions[2]!.resume).toBe(saved.agentSession);
  expect(t.sessions.getState().list[0]!.historyMissing).toBeUndefined();
});

test("S9: explicit Stop ends a history-missing process without starting a replacement", async () => {
  const t = await rig({ missing: true });
  await t.sessions.stopHistory("s1");
  expect(t.calls().filter((c) => c.op === "chat.start")).toHaveLength(1);
  expect(t.calls().filter((c) => c.op === "chat.close")).toHaveLength(1);
  expect(t.sessions.getState().list[0]!.status).toBe("exited");
});

test("S9: a lane running without history takes no input through its adapter, a turn's Stop included", async () => {
  const t = await rig({ missing: true });
  await t.sessions.interrupt("s1");
  await t.sessions.send("s1", "hello").catch(() => undefined);
  expect(t.inputs()).toEqual([]);
  expect(t.calls().filter((c) => c.op === "chat.close")).toEqual([]);
  expect(t.sessions.getState().list[0]).toMatchObject({ status: "running", historyMissing: true });
});

test("a kept lane that ended while the app was away comes back ended, with no Stop or Resume of a history", async () => {
  const t = await rig({ missing: true, exit: 3 });
  expect(t.sessions.getState().list[0]).toMatchObject({ status: "exited", exitCode: 3 });
  expect(t.sessions.getState().list[0]!.historyMissing).toBeUndefined();
  expect(t.inputs()).toEqual([]);
});

test("only a native proof of idle with no ask may automatically resume missing history", async () => {
  const t = await rig({ missing: true, idle: true });
  expect(t.calls().filter((c) => c.op === "chat.close")).toHaveLength(1);
  expect(t.calls().filter((c) => c.op === "chat.start").at(-1)!.resume).toBe(saved.agentSession);
});

test("switch off, manual restore and a lost daemon retain paused Resume without spawning a replacement", async () => {
  for (const options of [{ enabled: false }, { manual: true }]) {
    const t = await rig(options);
    expect(t.calls().filter((c) => c.op === "chat.start")).toEqual([]);
    expect(t.sessions.getState().list[0]).toMatchObject({ paused: true, status: "exited" });
  }
  const t = await rig({ noKept: true });
  expect(t.sessions.getState().list[0]).toMatchObject({ paused: true, status: "exited" });
  expect(t.inputs()).toEqual([]);
});

test("the saved marker survives parsing and the running fallback offers Stop and Resume", () => {
  const snap = buildResume({ bot: "", bots: [], view: "session", session: "s1", panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts: {}, sessions: [saved], messages: () => [] }, 1);
  expect(parseResume(JSON.stringify(snap))!.sessions[0]!.daemonKept).toBe(true);
  const stop = vi.fn();
  const resume = vi.fn();
  const html = renderToStaticMarkup(<KeptHistory stop={stop} resume={resume} />);
  expect(html).toContain("Running without history");
  expect(html).toContain("session-kept-stop");
  expect(html).toContain("session-kept-resume");
  expect(stop).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
});

test("153h review, blocker: a kept lane's Resume starts nothing beside it when the helper cannot be asked, and says so", async () => {
  const { t: tr } = await import("../i18n");
  // the switch turned off: what the helper keeps runs on, and the row comes back paused with its flag
  const off = await rig({ enabled: false });
  expect(off.sessions.getState().list[0]).toMatchObject({ status: "exited", paused: true, daemonKept: true });
  await off.sessions.resume("s1");
  await waitUntil(() => expect(off.sessions.getState().list[0]).toMatchObject({ status: "exited", paused: true, daemonKept: true, error: tr("daemon.kept.unreachable") }));
  // no agent was started in the app beside the kept one
  expect(off.calls().filter((c) => c.op === "chat.start")).toEqual([]);
  // the switch on, but the helper cannot be asked (a refused hand-over): the page coming back keeps the row's flag too
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"], __manutMockDaemonOn: true, __manutMockLaneUnreachable: true, __manutMockKeptChats: { s1: { events: lines } } };
  const store = createStore(bridge);
  const sessions = createSessions(new MockHost(g), () => store);
  sessions.restore([saved]);
  await waitUntil(() => expect(sessions.getState().list[0]).toMatchObject({ paused: true, daemonKept: true, error: tr("daemon.kept.unreachable") }));
  await sessions.resume("s1");
  await nextTurn();
  expect(sessions.getState().list[0]).toMatchObject({ paused: true, daemonKept: true });
  expect((g.__manutSessionCalls ?? []).filter((c) => c.op === "chat.start")).toEqual([]);
  // once the helper can be asked, the Resume hands the kept lane back
  g.__manutMockLaneUnreachable = false;
  await sessions.resume("s1");
  await waitUntil(() => expect(sessions.getState().list[0]).toMatchObject({ status: "running", daemonKept: true }));
});

test("train 18 review: an adopt or a Resume that fails partway keeps the kept flag, so no later Resume runs a second agent", async () => {
  const { t: tr } = await import("../i18n");
  // The page comes back and the helper is asked, but its list or attach fails partway (a wait that ran out): the shell's connection
  // is then dead for the rest of the launch, and nothing proves the kept agent ended.
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"], __manutMockDaemonOn: true, __manutMockLaneFails: "terminal helper unavailable", __manutMockKeptChats: { s1: { events: lines } } };
  const store = createStore(bridge);
  const sessions = createSessions(new MockHost(g), () => store);
  const starts = () => (g.__manutSessionCalls ?? []).filter((c) => c.op === "chat.start");
  sessions.restore([saved]);
  await waitUntil(() => expect(sessions.getState().list[0]).toMatchObject({ status: "exited", paused: true, daemonKept: true }));
  g.__manutMockLaneFails = undefined;
  g.__manutMockLaneUnreachable = true;
  // the Resume still says the session is kept, so the shell starts nothing beside the lane (no `claude --resume` of its conversation)
  await sessions.resume("s1");
  await waitUntil(() => expect(sessions.getState().list[0]).toMatchObject({ status: "exited", paused: true, daemonKept: true, error: tr("daemon.kept.unreachable") }));
  expect(starts()).toEqual([]);
  // a Resume that reaches the helper and fails partway keeps it as well, and so the Restart after it starts nothing either
  g.__manutMockLaneUnreachable = false;
  g.__manutMockLaneFails = "terminal helper unavailable";
  await sessions.resume("s1");
  await waitUntil(() => expect(sessions.getState().list[0]).toMatchObject({ status: "failed", daemonKept: true }));
  g.__manutMockLaneFails = undefined;
  g.__manutMockLaneUnreachable = true;
  await sessions.restart("s1");
  await waitUntil(() => expect(sessions.getState().list[0]).toMatchObject({ status: "exited", paused: true, daemonKept: true, error: tr("daemon.kept.unreachable") }));
  expect(starts()).toEqual([]);
});

test("the kept flag goes only when the helper keeps no lane of the session, or when its agent runs in the app", async () => {
  // the page comes back and the helper, asked, keeps nothing of it: the flag goes, and the row waits for a Resume
  const gone = await rig({ noKept: true });
  expect(gone.sessions.getState().list[0]).toMatchObject({ paused: true, status: "exited" });
  expect(gone.sessions.getState().list[0]!.daemonKept).toBeUndefined();
  // a Resume of a session still flagged, whose lane the helper no longer keeps, starts its agent in the app: its first event is not
  // the helper's `session.kept`, so the flag goes once it speaks
  const local = await rig({ manual: true, noKept: true });
  expect(local.sessions.getState().list[0]).toMatchObject({ paused: true, daemonKept: true });
  await local.sessions.resume("s1");
  await waitUntil(() => expect(local.sessions.getState().list[0]).toMatchObject({ status: "running" }));
  await waitUntil(() => expect(local.sessions.getState().list[0]!.daemonKept).toBeUndefined());
  expect(local.calls().filter((c) => c.op === "chat.start").at(-1)!.resume).toBe(saved.agentSession);
});

// Item 267: the shell reconnects to the helper in the same run. The row says it is reconnecting, with nothing to press and no input
// taken, and the replay that follows makes it live again; a reconnect that fails leaves it as before, with Stop and Resume.
test("item 267: a lane whose connection ended says it is reconnecting, takes no input, and is live again after the replay", async () => {
  const t = await rig();
  const hostId = t.calls().find((c) => c.op === "chat.start")!.id as number;
  const highBefore = t.store.getState().chats["agent:s1"]!.items.length;
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  expect(t.sessions.getState().list[0]).toMatchObject({ status: "running", historyMissing: true, reconnecting: true });
  await t.sessions.send("s1", "hello").catch(() => undefined);
  await t.sessions.interrupt("s1");
  expect(t.inputs()).toEqual([]);
  expect(t.calls().filter((c) => c.op === "chat.close")).toEqual([]);
  // the replay on the new connection: its own `session.kept`, then the lane's events again and `session.live`
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: false, idle: false, adopted: true });
  // still offline while the replay runs: the chat box takes nothing until `session.live`
  expect(t.sessions.getState().list[0]).toMatchObject({ historyMissing: true, reconnecting: true });
  for (const ev of lines) t.host.keptEvent(hostId, { ...ev, replay: true });
  t.host.keptEvent(hostId, { event: "session.live" });
  const row = t.sessions.getState().list[0]!;
  expect(row.status).toBe("running");
  expect(row.historyMissing).toBeUndefined();
  expect(row.reconnecting).toBeUndefined();
  // the open ask is still the one card, and nothing was started, sent or closed
  expect(t.store.getState().chats["agent:s1"]!.items.filter((item) => item.kind === "approval")).toHaveLength(1);
  expect(t.store.getState().chats["agent:s1"]!.items.length).toBeGreaterThanOrEqual(highBefore);
  // the message typed while it reconnected stays the person's to send: nothing sends it by itself when the lane is live again
  expect(t.calls().filter((c) => c.op === "chat.start")).toHaveLength(1);
  expect(t.inputs()).toEqual([]);
});

// 267b review: what the agent did while the connection was down comes back in the reconnect's replay. It happened in this run, so the
// listeners that wait for it (a workflow step's ask marker, a helper run's end) hear it once; what the page had already seen live, and
// every replay that is no reconnect's, stays history.
test("267b: an ask and a turn end from while the connection was down reach this run's watchers once, and nothing seen before does", async () => {
  const t = await rig();
  const hostId = t.calls().find((c) => c.op === "chat.start")!.id as number;
  const lane = "lane-s1-0123456789abcdef";
  const askA: ChatEvent = { ...ask, request_id: "ask-a", daemon_event: `${lane}:1` };
  t.host.keptEvent(hostId, askA);
  expect(t.watch).toHaveBeenCalledTimes(1);
  t.watch.mockClear();
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: false, idle: false, adopted: true });
  const askB: ChatEvent = { ...ask, request_id: "ask-b", daemon_event: `${lane}:2`, replay: true };
  const end: ChatEvent = { event: "turn.end", outcome: "done", daemon_event: `${lane}:3`, replay: true };
  for (const ev of [{ ...askA, replay: true }, askB, end]) t.host.keptEvent(hostId, ev);
  // held until the lane takes input: a step that sends or a budget that interrupts would be refused before this
  expect(t.watch).not.toHaveBeenCalled();
  t.host.keptEvent(hostId, { event: "session.live" });
  const heard = t.watch.mock.calls.map(([, ev]) => (ev as ChatEvent).daemon_event);
  expect(heard).toEqual([`${lane}:2`, `${lane}:3`]);
  expect(t.notify).not.toHaveBeenCalled();
  expect(t.inputs()).toEqual([]);
  // once live, a later replay (the page coming back to the lane) is history again
  t.watch.mockClear();
  t.host.keptEvent(hostId, { event: "turn.end", outcome: "done", daemon_event: `${lane}:4`, replay: true });
  expect(t.watch).not.toHaveBeenCalled();
});

test("item 267: the chat box draws no Stop while the row reconnects, and does for a live turn", () => {
  expect(boxStops(true, true)).toBe(false);
  expect(boxStops(true, undefined)).toBe(true);
  expect(boxStops(false, undefined)).toBe(false);
});

test("item 267: a reconnect that fails leaves the lane running without history, with its Stop and Resume", async () => {
  const t = await rig();
  const hostId = t.calls().find((c) => c.op === "chat.start")!.id as number;
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true });
  const row = t.sessions.getState().list[0]!;
  expect(row).toMatchObject({ status: "running", historyMissing: true });
  expect(row.reconnecting).toBeUndefined();
  const stop = vi.fn();
  const resume = vi.fn();
  const reconnecting = renderToStaticMarkup(<KeptHistory reconnecting stop={stop} resume={resume} />);
  expect(reconnecting).toContain("Reconnecting to the helper");
  expect(reconnecting).not.toContain("session-kept-stop");
  expect(reconnecting).not.toContain("session-kept-resume");
  const missing = renderToStaticMarkup(<KeptHistory reconnecting={row.reconnecting} stop={stop} resume={resume} />);
  expect(missing).toContain("Running without history");
  expect(missing).toContain("session-kept-stop");
});

// Item 267: now that lanes live in the helper, a lane taken up after a restart has its last test run again, read from the replay.
test("item 267: a kept lane taken up after a restart has its last test run back in its Tests view, read from the replay", async () => {
  const { laneOf, forgetLane } = await import("../code/laneStore");
  const { laneTests } = await import("../code/lane");
  forgetLane("agent:s1");
  const run: ChatEvent[] = [
    { event: "session.info", agent_session: "11111111-2222-4333-8444-555555555555", model: "stand-in" },
    { event: "turn.start", turn_id: "turn-1" },
    { event: "tool.start", tool_id: "t1", name: "terminal", detail: "pnpm test" },
    { event: "tool.end", tool_id: "t1", name: "", ok: true, ms: 5, output: " Test Files  1 passed (1)\n      Tests  14 passed (14)\n" },
    { event: "turn.end", outcome: "done" },
  ];
  const t = await rig({ events: run });
  const lane = laneOf("agent:s1");
  expect(lane.run?.read).toEqual({ kind: "passed", passed: 14 });
  expect(lane.run?.command).toBe("pnpm test");
  expect(laneTests(lane).last?.replayed).toBe(true);
  // reading it back ran nothing and sent nothing
  expect(t.inputs()).toEqual([]);
  expect(t.watch).not.toHaveBeenCalled();
  forgetLane("agent:s1");
});

// 267b review: a replayed turn end that a workflow's next `say` step or a helper's budget acts on is heard once the lane takes input.
// Heard earlier, its send or interrupt is refused while the replay lasts and never made again.
test("267b: what a reconnect's replay held is heard only after the lane takes input, so a step it sends is not refused", async () => {
  const t = await rig();
  const hostId = t.calls().find((c) => c.op === "chat.start")!.id as number;
  const id = t.sessions.getState().list[0]!.id;
  const lane = "lane-s1-0123456789abcdef";
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: false, idle: false, adopted: true });
  const sent: boolean[] = [];
  t.sessions.onChatEvent((sid, ev) => {
    if (sid === id && ev.event === "turn.end") void t.sessions.send(id, "next step").then((ok) => sent.push(ok), () => sent.push(false));
  });
  t.host.keptEvent(hostId, { event: "turn.end", outcome: "done", daemon_event: `${lane}:9`, replay: true });
  await nextTurn();
  expect(sent).toEqual([]);
  t.host.keptEvent(hostId, { event: "session.live" });
  await waitUntil(() => expect(sent).toEqual([true]));
});

// CodeRabbit on #600: a watcher that closes the session on the first held event leaves the rest with no process to hear them.
test("267b: closing the session in the first held event's watcher stops the drain", async () => {
  const t = await rig();
  const hostId = t.calls().find((c) => c.op === "chat.start")!.id as number;
  const id = t.sessions.getState().list[0]!.id;
  const lane = "lane-s1-0123456789abcdef";
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: false, idle: false, adopted: true });
  const heard: unknown[] = [];
  t.sessions.onChatEvent((sid, ev) => {
    if (sid !== id || ev.event !== "turn.end") return;
    heard.push(ev.daemon_event);
    t.sessions.close(id);
  });
  t.host.keptEvent(hostId, { event: "turn.end", outcome: "done", daemon_event: `${lane}:5`, replay: true });
  t.host.keptEvent(hostId, { event: "turn.end", outcome: "done", daemon_event: `${lane}:6`, replay: true });
  t.host.keptEvent(hostId, { event: "session.live" });
  expect(heard).toEqual([`${lane}:5`]);
});

// CodeRabbit on #600: a reconnect that fails after the page held an unseen event must not lose it, since the retry's replay of the
// same ordinal is skipped as already seen.
test("267b: an event held through a failed reconnect is still heard at the retry's session.live", async () => {
  const t = await rig();
  const hostId = t.calls().find((c) => c.op === "chat.start")!.id as number;
  const lane = "lane-s1-0123456789abcdef";
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: false, idle: false, adopted: true });
  t.host.keptEvent(hostId, { event: "turn.end", outcome: "done", daemon_event: `${lane}:7`, replay: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: false, idle: false, adopted: true });
  t.host.keptEvent(hostId, { event: "turn.end", outcome: "done", daemon_event: `${lane}:7`, replay: true });
  expect(t.watch).not.toHaveBeenCalled();
  t.host.keptEvent(hostId, { event: "session.live" });
  expect(t.watch.mock.calls.map(([, ev]) => (ev as ChatEvent).daemon_event)).toEqual([`${lane}:7`]);
});

// CodeRabbit on #600: two turns that ended during the outage are both stored before the drain, so the first turn end must carry its
// own answer for a workflow's `if` step.
test("267b: a held turn end carries the answer of its own turn, not a later one", async () => {
  const t = await rig();
  const hostId = t.calls().find((c) => c.op === "chat.start")!.id as number;
  const lane = "lane-s1-0123456789abcdef";
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: true, idle: false, adopted: true, reconnecting: true });
  t.host.keptEvent(hostId, { event: "session.kept", history_missing: false, idle: false, adopted: true });
  const replay = (ev: ChatEvent, n: number) => t.host.keptEvent(hostId, { ...ev, daemon_event: `${lane}:${n}`, replay: true });
  replay({ event: "turn.start", turn_id: "t-a" }, 10);
  replay({ event: "message", id: "ma", text: "All tests pass" }, 11);
  replay({ event: "turn.end", outcome: "done" }, 12);
  replay({ event: "turn.start", turn_id: "t-b" }, 13);
  replay({ event: "message", id: "mb", text: "The task finished." }, 14);
  replay({ event: "turn.end", outcome: "done" }, 15);
  t.host.keptEvent(hostId, { event: "session.live" });
  const ends = t.watch.mock.calls.map(([, ev]) => ev as ChatEvent).filter((ev) => ev.event === "turn.end");
  expect(ends.map((ev) => ev.held_answer)).toEqual(["All tests pass", "The task finished."]);
});
