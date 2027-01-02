import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildResume, parseResume, RESUME_KEY, type ResumeSnap, type SavedSession } from "./resume";

const f = vi.hoisted(() => ({
  restore: vi.fn(), loadDrafts: vi.fn(), getState: vi.fn(),
  storeSubscribe: vi.fn(() => () => {}), sessionSubscribe: vi.fn(() => () => {}),
  /** The store's own start, which settles when its first reads end. */
  resumed: Promise.resolve(),
  /** The rows the sessions store lists, and which of them still wait for a place. */
  list: [] as { id: string; agent?: string; cwd?: string; startedAt?: number; view?: string; status?: string }[],
  waiting: new Set<string>(),
  /** What the draft store holds now: the open workspace's drafts, and the other workspaces' (item 361). */
  mine: {} as Record<string, string>,
  leftOut: [] as string[],
  unsent: {} as Record<string, string>,
  others: {} as Record<string, { drafts: Record<string, string>; leftOut?: string[]; unsent?: Record<string, string> }>,
  pending: null as { bot: string; shop?: string; thread: string } | null,
}));
vi.mock("../state/store", () => ({
  getStore: () => ({ getState: f.getState, resumed: f.resumed, subscribe: f.storeSubscribe, pendingThreadRestore: () => f.pending }),
  heldDrafts: (_state: unknown, drafts: Record<string, string>) => drafts,
}));
vi.mock("../sessions/sessions", () => ({
  getSessions: () => ({
    getState: () => ({ list: f.list }), restore: f.restore, subscribe: f.sessionSubscribe, chatKey: () => null, savedHelperRounds: () => null,
    savedTaskLane: (id: string) => (f.waiting.has(id) ? { first: "Work on this issue.", title: "#1 Issue", place: 0 } : null), savedPlaceHeld: () => false,
  }),
}));
vi.mock("./drafts", () => ({
  allDrafts: () => f.mine, allUnsentWords: () => f.unsent, leftOutKeys: () => f.leftOut, loadDrafts: f.loadDrafts, onDraftChange: () => () => {}, otherDrafts: () => f.others,
}));

let values: Map<string, string>;
let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn> };
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  f.resumed = Promise.resolve(); f.list = []; f.waiting = new Set(); f.mine = {}; f.leftOut = []; f.unsent = {}; f.others = {}; f.pending = null;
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
  void boot.bootResume();
  expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, true, snap.at);
  expect(f.loadDrafts).toHaveBeenCalledExactlyOnceWith({ kami: "Unsent words" }, undefined, undefined, { shop: undefined, others: undefined });
  // nothing of this boot is saved yet, and the old snapshot still holds the waiting issue lanes' queue (item 259): the marker stays
  expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(true);
  expect(f.storeSubscribe).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(f.storeSubscribe).toHaveBeenCalledOnce(); expect(f.sessionSubscribe).toHaveBeenCalledOnce();
  // this boot's snapshot (the sessions the mocked store lists, none) replaced the old one, and only after that did the marker go
  expect(parseResume(values.get(RESUME_KEY) ?? null)?.sessions).toEqual([]);
  expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(false);
  expect(storage.setItem.mock.invocationCallOrder.at(-1)!).toBeLessThan(storage.removeItem.mock.invocationCallOrder[0]);
});

it.each(["refuses", "discards"] as const)("keeps the update marker when the storage %s this boot's snapshot, so the next boot starts nothing either (item 259)", async (failure) => {
  const snap = saved();
  const boot = await import("./resumeBoot");
  values.set(boot.MACHINE_UPDATE_HOLD, "1");
  storage.setItem.mockImplementation((key: string, value: string) => {
    if (key !== RESUME_KEY) values.set(key, value);
    else if (failure === "refuses") throw new Error("storage full");
  });
  void boot.bootResume();
  await Promise.resolve();
  // the old snapshot, with its queue, is all that is stored, and the marker is what keeps the next boot from starting it
  expect(values.get(RESUME_KEY)).toBe(JSON.stringify(snap));
  expect(values.get(boot.MACHINE_UPDATE_HOLD)).toBe("1");
  expect(storage.removeItem).not.toHaveBeenCalled();
});

