// Item 218: the SESSIONS list held by the app's process. The boot reads it from the core before it restores, each snapshot sends the
// list there and keeps only the view in the page's storage, and a core that is missing or refuses leaves everything as it was before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildResume, joinResume, parseResume, RESUME_KEY, SESSIONS_IN_CORE, viewOnly, type SavedSession } from "./resume";
import { readCoreSessions, type CoreSessionsPort } from "./coreSessions";
import type { CoreSessions, SessionCommand } from "../sessions/sessionTable.gen";
import type { SessionMutation } from "../sessions/sessions";

const f = vi.hoisted(() => ({
  restore: vi.fn(), getState: vi.fn(),
  resumed: Promise.resolve(),
  list: [] as Record<string, unknown>[],
  waiting: new Set<string>(),
  onMut: null as ((m: SessionMutation) => void) | null,
}));
vi.mock("../state/store", () => ({
  getStore: () => ({ getState: f.getState, resumed: f.resumed, subscribe: () => () => {} }),
  heldDrafts: (_state: unknown, drafts: Record<string, string>) => drafts,
}));
vi.mock("../sessions/sessions", () => ({
  getSessions: () => ({
    getState: () => ({ list: f.list }), restore: f.restore, subscribe: () => () => {}, chatKey: () => null, savedHelperRounds: () => null,
    savedTaskLane: (id: string) => (f.waiting.has(id) ? { first: "Work on this issue.", title: "#1 Issue", place: 0 } : null), savedPlaceHeld: () => false,
    onMutation: (fn: (m: SessionMutation) => void) => {
      f.onMut = fn;
      return () => { if (f.onMut === fn) f.onMut = null; };
    },
  }),
}));
vi.mock("./drafts", () => ({ allDrafts: () => ({}), allUnsentWords: () => ({}), leftOutKeys: () => [], loadDrafts: () => {}, onDraftChange: () => () => {}, otherDrafts: () => ({}) }));

let values: Map<string, string>;
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  f.resumed = Promise.resolve(); f.list = []; f.waiting = new Set(); f.onMut = null;
  values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  f.getState.mockReturnValue({ selectedBot: "kami", bots: [{ name: "kami" }], chats: {}, ui: { view: "session", session: "s1", panelOpen: true, panelTab: "runs", panelMax: false, runId: null } });
});
afterEach(() => vi.unstubAllGlobals());

