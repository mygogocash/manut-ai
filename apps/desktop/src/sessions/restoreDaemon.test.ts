// Item 153f in the sessions store: a terminal row saved with the helper's name for its program is put back as starting, to take the
// program up when its terminal starts, and never as paused. A row saved without one is put back exactly as it always was, and the
// helper's other programs are offered to the person, never taken up by themselves.
import { beforeEach, describe, expect, it } from "vitest";
import { createSessions } from "./sessions";
import { MockHost, type MockCall } from "./host";
import { createStore, type BridgeLike } from "../state/store";
import type { SavedSession } from "../app/resume";
import type { DaemonHeld } from "./term/daemon";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const T = 1_800_000_000_000;
const A = "s1-0123456789abcdef";
const B = "s2-0123456789abcdef";
beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = memory();
});

// a Claude Code terminal is a TERMINALS row because it was opened as the agent's own terminal
const saved = (id: string, over: Partial<SavedSession> = {}): SavedSession => ({ id, agent: "claude", cwd: "/w/shop", startedAt: T, view: "terminal", open: "terminal", running: true, ...over });
const held = (id: string, over: Partial<DaemonHeld> = {}): DaemonHeld => ({ id, label: "claude", folder: "/w/shop", startedAtMs: T, cols: 80, rows: 24, running: true, exitCode: null, attached: false, local: null, ...over });

function setup(helper: { on?: boolean; held?: ReturnType<typeof held>[] } | null = { on: true, held: [] }) {
  const g: Record<string, unknown> = { __manutMockAgents: ["claude", "codex"], ...(helper ? { __manutMockDaemon: { on: helper.on, held: (helper.held ?? []).map((h) => ({ ...h, screen: "hello\r\n" })) } } : {}) };
  const ss = createSessions(new MockHost(g), () => createStore(bridge));
  const calls = () => (g.__manutSessionCalls as MockCall[] | undefined) ?? [];
  return { ss, g, calls };
}
const by = (ss: ReturnType<typeof setup>["ss"], id: string) => ss.getState().list.find((r) => r.id === id);

describe("putting back a terminal the helper kept", () => {
  it("starts the row to take its program up, where it used to wait for Resume", () => {
    const { ss } = setup();
    ss.restore([saved("s1", { daemon: A }), saved("s2")], false, T - 3_600_000);
    expect(by(ss, "s1")).toMatchObject({ status: "starting" });
    expect(by(ss, "s1")?.paused).toBeUndefined();
    // a row with no name is as it always was: it waits for Resume
    expect(by(ss, "s2")).toMatchObject({ status: "exited", paused: true });
  });

  it("does nothing different for a row that did not run, or on a shell that has no helper to ask", () => {
    const { ss } = setup();
    ss.restore([saved("s1", { running: false, daemon: A, exitCode: 0 })], false, T);
    expect(by(ss, "s1")).toMatchObject({ status: "exited", exitCode: 0 });
    expect(by(ss, "s1")?.paused).toBeUndefined();
  });

  it("counts the row's program as known, so it is not offered again as one the page has no row for", () => {
    const { ss } = setup();
    ss.restore([saved("s1", { daemon: A })], false, T);
    expect([...ss.keptIds()]).toEqual([A]);
  });
});

describe("a kept program the page has no row for", () => {
  it("opens as a TERMINALS row that takes it up, and only once", () => {
    const { ss } = setup();
    const id = ss.openKept(held(A));
    expect(id).not.toBeNull();
    expect(by(ss, id!)).toMatchObject({ agent: "claude", cwd: "/w/shop", status: "starting", view: "terminal" });
    expect(ss.keptIds().has(A)).toBe(true);
    expect(ss.openKept(held(A))).toBeNull();
  });

  it("opens the person's shell, and refuses an agent the page does not offer, a program that has ended and a bad name", () => {
    const { ss } = setup();
    expect(ss.openKept(held(B, { label: "shell" }))).not.toBeNull();
    expect(ss.openKept(held("s3-0123456789abcdef", { label: "mystery-bot" }))).toBeNull();
    expect(ss.openKept(held("s4-0123456789abcdef", { running: false, exitCode: 0 }))).toBeNull();
    expect(ss.openKept(held("../../etc/passwd"))).toBeNull();
  });

  it("is stopped by a press: it is taken up and closed as any terminal is, and the answer says whether the helper still had it", async () => {
    const { ss, calls } = setup({ on: true, held: [held(A)] });
    expect(await ss.stopKept(held(A))).toBe(true);
    expect(calls().filter((c) => c.op === "close")).toHaveLength(1);
    expect(await ss.stopKept(held(B))).toBe(false);
  });

  it("is neither opened nor stopped again while its stop may still be under way", async () => {
    const { ss, calls } = setup({ on: true, held: [held(A)] });
    expect(await ss.stopKept(held(A))).toBe(true);
    expect(ss.keptIds().has(A)).toBe(true);
    expect(ss.openKept(held(A))).toBeNull();
    expect(await ss.stopKept(held(A))).toBe(false);
    expect(calls().filter((c) => c.op === "daemon.adopt")).toHaveLength(1);
  });

  it("is never one some app holds now: Open and Stop refuse a program that is attached or that this app holds", async () => {
    const { ss, calls } = setup({ on: true, held: [held(A, { attached: true, local: 3 })] });
    for (const h of [held(A, { attached: true, local: 3 }), held(A, { attached: true }), held(A, { local: 3 })]) {
      expect(ss.openKept(h)).toBeNull();
      expect(await ss.stopKept(h)).toBe(false);
    }
    expect(calls().filter((c) => c.op === "daemon.adopt" || c.op === "close")).toEqual([]);
  });
});