it("ordinary restarts retain their existing restore mode", async () => {
  const snap = saved(), boot = await import("./resumeBoot");
  void boot.bootResume();
  expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, false, snap.at);
  await Promise.resolve();
  // there was no marker to remove
  expect(storage.removeItem).not.toHaveBeenCalled();
});

it("uses manual restoration if the update marker cannot be read", async () => {
  const snap = saved(), boot = await import("./resumeBoot");
  storage.getItem.mockImplementation((key: string) => { if (key === boot.MACHINE_UPDATE_HOLD) throw new Error("storage unavailable"); return values.get(key) ?? null; });
  void boot.bootResume();
  expect(f.restore).toHaveBeenCalledExactlyOnceWith(snap.sessions, true, snap.at);
  await Promise.resolve();
});

it("refuses installation before resume is live, then durably writes and verifies its marker before returning", async () => {
  const boot = await import("./resumeBoot");
  expect(() => boot.holdResumeForMachineUpdate()).toThrow("resume_not_ready");
  expect(storage.setItem.mock.calls.some(([key]) => key === boot.MACHINE_UPDATE_HOLD || key === RESUME_KEY)).toBe(false);
  void boot.bootResume(); await Promise.resolve();
  storage.setItem.mockClear();
  const release = boot.holdResumeForMachineUpdate();
  expect(storage.setItem.mock.calls.map((call) => call[0])).toEqual([boot.MACHINE_UPDATE_HOLD, RESUME_KEY]);
  expect(values.get(boot.MACHINE_UPDATE_HOLD)).toBe("1");
  release(); expect(values.has(boot.MACHINE_UPDATE_HOLD)).toBe(false);
});

it.each(["throw", "discard"] as const)("a storage write that would %s the marker cannot authorize installation", async (failure) => {
  const boot = await import("./resumeBoot");
  void boot.bootResume(); await Promise.resolve();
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
  void boot.bootResume();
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
  void boot.bootResume();
  flushResume();
  expect(resumeWrites()).toBe(0);
});

it("once the store has resumed a wait's end writes the whole snapshot", async () => {
  f.list = [{ id: "s1", agent: "claude", cwd: "/w/till", startedAt: 1, view: "chat", status: "draft" }];
  saved();
  const boot = await import("./resumeBoot");
  const { flushResume } = await import("./resume");
  void boot.bootResume();
  await Promise.resolve();
  const before = resumeWrites();
  f.list = [...f.list, { id: "s9", agent: "codex", cwd: "/w/till", startedAt: 9, view: "chat", status: "draft" }];
  flushResume();
  expect(resumeWrites()).toBe(before + 1);
  expect(parseResume(values.get(RESUME_KEY) ?? null)?.sessions.map((s) => s.id)).toEqual(["s1", "s9"]);
});

// Item 361: a draft stays with its workspace across a restart too. The snapshot holds the open workspace's drafts beside which workspace that
// is, and what each of the others keeps; a boot hands both to the draft store, which takes that workspace as the open one until the list says.
const keptByB = { "shop-b": { drafts: { kami: "typed in b" } } };
/** The snapshot of a person with one member, `kami`, and `drafts` typed for them in workspace `shop` (none when none was known). */
const withDrafts = (drafts: Record<string, string>, shop?: string, others?: Record<string, { drafts: Record<string, string>; leftOut?: string[]; unsent?: Record<string, string> }>) =>
  buildResume({ bot: "kami", bots: ["kami"], view: "chat", session: null, panelOpen: false, panelTab: "details", runsFull: false, runId: null, drafts, ...(shop ? { shop } : {}), ...(others ? { others } : {}), sessions: [], messages: () => [] }, 1);

it("writes the open workspace and what the others keep beside the drafts", async () => {
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  scope.setDraftShop("shop-a");
  f.mine = { kami: "typed in a" };
  f.others = keptByB;
  void boot.bootResume();
  await Promise.resolve();
  expect(parseResume(values.get(RESUME_KEY) ?? null)).toMatchObject({ shop: "shop-a", drafts: { kami: "typed in a" }, others: keptByB });
});

