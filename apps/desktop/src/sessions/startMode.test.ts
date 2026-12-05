// Item 89 (security review, 26 Nov 2026): a chat's permission mode is named when its agent starts, never set after it is
// already running. A new chat names none, and the shell starts the agent in its careful mode (Claude Code's Ask, Codex's
// Ask); a chat whose person picked a mode starts in it again after a Restart, with no second mode message after the start.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSessions } from "./sessions";
import { createStore, type BridgeLike } from "../state/store";
import type { ChatEvent, ChatInput, SessionHost } from "./host";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };

function setup(agent: "claude" | "codex" | "omp") {
  const modes: (string | undefined)[] = [];
  const inputs: ChatInput[] = [];
  const sinks = new Map<number, (e: ChatEvent) => void>();
  let next = 0;
  const host = {
    kind: "mock",
    reset: async () => {},
    agents: async () => [{ id: agent, label: agent, mode: "chat", path: `/bin/${agent}` }],
    home: async () => "/w",
    pickFolder: async () => null,
    start: async () => 99,
    write: async () => {},
    resize: async () => {},
    close: async () => {},
    chatStart: async (_a: string, _c: string, on: (e: ChatEvent) => void, _r?: string, _acc?: string, _s?: string, _suggest?: boolean, mode?: string) => {
      modes.push(mode);
      const id = ++next;
      sinks.set(id, on);
      return id;
    },
    chatInput: async (_id: number, i: ChatInput) => {
      inputs.push(i);
    },
    chatClose: async () => {},
  } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  return { ss, store, modes, inputs, sinks };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test("a new chat names no mode, so the shell starts its agent in the careful one", async () => {
  // oh-my-pi names no mode from the page either: its asking mode is one of the shell's fixed arguments for it (item 139)
  for (const agent of ["claude", "codex", "omp"] as const) {
    const t = setup(agent);
    await t.ss.loadAgents();
    const id = t.ss.draft(agent);
    t.ss.setDraft(id, { cwd: "/w/proj" });
    await t.ss.start(id, "hi");
    expect(t.modes, agent).toEqual([undefined]);
    expect(t.inputs.map((i) => i.kind), agent).toEqual(["send"]);
  }
});

test("a mode the person picked is named again when the chat restarts, and not set again after the start", async () => {
  const t = setup("claude");
  await t.ss.loadAgents();
  const id = t.ss.draft("claude");
  t.ss.setDraft(id, { cwd: "/w/proj" });
  await t.ss.start(id, "hi");
  await t.ss.setMode(id, "plan");
  expect(t.inputs.map((i) => i.kind)).toEqual(["send", "mode"]);
  // the agent ends; Restart starts it again in the mode the person picked
  t.sinks.get(1)!({ event: "exit", code: 0 });
  await new Promise((r) => setTimeout(r, 0));
  await t.ss.restart(id);
  expect(t.modes).toEqual([undefined, "plan"]);
  expect(t.inputs.map((i) => i.kind)).toEqual(["send", "mode"]);
});

test("a lane's MCP server the shell did not start because its entry differs is named in the chat, once", async () => {
  const t = setup("claude");
  await t.ss.loadAgents();
  const id = t.ss.draft("claude");
  t.ss.setDraft(id, { cwd: "/w/proj" });
  await t.ss.start(id, "hi");
  const key = t.ss.chatKey(id)!;
  const notes = () => (t.store.getState().chats[key]?.items ?? []).flatMap((i) => (i.kind === "system" ? [i.text] : []));
  const before = notes().length;
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_differs", names: ["github", "docs"] });
  expect(notes().slice(before)).toEqual(["Not started in this lane: github, docs. The lane's .mcp.json entry differs from the one you approved in your project folder."]);
  // a note with nothing it can name says nothing
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_differs", names: [7, null] });
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_differs" });
  expect(notes().length).toBe(before + 1);
  // item 114: one the shell did not start because it would, or (item 234b) could, run the lane's own files is named with
  // that reason
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_lane_files", names: ["local-tools"] });
  expect(notes().slice(before + 1)).toEqual([
    "Not started in this lane: local-tools. It may run files from the lane's own folder, which the lane's agent can change. It starts in a chat in your project folder.",
  ]);
});

test("Manut AI's own servers a chat had no room for are named in it, and a kind it does not know says nothing", async () => {
  const t = setup("claude");
  await t.ss.loadAgents();
  const id = t.ss.draft("claude");
  t.ss.setDraft(id, { cwd: "/w/proj" });
  await t.ss.start(id, "hi");
  const key = t.ss.chatKey(id)!;
  const notes = () => (t.store.getState().chats[key]?.items ?? []).flatMap((i) => (i.kind === "system" ? [i.text] : []));
  const before = notes().length;
  // as agent_chat/live.rs sends it (`left_note`)
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_app_left", names: ["full-b", "full-c"] });
  expect(notes().slice(before)).toEqual(["Not handed to this chat: full-b, full-c. Its agent had no room left for them when it started. Turn off servers you do not need in Settings › MCP and Skills."]);
  // nothing to name, or a kind no line is kept for (one every object has among them), says nothing
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_app_left", names: [] });
  t.sinks.get(1)!({ event: "session.note", kind: "constructor", names: ["x"] });
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_other", names: ["x"] });
  expect(notes().length).toBe(before + 1);
});

// CodeRabbit's second review of #321 (thread 481): a session whose servers file could not be written starts without the app's servers, and
// the chat says which, as agent_chat/live.rs sends it (`unwritten_note`).
test("Manut AI's own servers a chat's file could not hand it are named in it", async () => {
  const t = setup("claude");
  await t.ss.loadAgents();
  const id = t.ss.draft("claude");
  t.ss.setDraft(id, { cwd: "/w/proj" });
  await t.ss.start(id, "hi");
  const key = t.ss.chatKey(id)!;
  const notes = () => (t.store.getState().chats[key]?.items ?? []).flatMap((i) => (i.kind === "system" ? [i.text] : []));
  const before = notes().length;
  t.sinks.get(1)!({ event: "session.note", kind: "mcp_app_unwritten", names: ["shop-db", "shop-api"] });
  expect(notes().slice(before)).toEqual([
    "Not handed to this chat: shop-db, shop-api. The app could not get them ready for it, which it never does for a chat in your home folder. Open the chat in a project folder to use them.",
  ]);
});

test("an agent set back to the mode in which it asks says so once in the chat, and so does one that would not go back (item 101a)", async () => {
  const t = setup("claude");
  await t.ss.loadAgents();
  const id = t.ss.draft("claude");
  t.ss.setDraft(id, { cwd: "/w/proj" });
  await t.ss.start(id, "hi");
  const key = t.ss.chatKey(id)!;
  const notes = () => (t.store.getState().chats[key]?.items ?? []).flatMap((i) => (i.kind === "system" ? [i.text] : []));
  const before = notes().length;
  // as acp_chat.rs sends it (`mode_settled`)
  t.sinks.get(1)!({ event: "session.note", kind: "asks_mode", agent: "Antigravity", mode: "auto", to: "default", ok: true });
  t.sinks.get(1)!({ event: "session.note", kind: "asks_mode", agent: "Antigravity", mode: "accept-edits", to: "default", ok: false });
  // a note that names no mode says nothing
  t.sinks.get(1)!({ event: "session.note", kind: "asks_mode", agent: "Antigravity", ok: true });
  expect(notes().slice(before)).toEqual([
    "Antigravity was in its auto mode, which does not ask before it acts, so Manut AI switched it to default.",
    "Antigravity stayed in its accept-edits mode, which does not ask before it acts, so Manut AI sends it nothing more. Close this chat and start a new one.",
  ]);
});
