import { beforeEach, expect, it, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { resetLanes } from "../code/laneStore";
import { resetKitProjects } from "../code/project";
import { resetKitAsks } from "../code/kitAsks";
import { createSessions } from "./sessions";
import type { ChatEvent, SessionHost } from "./host";
import type { AgentId } from "./agents";
import { storeActions, fromStore, sourceOf } from "../remote/fromStore";
import { Server } from "../remote/serve";
import { DecisionChallenges } from "@manut/remote-channel";

const bridge: BridgeLike = { connect: async () => {}, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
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
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  resetLanes(); resetKitProjects(); resetKitAsks();
});
async function setup() {
  const sinks = new Map<string, (e: ChatEvent) => void>();
  const chatStart = vi.fn(async (...[_a, _cwd, on, _resume, _acc, id]: Parameters<SessionHost["chatStart"]>) => { sinks.set(id!, on); return sinks.size; });
  const chatInput = vi.fn(async () => {});
  const saveFile = vi.fn(async (_session: string, name: string, _bytes: Uint8Array) => `/files/${name}`);
  const laneWorktree = vi.fn(async (_cwd: string, names: string[]) => ({ branch: names[0], base: "main", dir: `/lanes/${names[0]}`, worktree: `/lanes/${names[0]}`, left: 0, from: "", local: "", config: 0, stayed: 0 }));
  const host = { kind: "mock", agents: async () => ["claude", "codex"].map((id) => ({ id, label: id, path: "/stand-in", mode: "chat" })), reset: async () => {}, home: async () => "/w", branch: async () => "main", chatStart, chatInput, chatClose: async () => {}, pruneFiles: async () => {}, removeFiles: async () => {}, laneWorktree, machineMemory: async () => 8 * 1024 ** 3, saveFile } as unknown as SessionHost;
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  await sessions.loadAgents();
  const open = (agent: AgentId = "claude", may = () => null as string | null) => sessions.openLane({ agent, cwd: "/w/till", title: "From elsewhere", first: "Check the build", from: "remote" }, may);
  return { sessions, store, open, sinks, chatStart, chatInput, laneWorktree, host, saveFile };
}

it.each(["claude", "codex"] as AgentId[])("starts %s with no mode named, so the shell chooses Ask even if the draft's mode was widened", async (agent) => {
  const s = await setup();
  const selected = s.store.getState().selectedBot;
  const opened = await s.open(agent);
  expect(opened.ok).toBe(true);
  // An old record or a bad UI choice cannot select the initial agent mode for Work.
  s.sessions.getState().list[0].mode = agent === "claude" ? "acceptEdits" : "auto";
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  expect(s.chatStart.mock.calls[0][7]).toBeUndefined();
  expect(s.laneWorktree).toHaveBeenCalledTimes(1);
  expect(s.store.getState().selectedBot).toBe(selected);
});

it("shows the first message of work asked for from elsewhere as a posted row: another computer's words, never typed here, so the prompt history keeps none of them (item 248)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const rows = s.store.getState().chats[`agent:${opened.id}`].items.filter((i) => i.kind === "user");
  expect(rows).toMatchObject([{ text: "Check the build", posted: true }]);
});

it("queues behind the shared cap, cannot start through the draft button, and launches when an earlier turn ends", async () => {
  const s = await setup();
  const a = await s.open(); const b = await s.open(); const c = await s.open("codex");
  if (!a.ok || !b.ok || !c.ok) throw new Error("drafts failed");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(2));
  expect(s.sessions.taskLaneWaiting(c.id)).toBe(true);
  expect(s.sessions.machineLoad()).toEqual({ working: 2, waiting: 1 });
  expect(await s.sessions.start(c.id, "bypass")).toBe(false);
  s.sinks.get(a.id)!({ event: "turn.end", outcome: "done" });
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(3));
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
    await waitUntil(() => expect(s.sessions.getState().list.find((r) => r.id === opened.id)?.status).toBe("failed"));
    expect(s.chatStart).not.toHaveBeenCalled();
  }
});

it("rechecks authority after the branch read and before creating a folder", async () => {
  const s = await setup();
  let allowed = true;
  s.host.branch = async () => { allowed = false; return "main"; };
  const opened = await s.open("claude", () => allowed ? null : "level");
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.sessions.getState().list).toHaveLength(0));
  expect(s.laneWorktree).not.toHaveBeenCalled();
  expect(s.chatStart).not.toHaveBeenCalled();
});