it("writes no workspace and no others while none is known, as a snapshot was before", async () => {
  const boot = await import("./resumeBoot");
  f.mine = { kami: "typed" };
  void boot.bootResume();
  await Promise.resolve();
  const snap = JSON.parse(values.get(RESUME_KEY)!) as Record<string, unknown>;
  expect(snap.drafts).toEqual({ kami: "typed" });
  expect("shop" in snap).toBe(false);
  expect("others" in snap).toBe(false);
});

it("puts the workspace that was open back with the drafts, and what the others kept", async () => {
  values.set(RESUME_KEY, JSON.stringify(withDrafts({ kami: "typed in a" }, "shop-a", keptByB)));
  const boot = await import("./resumeBoot");
  void boot.bootResume();
  expect(f.loadDrafts).toHaveBeenCalledExactlyOnceWith({ kami: "typed in a" }, undefined, undefined, { shop: "shop-a", others: keptByB });
});

// While the team is empty (the bridge is not up, or this workspace has none) the snapshot keeps the drafts the last one had. They are kept only
// where they are this workspace's: switching to a workspace with no team must not copy the last workspace's words into its drafts.
it.each([
  ["another workspace is open, so the last one's words are not taken", "shop-a", "shop-b", false],
  ["the same workspace is open, so they are kept as before", "shop-a", "shop-a", true],
  ["the last snapshot named none, and the first workspace shown takes what was filed under none", undefined, "shop-a", true],
] as const)("with an empty team, %s", async (_why, was, open, kept) => {
  values.set(RESUME_KEY, JSON.stringify(withDrafts({ kami: "typed in a" }, was)));
  f.getState.mockReturnValue(BEFORE);
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  scope.setDraftShop(open);
  void boot.bootResume();
  await Promise.resolve();
  expect(parseResume(values.get(RESUME_KEY) ?? null)?.drafts).toEqual(kept ? { kami: "typed in a" } : {});
});

// A snapshot written before drafts knew their workspace names none, and the first workspace shown takes its words. The person can switch away
// from that workspace before the snapshot is next written (it waits 400 ms), and those words are then still the first workspace's: they must
// not be written as the words of the one open now (CodeRabbit on #1096).
it("with an empty team, does not write the words a snapshot that named no workspace held as those of another workspace than the first one shown", async () => {
  values.set(RESUME_KEY, JSON.stringify(withDrafts({ kami: "typed in a" })));
  f.getState.mockReturnValue(BEFORE);
  // the draft store filed those words under the workspace that took them, and says so among the others, as it does
  f.others = { "shop-a": { drafts: { kami: "typed in a" } } };
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  scope.setDraftShop("shop-a");
  scope.setDraftShop("shop-b");
  void boot.bootResume();
  await Promise.resolve();
  const written = parseResume(values.get(RESUME_KEY) ?? null);
  expect(written?.shop).toBe("shop-b");
  expect(written?.drafts).toEqual({});
  expect(written?.others).toEqual({ "shop-a": { drafts: { kami: "typed in a" } } });
});

it("with an empty team, keeps the words a snapshot that named no workspace held until some workspace is known, as it did", async () => {
  values.set(RESUME_KEY, JSON.stringify(withDrafts({ kami: "typed" })));
  f.getState.mockReturnValue(BEFORE);
  const boot = await import("./resumeBoot");
  void boot.bootResume();
  await Promise.resolve();
  const written = parseResume(values.get(RESUME_KEY) ?? null);
  expect(written?.drafts).toEqual({ kami: "typed" });
  expect(written && "shop" in written).toBe(false);
});

// The open workspace is not the one the last snapshot was written for, and its team is not known: the roster filter leaves all of its words
// out of the snapshot being written, and the other workspaces' box is not written for the open one, so the only copy on disk was the box the
// last snapshot kept for it among the others. That box is what is written for it, with its marks and its files' words, and not the last
// workspace's (CodeRabbit, 10 Dec 2026).
it("with an empty team, writes the open workspace's words from the box the last snapshot kept for it, and none of the last workspace's", async () => {
  const boxA = { drafts: { kami: "typed in a" }, leftOut: ["kami"], unsent: { friren: "words of a file" } };
  values.set(RESUME_KEY, JSON.stringify(withDrafts({ kami: "typed in b" }, "shop-b", { "shop-a": boxA })));
  f.getState.mockReturnValue(BEFORE);
  // the draft store still holds both workspaces' words, as a boot put them back, and says the same of the other one
  f.mine = { kami: "typed in a" };
  f.others = keptByB;
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  scope.setDraftShop("shop-a");
  void boot.bootResume();
  await Promise.resolve();
  expect(parseResume(values.get(RESUME_KEY) ?? null)).toMatchObject({ shop: "shop-a", drafts: boxA.drafts, leftOut: boxA.leftOut, unsent: boxA.unsent, others: keptByB });
});

