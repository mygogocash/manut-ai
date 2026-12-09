// Item 355: Bypass (Claude Code) and Full access (Codex) in a lane's approval menu. Neither is set before its card was confirmed
// for that lane in that workspace; Claude Code's Bypass starts the lane again on its own conversation with the mode named at the
// start; a refused start puts the lane back in the mode it was in; and neither is carried into a restart or a saved list.
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { resetLanes } from "../code/laneStore";
import { createSessions } from "./sessions";
import type { AgentId } from "./agents";
import type { ChatEvent, SessionHost } from "./host";
import { skipConfirmations, SKIP_CONFIRMED_MAX } from "./skipAsk";

const UUID = "01a1cad5-b3bb-7f52-9de5-0bfc4cd293f4";
const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
beforeEach(() => {
  resetLanes();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

async function setup(agent: AgentId, refuseBypass = false) {
  const sinks = new Map<string, (e: ChatEvent) => void>();
  let next = 0;
  const chatStart = vi.fn(async (...[, , on, , , session, , mode]: Parameters<SessionHost["chatStart"]>) => {
    if (refuseBypass && mode === "bypassPermissions") throw new Error("shell said no");
    sinks.set(session!, on);
    return ++next;
  });
  const chatInput = vi.fn(async () => {});
  const chatClose = vi.fn(async () => {});
  const host = {
    kind: "mock", reset: async () => {}, pruneFiles: async () => {}, agents: async () => [{ id: agent, label: agent, mode: "chat", path: "/stand-in" }],
    home: async () => "/w", branch: async () => "main", chatStart, chatInput, chatClose, removeFiles: async () => {},
    laneWorktree: async () => ({ branch: "kit/first", base: "main", dir: "/lanes/first", worktree: "/lanes/first", left: 0, from: "", local: "", config: 0, stayed: 0 }),
  } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  const lane = async () => {
    const id = ss.draftChat(agent, "/w/project");
    await ss.start(id, "First message");
    sinks.get(id)!({ event: "session.info", agent_session: UUID });
    return id;
  };
  const row = (id: string) => ss.getState().list.find((r) => r.id === id)!;
  const shop = (current: string | null) => store.dispatch({ type: "shops", list: [], current, left: [] } as never);
  return { ss, store, lane, row, chatStart, chatInput, chatClose, sinks, shop };
}

describe("the card's memory, keyed by the workspace and the lane", () => {
  test("two lanes and two workspaces each ask on their own; a removed lane asks again", () => {
    const m = skipConfirmations();
    m.add("ws-a", "s1");
    expect(m.has("ws-a", "s1")).toBe(true);
    expect(m.has("ws-a", "s2")).toBe(false);
    expect(m.has("ws-b", "s1")).toBe(false);
    expect(m.has(null, "s1")).toBe(false);
    // a workspace and lane that would join to the same text stay apart
    m.add("a\u0000", "b");
    expect(m.has("a", "\u0000b")).toBe(false);
    m.forget("s1");
    expect(m.has("ws-a", "s1")).toBe(false);
    m.add("ws-a", "s3");
    m.clear();
    expect(m.has("ws-a", "s3")).toBe(false);
  });
  test("at its limit plus one the oldest is forgotten, which only shows its card again", () => {
    const m = skipConfirmations(3);
    for (const l of ["s1", "s2", "s3", "s4"]) m.add("ws", l);
    expect(["s1", "s2", "s3", "s4"].map((l) => m.has("ws", l))).toEqual([false, true, true, true]);
    expect(SKIP_CONFIRMED_MAX).toBe(500);
  });
});

describe("Claude Code's Bypass", () => {
  test("is refused until confirmed, then starts the lane again on its conversation in Bypass, and the next pick needs no card", async () => {
    const t = await setup("claude");
    const id = await t.lane();
    t.chatStart.mockClear();
    t.chatInput.mockClear();
    // no card confirmed: nothing is sent, closed or started, and the lane stays in Ask
    await t.ss.setMode(id, "bypassPermissions");
    expect(t.chatInput).not.toHaveBeenCalled();
    expect(t.chatClose).not.toHaveBeenCalled();
    expect(t.chatStart).not.toHaveBeenCalled();
    expect(t.row(id).mode).toBe("default");
    expect(t.ss.skipConfirmed(id)).toBe(false);
    await t.ss.confirmSkip(id, "bypassPermissions");
    expect(t.ss.skipConfirmed(id)).toBe(true);
    expect(t.chatClose).toHaveBeenCalledTimes(1);
    expect(t.chatStart).toHaveBeenCalledTimes(1);
    const [agent, , , resume, , session, , mode] = t.chatStart.mock.calls[0];
    expect([agent, resume, session, mode]).toEqual(["claude", UUID, id, "bypassPermissions"]);
    // no mode input: Bypass is never switched on a running process
    expect(t.chatInput.mock.calls.filter((c) => (c as unknown[])[1] && ((c as unknown[])[1] as { kind: string }).kind === "mode")).toEqual([]);
    expect(t.row(id).mode).toBe("bypassPermissions");
    expect(t.row(id).status).toBe("running");
    // leaving it is Claude Code's own switch on the new process; coming back to it needs no second card on this lane
    await t.ss.setMode(id, "default");
    expect(t.chatInput).toHaveBeenLastCalledWith(2, { kind: "mode", mode: "default" });
    t.chatStart.mockClear();
    await t.ss.setMode(id, "bypassPermissions");
    expect(t.chatStart).toHaveBeenCalledTimes(1);
    // another lane asks again, and so does the same lane in another workspace
    const other = await t.lane();
    expect(t.ss.skipConfirmed(other)).toBe(false);
    t.shop("ws-b");
    expect(t.ss.skipConfirmed(id)).toBe(false);
  });

  test("a refused Bypass start puts the lane back on its conversation in the mode it was in, with the reason", async () => {
    const t = await setup("claude", true);
    const id = await t.lane();
    await t.ss.setMode(id, "acceptEdits");
    t.chatStart.mockClear();
    await t.ss.confirmSkip(id, "bypassPermissions");
    expect(t.chatStart.mock.calls.map((c) => [c[3], c[7]])).toEqual([[UUID, "bypassPermissions"], [UUID, "acceptEdits"]]);
    expect(t.row(id).mode).toBe("acceptEdits");
    expect(t.row(id).status).toBe("running");
    expect(t.ss.getState().notes[id]).toBe("Bypass was not turned on. You can try again. Reason: shell said no");
  });

  test("is not turned on while a turn runs, nor before the lane has a conversation", async () => {
    const t = await setup("claude");
    const id = t.ss.draftChat("claude", "/w/project");
    await t.ss.start(id, "First message");
    t.chatStart.mockClear();
    await t.ss.confirmSkip(id, "bypassPermissions");
    expect(t.chatClose).not.toHaveBeenCalled();
    expect(t.chatStart).not.toHaveBeenCalled();
    expect(t.ss.getState().notes[id]).toMatch(/^Send a first message/);
    t.sinks.get(id)!({ event: "session.info", agent_session: UUID });
    t.sinks.get(id)!({ event: "turn.start" });
    await t.ss.setMode(id, "bypassPermissions");
    expect(t.chatClose).not.toHaveBeenCalled();
    expect(t.ss.getState().notes[id]).toMatch(/^Bypass starts the lane again/);
    expect(t.row(id).mode).toBe("default");
  });

  test("a restart and the saved list carry Ask, never Bypass", async () => {
    const t = await setup("claude");
    const id = await t.lane();
    await t.ss.confirmSkip(id, "bypassPermissions");
    expect(t.row(id).mode).toBe("bypassPermissions");
    // the process ends; a Restart starts it on its conversation with no mode named, so the shell takes the careful one
    t.sinks.get(id)!({ event: "exit", code: 0, error: "" });
    t.chatStart.mockClear();
    await t.ss.restart(id);
    expect(t.chatStart).toHaveBeenCalledTimes(1);
    expect(t.chatStart.mock.calls[0][7]).toBeUndefined();
  });

  test("the app coming back restores a lane saved in Bypass or Full access in Ask, and every other mode as it was", async () => {
    const t = await setup("claude");
    const base = { cwd: "/w/project", startedAt: 1, running: false, view: "chat" as const, agentSession: UUID };
    t.ss.restore([
      { ...base, id: "s1", agent: "claude", mode: "bypassPermissions" },
      { ...base, id: "s2", agent: "codex", mode: "full-access" },
      { ...base, id: "s3", agent: "claude", mode: "auto" },
      { ...base, id: "s4", agent: "codex", mode: "auto" },
    ]);
    expect(["s1", "s2", "s3", "s4"].map((id) => t.row(id)?.mode)).toEqual([undefined, undefined, "auto", "auto"]);
  });
});

describe("Codex's Full access", () => {
  test("is refused until confirmed, then goes with the next turn on the running process", async () => {
    const t = await setup("codex");
    const id = await t.lane();
    t.chatStart.mockClear();
    t.chatInput.mockClear();
    await t.ss.setMode(id, "full-access");
    expect(t.chatInput).not.toHaveBeenCalled();
    expect(t.row(id).mode).toBe("ask");
    await t.ss.confirmSkip(id, "full-access");
    expect(t.chatInput).toHaveBeenLastCalledWith(1, { kind: "mode", mode: "full-access" });
    expect(t.chatStart).not.toHaveBeenCalled();
    expect(t.row(id).mode).toBe("full-access");
    expect(t.ss.modesFor(id)).toEqual(["read-only", "ask", "auto", "full-access"]);
  });
});
