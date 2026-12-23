// The one handle that moves a session terminal to the second window and back (windows/owner.ts `ownerTerminalMover`, item 163j): it is
// wired to the sessions store's owner of the terminal and to the shell's one command that makes the window, and to nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionsStore } from "../sessions/sessions";
import type { Target } from "./protocol";
import { ownerRig } from "./termkit";

const { calls, answer } = vi.hoisted((): { calls: [string, unknown][]; answer: { open: "reject" | "accept"; held: unknown } } => ({ calls: [], answer: { open: "reject", held: null } }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: { target?: unknown }) => {
    calls.push([command, args]);
    // the shell could not make the window; no other command is expected before one exists
    if (command === "windows_open_secondary") {
      if (answer.open === "reject") throw "not_available";
      answer.held = args?.target;
      return { label: "secondary", role: "secondary", target: args?.target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
    }
    // what main reads of the window it made, and the window it gives back
    if (command === "windows_display") return answer.held ? { target: answer.held, lifecycle: "ready", displayGeneration: 1, viewed: true, focused: false } : null;
    if (command === "windows_close_secondary") answer.held = null;
    return null;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {}, emitTo: async () => {} }));

const rigs: ReturnType<typeof ownerRig>[] = [];
beforeEach(() => {
  calls.length = 0;
  answer.open = "reject";
  answer.held = null;
  vi.resetModules();
});
afterEach(() => {
  for (const r of rigs.splice(0)) r.dispose();
});

async function mover(sessions: Record<string, ReturnType<typeof ownerRig>>) {
  const { ownerTerminalMover } = await import("./owner");
  return ownerTerminalMover({ terminalOwner: (id: string) => sessions[id]?.owner ?? null } as unknown as SessionsStore);
}
const rig = () => {
  const r = ownerRig();
  rigs.push(r);
  return r;
};

describe("moving a session terminal from the main window", () => {
  it("asks the shell for one window, for exactly that terminal and nothing else, and leaves the terminal as it was when the shell cannot make it", async () => {
    const a = rig();
    await a.port.output("hello");
    const m = await mover({ s1: a });
    const result = await m.show({ kind: "session-terminal", sessionId: "s1" });
    expect(result).toMatchObject({ ok: false, reason: "window" });
    expect(calls).toEqual([["windows_open_secondary", { target: { kind: "session-terminal", sessionId: "s1" } }]]);
    expect(m.placement()).toBe("main");
    // the keys are the main window's, the program was neither started nor closed
    expect(a.owner.active).toBe("main");
    a.canonical.input("m", true);
    expect(a.pty.typed).toEqual(["m"]);
    expect(a.pty.closes).toEqual([]);
  });

  it("asks the shell for no window for a terminal that cannot move, and says why", async () => {
    const a = rig();
    await a.port.output("\x1b[?1000h");
    const m = await mover({ s1: a });
    const result = await m.show({ kind: "session-terminal", sessionId: "s1" });
    expect(result).toMatchObject({ ok: false, reason: "mouse tracking" });
    expect(result.ok ? "" : result.words).toContain("stays here and keeps running");
    expect(calls).toEqual([]);
  });

  it("refuses a session that has no terminal, with no window and no call", async () => {
    const m = await mover({});
    expect(await m.show({ kind: "session-terminal", sessionId: "nobody" })).toMatchObject({ ok: false, reason: "closed" });
    expect(calls).toEqual([]);
  });

  it("is one handle for the page's life: asking again gives the same mover", async () => {
    const { ownerTerminalMover } = await import("./owner");
    const sessions = { terminalOwner: () => null } as unknown as SessionsStore;
    expect(ownerTerminalMover(sessions)).toBe(ownerTerminalMover(sessions));
  });
});

