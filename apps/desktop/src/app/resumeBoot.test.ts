import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildResume, parseResume, RESUME_KEY, type ResumeSnap, type SavedSession } from "./resume";

const f = vi.hoisted(() => ({
  restore: vi.fn(), loadDrafts: vi.fn(), getState: vi.fn(),
  storeSubscribe: vi.fn(() => () => {}), sessionSubscribe: vi.fn(() => () => {}),
  /** The store's own start, which settles when its first reads end. */
  resumed: Promise.resolve() as Promise<void>,
  /** The rows the sessions store lists, and which of them still wait for a place. */
  list: [] as { id: string; agent?: string; cwd?: string; startedAt?: number; view?: string; status?: string }[],
  waiting: new Set<string>(),
}));
vi.mock("../state/store", () => ({
  getStore: () => ({ getState: f.getState, resumed: f.resumed, subscribe: f.storeSubscribe }),
  heldDrafts: (_state: unknown, drafts: Record<string, string>) => drafts,
}));
vi.mock("../sessions/sessions", () => ({
  getSessions: () => ({
    getState: () => ({ list: f.list }), restore: f.restore, subscribe: f.sessionSubscribe, chatKey: () => null, savedHelperRounds: () => null,
    savedTaskLane: (id: string) => (f.waiting.has(id) ? { first: "Work on this issue.", title: "#1 Issue", place: 0 } : null), savedPlaceHeld: () => false,
  }),
}));
vi.mock("./drafts", () => ({ allDrafts: () => ({}), loadDrafts: f.loadDrafts, onDraftChange: () => () => {} }));

let values: Map<string, string>;
let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn> };
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  f.resumed = Promise.resolve(); f.list = []; f.waiting = new Set();
  values = new Map();
  storage = { getItem: vi.fn((key: string) => values.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { values.set(key, value); }), removeItem: vi.fn((key: string) => { values.delete(key); }) };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  f.getState.mockReturnValue({ selectedBot: "kami", bots: [{ name: "kami" }], chats: {}, ui: { view: "chat", session: null, panelOpen: false, panelTab: "details", panelMax: false, runId: null } });
});
afterEach(() => vi.unstubAllGlobals());

const sessions: SavedSession[] = [
  { id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", running: true, agentSession: "11111111-2222-4333-8444-555555555555" },
  { id: "s2", agent: "omh", cwd: "/w/till", startedAt: 1, view: "terminal", running: true, open: "terminal" },
  { id: "s3", agent: "omh", cwd: "/w/till", startedAt: 1, view: "chat", running: true, bot: "kami", agentSession: "stored-folder-3" },
];
function saved() {
  const snap = buildResume({ bot: "kami", bots: ["kami"], view: "chat", session: null, panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts: { kami: "Unsent words" }, sessions, messages: () => [] }, 1);
  values.set(RESUME_KEY, JSON.stringify(snap));
  return snap;
}

it("consumes a durable update marker by restoring every saved session in manual mode before subscribing to changes, and removes it once this boot's own snapshot is saved", async () => {
  const snap = saved();
  const boot = await import("./resumeBoot");
  values.set(boot.MACHINE_UPDATE_HOLD, "1");
  boot.bootResume();
  expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, true, snap.at);
  expect(f.loadDrafts).toHaveBeenCalledExactlyOnceWith({ kami: "Unsent words" });
  // nothing of this boot is saved yet, and the old snapshot still holds the waiting issue lanes' queue (item 259): the marker stays
  expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(true);
  expect(f.storeSubscribe).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(f.storeSubscribe).toHaveBeenCalledOnce(); expect(f.sessionSubscribe).toHaveBeenCalledOnce();
  // this boot's snapshot (the sessions the mocked store lists, none) replaced the old one, and only after that did the marker go
  expect(parseResume(values.get(RESUME_KEY) ?? null)?.sessions).toEqual([]);
  expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(false);
  expect(storage.setItem.mock.invocationCallOrder.at(-1)!).toBeLessThan(storage.removeItem.mock.invocationCallOrder[0]!);
});

it.each(["refuses", "discards"] as const)("keeps the update marker when the storage %s this boot's snapshot, so the next boot starts nothing either (item 259)", async (failure) => {
  const snap = saved();
  const boot = await import("./resumeBoot");
  values.set(boot.MACHINE_UPDATE_HOLD, "1");
  storage.setItem.mockImplementation((key: string, value: string) => {
    if (key !== RESUME_KEY) values.set(key, value);
    else if (failure === "refuses") throw new Error("storage full");
  });
  boot.bootResume();
  await Promise.resolve();
  // the old snapshot, with its queue, is all that is stored, and the marker is what keeps the next boot from starting it
  expect(values.get(RESUME_KEY)).toBe(JSON.stringify(snap));
  expect(values.get(boot.MACHINE_UPDATE_HOLD)).toBe("1");
  expect(storage.removeItem).not.toHaveBeenCalled();
});

