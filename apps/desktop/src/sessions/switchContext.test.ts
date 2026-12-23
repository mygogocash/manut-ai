// Switching a running chat to its terminal and back keeps its conversation for Claude Code, Codex, OpenCode, Grok and
// Gemini CLI (items 258, 258d): the chat's process stops, the terminal view continues the same conversation id, and coming
// back restarts the chat on it. Every other agent's terminal starts fresh and its chat is left running as it was, which
// the toggle's tooltip says (`terminalNote`).
import { beforeEach, expect, test, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { terminalNote, type AgentId } from "./agents";
import { SWITCH_KEEPS, terminalResumeId } from "./sessionPure";
import type { ChatEvent, SessionHost } from "./host";
import { t } from "../i18n";

const UUID = "01a1cad5-b3bb-7f52-9de5-0bfc4cd293f4";
const OPENCODE_ID = "ses_e34e28c01ffeKlpLA61p3XV1cy";
const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

async function setup(agent: AgentId, sessionId: string | null = UUID) {
  const sinks: ((e: ChatEvent) => void)[] = [];
  const chatStart = vi.fn(async (...[_a, _cwd, on]: Parameters<SessionHost["chatStart"]>) => { sinks.push(on); return sinks.length; });
  const chatClose = vi.fn(async () => {});
  const chatInput = vi.fn(async (..._a: unknown[]) => {});
  const host = { kind: "mock", reset: async () => {}, agents: async () => [{ id: agent, label: agent, mode: "chat", path: "/stand-in" }], home: async () => "/w", branch: async () => "main", chatStart, chatClose,
    chatInput, pastMessages: async () => [], removeFiles: async () => {} } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  const id = ss.draftChat(agent, "/w/project");
  await ss.start(id, "hello");
  if (sessionId !== null) sinks[0]({ event: "session.info", agent_session: sessionId });
  const row = () => ss.getState().list.find((r) => r.id === id)!;
  return { ss, id, row, chatStart, chatClose, chatInput, sinks, store };
}

test("Codex's chat stops for its terminal, which resumes its thread, and coming back restarts the chat on that thread", async () => {
  const s = await setup("codex");
  expect(s.row().agentSession).toBe(UUID);
  s.chatStart.mockClear();
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("terminal");
  expect(s.chatClose).toHaveBeenCalledTimes(1);
  await s.ss.setView(s.id, "chat");
  expect(s.row().view).toBe("chat");
  // the chat's resume argument is the id the first chat reported
  expect(s.chatStart.mock.calls[0][3]).toBe(UUID);
});

test("a refused close of the chat keeps the view on the chat, so no terminal resumes a conversation the chat still writes", async () => {
  const s = await setup("codex");
  s.chatClose.mockRejectedValueOnce(new Error("close refused"));
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("chat");
  expect(s.row().status).toBe("running");
  // the chat is still the one that is tracked, so a second try closes it and then switches
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("terminal");
  expect(s.chatClose).toHaveBeenCalledTimes(2);
});

test("a switch that succeeds clears the session's old note and keeps other sessions' notes (CodeRabbit on #726)", async () => {
  const s = await setup("codex");
  // a note a refusal (or a failed model change) left on this session
  s.chatInput.mockRejectedValueOnce(new Error("no"));
  await s.ss.setModel(s.id, { id: "m", label: "m" } as Parameters<typeof s.ss.setModel>[1]);
  expect(s.ss.getState().notes[s.id]).toBeTruthy();
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("terminal");
  expect(s.ss.getState().notes[s.id]).toBeUndefined();
});

test("a second Terminal click while the first close is pending does nothing, so no late close can delete a replacement chat", async () => {
  const s = await setup("codex");
  let release: () => void = () => {};
  s.chatClose.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
  const first = s.ss.setView(s.id, "terminal");
  await s.ss.setView(s.id, "terminal");
  // the second click returned at once and did not close a second time
  expect(s.chatClose).toHaveBeenCalledTimes(1);
  release();
  await first;
  expect(s.row().view).toBe("terminal");
  s.chatStart.mockClear();
  await s.ss.setView(s.id, "chat");
  expect(s.row().view).toBe("chat");
  expect(s.chatStart).toHaveBeenCalledTimes(1);
  expect(s.chatClose).toHaveBeenCalledTimes(1);
});

test.each<[AgentId, string]>([
  ["opencode", OPENCODE_ID],
  ["grok", UUID],
  ["gemini", UUID],
])("%s stops its chat for its terminal, keeps its conversation id for the terminal, and restarts the chat on it when coming back (item 258d)", async (agent, sid) => {
  const s = await setup(agent, sid);
  expect(s.row().agentSession).toBe(sid);
  expect(terminalResumeId(agent, s.row().agentSession, true)).toBe(sid);
  expect(terminalResumeId(agent, s.row().agentSession, false)).toBeUndefined();
  s.chatStart.mockClear();
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("terminal");
  expect(s.chatClose).toHaveBeenCalledTimes(1);
  await s.ss.setView(s.id, "chat");
  expect(s.row().view).toBe("chat");
  expect(s.chatStart).toHaveBeenCalledTimes(1);
  expect(s.chatStart.mock.calls[0][3]).toBe(sid);
});

test.each<[AgentId, string]>([
  ["opencode", OPENCODE_ID],
  ["grok", UUID],
  ["gemini", UUID],
])("%s without a conversation id yet leaves its chat running and returns to it without starting a second chat if the id arrives meanwhile", async (agent, sid) => {
  const s = await setup(agent, null);
  expect(s.row().agentSession).toBeUndefined();
  expect(terminalResumeId(agent, s.row().agentSession, true)).toBeUndefined();
  s.chatStart.mockClear();
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("terminal");
  expect(s.chatClose).not.toHaveBeenCalled();
  // The chat stayed running and reports its conversation id while the fresh terminal is open.
  s.sinks[0]({ event: "session.info", agent_session: sid });
  expect(s.row().agentSession).toBe(sid);
  await s.ss.setView(s.id, "chat");
  expect(s.row().view).toBe("chat");
  expect(s.chatStart).not.toHaveBeenCalled();
});

test("an agent whose CLI was not confirmed to resume keeps its chat running and starts its terminal fresh", async () => {
  const s = await setup("omp");
  expect(terminalResumeId("omp", s.row().agentSession, true)).toBeUndefined();
  s.chatStart.mockClear();
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("terminal");
  expect(s.chatClose).not.toHaveBeenCalled();
  await s.ss.setView(s.id, "chat");
  expect(s.chatStart).not.toHaveBeenCalled();
});

test("the toggle's words say which agents keep the conversation and which cannot", () => {
  expect([...SWITCH_KEEPS]).toEqual(["claude", "codex", "opencode", "grok", "gemini"]);
  expect(terminalNote("codex", true)).toBe(t("ss.termCodex"));
  expect(terminalNote("codex", true)).toMatch(/continuing this conversation/);
  // a Codex chat with no thread yet has nothing to continue
  expect(terminalNote("codex", false)).toMatch(/starts codex fresh|starts Codex fresh/i);
  expect(terminalNote("opencode", true)).toMatch(/continuing this conversation \(--session\)/);
  expect(terminalNote("opencode", false)).toMatch(/starts OpenCode fresh/i);
  expect(terminalNote("grok", true)).toMatch(/continuing this conversation \(--resume\)/);
  expect(terminalNote("grok", false)).toMatch(/starts Grok fresh/i);
  expect(terminalNote("gemini", true)).toMatch(/continuing this conversation \(--resume\)/);
  expect(terminalNote("gemini", false)).toMatch(/starts gemini fresh/i);
  expect(terminalNote("omp")).toMatch(/fresh/);
});

// CodeRabbit on #526: while a close waits the process is out of `procs`, and its events were dropped.
test("what a chat says while its close is pending is replayed when the close is refused, so its missing history shows", async () => {
  const s = await setup("codex");
  let refuse: (e: Error) => void = () => {};
  s.chatClose.mockImplementationOnce(() => new Promise<void>((_, reject) => { refuse = reject; }));
  const switching = s.ss.setView(s.id, "terminal");
  // the helper's connection fails during the close: the lane says its history is gone
  s.sinks[0]({ event: "session.kept", history_missing: true, adopted: true });
  expect(s.row().historyMissing).toBeUndefined();
  refuse(new Error("close refused"));
  await switching;
  expect(s.row().view).toBe("chat");
  expect(s.row().historyMissing).toBe(true);
});

test("what the refused close replays is held to the daemon's ordinals, so the same ordinal heard again changes nothing twice (CodeRabbit on #615)", async () => {
  const s = await setup("codex");
  const heard: string[] = [];
  s.ss.onChatEvent((_id, ev) => heard.push(String(ev.daemon_event)));
  let refuse: (e: Error) => void = () => {};
  s.chatClose.mockImplementationOnce(() => new Promise<void>((_, reject) => { refuse = reject; }));
  const switching = s.ss.setView(s.id, "terminal");
  const turn = { event: "turn.start", daemon_event: "chat-9:5" } as ChatEvent;
  s.sinks[0](turn);
  refuse(new Error("close refused"));
  await switching;
  // The drain delivered ordinal 5 to the consumers once (CodeRabbit on #726: the mark it records would otherwise make a reconnect's
  // replay skip it, and a workflow step would never hear its turn end), so the reconnect handing it back is skipped, and an older one with it.
  expect(heard).toEqual(["chat-9:5"]);
  s.sinks[0](turn);
  s.sinks[0]({ event: "turn.start", daemon_event: "chat-9:4" } as ChatEvent);
  expect(heard).toEqual(["chat-9:5"]);
  // a later ordinal still applies
  s.sinks[0]({ event: "turn.start", daemon_event: "chat-9:6" } as ChatEvent);
  expect(heard).toEqual(["chat-9:5", "chat-9:6"]);
});

test("an event heard while a close that then succeeds is pending is dropped, as before", async () => {
  const s = await setup("codex");
  let release: () => void = () => {};
  s.chatClose.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
  const switching = s.ss.setView(s.id, "terminal");
  s.sinks[0]({ event: "session.kept", history_missing: true, adopted: true });
  release();
  await switching;
  expect(s.row().view).toBe("terminal");
  expect(s.row().historyMissing).toBeUndefined();
});

test("closing the row while a refused close is pending closes the process again and puts nothing back", async () => {
  const s = await setup("codex");
  let refuse: (e: Error) => void = () => {};
  s.chatClose.mockImplementationOnce(() => new Promise<void>((_, reject) => { refuse = reject; }));
  const switching = s.ss.setView(s.id, "terminal");
  s.ss.close(s.id);
  expect(s.ss.getState().list.find((r) => r.id === s.id)).toBeUndefined();
  refuse(new Error("close refused"));
  await switching;
  // the first close was refused and a second one was made for the process that no row owns
  expect(s.chatClose).toHaveBeenCalledTimes(2);
  expect(s.ss.getState().list.find((r) => r.id === s.id)).toBeUndefined();
});

// CodeRabbit on #726: the drain of a refused close is the one chance the consumers have of what came meanwhile.
async function refusedWith(s: Awaited<ReturnType<typeof setup>>, say: (sink: (e: ChatEvent) => void) => void) {
  let refuse: (e: Error) => void = () => {};
  s.chatClose.mockImplementationOnce(() => new Promise<void>((_, reject) => { refuse = reject; }));
  const switching = s.ss.setView(s.id, "terminal");
  say(s.sinks[0]);
  refuse(new Error("close refused"));
  await switching;
}

test("a watcher that closes the session on the first drained event hears no more of it", async () => {
  const s = await setup("codex");
  const heard: string[] = [];
  s.ss.onChatEvent((id, ev) => {
    heard.push(String(ev.daemon_event));
    if (heard.length === 1) s.ss.close(id);
  });
  await refusedWith(s, (sink) => {
    sink({ event: "turn.start", daemon_event: "chat-9:5" } as ChatEvent);
    sink({ event: "turn.start", daemon_event: "chat-9:6" } as ChatEvent);
  });
  expect(heard).toEqual(["chat-9:5"]);
});

test("every event of the refused close's drain carries one drain number, so a workflow takes only the first turn end of it", async () => {
  const s = await setup("codex");
  const heard: ChatEvent[] = [];
  s.ss.onChatEvent((_id, ev) => heard.push(ev));
  await refusedWith(s, (sink) => {
    sink({ event: "turn.end", daemon_event: "chat-9:5" } as ChatEvent);
    sink({ event: "turn.end", daemon_event: "chat-9:6" } as ChatEvent);
  });
  expect(heard.map((e) => e.daemon_event)).toEqual(["chat-9:5", "chat-9:6"]);
  const drains = heard.map((e) => e.held_drain);
  expect(typeof drains[0]).toBe("number");
  expect(drains[1]).toBe(drains[0]);
});

test("a reconnect's replayed turn end that came while the close waited is delivered at its session.live, with the answer it completed with", async () => {
  const s = await setup("codex");
  const heard: ChatEvent[] = [];
  s.ss.onChatEvent((_id, ev) => heard.push(ev));
  // a reconnect is in its replay when the close begins
  s.sinks[0]({ event: "session.kept", reconnecting: true } as ChatEvent);
  heard.length = 0;
  await refusedWith(s, (sink) => {
    sink({ event: "message", role: "assistant", text: "first answer", replay: true, daemon_event: "chat-9:7" } as unknown as ChatEvent);
    sink({ event: "turn.end", replay: true, daemon_event: "chat-9:8" } as ChatEvent);
    sink({ event: "message", role: "assistant", text: "later answer", replay: true, daemon_event: "chat-9:9" } as unknown as ChatEvent);
    sink({ event: "session.live" } as ChatEvent);
  });
  const ends = heard.filter((e) => e.event === "turn.end");
  expect(ends).toHaveLength(1);
  expect(ends[0].held_answer).toBe("first answer");
  expect(typeof ends[0].held_drain).toBe("number");
});

test("a reconnect that begins while the close waits still holds its replayed turn end for session.live (CodeRabbit on #726)", async () => {
  const s = await setup("codex");
  const heard: ChatEvent[] = [];
  s.ss.onChatEvent((_id, ev) => heard.push(ev));
  await refusedWith(s, (sink) => {
    // the reconnect starts inside the close, so only the drain sees its markers
    sink({ event: "session.kept", reconnecting: true } as ChatEvent);
    sink({ event: "message", role: "assistant", text: "the answer", replay: true, daemon_event: "chat-9:7" } as unknown as ChatEvent);
    sink({ event: "turn.end", replay: true, daemon_event: "chat-9:8" } as ChatEvent);
    sink({ event: "session.live" } as ChatEvent);
  });
  const ends = heard.filter((e) => e.event === "turn.end");
  expect(ends).toHaveLength(1);
  expect(ends[0].held_answer).toBe("the answer");
});
