import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildResume, parseResume, RESUME_KEY, type SavedSession } from "./resume";

const f = vi.hoisted(() => ({
  restore: vi.fn(), loadDrafts: vi.fn(), getState: vi.fn(),
  storeSubscribe: vi.fn(() => () => {}), sessionSubscribe: vi.fn(() => () => {}),
}));
vi.mock("../state/store", () => ({
  getStore: () => ({ getState: f.getState, resumed: Promise.resolve(), subscribe: f.storeSubscribe }),
  heldDrafts: (_state: unknown, drafts: Record<string, string>) => drafts,
}));
vi.mock("../sessions/sessions", () => ({ getSessions: () => ({ getState: () => ({ list: [] }), restore: f.restore, subscribe: f.sessionSubscribe, chatKey: () => null, savedHelperRounds: () => null }) }));
vi.mock("./drafts", () => ({ allDrafts: () => ({}), loadDrafts: f.loadDrafts, onDraftChange: () => () => {} }));

let values: Map<string, string>;
let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn>; removeItem: ReturnType<typeof vi.fn> };
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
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
