import { beforeEach, expect, it, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { resetLanes } from "../code/laneStore";
import { resetKitProjects } from "../code/project";
import { resetKitAsks } from "../code/kitAsks";
import { createSessions } from "./sessions";
import type { ChatEvent, SessionHost } from "./host";
import type { AgentId } from "./agents";
import { storeActions, fromStore } from "../remote/fromStore";
import { Server } from "../remote/serve";
import { DecisionChallenges } from "@manut/remote-channel";

const bridge: BridgeLike = { connect: async () => {}, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  resetLanes(); resetKitProjects(); resetKitAsks();
});
async function setup() {
  const sinks = new Map<string, (e: ChatEvent) => void>();
  const chatStart = vi.fn(async (...[_a, _cwd, on, _resume, _acc, id]: Parameters<SessionHost["chatStart"]>) => { sinks.set(id!, on); return sinks.size; });
  const chatInput = vi.fn(async () => {});
  const laneWorktree = vi.fn(async (_cwd: string, names: string[]) => ({ branch: names[0], base: "main", dir: `/lanes/${names[0]}`, worktree: `/lanes/${names[0]}`, left: 0, from: "", local: "", config: 0, stayed: 0 }));
  const host = { kind: "mock", agents: async () => ["claude", "codex"].map((id) => ({ id, label: id, path: "/stand-in", mode: "chat" })), reset: async () => {}, home: async () => "/w", branch: async () => "main", chatStart, chatInput, chatClose: async () => {}, pruneFiles: async () => {}, removeFiles: async () => {}, laneWorktree, machineMemory: async () => 8 * 1024 ** 3 } as unknown as SessionHost;
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  await sessions.loadAgents();
  const open = (agent: AgentId = "claude", may = () => null as string | null) => sessions.openLane({ agent, cwd: "/w/till", title: "From elsewhere", first: "Check the build", from: "remote" }, may);
  return { sessions, store, open, sinks, chatStart, chatInput, laneWorktree, host };
}

it.each(["claude", "codex"] as AgentId[])("starts %s with no mode named, so the shell chooses Ask even if the draft's mode was widened", async (agent) => {
  const s = await setup();
  const selected = s.store.getState().selectedBot;
  const opened = await s.open(agent);
  expect(opened.ok).toBe(true);
  // An old record or a bad UI choice cannot select the initial agent mode for Work.
  s.sessions.getState().list[0].mode = agent === "claude" ? "acceptEdits" : "auto";
  await vi.waitFor(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  expect(s.chatStart.mock.calls[0][7]).toBeUndefined();
  expect(s.laneWorktree).toHaveBeenCalledTimes(1);
  expect(s.store.getState().selectedBot).toBe(selected);
});

it("shows the first message of work asked for from elsewhere as a posted row: another computer's words, never typed here, so the prompt history keeps none of them (item 248)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await vi.waitFor(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const rows = s.store.getState().chats[`agent:${opened.id}`].items.filter((i) => i.kind === "user");
  expect(rows).toMatchObject([{ text: "Check the build", posted: true }]);
});

it("queues behind the shared cap, cannot start through the draft button, and launches when an earlier turn ends", async () => {
  const s = await setup();
  const a = await s.open(); const b = await s.open(); const c = await s.open("codex");
  if (!a.ok || !b.ok || !c.ok) throw new Error("drafts failed");
  await vi.waitFor(() => expect(s.chatStart).toHaveBeenCalledTimes(2));
  expect(s.sessions.taskLaneWaiting(c.id)).toBe(true);
  expect(s.sessions.machineLoad()).toEqual({ working: 2, waiting: 1 });
  expect(await s.sessions.start(c.id, "bypass")).toBe(false);
  s.sinks.get(a.id)!({ event: "turn.end", outcome: "done" });
  await vi.waitFor(() => expect(s.chatStart).toHaveBeenCalledTimes(3));
  expect(s.chatStart.mock.calls[2][7]).toBeUndefined();
});

it("checks authority after waiting and after folder creation, before launching the agent", async () => {
  for (const duringFolder of [false, true]) {
    const s = await setup();
    let allowed = true;
    if (duringFolder) s.laneWorktree.mockImplementation(async () => { allowed = false; return { branch: "kit/test", base: "main", dir: "/lanes/test", worktree: "/lanes/test", left: 0, from: "", local: "", config: 0, stayed: 0 }; });
    const opened = await s.open("claude", () => allowed ? null : "level");
    if (!duringFolder) allowed = false;
    if (!opened.ok) throw new Error("not queued");
    await vi.waitFor(() => expect(s.sessions.getState().list.find((r) => r.id === opened.id)?.status).toBe("failed"));
    expect(s.chatStart).not.toHaveBeenCalled();
  }
});

it("rechecks authority after the branch read and before creating a folder", async () => {
  const s = await setup();
  let allowed = true;
  s.host.branch = async () => { allowed = false; return "main"; };
  const opened = await s.open("claude", () => allowed ? null : "level");
  if (!opened.ok) throw new Error("not queued");
  await vi.waitFor(() => expect(s.sessions.getState().list).toHaveLength(0));
  expect(s.laneWorktree).not.toHaveBeenCalled();
  expect(s.chatStart).not.toHaveBeenCalled();
});

it("routes words while a machine ask waits, exposes that ask to all connections, and settles it once through the ordinary store action", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await vi.waitFor(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id, chat = `agent:${id}`;
  s.sinks.get(id)!({ event: "approval.request", request_id: "push", title: "Push", command: "git push", choices: ["once", "deny"] });
  const asks = fromStore(s.store).get(chat)!.items.filter((i) => i.kind === "approval");
  expect(asks).toMatchObject([{ id: "push", open: true }]);
  s.chatInput.mockClear();
  expect(await s.sessions.route(id, "allow")).toBe(true);
  expect(s.chatInput).not.toHaveBeenCalled();
  expect(fromStore(s.store).get(chat)!.items.filter((i) => i.kind === "approval")).toMatchObject([{ open: true }]);
  expect(await storeActions(s.store).allowOnce(chat, "push", "connection-a")).toBeNull();
  const server = new Server({ chats: fromStore(s.store), actions: storeActions(s.store), phones: { has: () => true, grant: () => ({ level: "watch", terminal: false, manage: false }), passkey: () => undefined, seen: async () => {} }, challenges: new DecisionChallenges(), rp: { id: "example.test", origin: "https://example.test" }, now: () => 0, push: () => {} });
  expect(await server.handle("connection-b", new TextEncoder().encode(JSON.stringify({ t: "reply", id: 1, chat, ask: "push", revision: 1, no: true })))).toMatchObject([{ t: "refused", reason: "ask_closed" }]);
  expect(s.chatInput.mock.calls.filter((call) => (call as unknown as [number, { kind: string }])[1].kind === "approve")).toHaveLength(1);
});