describe("giving the second window back from the main window", () => {
  it("closes it only while the shell holds it for that very terminal, never a lane's window or another terminal's", async () => {
    const { giveBackWindowOf } = await import("./owner");
    const closes: string[] = [];
    const view = (target: Target) => ({ target, lifecycle: "ready" as const, displayGeneration: 1, viewed: true, focused: false });
    const shell = (held: ReturnType<typeof view> | null) => ({ read: async () => held, close: async () => void closes.push(JSON.stringify(held?.target)) });
    const mine: Target = { kind: "session-terminal", sessionId: "s1" };
    await giveBackWindowOf(shell(view({ kind: "lane", laneId: "s1" })), mine);
    await giveBackWindowOf(shell(view({ kind: "session-terminal", sessionId: "s2" })), mine);
    await giveBackWindowOf(shell(null), mine);
    expect(closes).toEqual([]);
    await giveBackWindowOf(shell(view(mine)), mine);
    expect(closes).toEqual([JSON.stringify(mine)]);
  });

  it("tells a panel pane's window from a session's of the same number, and one tab's pane from another's (item 163k)", async () => {
    const { giveBackWindowOf } = await import("./owner");
    const closes: string[] = [];
    const view = (target: Target) => ({ target, lifecycle: "ready" as const, displayGeneration: 1, viewed: true, focused: false });
    const shell = (held: ReturnType<typeof view>) => ({ read: async () => held, close: async () => void closes.push(JSON.stringify(held.target)) });
    const pane: Target = { kind: "panel-pane", tabId: 3, paneId: 3 };
    await giveBackWindowOf(shell(view({ kind: "session-terminal", sessionId: "3" })), pane);
    await giveBackWindowOf(shell(view({ kind: "panel-pane", tabId: 1, paneId: 3 })), pane);
    await giveBackWindowOf(shell(view({ kind: "panel-pane", tabId: 3, paneId: 1 })), pane);
    await giveBackWindowOf(shell(view({ kind: "session-terminal", sessionId: "s1" })), { kind: "panel-pane", tabId: 1, paneId: 1 });
    expect(closes).toEqual([]);
    await giveBackWindowOf(shell(view(pane)), pane);
    expect(closes).toEqual([JSON.stringify(pane)]);
  });
});

describe("which owner a terminal's target names", () => {
  it("is read by the kind of terminal: a session's from the sessions store, a pane's from the panel, and never the other's", async () => {
    const { terminalOwnerOf } = await import("./owner");
    const a = rig();
    const b = rig();
    const sessions = { terminalOwner: vi.fn((id: string) => (id === "1" ? a.owner : null)) };
    const pane = vi.fn((tab: number, id: number) => (tab === 1 && id === 1 ? b.owner : null));
    // a session "1" and the panel's pane 1 read alike and are two terminals
    expect(terminalOwnerOf({ kind: "session-terminal", sessionId: "1" }, sessions, pane)).toBe(a.owner);
    expect(pane).not.toHaveBeenCalled();
    expect(terminalOwnerOf({ kind: "panel-pane", tabId: 1, paneId: 1 }, sessions, pane)).toBe(b.owner);
    expect(sessions.terminalOwner).toHaveBeenCalledTimes(1);
    expect(pane).toHaveBeenCalledWith(1, 1);
    // numbers that name no pane of the panel name no terminal, however they read as a session's id
    expect(terminalOwnerOf({ kind: "panel-pane", tabId: 1, paneId: 2 }, sessions, pane)).toBeNull();
    expect(terminalOwnerOf({ kind: "session-terminal", sessionId: "2" }, sessions, pane)).toBeNull();
  });
});

