// Switching a running chat to its terminal and back keeps its conversation for Claude Code and Codex (item 258): the chat's process
// stops, the terminal view continues the same conversation id, and coming back restarts the chat on it. Every other agent's terminal
// starts fresh and its chat is left running as it was, which the toggle's tooltip says (`terminalNote`).
import { beforeEach, expect, test, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { terminalNote, type AgentId } from "./agents";
import { SWITCH_KEEPS } from "./sessionPure";
import type { ChatEvent, SessionHost } from "./host";
import { t } from "../i18n";

const UUID = "01a1cad5-b3bb-7f52-9de5-0bfc4cd293f4";
const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

async function setup(agent: AgentId) {
  const sinks: ((e: ChatEvent) => void)[] = [];
  const chatStart = vi.fn(async (...[_a, _cwd, on]: Parameters<SessionHost["chatStart"]>) => { sinks.push(on); return sinks.length; });
  const chatClose = vi.fn(async () => {});
  const host = { kind: "mock", reset: async () => {}, agents: async () => [{ id: agent, label: agent, mode: "chat", path: "/stand-in" }], home: async () => "/w", branch: async () => "main", chatStart, chatClose,
    chatInput: async () => {}, pastMessages: async () => [], removeFiles: async () => {} } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  const id = ss.draftChat(agent, "/w/project");
  await ss.start(id, "hello");
  sinks[0]({ event: "session.info", agent_session: UUID });
  const row = () => ss.getState().list.find((r) => r.id === id)!;
  return { ss, id, row, chatStart, chatClose, sinks, store };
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

test("an agent whose CLI was not confirmed to resume keeps its chat running and starts its terminal fresh", async () => {
  const s = await setup("grok");
  s.chatStart.mockClear();
  await s.ss.setView(s.id, "terminal");
  expect(s.row().view).toBe("terminal");
  expect(s.chatClose).not.toHaveBeenCalled();
  await s.ss.setView(s.id, "chat");
  expect(s.chatStart).not.toHaveBeenCalled();
});

test("the toggle's words say which agents keep the conversation and which cannot", () => {
  expect([...SWITCH_KEEPS]).toEqual(["claude", "codex"]);
  expect(terminalNote("codex", true)).toBe(t("ss.termCodex"));
  expect(terminalNote("codex", true)).toMatch(/continuing this conversation/);
  // a Codex chat with no thread yet has nothing to continue
  expect(terminalNote("codex", false)).toMatch(/starts codex fresh|starts Codex fresh/i);
  expect(terminalNote("grok")).toMatch(/fresh/);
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
