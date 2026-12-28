// Item 251f: words for Kit sent from Home on Connected, whose team has no Kit, through the real sessions store against a fake shell, as
// code/NextStep.test.tsx runs the Code page's own box. What is checked is the whole path from the ask box's words: `sendAsk` with `startNextLane` handed in as the
// starter (as pages/HomePage.tsx hands it), the + menu's Chat with Kit under it (`draftChat`, then the draft's `start`), the lane the shell
// makes and the agent it starts there, the lane opened in front, and that nothing goes to the runtime's API in all of it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetLanes } from "../code/laneStore";
import { resetKitAsks } from "../code/kitAsks";
import type { LaneMade } from "../code/laneBranch";
import { startNextLane } from "../code/NextStep";
import { resetKitProjects } from "../code/project";
import type { AgentInfo } from "../sessions/agents";
import type { ChatEvent, ChatInput, SessionHost } from "../sessions/host";
import { createSessions } from "../sessions/sessions";
import { createStore, type BridgeLike } from "../state/store";
import { recipientOf, recipients, sendAsk, type MacKit, type StartLane } from "./home";

const PROJECT = "/w/northlight-portal";
const AGENTS: AgentInfo[] = [
  { id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" },
  { id: "codex", label: "Codex", mode: "chat", path: "/bin/codex" },
] as AgentInfo[];
const MAC: MacKit = { agent: "claude", agentWord: "Claude Code", folder: PROJECT, account: "" };

/** Where Home sends words once Kit is picked, on Connected: a team with no Kit, whose chats are Manut's alone. */
function kitRoute(mac: MacKit = MAC) {
  const bot = (name: string, display_name: string) => ({ name, display_name, is_default: name === "buddy", model: "", provider: "", description: "", status: "online" as const, running: false });
  const listed = [bot("buddy", "Manut"), bot("nam", "Nam"), bot("pim", "Pim"), bot("ton", "Ton")];
  const list = recipients({ lead: listed[0], listed, characters: [], mac, memberChats: false, ownChats: true });
  const kit = list.find((r) => r.name === "Kit")!;
  return recipientOf(list, kit.key, null)!.route;
}

/** The sessions store over a fake shell, with every request the app's bridge was asked for kept. */
async function home() {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  resetKitProjects();
  resetKitAsks();
  resetLanes();
  const starts: { agent: string; cwd: string; mode?: string }[] = [];
  const made: string[] = [];
  const sent: string[] = [];
  const requests: { op: string; params: unknown }[] = [];
  const folders: Record<string, string> = { [PROJECT]: "main" };
  const bridge: BridgeLike = {
    connect: async () => undefined,
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async (op: string, params: unknown) => {
      requests.push({ op, params });
      return {};
    }),
  };
  const host = {
    kind: "mock",
    reset: async () => {},
    agents: async () => AGENTS,
    home: async () => "/w",
    pickFolder: async () => null,
    branch: async (cwd: string) => folders[cwd] ?? "",
    laneWorktree: async (cwd: string, names: string[]) => {
      made.push(cwd);
      const dir = `/w/.manut/lanes/northlight-portal/${names[0].slice(4)}`;
      folders[dir] = names[0];
      return { branch: names[0], base: folders[cwd], dir, worktree: dir, left: 0, from: "", local: "", config: 0, stayed: 0 } satisfies LaneMade;
    },
    chatStart: async (agent: string, cwd: string, _on: (e: ChatEvent) => void, _r?: string, _a?: string, _s?: string, _g?: boolean, mode?: string) => {
      starts.push({ agent, cwd, ...(mode ? { mode } : {}) });
      return starts.length;
    },
    chatInput: async (_id: number, i: ChatInput) => {
      if (i.kind === "send") sent.push(i.text);
    },
    chatClose: async () => {},
    removeFiles: async () => {},
    pruneFiles: async () => {},
    historyPrune: async () => {},
  } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  // what pages/HomePage.tsx hands `sendAsk`: the Code page's own box
  const startLane: StartLane = (p) => startNextLane(ss, p);
  // the team's own actions, which a lane must never reach
  const team = { sendTo: vi.fn(async () => null), sendAway: vi.fn(async () => null), newThreadWith: vi.fn(async () => null) };
  return { ss, store, starts, made, sent, requests, startLane, team: team as unknown as Parameters<typeof sendAsk>[0], teamCalls: team };
}