it("with an empty team, writes nothing for the open workspace when the last snapshot kept no box for it, and never the last workspace's words", async () => {
  values.set(RESUME_KEY, JSON.stringify(withDrafts({ kami: "typed in b" }, "shop-b")));
  f.getState.mockReturnValue(BEFORE);
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  scope.setDraftShop("shop-a");
  void boot.bootResume();
  await Promise.resolve();
  const written = parseResume(values.get(RESUME_KEY) ?? null);
  expect(written?.shop).toBe("shop-a");
  expect(written?.drafts).toEqual({});
});

it("with an empty team, keeps the marks and the files' words of the same workspace, as it keeps its drafts", async () => {
  values.set(RESUME_KEY, JSON.stringify({ ...withDrafts({ kami: "typed in a" }, "shop-a"), leftOut: ["kami"], unsent: { friren: "words of a file" } }));
  f.getState.mockReturnValue(BEFORE);
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  scope.setDraftShop("shop-a");
  void boot.bootResume();
  await Promise.resolve();
  expect(parseResume(values.get(RESUME_KEY) ?? null)).toMatchObject({ drafts: { kami: "typed in a" }, leftOut: ["kami"], unsent: { friren: "words of a file" } });
});

// Item 377: a sign-out the person chose leaves nothing half done on this computer, so the restart snapshot keeps no draft from before it:
// not the copy in storage, which the next boot reads, and not the copy this page keeps for a team that is empty, which every write while
// the team is empty would put back (`snapshot`). A sign-out empties the team.
it("keeps no draft in the stored snapshot after a deliberate sign-out, before the page is live, and the next boot loads none", async () => {
  const snap = saved();
  values.set(RESUME_KEY, JSON.stringify({ ...snap, leftOut: ["kami"], unsent: { kami: "a file's words" }, shop: "shop-a", others: { "shop-b": { drafts: { kami: "b's words" } } } }));
  const boot = await import("./resumeBoot");
  boot.forgetResumeDrafts();
  const kept = parseResume(values.get(RESUME_KEY))!;
  expect(kept.drafts).toEqual({});
  expect(kept).not.toHaveProperty("leftOut");
  expect(kept).not.toHaveProperty("unsent");
  expect(kept).not.toHaveProperty("others");
  // the rest is as it was: the sessions, and which workspace was open
  expect(kept.sessions).toEqual(snap.sessions);
  expect(kept.shop).toBe("shop-a");
  void boot.bootResume();
  expect(f.loadDrafts).toHaveBeenCalledExactlyOnceWith({}, undefined, undefined, { shop: "shop-a", others: undefined });
});

it("writes no draft of the last snapshot again for the team a sign-out emptied, now or at the next write", async () => {
  saved();
  // the boot put the snapshot's draft back in the draft store
  f.mine = { kami: "Unsent words" };
  const boot = await import("./resumeBoot");
  void boot.bootResume();
  await vi.waitFor(() => expect(f.storeSubscribe).toHaveBeenCalled());
  expect(parseResume(values.get(RESUME_KEY))!.drafts).toEqual({ kami: "Unsent words" });
  // the sign-out: the draft store is empty, and the team goes with the session
  f.mine = {};
  f.getState.mockReturnValue({ ...f.getState(), bots: [] });
  boot.forgetResumeDrafts();
  expect(parseResume(values.get(RESUME_KEY))!.drafts).toEqual({});
  boot.saveResumeNow();
  expect(parseResume(values.get(RESUME_KEY))!.drafts).toEqual({});
});

it("removes a stored snapshot it cannot write again without its drafts, rather than keep them for the next boot", async () => {
  saved();
  const boot = await import("./resumeBoot");
  storage.setItem.mockImplementation(() => {
    throw new Error("quota");
  });
  boot.forgetResumeDrafts();
  expect(values.has(RESUME_KEY)).toBe(false);
});