it("routes words while a machine ask waits, exposes that ask to all connections, and settles it once through the ordinary store action", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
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

it("hands a phone's text file to the agent as the composer's attach does, holds it while an ask waits, and is read once the turn starts (item 343b)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id, chat = `agent:${id}`;
  s.chatInput.mockClear();
  const file = { name: "notes.txt", text: "ราคา 120 บาท" };
  expect(await s.sessions.routeFile(id, "Read this", file)).toBeNull();
  // Saved under the session's own folder, whole, and named in the words the agent is sent.
  const [session, name, bytes] = s.saveFile.mock.calls[0]!;
  expect([session, name, new TextDecoder().decode(bytes)]).toEqual([id, "notes.txt", file.text]);
  const input = (s.chatInput.mock.calls[0] as unknown as [number, { kind: string; text: string }])[1];
  expect(input.kind).toBe("send");
  expect(input.text).toContain("Read this");
  expect(input.text).toContain("/files/notes.txt");
  expect(input.text).not.toContain(file.text);
  // A phone sees the file by name, and no Seen until the agent's turn starts with it.
  const mine = () => fromStore(s.store).get(chat)!.items.filter((i) => i.kind === "message" && i.role === "user").at(-1) as { files?: unknown; seenAt?: number };
  expect(mine()).toMatchObject({ files: [{ name: "notes.txt" }] });
  expect(mine().seenAt).toBeUndefined();
  s.sinks.get(id)!({ event: "turn.start" });
  expect(mine().seenAt).toEqual(expect.any(Number));
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  // While an ask waits, the file waits with its words, held as `route` holds a message, and nothing reaches the agent.
  s.sinks.get(id)!({ event: "approval.request", request_id: "push", title: "Push", command: "git push", choices: ["once", "deny"] });
  s.chatInput.mockClear();
  expect(await s.sessions.routeFile(id, "And this", { name: "more.txt", text: "more" })).toBeNull();
  expect(s.chatInput).not.toHaveBeenCalled();
  expect(fromStore(s.store).get(chat)!.items.some((i) => i.kind === "message" && i.text === "And this")).toBe(false);
});

it("asks the phone's grant again after the file is saved, and hands over nothing if it went meanwhile (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id, chat = `agent:${id}`;
  s.sinks.get(id)!({ event: "turn.start" });
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  let granted = true;
  s.saveFile.mockImplementationOnce(async (_session, name) => { granted = false; return `/files/${name}`; });
  const file = { name: "notes.txt", text: "words" };
  expect(await s.sessions.routeFile(id, "Read this", file, () => (granted ? null : "level"))).toBe("level");
  expect(s.chatInput).not.toHaveBeenCalled();
  expect(fromStore(s.store).get(chat)!.items.some((i) => i.kind === "message" && i.text.includes("Read this"))).toBe(false);
  // The grant held to the end: the same file goes, so an unchanged idle lane still takes it.
  expect(await s.sessions.routeFile(id, "Read this", file, () => null)).toBeNull();
  expect(s.chatInput).toHaveBeenCalledTimes(1);
});

it("holds a file instead of steering it in when a turn began while it was being saved (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id;
  s.sinks.get(id)!({ event: "turn.start" });
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  s.saveFile.mockImplementationOnce(async (_session, name) => { s.sinks.get(id)!({ event: "turn.start" }); return `/files/${name}`; });
  expect(await s.sessions.routeFile(id, "Read this", { name: "notes.txt", text: "words" })).toBeNull();
  expect(s.chatInput).not.toHaveBeenCalled();
});

it("keeps a held file's bubble record when Steer takes it in mid-turn (item 343b, CodeRabbit PR 537)", async () => {
  const stored: string[] = [];
  const s = await setup();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: (_k: string, v: string) => void stored.push(v), removeItem: () => {} });
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id;
  s.sinks.get(id)!({ event: "turn.start" });
  expect(await s.sessions.routeFile(id, "Read this", { name: "notes.txt", text: "words" })).toBeNull();
  // held, so nothing is recorded yet
  expect(stored.some((v) => v.includes("/files/notes.txt"))).toBe(false);
  const lid = s.store.getState().chats[`agent:${id}`].queue![0];
  await s.sessions.queuePick(id, lid, "steer");
  expect(s.chatInput.mock.calls.some((c) => (c as unknown as [number, { kind: string }])[1].kind === "steer")).toBe(true);
  expect(stored.some((v) => v.includes("/files/notes.txt"))).toBe(true);
});

it("keeps a text file named like a picture as a named path, never an image block (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id;
  s.sinks.get(id)!({ event: "turn.start" });
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  expect(await s.sessions.routeFile(id, "Read this", { name: "notes.png", text: "words" })).toBeNull();
  const sent = (s.chatInput.mock.calls[0] as unknown as [string, { text: string; images?: string[] }])[1];
  expect(sent.images).toBeUndefined();
  expect(sent.text).toContain("/files/notes.png");
});

it("asks the phone's grant once more after the rewind snapshot, and sends nothing if it went meanwhile (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id;
  s.sinks.get(id)!({ event: "turn.start" });
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  // The first look (after the copy is saved) passes; the second, just before the hand-over, finds the grant gone.
  let looks = 0;
  expect(await s.sessions.routeFile(id, "Read this", { name: "notes.txt", text: "words" }, () => (++looks > 1 ? "level" : null))).toBe("level");
  expect(looks).toBe(2);
  expect(s.chatInput).not.toHaveBeenCalled();
});