it("ordinary restarts retain their existing restore mode", async () => {
  const snap = saved(), boot = await import("./resumeBoot");
  boot.bootResume();
  expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, false, snap.at);
  await Promise.resolve();
  // there was no marker to remove
  expect(storage.removeItem).not.toHaveBeenCalled();
});

it("uses manual restoration if the update marker cannot be read", async () => {
  const snap = saved(), boot = await import("./resumeBoot");
  storage.getItem.mockImplementation((key: string) => { if (key === boot.MACHINE_UPDATE_HOLD) throw new Error("storage unavailable"); return values.get(key) ?? null; });
  boot.bootResume();
  expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, true, snap.at);
  await Promise.resolve();
});

it("refuses installation before resume is live, then durably writes and verifies its marker before returning", async () => {
  const boot = await import("./resumeBoot");
  expect(() => boot.holdResumeForMachineUpdate()).toThrow("resume_not_ready");
  expect(storage.setItem.mock.calls.some(([key]) => key === boot.MACHINE_UPDATE_HOLD || key === RESUME_KEY)).toBe(false);
  boot.bootResume(); await Promise.resolve();
  storage.setItem.mockClear();
  const release = boot.holdResumeForMachineUpdate();
  expect(storage.setItem.mock.calls.map((call) => call[0])).toEqual([boot.MACHINE_UPDATE_HOLD, RESUME_KEY]);
  expect(values.get(boot.MACHINE_UPDATE_HOLD)).toBe("1");
  release(); expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(false);
});

it.each(["throw", "discard"] as const)("a storage write that would %s the marker cannot authorize installation", async (failure) => {
  const boot = await import("./resumeBoot");
  boot.bootResume(); await Promise.resolve();
  storage.setItem.mockImplementation((key: string, value: string) => {
    if (key === boot.MACHINE_UPDATE_HOLD) { if (failure === "throw") throw new Error("storage full"); return; }
    values.set(key, value);
  });
  expect(() => boot.holdResumeForMachineUpdate()).toThrow(failure === "throw" ? "storage full" : "resume_not_saved");
  expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(false);
});