// Item 326b: Settings is a window over the app rather than a main-column page, so restarting from inside it resolves
// the place behind the window with the exact same rule App.tsx uses (`under`, else `back` with a closed session falling back to chat).
it("resolves the place behind the Settings window in snapshot() for a live session, a closed session, and Home (item 326b)", async () => {
  const boot = await import("./resumeBoot");
  const baseState = {
    selectedBot: "kami",
    bots: [{ name: "kami" }],
    chats: {},
    ui: { view: "settings", back: "chat", session: null as string | null, panelOpen: false, panelTab: "details", panelMax: false, runId: null },
  };
  const withUi = (over: Record<string, unknown>) => ({ ...baseState, ui: { ...baseState.ui, ...over } }) as Parameters<typeof boot.snapshot>[0];

  // Settings opened over a live session keeps that session as the restored view.
  f.list = [{ id: "s1", agent: "codex", cwd: "/w/till", startedAt: 1, view: "chat", status: "running" }];
  expect(boot.snapshot(withUi({ view: "settings", back: "session", session: "s1" }))).toMatchObject({ view: "session", session: "s1" });

  // Settings opened over a session that has already closed (no session id, or removed from the list) falls back to chat.
  expect(boot.snapshot(withUi({ view: "settings", back: "session", session: null }))).toMatchObject({ view: "chat", session: null });
  expect(boot.snapshot(withUi({ view: "settings", back: "session", session: "s9" }))).toMatchObject({ view: "chat", session: null });

  // Settings opened over Home restores Home, whether Home is recorded in `back` or `under`.
  expect(boot.snapshot(withUi({ view: "settings", back: "home", session: null }))).toMatchObject({ view: "home", session: null });
  expect(boot.snapshot(withUi({ view: "settings", back: "chat", under: "home", session: null }))).toMatchObject({ view: "home", session: null });

  // A transient page stored in `under` takes precedence over `back` (matching App.tsx) and collapses to chat.
  expect(boot.snapshot(withUi({ view: "settings", back: "home", under: "updates", session: null }))).toMatchObject({ view: "chat", session: null });

  // Item 383c4e: a chat of its own is saved in snapshot(), including behind Settings, and stays out of Home.
  expect(boot.snapshot(withUi({ view: "chat", thread: "cht-42", session: null }))).toMatchObject({ view: "chat", thread: "cht-42" });
  expect(boot.snapshot(withUi({ view: "settings", back: "chat", under: "chat", thread: "cht-42", session: null }))).toMatchObject({ view: "chat", thread: "cht-42" });
  expect(boot.snapshot(withUi({ view: "home", thread: "cht-42", session: null })).thread).toBeUndefined();
});

it("keeps the saved own chat while the team list is empty at boot only when the workspace matches (item 383c4e)", async () => {
  values.set(RESUME_KEY, JSON.stringify({ ...withDrafts({ kami: "a" }, "shop-a"), thread: "cht-99" }));
  f.getState.mockReturnValue(BEFORE);
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  scope.setDraftShop("shop-a");
  void boot.bootResume();
  await Promise.resolve();
  expect(parseResume(values.get(RESUME_KEY) ?? null)).toMatchObject({ bot: "kami", view: "chat", shop: "shop-a", thread: "cht-99" });
});

it.each([
  ["another workspace is open", "shop-a", ["shop-b"], false],
  ["no workspace is open yet for a workspace-bound snapshot", "shop-a", [], false],
  ["an unfiled snapshot is adopted by the first workspace shown", undefined, ["shop-a"], true],
  ["an unfiled snapshot has already moved past its adopting workspace", undefined, ["shop-a", "shop-b"], false],
] as const)("with an empty team, saved own chat when %s (item 383c4e)", async (_why, was, hops, kept) => {
  values.set(RESUME_KEY, JSON.stringify({ ...withDrafts({ kami: "a" }, was), thread: "cht-99" }));
  f.getState.mockReturnValue(BEFORE);
  const scope = await import("./draftScope");
  const boot = await import("./resumeBoot");
  for (const s of hops) scope.setDraftShop(s);
  void boot.bootResume();
  await Promise.resolve();
  const written = parseResume(values.get(RESUME_KEY) ?? null);
  expect(written?.thread).toBe(kept ? "cht-99" : undefined);
});

