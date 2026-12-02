import { beforeEach, expect, test, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { resetLanes } from "../code/laneStore";
import { createSessions } from "./sessions";
import type { AgentId, SessionRec } from "./agents";
import type { ChatEvent, SessionHost } from "./host";
import { parseResume } from "../app/resume";
import { getDraft, setDraft } from "../app/drafts";
import { answerScriptCard, MockScriptHost, resetScriptCards, scriptCards, setScriptHost, type ScriptMockGlobals } from "../code/laneScripts";

const UUID = "01a1cad5-b3bb-7f52-9de5-0bfc4cd293f4";
const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
beforeEach(() => {
  resetLanes();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});
async function setup(agent: AgentId = "claude") {
  const sinks = new Map<string, (e: ChatEvent) => void>();
  const made = { branch: "kit/another-way", base: "kit/first", dir: "/lanes/another-way", worktree: "/lanes/another-way", left: 0, from: "", local: "", config: 0, stayed: 0 };
  const chatStart = vi.fn(async (...[_a, _cwd, on, _r, _account, session]: Parameters<SessionHost["chatStart"]>) => { sinks.set(session!, on); return sinks.size; });
  const chatInput = vi.fn(async () => {});
  const laneForkWorktree = vi.fn(async () => made);
  const host = { kind: "mock", reset: async () => {}, pruneFiles: async () => {}, agents: async () => [{ id: agent, label: agent, mode: "chat", path: "/stand-in" }], home: async () => "/w", branch: async () => "main", chatStart, chatInput, chatClose: async () => {}, removeFiles: async () => {}, laneForkWorktree,
    laneWorktree: async () => ({ ...made, branch: "kit/first", base: "main", dir: "/lanes/first", worktree: "/lanes/first" }),
    pastMessages: vi.fn(async () => [{ role: "user", text: "First approach", ts: 1 }]),
  } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  const id = ss.draftChat(agent, "/w/project");
  await ss.start(id, "First approach");
  sinks.get(id)!({ event: "session.info", agent_session: UUID });
  // a mode that is not Ask, valid for the agent, so the copy's Ask is something the fork did, not what the source already had
  await ss.setMode(id, agent === "codex" ? "auto" : "acceptEdits");
  expect(ss.getState().list.find(r => r.id === id)!.mode).toBe(agent === "codex" ? "auto" : "acceptEdits");
  chatInput.mockClear();
  chatStart.mockClear();
  const row = (id: string) => ss.getState().list.find(r => r.id === id)!;
  return { ss, store, id, row, chatStart, chatInput, laneForkWorktree, host, sinks };
}
for (const agent of ["claude", "codex"] as AgentId[]) {
  test(`${agent}: forks a snapshot and conversation in Ask, without sending or changing the first record`, async () => {
    const t = await setup(agent);
    setDraft(`agent:${t.id}`, "Unsent original message");
    const before = structuredClone(t.row(t.id));
    const id = await t.ss.forkLane(t.id);
    expect(id).toBeTruthy();
    const fork = t.row(id!);
    expect(fork.lane).toMatchObject({ name: "kit/another-way", worktree: "/lanes/another-way" });
    expect(fork.mode).toBe(agent === "claude" ? "default" : "ask");
    expect(fork.agentSession).toBeUndefined();
    expect(t.chatStart.mock.calls[0]).toEqual([agent, "/lanes/another-way", expect.any(Function), UUID, undefined, id, false, agent === "claude" ? "default" : "ask", true]);
    expect(t.laneForkWorktree).toHaveBeenCalledWith("/lanes/first", expect.arrayContaining([expect.stringMatching(/^kit\//)]));
    expect(t.row(t.id)).toEqual(before);
    expect(t.chatInput).not.toHaveBeenCalled();
    expect(getDraft(`agent:${id}`)).toBe("");
    expect(getDraft(`agent:${t.id}`)).toBe("Unsent original message");
    expect(t.store.getState().chats[t.ss.chatKey(id!)!].messages.map(m => m.text)).toEqual(["First approach"]);
    t.sinks.get(id!)!({ event: "session.info", agent_session: "01a1cad5-b3bb-7f52-9de5-0bfc4cd293f5" });
    expect(t.row(id!).forkFrom).toBeUndefined();
    expect(t.row(id!).agentSession).not.toBe(UUID);
    expect(t.row(t.id)).toEqual(before);
  });
}

test("no action and no snapshot without a conversation id, a chat lane, or a forkable agent", async () => {
  const t = await setup();
  // each way a lane can fail to qualify, one at a time on a lane that otherwise does: no id, a blank id, an agent with no fork, the
  // Terminal view, no lane of its own, a draft that never started, and a copy that has not yet heard its own id from the agent
  for (const patch of [{ agentSession: undefined }, { agentSession: " " }, { agent: "omp" }, { view: "terminal" }, { lane: undefined }, { status: "draft" }, { forkFrom: UUID }] as Partial<SessionRec>[]) {
    const r = t.row(t.id);
    const was = { ...r };
    Object.assign(r, patch);
    expect(t.ss.canForkLane(t.id)).toBe(false);
    expect(await t.ss.forkLane(t.id)).toBeNull();
    Object.assign(r, was);
  }
  expect(t.laneForkWorktree).not.toHaveBeenCalled();
});

test("snapshot refusal leaves the original alone and starts no agent", async () => {
  const t = await setup();
  const was = structuredClone(t.row(t.id));
  t.laneForkWorktree.mockRejectedValueOnce(new Error("busy"));
  await expect(t.ss.forkLane(t.id)).rejects.toThrow("busy");
  expect(t.row(t.id)).toEqual(was);
  expect(t.ss.getState().list).toHaveLength(1);
  expect(t.chatStart).not.toHaveBeenCalled();
});

test("pending forks remain copies across a restart, until the agent reports its own id", async () => {
  const t = await setup();
  const restored = createSessions(t.host, () => t.store);
  await restored.loadAgents();
  const saved = parseResume(JSON.stringify({ v: 1, at: Date.now(), bot: null, drafts: {}, sessions: [{ id: "s70", agent: "claude", cwd: "/w/project", startedAt: 1, view: "chat", running: true, forkFrom: UUID,
    lane: { name: "kit/another-way", base: "kit/first", dir: "/lanes/another-way", worktree: "/lanes/another-way" }, mode: "acceptEdits" }] }));
  expect(saved?.sessions[0].forkFrom).toBe(UUID);
  restored.restore(saved!.sessions);
  expect(restored.getState().list[0].paused).toBe(true);
  expect(t.chatStart).not.toHaveBeenCalled();
  await restored.resume("s70");
  await vi.waitFor(() => expect(t.chatStart).toHaveBeenCalled());
  expect(t.chatStart.mock.calls[0].slice(3)).toEqual([UUID, undefined, "s70", false, "default", true]);
  expect(t.chatInput).not.toHaveBeenCalled();
  expect(restored.getState().list[0].agentSession).toBeUndefined();
  await restored.setView("s70", "terminal");
  expect(restored.getState().list[0].view).toBe("chat");
});

test("a copy uses the source account even when new sessions use another one", async () => {
  const t = await setup();
  t.row(t.id).account = "work";
  const id = await t.ss.forkLane(t.id);
  expect(t.row(id!).account).toBe("work");
  expect(t.chatStart.mock.calls[0][4]).toBe("work");
});

test("a refused Codex copy offers Restart and retries the fork without sending", async () => {
  const t = await setup("codex");
  const id = (await t.ss.forkLane(t.id))!;
  t.sinks.get(id)!({ event: "session.error", kind: "fork_failed", message: "unknown method" });
  expect(t.row(id).status).toBe("failed");
  expect(t.row(id).error).toContain("unknown method");
  expect(t.row(id).forkFrom).toBe(UUID);
  t.chatStart.mockClear();
  await t.ss.restart(id);
  expect(t.chatStart.mock.calls[0].slice(3)).toEqual([UUID, undefined, id, false, "ask", true]);
  expect(t.chatInput).not.toHaveBeenCalled();
});

// Item 145: the project's setup commands are asked for every new lane before its agent starts, and a copy is one. The stand-in
// shell's script host reads the list for the copy's own folder.
const withSetup = () => {
  setScriptHost(new MockScriptHost({ __manutMockLaneScripts: { "/lanes/another-way": { source: ".manut/lane.json", setup: { commands: ["pnpm install"], hash: "setup-one", allowed: false, refused: null } } } } as ScriptMockGlobals));
};
test("the copy's agent waits for the project's setup card, and starts after Not now", async () => {
  const t = await setup();
  withSetup();
  try {
    const forked = t.ss.forkLane(t.id);
    await vi.waitFor(() => expect(scriptCards()).toHaveLength(1));
    expect(scriptCards()[0]).toMatchObject({ worktree: "/lanes/another-way", kind: "setup", phase: "waiting" });
    expect(t.chatStart).not.toHaveBeenCalled();
    answerScriptCard(scriptCards()[0].id, false);
    const id = (await forked)!;
    expect(t.chatStart).toHaveBeenCalledTimes(1);
    expect(t.chatStart.mock.calls[0].slice(0, 4)).toEqual(["claude", "/lanes/another-way", expect.any(Function), UUID]);
    expect(t.row(id).forkFrom).toBe(UUID);
    expect(scriptCards()).toHaveLength(0);
  } finally {
    resetScriptCards();
    setScriptHost(null);
  }
});

test("closing the copy while its setup card waits starts no agent", async () => {
  const t = await setup();
  withSetup();
  try {
    const forked = t.ss.forkLane(t.id);
    await vi.waitFor(() => expect(scriptCards()).toHaveLength(1));
    const copy = t.ss.getState().list[0].id;
    expect(copy).not.toBe(t.id);
    t.ss.close(copy);
    expect(await forked).toBe(copy);
    expect(t.chatStart).not.toHaveBeenCalled();
    expect(t.ss.getState().list.map(r => r.id)).toEqual([t.id]);
  } finally {
    resetScriptCards();
    setScriptHost(null);
  }
});