// Item 259: the issue lanes a boot puts back may start before the store has resumed, and the store waits for the bridge to connect and for
// every bot's chat, which can take long or not end. Each lane's wait must be out of the stored snapshot by the time its agent starts,
// though nothing can write the snapshot whole yet: that would hold the store's empty start.
const queue: SavedSession[] = [
  { id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", running: true, agentSession: "11111111-2222-4333-8444-555555555555" },
  ...[2, 3, 4].map((n): SavedSession => ({ id: `s${n}`, agent: "codex", cwd: "/w/till", startedAt: n, view: "chat", running: false, draft: true, queued: { first: `Issue ${n}`, title: `#${n} Issue`, place: n - 2 } })),
];
/** The store before its first reads: no bots, nothing selected, no page opened. */
const BEFORE = { selectedBot: null, bots: [], chats: {}, ui: { view: "chat", session: null, panelOpen: false, panelTab: "details", panelMax: false, runId: null } };
/** How many times the snapshot has been written. */
const resumeWrites = () => storage.setItem.mock.calls.filter(([key]) => key === RESUME_KEY).length;
/** The saved rows with the waits of `ended` taken out and the rows of `gone` left out. */
const dropped = (snap: ResumeSnap, ended: string[], gone: string[] = []): SavedSession[] =>
  snap.sessions.filter((s) => !gone.includes(s.id)).map((s) => {
    if (!ended.includes(s.id)) return s;
    const { queued: _, ...rest } = s;
    return rest;
  });
/** A boot of the app that closed with Home open, a panel, a bot and a draft, and one running chat beside three lanes waiting for a place,
 *  while the store is still reading: `waiting` are the lanes that still wait, `listed` the rows the sessions store has. */
async function bootWhileStoreReads(waiting: string[], listed = queue.map((s) => s.id)) {
  const raw = buildResume({ bot: "kami", bots: ["kami"], view: "home", session: null, panelOpen: true, panelTab: "runs", runsFull: false, runId: null, drafts: { kami: "Unsent words" }, sessions: queue, messages: () => [] }, 1);
  values.set(RESUME_KEY, JSON.stringify(raw));
  const stored = values.get(RESUME_KEY)!;
  const snap = parseResume(stored)!;
  f.resumed = new Promise<void>(() => {});
  f.getState.mockReturnValue(BEFORE);
  f.list = listed.map((id) => ({ id }));
  f.waiting = new Set(waiting);
  const boot = await import("./resumeBoot");
  const { flushResume } = await import("./resume");
  boot.bootResume();
  return { snap, stored, flushResume, now: () => parseResume(values.get(RESUME_KEY) ?? null) };
}

it("a lane that starts before the store has resumed leaves the stored queue at once, and nothing else of the snapshot changes (item 259)", async () => {
  // the turn of s2 has come: its agent is about to start
  const t = await bootWhileStoreReads(["s3", "s4"]);
  expect(f.restore).toHaveBeenCalledExactlyOnceWith(t.snap.sessions, false, t.snap.at);
  t.flushResume();
  expect(t.now()).toEqual({ ...t.snap, sessions: dropped(t.snap, ["s2"]) });
  // a call with no new end writes nothing more
  const written = resumeWrites();
  t.flushResume();
  expect(resumeWrites()).toBe(written);
  // the next lane's turn: the first stays out of the queue, and the rest of the snapshot is still the old one's
  f.waiting.delete("s3");
  t.flushResume();
  expect(t.now()).toEqual({ ...t.snap, sessions: dropped(t.snap, ["s2", "s3"]) });
  expect(t.now()).toMatchObject({ view: "home", bot: "kami", panelOpen: true, panelTab: "runs", drafts: { kami: "Unsent words" } });
  // this was no whole snapshot, and the store is not followed yet
  expect(f.storeSubscribe).not.toHaveBeenCalled();
});

it("a waiting lane the person closes before the store has resumed leaves the stored snapshot with its wait, so a crash cannot bring it back", async () => {
  const t = await bootWhileStoreReads(["s2", "s4"], ["s1", "s2", "s4"]);
  t.flushResume();
  expect(t.now()).toEqual({ ...t.snap, sessions: dropped(t.snap, [], ["s3"]) });
});

it("writes nothing before the store has resumed while no wait has ended", async () => {
  const t = await bootWhileStoreReads(["s2", "s3", "s4"]);
  t.flushResume();
  expect(resumeWrites()).toBe(0);
  expect(values.get(RESUME_KEY)).toBe(t.stored);
});

it("with no old snapshot nothing is written before the store has resumed", async () => {
  f.resumed = new Promise<void>(() => {});
  f.getState.mockReturnValue(BEFORE);
  const boot = await import("./resumeBoot");
  const { flushResume } = await import("./resume");
  boot.bootResume();
  flushResume();
  expect(resumeWrites()).toBe(0);
});

it("once the store has resumed a wait's end writes the whole snapshot", async () => {
  f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "draft" }];
  saved();
  const boot = await import("./resumeBoot");
  const { flushResume } = await import("./resume");
  boot.bootResume();
  await Promise.resolve();
  const before = resumeWrites();
  f.list = [...f.list, { id: "s9", agent: "codex", cwd: "/w/till", startedAt: 9, view: "chat", status: "draft" }];
  flushResume();
  expect(resumeWrites()).toBe(before + 1);
  expect(parseResume(values.get(RESUME_KEY) ?? null)?.sessions.map((s) => s.id)).toEqual(["s1", "s9"]);
});

// Item 326: Settings is a window over the place it was opened from, and Settings › Updates restarts the app from inside it. The snapshot
// taken then is of the place that is drawn behind the window (a session only while it is still open), as closing the window lands, and
// not of "settings", which a restart turns into the chat whatever the person was looking at.
/** The store with `ui` of the given parts over a plain chat's. */
const withUi = (ui: Record<string, unknown>) =>
  f.getState.mockReturnValue({ selectedBot: "kami", bots: [{ name: "kami" }], chats: {}, ui: { view: "chat", back: "chat", session: null, panelOpen: false, panelTab: "details", panelMax: false, runId: null, ...ui } });
const OPEN_SESSION = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];

it.each([
  ["a session that is still open", { back: "session", session: "s1" }, "session", "s1"],
  ["a session that has been closed since", { back: "session", session: null }, "chat", null],
  ["Home", { back: "home" }, "home", null],
  ["the chat", { back: "chat" }, "chat", null],
  ["a page of the menu, which a restart does not open", { back: "history" }, "chat", null],
])("a snapshot taken with Settings open is of what is drawn behind the window: %s", async (_place, ui, view, session) => {
  f.list = OPEN_SESSION;
  withUi({ view: "settings", ...ui });
  const { snapshot } = await import("./resumeBoot");
  expect(snapshot()).toMatchObject({ view, session });
});

it("a snapshot taken without Settings open is of the view as it is, whatever Settings was opened from before", async () => {
  f.list = OPEN_SESSION;
  const { snapshot } = await import("./resumeBoot");
  withUi({ view: "session", session: "s1", back: "home" });
  expect(snapshot()).toMatchObject({ view: "session", session: "s1" });
  withUi({ view: "home", back: "session", session: "s1" });
  expect(snapshot()).toMatchObject({ view: "home", session: null });
});