it("canonicalizes prepared own-chat ids across thread, drafts, leftOut, unsent, and other workspaces, and omits unlinked prepared ids (item 383c4e)", async () => {
  const scope = await import("./draftScope");
  const durable = await import("./durableThreads");
  const boot = await import("./resumeBoot");

  scope.setDraftShop("shop-a");
  const baseState = {
    selectedBot: "buddy",
    bots: [{ name: "buddy" }],
    chats: {},
    ui: { view: "chat", back: "chat", thread: "chat-new-abc-1", session: null as string | null, panelOpen: false, panelTab: "details", panelMax: false, runId: null },
  };
  const stateOf = (over: Record<string, unknown> = {}) =>
    ({ ...baseState, ui: { ...baseState.ui, ...over } }) as Parameters<typeof boot.snapshot>[0];

  // Unlinked prepared chat is omitted from `thread` so restart never persists a dead local id.
  expect(boot.snapshot(stateOf()).thread).toBeUndefined();

  // Once linked to its server id, thread, drafts, leftOut, and unsent all serialize under the durable id.
  durable.recordDurableThread("shop-a", "buddy", "chat-new-abc-1", "cht-a1");
  f.mine = { "fold:buddy:chat-new-abc-1": "Follow-up draft" };
  f.leftOut = ["fold:buddy:chat-new-abc-1"];
  f.unsent = { "fold:buddy:chat-new-abc-1": "Attached notes" };
  expect(boot.snapshot(stateOf())).toMatchObject({
    view: "chat",
    bot: "buddy",
    shop: "shop-a",
    thread: "cht-a1",
    drafts: { "fold:buddy:cht-a1": "Follow-up draft" },
    leftOut: ["fold:buddy:cht-a1"],
    unsent: { "fold:buddy:cht-a1": "Attached notes" },
  });

  // After switching to shop-b, shop-a's boxes under `others` also canonicalize to the durable id.
  scope.setDraftShop("shop-b");
  f.mine = {};
  f.leftOut = [];
  f.unsent = {};
  f.others = {
    "shop-a": {
      drafts: { "fold:buddy:chat-new-abc-1": "Follow-up draft" },
      leftOut: ["fold:buddy:chat-new-abc-1"],
      unsent: { "fold:buddy:chat-new-abc-1": "Attached notes" },
    },
  };
  const cross = boot.snapshot(stateOf({ view: "home", thread: null }));
  expect(cross.others?.["shop-a"]).toEqual({
    drafts: { "fold:buddy:cht-a1": "Follow-up draft" },
    leftOut: ["fold:buddy:cht-a1"],
    unsent: { "fold:buddy:cht-a1": "Attached notes" },
  });
});

it("schedules a snapshot rewrite when a durable alias arrives after switching workspaces (item 383c4e)", async () => {
  vi.useFakeTimers();
  try {
    const scope = await import("./draftScope");
    const durable = await import("./durableThreads");
    const boot = await import("./resumeBoot");

    scope.setDraftShop("shop-b");
    f.others = { "shop-a": { drafts: { "fold:buddy:chat-new-late-1": "Draft from A" } } };
    f.getState.mockReturnValue({
      selectedBot: "buddy",
      bots: [{ name: "buddy" }],
      chats: {},
      ui: { view: "home", back: "home", thread: null, session: null, panelOpen: false, panelTab: "details", panelMax: false, runId: null },
    });
    void boot.bootResume();
    await Promise.resolve();
    expect(parseResume(values.get(RESUME_KEY) ?? null)?.others?.["shop-a"]?.drafts).toEqual({
      "fold:buddy:chat-new-late-1": "Draft from A",
    });

    durable.recordDurableThread("shop-a", "buddy", "chat-new-late-1", "cht-late-a");
    vi.advanceTimersByTime(500);
    expect(parseResume(values.get(RESUME_KEY) ?? null)?.others?.["shop-a"]?.drafts).toEqual({
      "fold:buddy:cht-late-a": "Draft from A",
    });
  } finally {
    vi.useRealTimers();
  }
});