it("hands nothing to the agent when the session went to its terminal view while the file was saved (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id;
  s.sinks.get(id)!({ event: "turn.start" });
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  s.saveFile.mockImplementationOnce(async (_session, name) => { s.sessions.getState().list[0].view = "terminal"; return `/files/${name}`; });
  expect(await s.sessions.routeFile(id, "Read this", { name: "notes.txt", text: "words" })).toBe("not_taken");
  expect(s.chatInput).not.toHaveBeenCalled();
});

it("does not let a turn mark a file still being prepared as read, and lets it once handed over (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id, bot = `agent:${id}`;
  const rows = () => s.store.getState().chats[bot].items.filter((i) => i.kind === "user") as { id: string; readAt?: number; preparing?: boolean }[];
  // File A is already with the agent; file B still waits on its rewind snapshot, and is the newest row.
  s.store.dispatch({ type: "local.user", bot, id: "a", text: "A", now: 1_000, posted: true });
  s.store.dispatch({ type: "local.user", bot, id: "b", text: "B", now: 2_000, posted: true, preparing: true });
  s.sinks.get(id)!({ event: "turn.start" });
  expect(rows().find((r) => r.id === "a")?.readAt).toEqual(expect.any(Number));
  expect(rows().find((r) => r.id === "b")?.readAt).toBeUndefined();
  s.store.dispatch({ type: "local.handoff", bot, id: "b" });
  expect(rows().find((r) => r.id === "b")?.preparing).toBeUndefined();
});

it("holds back a file when a turn began during the rewind snapshot, and forgets its book entry (item 343b, CodeRabbit PR 537)", async () => {
  const stored: string[] = [];
  const s = await setup();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: (_k: string, v: string) => void stored.push(v), removeItem: () => {} });
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id;
  s.sinks.get(id)!({ event: "turn.start" });
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  // The first look passes; a turn starts before the second, as the other file's turn would while this one waited on the snapshot.
  let looks = 0;
  const may = () => {
    if (++looks === 2) s.sinks.get(id)!({ event: "turn.start" });
    return null;
  };
  expect(await s.sessions.routeFile(id, "Read this", { name: "notes.txt", text: "words" }, may)).toBe("not_taken");
  expect(s.chatInput).not.toHaveBeenCalled();
  // Refused before the hand-over, so a restart must not bring it back as sent: the last write of the book holds no such entry.
  const last = stored.at(-1) ?? "";
  expect(stored.some((v) => v.includes("/files/notes.txt"))).toBe(true);
  expect(last.includes("/files/notes.txt")).toBe(false);
});

it("holds back a file when a linked Continue with chat began a turn during the rewind snapshot (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const a = await s.open();
  const b = await s.open();
  if (!a.ok || !b.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(2));
  // Chat b continues chat a, and both work in one folder, so only one of them may work at a time.
  const list = s.sessions.getState().list;
  const ra = list.find((r) => r.id === a.id)!, rb = list.find((r) => r.id === b.id)!;
  ra.linkId = "link-a"; rb.continuedFrom = "link-a";
  const dir = ra.lane?.worktree ?? ra.cwd;
  if (rb.lane) rb.lane = { ...rb.lane, worktree: dir }; else rb.cwd = dir;
  s.sinks.get(a.id)!({ event: "turn.start" });
  s.sinks.get(a.id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  // The first look passes; the linked chat's turn starts before the second, as it would while this file waited on the snapshot.
  let looks = 0;
  const may = () => {
    if (++looks === 2) s.sinks.get(b.id)!({ event: "turn.start" });
    return null;
  };
  expect(await s.sessions.routeFile(a.id, "Read this", { name: "notes.txt", text: "words" }, may)).toBe("not_taken");
  expect(s.chatInput).not.toHaveBeenCalled();
});

it("refuses a file when its chat was closed during the rewind snapshot, and writes to no closing process (item 343b, CodeRabbit PR 537)", async () => {
  const s = await setup();
  const opened = await s.open();
  if (!opened.ok) throw new Error("not queued");
  await waitUntil(() => expect(s.chatStart).toHaveBeenCalledTimes(1));
  const id = opened.id, bot = `agent:${id}`;
  s.sinks.get(id)!({ event: "turn.start" });
  s.sinks.get(id)!({ event: "turn.end", reason: "done" } as unknown as ChatEvent);
  s.chatInput.mockClear();
  // The first look passes; the chat is closed before the second, as the person could while the snapshot awaited.
  let looks = 0;
  const may = () => {
    if (++looks === 2) s.sessions.close(id);
    return null;
  };
  expect(await s.sessions.routeFile(id, "Read this", { name: "notes.txt", text: "words" }, may)).toBe("not_taken");
  expect(s.chatInput).not.toHaveBeenCalled();
  // And what the phone is shown holds no such message.
  expect(JSON.stringify(sourceOf(s.store.getState(), bot) ?? {})).not.toContain("notes.txt");
});