describe("Kit picked on Home, connected to a team without Kit, with this Mac's project and agent", () => {
  beforeEach(() => resetLanes());

  it("starts one lane with exactly the box's words, in the project with the agent, and opens it in front", async () => {
    const x = await home();
    const route = kitRoute();
    expect(route).toEqual({ to: "lane", mac: MAC });
    const words = "Build a pre-order page\nwith a deposit";
    const sentTo = await sendAsk(x.team, route, words, false, {}, x.startLane);
    expect(sentTo).toEqual({ to: "lane", lane: expect.any(String) });
    const id = (sentTo as { lane: string }).lane;
    // opened in the person's view: the lane's own session, in front
    expect(x.store.getState().ui).toMatchObject({ view: "session", session: id });
    // one lane, made from the project, the agent started in it in its Ask mode, and its first message is the box's words, once
    await vi.waitFor(() => expect(x.sent).toEqual([words]));
    expect(x.made).toEqual([PROJECT]);
    // (the lane's folder name is the store's own naming of the words, which lanes.test.ts pins; here it is only the project's lane folder)
    expect(x.starts).toEqual([{ agent: "claude", cwd: expect.stringMatching(/^\/w\/\.manut\/lanes\/northlight-portal\/[a-z0-9-]+$/), mode: "default" }]);
    const lanes = x.ss.getState().list.filter((r) => r.lane);
    expect(lanes).toHaveLength(1);
    expect(lanes[0]).toMatchObject({ id, agent: "claude", cwd: PROJECT, mode: "default" });
  });

  it("sends nothing to the API: no team action runs and the bridge is asked for nothing", async () => {
    const x = await home();
    await sendAsk(x.team, kitRoute(), "Fix the stock sync", false, {}, x.startLane);
    await vi.waitFor(() => expect(x.sent).toEqual(["Fix the stock sync"]));
    expect(x.teamCalls.sendTo).not.toHaveBeenCalled();
    expect(x.teamCalls.sendAway).not.toHaveBeenCalled();
    expect(x.teamCalls.newThreadWith).not.toHaveBeenCalled();
    expect(x.requests).toEqual([]);
  });

  it("opens the lane in front on Cmd+Enter too, since a lane has no chat of the team's to stay beside", async () => {
    const x = await home();
    const sentTo = await sendAsk(x.team, kitRoute(), "Fix the stock sync", true, {}, x.startLane);
    expect(sentTo).toEqual({ to: "lane", lane: expect.any(String) });
    expect(x.store.getState().ui).toMatchObject({ view: "session", session: (sentTo as { lane: string }).lane });
    await vi.waitFor(() => expect(x.sent).toEqual(["Fix the stock sync"]));
    expect(x.starts).toHaveLength(1);
  });

  it("starts nothing, and answers null so the words stay in the box, for empty words or an agent that cannot ask first", async () => {
    const x = await home();
    expect(await sendAsk(x.team, { to: "lane", mac: MAC }, "   ", false, {}, x.startLane)).toBeNull();
    expect(await sendAsk(x.team, { to: "lane", mac: { ...MAC, agent: "pi" } }, "Fix the stock sync", false, {}, x.startLane)).toBeNull();
    expect(x.ss.getState().list.filter((r) => r.status !== "draft")).toEqual([]);
    expect(x.starts).toEqual([]);
    expect(x.made).toEqual([]);
  });

  it("starts the agent this Mac chose, not another it has", async () => {
    const x = await home();
    await sendAsk(x.team, kitRoute({ ...MAC, agent: "codex", agentWord: "Codex" }), "Add tests for the cart", false, {}, x.startLane);
    await vi.waitFor(() => expect(x.starts).toHaveLength(1));
    expect(x.starts[0]).toMatchObject({ agent: "codex", mode: "ask" });
  });
});