it("preserves a saved own chat in snapshot() while startup lookup is inconclusive, and drops it once the user navigates (item 383c4e)", async () => {
  const boot = await import("./resumeBoot");
  const homeState = {
    selectedBot: "buddy",
    bots: [{ name: "buddy" }],
    chats: {},
    ui: { view: "home", back: "home", thread: null, session: null, panelOpen: false, panelTab: "details", panelMax: false, runId: null },
  } as Parameters<typeof boot.snapshot>[0];

  f.pending = { bot: "buddy", shop: "shop-a", thread: "cht-1" };
  expect(boot.snapshot(homeState)).toMatchObject({
    view: "chat",
    bot: "buddy",
    shop: "shop-a",
    thread: "cht-1",
  });

  // Never preserves an unlinked prepared id.
  f.pending = { bot: "buddy", shop: "shop-a", thread: "chat-new-dead-1" };
  expect(boot.snapshot(homeState)).toMatchObject({ view: "home" });
  expect(boot.snapshot(homeState).thread).toBeUndefined();

  // Once navigation clears pendingThreadRestore(), snapshot commits the new view.
  f.pending = null;
  expect(boot.snapshot(homeState)).toMatchObject({ view: "home" });
  expect(boot.snapshot(homeState).thread).toBeUndefined();
});

it("persists, canonicalizes, restores, and clears per-chat characters across restarts and sign-out (item 383m)", async () => {
  vi.useFakeTimers();
  try {
    const scope = await import("./draftScope");
    const durable = await import("./durableThreads");
    const chars = await import("../runtime/characters");
    const boot = await import("./resumeBoot");

    scope.setDraftShop("shop-a");
    chars.setChatCharacterId("shop-a", "fold:buddy:chat-new-unlinked-1", "ch-sales123");
    chars.setChatCharacterId("shop-a", "fold:buddy:chat-new-linked-1", "ch-sales123");
    chars.setChatCharacterId("shop-a", "fold:buddy:cht-manut", null);
    durable.recordDurableThread("shop-a", "buddy", "chat-new-linked-1", "cht-1");

    f.getState.mockReturnValue({
      selectedBot: "buddy",
      bots: [{ name: "buddy" }],
      chats: {},
      ui: { view: "chat", back: "chat", thread: "cht-1", session: null, panelOpen: false, panelTab: "details", panelMax: false, runId: null },
    });
    void boot.bootResume();
    await Promise.resolve();

    // Unlinked prepared id is dropped; linked prepared id is canonicalized; explicit null (Manut) is preserved.
    expect(parseResume(values.get(RESUME_KEY) ?? null)?.chatCharacters).toEqual({
      "shop-a": {
        "fold:buddy:cht-1": "ch-sales123",
        "fold:buddy:cht-manut": null,
      },
    });

    // Updating a chat's character schedules a snapshot rewrite.
    chars.setChatCharacterId("shop-a", "fold:buddy:cht-2", "ch-books456");
    vi.advanceTimersByTime(500);
    expect(parseResume(values.get(RESUME_KEY) ?? null)?.chatCharacters).toEqual({
      "shop-a": {
        "fold:buddy:cht-1": "ch-sales123",
        "fold:buddy:cht-manut": null,
        "fold:buddy:cht-2": "ch-books456",
      },
    });

    // Simulate restart: wipe in-memory character cache and reboot from stored snapshot.
    chars.clearCharactersCache();
    expect(chars.getChatCharacterId("shop-a", "fold:buddy:cht-1")).toBeNull();
    vi.resetModules();
    const charsAfter = await import("../runtime/characters");
    const bootAfter = await import("./resumeBoot");
    void bootAfter.bootResume();
    await Promise.resolve();
    expect(charsAfter.getChatCharacterId("shop-a", "fold:buddy:cht-1")).toBe("ch-sales123");
    expect(charsAfter.getChatCharacterId("shop-a", "fold:buddy:cht-2")).toBe("ch-books456");
    expect(charsAfter.getChatCharacterId("shop-a", "fold:buddy:cht-manut")).toBeNull();

    // Deliberate sign-out clears chatCharacters from memory and stored snapshot.
    bootAfter.forgetResumeDrafts();
    expect(charsAfter.exportAllChatCharacters()).toEqual({});
    expect(parseResume(values.get(RESUME_KEY) ?? null)?.chatCharacters).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