const row = (id: string, more: Partial<SavedSession> = {}): SavedSession => ({ id, agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", running: true, agentSession: "11111111-2222-4333-8444-555555555555", ...more });
/** What the page's storage held: a snapshot of `sessions` saved at `at`, the whole of it or (`inCore`) its view alone. */
function stored(sessions: SavedSession[], at: number, inCore = false) {
  const snap = buildResume({ bot: "kami", bots: ["kami"], view: "session", session: sessions[0]?.id ?? null, panelOpen: true, panelTab: "runs", runsFull: false, runId: null, drafts: { kami: "Unsent words" }, sessions, messages: () => [] }, at);
  values.set(RESUME_KEY, JSON.stringify(inCore ? viewOnly(snap) : snap));
  return snap;
}
/** A stand-in core holding `list` saved at `at` (`saved: false` with no list), recording each save and command. */
function core(list: SavedSession[] | null, at = 0, o: { refuse?: boolean; refuseMutate?: boolean; read?: "fails" | "hangs" } = {}) {
  const saves: { at: number; list: SavedSession[] }[] = [];
  const commands: { at: number; command: SessionCommand }[] = [];
  const port: CoreSessionsPort = {
    read: () => o.read === "fails" ? Promise.reject(new Error("no such command")) : o.read === "hangs" ? new Promise(() => {}) : Promise.resolve<CoreSessions>({ v: 1, saved: !!list, at, list: list ?? [] }),
    save: vi.fn(async (when: number, l: readonly SavedSession[]) => {
      if (o.refuse) throw new Error("too_large");
      saves.push({ at: when, list: [...l] });
    }),
    mutate: vi.fn(async (when: number, command: SessionCommand) => {
      if (o.refuseMutate) throw new Error("mutate_failed");
      commands.push({ at: when, command });
    }),
  };
  return { port, saves, commands };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const kept = () => JSON.parse(values.get(RESUME_KEY) ?? "null") as Record<string, unknown> | null;

describe("the boot reads the list from the core", () => {
  it("orders each save past the core's own, so a clock that moved backward cannot make the core keep an older list", async () => {
    // the core's list was saved at a time far ahead of this machine's clock now
    const ahead = Date.now() + 10_000_000;
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running", agentSession: "a" }];
    const c = core([row("s1")], ahead);
    const boot = await import("./resumeBoot");
    await boot.bootResume(c.port);
    f.list = [...f.list, { id: "s2", agent: "codex", cwd: "/w/till", startedAt: 2, view: "chat", status: "running", agentSession: "b" }];
    boot.saveResumeNow();
    await settle();
    expect(c.saves.at(-1)!.at).toBeGreaterThan(ahead);
  });

  it("restores the core's list beside the view the page kept, and the page shown is still the session's", async () => {
    // the snapshot's own list is stripped to its view, which still names the session the page showed
    stored([row("s1")], 5, true);
    expect(kept()).toMatchObject({ sessions: [], view: "session", session: "s1" });
    // the restored sessions the page then holds, so the snapshot it writes after the boot still names the session shown
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running", agentSession: "a" }];
    const c = core([row("s1"), row("s2", { agent: "codex" })], 4);
    const boot = await import("./resumeBoot");
    const booting = boot.bootResume(c.port);
    expect(booting).toBeInstanceOf(Promise);
    expect(f.restore).not.toHaveBeenCalled();
    await booting;
    expect(f.restore).toHaveBeenCalledOnce();
    const [sessions, manual, at] = f.restore.mock.calls[0];
    expect((sessions as SavedSession[]).map((s) => s.id)).toEqual(["s1", "s2"]);
    expect([manual, at]).toEqual([false, 5]);
    expect(kept()).toMatchObject({ view: "session", session: "s1" });
  });

  it("moves the list to the core the first time: restores the snapshot's own, then saves it there and keeps the view alone", async () => {
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running", agentSession: "a" }];
    const snap = stored([row("s1")], 3);
    const c = core(null);
    const boot = await import("./resumeBoot");
    await boot.bootResume(c.port);
    expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, false, 3);
    await settle();
    expect(c.saves).toHaveLength(1);
    expect(c.saves[0].list.map((s) => s.id)).toEqual(["s1"]);
    expect(kept()).toMatchObject({ sessions: [], sessionsIn: SESSIONS_IN_CORE, bot: "kami", panelOpen: true, view: "session", session: "s1" });
    // a snapshot whose list has not changed sends nothing more to the core
    boot.saveResumeNow();
    await settle();
    expect(c.port.save).toHaveBeenCalledOnce();
    f.list = [...f.list, { id: "s2", agent: "codex", cwd: "/w/till", startedAt: 2, view: "chat", status: "draft" }];
    boot.saveResumeNow();
    await settle();
    expect(c.saves.at(-1)!.list.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it.each(["fails", "hangs"] as const)("restores from the snapshot alone when the core's read %s, and keeps the list there", async (read) => {
    vi.useFakeTimers();
    try {
      f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];
      const snap = stored([row("s1")], 3);
      const c = core([row("s9")], 9, { read });
      const boot = await import("./resumeBoot");
      const booting = boot.bootResume(c.port)!;
      await vi.advanceTimersByTimeAsync(2_000);
      await booting;
      expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, false, 3);
      await vi.advanceTimersByTimeAsync(10);
      expect(c.port.save).not.toHaveBeenCalled();
      expect(parseResume(values.get(RESUME_KEY))?.sessions.map((s) => s.id)).toEqual(["s1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the whole snapshot in storage while the core's save is on its way, and the view alone once the core has it", async () => {
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];
    stored([], 3, true);
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => { release = done; });
    const c = core([row("s1")], 2);
    c.port.save = vi.fn(() => gate);
    const boot = await import("./resumeBoot");
    await boot.bootResume(c.port);
    f.list = [...f.list, { id: "s2", agent: "codex", cwd: "/w/till", startedAt: 2, view: "chat", status: "draft" }];
    boot.saveResumeNow();
    await settle();
    // a page that went now would leave the core's older list, so the new session must still be in this page's own copy
    expect(parseResume(values.get(RESUME_KEY))?.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
    release();
    await settle();
    expect(kept()).toMatchObject({ sessions: [], sessionsIn: SESSIONS_IN_CORE });
  });

  it("does not take a view-only snapshot for an empty list when the core cannot be read: nothing is pruned and no list is written", async () => {
    vi.useFakeTimers();
    try {
      stored([], 3, true);
      const c = core([row("s9")], 9, { read: "fails" });
      const boot = await import("./resumeBoot");
      const booting = boot.bootResume(c.port)!;
      await vi.advanceTimersByTimeAsync(2_000);
      await booting;
      expect(f.restore).toHaveBeenCalledExactlyOnceWith([], false, 3, false);
      boot.saveResumeNow();
      await vi.advanceTimersByTimeAsync(10);
      expect(c.port.save).not.toHaveBeenCalled();
      // what is kept still says the core holds the list, so the next boot that reads it restores the core's
      expect(kept()).toMatchObject({ sessions: [], sessionsIn: SESSIONS_IN_CORE });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the whole list in the snapshot again once the core refuses a save, and the next boot restores the newer of the two", async () => {
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];
    stored([], 3, true);
    const c = core([row("s1")], 2, { refuse: true });
    const boot = await import("./resumeBoot");
    await boot.bootResume(c.port);
    f.list = [...f.list, { id: "s2", agent: "codex", cwd: "/w/till", startedAt: 2, view: "chat", status: "draft" }];
    boot.saveResumeNow();
    await settle();
    const whole = kept()!;
    expect(whole.sessionsIn).toBeUndefined();
    expect(parseResume(values.get(RESUME_KEY))?.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
    // the core's list is older than the page's own: the next boot takes the page's
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 2, list: [row("s1")] })?.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("an update's marker goes only once the core has taken this boot's list, and stays when it refuses", async () => {
    for (const refuse of [false, true]) {
      vi.resetModules();
      values.clear();
      stored([], 3, true);
      const c = core([row("s1")], 2, { refuse });
      const boot = await import("./resumeBoot");
      values.set(boot.MACHINE_UPDATE_HOLD, "1");
      await boot.bootResume(c.port);
      expect(f.restore).toHaveBeenLastCalledWith(expect.any(Array), true, 3);
      await settle();
      expect(values.has(boot.MACHINE_UPDATE_HOLD), `refuse ${refuse}`).toBe(refuse);
    }
  });

  it("an update's marker stays when the core's list could not be read, since only the view was written", async () => {
    vi.useFakeTimers();
    try {
      stored([], 3, true);
      const c = core([row("s1")], 2, { read: "fails" });
      const boot = await import("./resumeBoot");
      values.set(boot.MACHINE_UPDATE_HOLD, "1");
      const booting = boot.bootResume(c.port)!;
      await vi.advanceTimersByTimeAsync(2_000);
      await booting;
      await vi.advanceTimersByTimeAsync(10);
      expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a lane whose wait ends before the store has resumed leaves the core's queue at once (item 259)", async () => {
    f.resumed = new Promise<void>(() => {});
    const queued = row("s2", { running: false, draft: true, queued: { first: "Issue 2", title: "#2 Issue", place: 0 } });
    stored([], 3, true);
    const c = core([row("s1"), queued], 2);
    f.list = [{ id: "s1" }, { id: "s2" }];
    const boot = await import("./resumeBoot");
    const { flushResume } = await import("./resume");
    await boot.bootResume(c.port);
    flushResume();
    await settle();
    expect(c.saves).toHaveLength(1);
    expect(c.saves[0].list.find((s) => s.id === "s2")).toBeDefined();
    expect(c.saves[0].list.find((s) => s.id === "s2")?.queued).toBeUndefined();
    expect(kept()).toMatchObject({ sessions: [], sessionsIn: SESSIONS_IN_CORE });
  });
});

describe("what is stored while the core has not confirmed", () => {
  it("keeps the whole snapshot until the core holds the list, then only the view", async () => {
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];
    stored([], 3, true);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const c = core([row("s1")], 2);
    const slow: CoreSessionsPort = { read: c.port.read, save: async (when, l) => { await gate; await c.port.save(when, l); } };
    const boot = await import("./resumeBoot");
    await boot.bootResume(slow);
    f.list = [...f.list, { id: "s2", agent: "codex", cwd: "/w/till", startedAt: 2, view: "chat", status: "draft" }];
    boot.saveResumeNow();
    expect(parseResume(values.get(RESUME_KEY))?.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
    release();
    await settle();
    expect(kept()).toMatchObject({ sessions: [], sessionsIn: SESSIONS_IN_CORE });
  });

  // Item 219's branch stored nothing here; the base (item 218 as alpha holds it, `listUnknown`) stores the view alone, still
  // marked as leaving the list to the core. Either way an empty list never becomes the page's own, newer than the core's, which
  // is what this checks.
  it("never makes an empty list its own when the core cannot be read but the page's storage says it holds the list", async () => {
    stored([], 3, true);
    const c = core([row("s9")], 9, { read: "fails" });
    const boot = await import("./resumeBoot");
    await boot.bootResume(c.port);
    boot.saveResumeNow();
    await settle();
    expect(c.port.save).not.toHaveBeenCalled();
    expect(kept()).toMatchObject({ sessions: [], sessionsIn: SESSIONS_IN_CORE });
  });
});

describe("joinResume", () => {
  it("takes the page's own list when it is as new as the core's, so a change kept after a failed save is not undone", () => {
    stored([row("s7")], 50);
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 50, list: [row("s1")] })?.sessions.map((s) => s.id)).toEqual(["s7"]);
  });

  const list = [row("s1"), row("s2")];
  it("takes the core's list when the page's snapshot says the core holds it, however their times compare", () => {
    stored([], 50, true);
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 1, list })?.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
  });
  it("takes the page's own list when it holds one newer than the core's, or the core has none", () => {
    stored([row("s7")], 50);
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 1, list })?.sessions.map((s) => s.id)).toEqual(["s7"]);
    expect(joinResume(values.get(RESUME_KEY), { saved: false, at: 0, list: [] })?.sessions.map((s) => s.id)).toEqual(["s7"]);
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 60, list })?.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
    // the same time: a failed core save left the page's full copy, which is the newer state (a queued lane forgotten stays forgotten)
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 50, list })?.sessions.map((s) => s.id)).toEqual(["s7"]);
  });
  it("keeps the session shown in the view alone, which the store reads, and checks it against the core's list once joined", () => {
    stored([row("s2")], 50, true);
    expect(parseResume(values.get(RESUME_KEY))).toMatchObject({ view: "session", session: "s2", sessions: [] });
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 1, list })).toMatchObject({ view: "session", session: "s2" });
    expect(joinResume(values.get(RESUME_KEY), { saved: true, at: 1, list: [row("s1")] })).toMatchObject({ view: "chat", session: null });
  });
  it("brings the core's list back with an empty view when the page kept none, and reads each record as the snapshot's were read", () => {
    const got = joinResume(null, { saved: true, at: 9, list: [...list, { id: "../x", agent: "claude", cwd: "/w", startedAt: 1 }, row("s1")] });
    expect(got?.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(got).toMatchObject({ at: 9, bot: null, view: "chat", drafts: {} });
  });
});

