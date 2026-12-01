// The one handle that moves a session terminal to the second window and back (windows/owner.ts `ownerTerminalMover`, item 163j): it is
// wired to the sessions store's owner of the terminal and to the shell's one command that makes the window, and to nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionsStore } from "../sessions/sessions";
import type { Target } from "./protocol";
import { ownerRig } from "./termkit";

const { calls, answer } = vi.hoisted(() => ({ calls: [] as [string, unknown][], answer: { open: "reject" as "reject" } }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: unknown) => {
    calls.push([command, args]);
    // the shell could not make the window; no other command is expected before one exists
    if (command === "windows_open_secondary" && answer.open === "reject") throw "not_available";
    return null;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {}, emitTo: async () => {} }));

const rigs: ReturnType<typeof ownerRig>[] = [];
beforeEach(() => {
  calls.length = 0;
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
    const result = await m.show("s1");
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
    const result = await m.show("s1");
    expect(result).toMatchObject({ ok: false, reason: "mouse tracking" });
    expect(result.ok ? "" : result.words).toContain("stays here and keeps running");
    expect(calls).toEqual([]);
  });

  it("refuses a session that has no terminal, with no window and no call", async () => {
    const m = await mover({});
    expect(await m.show("nobody")).toMatchObject({ ok: false, reason: "closed" });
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
});