describe("moving a bottom-panel pane from the main window", () => {
  /** The panel with one tab of two panes, each with its owner, the mover over the shell stood in to make windows, and the page's own panel. */
  async function composed() {
    answer.open = "accept";
    const state = await import("../terminal/state");
    state.resetTermPanel();
    state.addTerminalTab();
    state.splitPane("right");
    const one = rig();
    const two = rig();
    await one.port.output("one");
    await two.port.output("two");
    const sessions = { terminalOwner: vi.fn(() => null) };
    const panes = vi.fn((tab: number, id: number) => (tab === 1 && id === 1 ? one.owner : tab === 1 && id === 2 ? two.owner : null));
    const { ownerTerminalMover } = await import("./owner");
    const m = ownerTerminalMover(sessions as unknown as SessionsStore, panes);
    const away = () => state.getTermPanel().tabs.flatMap((t) => t.panes.filter((p) => p.away).map((p) => [t.key, p.id]));
    return { state, one, two, sessions, panes, m, away, layout: structuredClone(state.getTermPanel().tabs[0].layout) };
  }
  const pane = (tabId: number, paneId: number) => ({ kind: "panel-pane", tabId, paneId }) as const;

  afterEach(async () => {
    const state = await import("../terminal/state");
    state.resetTermPanel();
  });

  it("asks the shell for one window for exactly that pane, reads the panel and never the sessions store, and leaves its slot a placeholder until it is back", async () => {
    const c = await composed();
    expect(await c.m.show(pane(1, 2))).toEqual({ ok: true });
    expect(calls[0]).toEqual(["windows_open_secondary", { target: pane(1, 2) }]);
    expect(c.panes).toHaveBeenCalledWith(1, 2);
    expect(c.sessions.terminalOwner).not.toHaveBeenCalled();
    expect(c.m.placement()).toBe("secondary");
    // its slot is a placeholder: the layout is the one it was, and the pane is marked, and no other
    expect(c.away()).toEqual([[1, 2]]);
    expect(c.state.getTermPanel().tabs[0].layout).toEqual(c.layout);
    // the program was neither started nor closed, and the keys are not the main window's (the stood-in window takes in no page, so it is
    // still being copied for: nobody types until it says it holds the screen)
    expect(c.two.pty.closes).toEqual([]);
    expect(c.two.owner.active).not.toBe("main");
    await c.m.back();
    expect(c.m.placement()).toBe("main");
    expect(c.away()).toEqual([]);
    expect(c.state.getTermPanel().tabs[0].layout).toEqual(c.layout);
    expect(calls.map(([name]) => name)).toContain("windows_close_secondary");
    expect(c.two.owner.active).toBe("main");
    expect(c.two.pty.closes).toEqual([]);
  });

  it("brings the pane back when the placeholder's button is pressed, through the same mover", async () => {
    const c = await composed();
    await c.m.show(pane(1, 1));
    expect(c.away()).toEqual([[1, 1]]);
    c.state.returnPane();
    await vi.waitFor(() => expect(c.m.placement()).toBe("main"), { timeout: 15_000 });
    expect(c.away()).toEqual([]);
    expect(c.one.pty.closes).toEqual([]);
  });

  it("leaves the panel as it was when the pane cannot move or the window cannot be made", async () => {
    const c = await composed();
    await c.two.port.output("\x1b[?1000h");
    expect(await c.m.show(pane(1, 2))).toMatchObject({ ok: false, reason: "mouse tracking" });
    expect(c.away()).toEqual([]);
    answer.open = "reject";
    expect(await c.m.show(pane(1, 1))).toMatchObject({ ok: false, reason: "window" });
    expect(c.away()).toEqual([]);
    expect(c.state.getTermPanel().tabs[0].layout).toEqual(c.layout);
    expect(c.one.owner.active).toBe("main");
  });

  it("sets no placeholder for a session's terminal, and takes none away from a pane when a session's replaces it", async () => {
    const c = await composed();
    const s = rig();
    c.sessions.terminalOwner.mockImplementation(() => s.owner as never);
    await s.port.output("session");
    await c.m.show(pane(1, 1));
    expect(c.away()).toEqual([[1, 1]]);
    expect(await c.m.show({ kind: "session-terminal", sessionId: "1" })).toEqual({ ok: true });
    expect(c.m.shown()).toEqual({ kind: "session-terminal", sessionId: "1" });
    expect(c.away()).toEqual([]);
    // and the other way round: the session goes back and the pane is the one in the window
    await c.m.show(pane(1, 1));
    expect(c.away()).toEqual([[1, 1]]);
    expect(s.owner.active).toBe("main");
  });
});
