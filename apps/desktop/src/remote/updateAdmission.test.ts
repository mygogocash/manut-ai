import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askOpen, createStore, type BridgeLike } from "../state/store";
import type { BridgeEvent } from "../lib/protocol";
import type { BridgeStatus } from "../lib/bridge";
import { MockHost, type ChatEvent } from "../sessions/host";
import { createSessions } from "../sessions/sessions";
import type { SavedSession } from "../app/resume";
import { resetLanes } from "../code/laneStore";
import { resetKitProjects } from "../code/project";
import { resetKitAsks } from "../code/kitAsks";
import { machineUpdateHeld, reserveMachineUpdate } from "./updateGate";
import { machineActivity } from "./fromMachine";

let releaseUpdate: (() => void) | null = null;
beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) });
  resetLanes(); resetKitProjects(); resetKitAsks();
});
afterEach(() => { releaseUpdate?.(); releaseUpdate = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function reserve() {
  expect(machineUpdateHeld()).toBe(false);
  releaseUpdate = reserveMachineUpdate();
  expect(releaseUpdate).not.toBeNull();
}

function bridgeHarness(send?: () => Promise<{ input_id: string }>) {
  const calls: { op: string; params: Record<string, unknown> }[] = [];
  let event: (ev: BridgeEvent) => void = () => {};
  let status: (value: BridgeStatus) => void = () => {};
  const bridge: BridgeLike = {
    connect: async () => status("open"),
    onAny: (on) => { event = on; return () => {}; },
    onStatus: (on) => { status = on; return () => {}; },
    request: (async (op: string, params: Record<string, unknown> = {}) => {
      calls.push({ op, params });
      if (op === "hello") return { bridge: "mock", version: "0", hermes: { home: "/w" } };
      if (op === "bots.list") return { bots: [{ name: "kami", display_name: "Kami", is_default: true, model: "m", provider: "p", description: "", status: "online", running: false }] };
      if (op === "chat.open") return { session_id: "main", messages: [], running: false, model: "m", provider: "p", reasoning: "high" };
      if (op === "models.options") return { providers: [], current: { model: "m", provider: "p", reasoning: "high" }, reasoning_levels: [] };
      if (op === "elsewhere.list") return { sessions: [] };
      if (op === "routines.list") return { routines: [] };
      if (op === "chat.send") return send ? send() : { input_id: "sent" };
      return {};
    }) as BridgeLike["request"],
  };
  return { bridge, calls, event: (ev: BridgeEvent) => event(ev), sends: () => calls.filter((c) => c.op === "chat.send") };
}

it.each(["bot", "folder", "thread"] as const)("the update reservation prevents %s messages at the bridge boundary and releases after failure", async (kind) => {
  const b = bridgeHarness(), store = createStore(b.bridge);
  await store.actions.init();
  const send = () => kind === "bot" ? store.actions.send("Check the till") : kind === "folder" ? store.actions.folderSend("kami", "folder-1", "Check the till") : store.actions.threadSend("kami", "thread-1", "Check the till");
  reserve();
  await send().catch(() => {});
  expect(b.sends()).toEqual([]);
  releaseUpdate!(); releaseUpdate = null;
  await send();
  expect(b.sends()).toHaveLength(1);
  expect(b.sends()[0].params).toMatchObject({ bot: "kami", text: "Check the till" });
});

async function sessionsHarness(send?: () => Promise<{ input_id: string }>) {
  const b = bridgeHarness(send), store = createStore(b.bridge);
  const host = new MockHost({ __manutMockAgents: ["claude", "codex", "omh"] });
  const sinks = new Map<number, (ev: ChatEvent) => void>();
  const chatStart = vi.spyOn(host, "chatStart").mockImplementation(async (_agent, _cwd, on) => { const id = sinks.size + 1; sinks.set(id, on); return id; });
  const chatInput = vi.spyOn(host, "chatInput").mockResolvedValue();
  const terminalStart = vi.spyOn(host, "start");
  const sessions = createSessions(host, () => store);
  await sessions.loadAgents();
  return { b, store, host, sessions, sinks, chatStart, chatInput, terminalStart };
}

it("an admitted update blocks new structured sessions and agent terminals before the shell starts them", async () => {
  const s = await sessionsHarness();
  const id = s.sessions.draft("claude"); s.sessions.setDraft(id, { cwd: "/w/till" });
  reserve();
  expect(await s.sessions.start(id, "Check the till")).toBe(false);
  expect(s.sessions.startTerminal("claude", "/w/till")).toBeNull();
  expect(s.chatStart).not.toHaveBeenCalled(); expect(s.terminalStart).not.toHaveBeenCalled();
  releaseUpdate!(); releaseUpdate = null;
  expect(await s.sessions.start(id, "Check the till")).toBe(true);
  expect(s.chatStart).toHaveBeenCalledOnce(); expect(s.chatInput).toHaveBeenCalledOnce();
});

it("an admitted update blocks a running session's next message without answering its waiting ask", async () => {
  const s = await sessionsHarness();
  const id = s.sessions.draft("claude"); s.sessions.setDraft(id, { cwd: "/w/till" });
  await s.sessions.start(id);
  s.sinks.get(1)!({ event: "approval.request", request_id: "push", title: "Push", command: "git push", choices: ["once", "deny"] });
  const key = s.sessions.chatKey(id)!;
  const ask = () => s.store.getState().chats[key].items.find((item) => item.kind === "approval")!;
  expect(askOpen(s.store.getState().chats[key].items, ask())).toBe(true);
  s.chatInput.mockClear();
  reserve();
  expect(await s.sessions.send(id, "allow")).toBe(false);
  expect(s.chatInput).not.toHaveBeenCalled(); expect(s.b.sends()).toEqual([]);
  expect(ask()).toMatchObject({ kind: "approval", request_id: "push" });
  expect(askOpen(s.store.getState().chats[key].items, ask())).toBe(true);
});

it("a message already preparing a rewind snapshot rechecks admission before reaching its agent", async () => {
  const s = await sessionsHarness();
  const id = s.sessions.draft("claude"); s.sessions.setDraft(id, { cwd: "/w/till" });
  await s.sessions.start(id);
  let finishSnapshot!: () => void;
  const snapshot = new Promise<void>((resolve) => { finishSnapshot = resolve; });
  const take = vi.spyOn(s.host.turnFiles, "take").mockImplementation(async () => { await snapshot; return { n: 1, files: 1, left: 0 }; });
  const sending = s.sessions.send(id, "Read the totals");
  await vi.waitFor(() => expect(take).toHaveBeenCalledOnce());
  reserve(); finishSnapshot(); await sending;
  expect(s.chatInput).not.toHaveBeenCalled();
  expect(s.store.getState().chats[s.sessions.chatKey(id)!].items).toContainEqual(expect.objectContaining({ kind: "user", text: "Read the totals", error: expect.any(String) }));
});

it("a remote restart restores structured chats, agent terminals and folder chats paused, with no automatic launch or send", async () => {
  const s = await sessionsHarness();
  const saved: SavedSession[] = [
    { id: "s11", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", running: true, agentSession: "11111111-2222-4333-8444-555555555555" },
    { id: "s12", agent: "codex", cwd: "/w/till", startedAt: 1, view: "terminal", open: "terminal", running: true, agentSession: "thread-12" },
    { id: "s13", agent: "omh", cwd: "/w/till", startedAt: 1, view: "terminal", open: "terminal", running: true },
    { id: "s14", agent: "omh", cwd: "/w/till", startedAt: 1, view: "chat", running: true, bot: "kami", agentSession: "stored-folder-14", messages: [{ id: "m1", role: "assistant", text: "Please review the change", ts: 1 }] },
  ];
  s.sessions.restore(saved, true);
  await s.store.actions.init(); await s.sessions.loadAgents();
  expect(s.sessions.getState().list.map((row) => ({ id: row.id, status: row.status, paused: row.paused }))).toEqual(saved.map((row) => ({ id: row.id, status: "exited", paused: true })));
  expect(s.chatStart).not.toHaveBeenCalled(); expect(s.terminalStart).not.toHaveBeenCalled(); expect(s.chatInput).not.toHaveBeenCalled();
  expect(s.b.calls.filter((call) => ["folder.resume", "folder.open", "chat.send", "approval.respond", "clarify.respond"].includes(call.op))).toEqual([]);
  expect(s.store.getState().chats["agent:s14"].messages).toContainEqual(expect.objectContaining({ text: "Please review the change" }));
});

it("a bridge send stays busy while its answer and its later turn.start are pending, then stays busy until turn.end", async () => {
  let finishSend!: (answer: { input_id: string }) => void;
  const pending = new Promise<{ input_id: string }>((resolve) => { finishSend = resolve; });
  const s = await sessionsHarness(() => pending);
  await s.store.actions.init();
  const activity = () => machineActivity(s);
  expect(activity()).toEqual({ turns: [], asks: 0 });
  const sending = s.store.actions.send("Read the totals");
  await vi.waitFor(() => expect(s.b.sends()).toHaveLength(1));
  expect(activity().turns).not.toHaveLength(0);
  expect(s.store.getState().chats.kami.turn).toBeNull();
  finishSend({ input_id: "accepted" }); await sending;
  expect(activity().turns).not.toHaveLength(0);
  expect(s.store.getState().chats.kami.turn).toBeNull();
  s.b.event({ event: "turn.start", bot: "kami" });
  expect(activity().turns).toContainEqual(expect.objectContaining({ id: JSON.stringify(["kami", s.store.getState().chats.kami.turn!.id]) }));
  s.b.event({ event: "turn.end", bot: "kami", outcome: "done" });
  expect(activity()).toEqual({ turns: [], asks: 0 });
});

it("a coding-session send stays busy after shell acceptance until its delayed turn starts and ends", async () => {
  const s = await sessionsHarness();
  const id = s.sessions.draft("claude"); s.sessions.setDraft(id, { cwd: "/w/till" });
  await s.sessions.start(id);
  const activity = () => machineActivity(s), key = s.sessions.chatKey(id)!;
  expect(activity()).toEqual({ turns: [], asks: 0 });
  let finishSend!: () => void;
  const pending = new Promise<void>((resolve) => { finishSend = resolve; });
  s.chatInput.mockImplementationOnce(async () => { await pending; });
  const sending = s.sessions.send(id, "Read the totals");
  await vi.waitFor(() => expect(s.chatInput).toHaveBeenCalledOnce());
  expect(s.store.getState().chats[key].turn).toBeNull();
  expect(activity().turns).not.toHaveLength(0);
  finishSend(); expect(await sending).toBe(true);
  expect(activity().turns).not.toHaveLength(0);
  s.sinks.get(1)!({ event: "turn.start" });
  expect(activity().turns).toContainEqual(expect.objectContaining({ id: JSON.stringify([key, s.store.getState().chats[key].turn!.id]) }));
  s.sinks.get(1)!({ event: "turn.end", outcome: "done" });
  expect(activity()).toEqual({ turns: [], asks: 0 });
});

it("two accepted bridge inputs need two authoritative turns before an update may observe idle", async () => {
  const s = await sessionsHarness();
  await s.store.actions.init();
  await s.store.actions.send("Read the totals");
  await s.store.actions.send("Then check the receipts");
  expect(s.b.sends()).toHaveLength(2);
  const activity = () => machineActivity(s);
  expect(activity().turns).not.toHaveLength(0);
  s.b.event({ event: "turn.start", bot: "kami" });
  s.b.event({ event: "turn.end", bot: "kami", outcome: "done" });
  expect(s.store.getState().chats.kami.turn).toBeNull();
  expect(activity().turns).not.toHaveLength(0);
  s.b.event({ event: "turn.start", bot: "kami" });
  s.b.event({ event: "turn.end", bot: "kami", outcome: "done" });
  expect(activity()).toEqual({ turns: [], asks: 0 });
});

it("a queued native message taken before turn.start cannot consume the following message's pending activity", async () => {
  const s = await sessionsHarness();
  const id = s.sessions.draft("claude"); s.sessions.setDraft(id, { cwd: "/w/till" });
  await s.sessions.start(id);
  await s.sessions.send(id, "First task");
  await s.sessions.send(id, "Second task");
  await s.sessions.send(id, "Third task");
  const messages = s.chatInput.mock.calls.map((call) => call[1]).filter((input) => input.kind === "send");
  expect(messages).toHaveLength(3);
  const emit = s.sinks.get(1)!, activity = () => machineActivity(s);
  emit({ event: "turn.start" }); emit({ event: "turn.end", outcome: "done" });
  // Claude Code can acknowledge a queued message before opening its next turn, as the recorded shell test shows.
  emit({ event: "message.taken", id: messages[1].id! });
  emit({ event: "turn.start" }); emit({ event: "turn.end", outcome: "done" });
  expect(activity().turns).not.toHaveLength(0);
  emit({ event: "message.taken", id: messages[2].id! });
  emit({ event: "turn.start" }); emit({ event: "turn.end", outcome: "done" });
  expect(activity()).toEqual({ turns: [], asks: 0 });
});

it.each(["bridge", "session"] as const)("a refused %s input releases its pending activity instead of blocking all later updates", async (kind) => {
  const s = await sessionsHarness(async () => { throw new Error("input refused"); });
  if (kind === "bridge") { await s.store.actions.init(); await s.store.actions.send("Read the totals"); }
  else {
    const id = s.sessions.draft("claude"); s.sessions.setDraft(id, { cwd: "/w/till" });
    await s.sessions.start(id);
    s.chatInput.mockRejectedValueOnce(new Error("input refused"));
    expect(await s.sessions.send(id, "Read the totals")).toBe(false);
  }
  expect(machineActivity(s)).toEqual({ turns: [], asks: 0 });
});