describe("readCoreSessions", () => {
  it("is null for an answer of another shape", async () => {
    const port = { read: async () => ({ v: 1, saved: "yes" }) as unknown as CoreSessions, save: async () => {} };
    expect(await readCoreSessions(port)).toBeNull();
  });
});

describe("targeted core commands (item 218b)", () => {
  it("sends upsert, move, and remove immediately to port.mutate before the 400ms debounce timer fires", async () => {
    vi.useFakeTimers();
    try {
      f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running", agentSession: "a" }];
      stored([], 3, true);
      const c = core([row("s1")], 2);
      const boot = await import("./resumeBoot");
      await boot.bootResume(c.port);
      await vi.advanceTimersByTimeAsync(0);
      expect(f.onMut).not.toBeNull();

      // Add s2 and emit upsert without advancing the 400ms debounce timer.
      f.list = [{ id: "s2", agent: "codex", cwd: "/w/till", startedAt: 2, view: "chat", status: "draft" }, ...f.list];
      f.onMut!({ kind: "upsert", id: "s2" });
      f.onMut!({ kind: "move", id: "s2", to: "s1", after: true });
      f.onMut!({ kind: "remove", id: "s1" });
      await vi.advanceTimersByTimeAsync(0);

      expect(c.commands.map((x) => x.command.kind)).toEqual(["upsert", "move", "remove"]);
      expect(c.commands[0].command).toMatchObject({ kind: "upsert", record: { id: "s2", agent: "codex", draft: true } });
      expect(c.commands[1].command).toEqual({ kind: "move", id: "s2", to: "s1", after: true });
      expect(c.commands[2].command).toEqual({ kind: "remove", id: "s1" });
      expect(c.commands[0].at).toBeLessThan(c.commands[1].at);
      expect(c.commands[1].at).toBeLessThan(c.commands[2].at);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to storing the full session list in manut.resume if port.mutate refuses", async () => {
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];
    stored([], 3, true);
    const c = core([row("s1")], 2, { refuseMutate: true });
    const boot = await import("./resumeBoot");
    await boot.bootResume(c.port);
    await settle();
    f.onMut!({ kind: "upsert", id: "s1" });
    await settle();
    expect(kept()?.sessionsIn).toBeUndefined();
    expect(parseResume(values.get(RESUME_KEY))?.sessions.map((s) => s.id)).toEqual(["s1"]);
  });

  it("persists set_hold true and false into the core for machine update holds and manual boot drops", async () => {
    f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];
    stored([], 3, true);
    const c = core([row("s1")], 2);
    const boot = await import("./resumeBoot");
    await boot.bootResume(c.port);
    await settle();

    const release = boot.holdResumeForMachineUpdate();
    await settle();
    expect(c.commands.some((x) => x.command.kind === "set_hold" && x.command.hold === true)).toBe(true);

    release();
    await settle();
    expect(c.commands.at(-1)?.command).toEqual({ kind: "set_hold", hold: false });
  });
});
