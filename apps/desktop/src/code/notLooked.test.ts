// A lane the person has not looked at (item 167b; docs/paradev-ux.md, "An agent's state, and needing the person"), read through the
// stores a lane's row is read from: the sessions store flags a turn that ended while its chat was not on screen (`unseen`), and says it
// seen when the person opens the lane, as Paradev clears ready for review when its pane is focused. It is never flagged for the lane
// on screen. The mark is kept in memory for this run, as the sessions store keeps it. The mock host's stand-in agent answers in about
// 900 ms, as sessions/marks.test.ts waits for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockHost } from "../sessions/host";
import { createSessions } from "../sessions/sessions";
import { createStore, type BridgeLike } from "../state/store";
import { laneRowsFrom, type LaneStores } from "./Lanes";
import { resetLanes } from "./laneStore";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
// Fake timers advance MockHost's scripted 900 ms reply timers and Date.now() together without wall-clock sleeps.
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function setup() {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const store = createStore(bridge);
  const ss = createSessions(new MockHost({ __manutMockAgents: ["claude"] }), () => store);
  const stores = (): LaneStores => ({ ss: ss.getState(), app: store.getState(), backs: ss.turns.getState().backs, chatKey: ss.chatKey });
  const rows = () => laneRowsFrom(stores(), () => true);
  return { ss, store, rows };
}

/** The person has the window in front of them, as `windowWatched` reads it. */
function watching(on: boolean) {
  if (on) (globalThis as { document?: unknown }).document = { visibilityState: "visible", hasFocus: () => true };
  else delete (globalThis as { document?: unknown }).document;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  watching(false);
  resetLanes();
});

describe("a lane whose turn ended while its chat was off screen", () => {
  it("is not looked at until the person opens it, says when its turn finished, and a new turn puts it behind", async () => {
    const { ss, rows } = setup();
    await ss.loadAgents();
    const id = ss.draft("claude");
    ss.setDraft(id, { cwd: "/w/web-app" });
    const began = Date.now();
    await ss.start(id, "hello");
    // the turn runs: a lane that works has not finished, so it is not looked at or not
    expect(rows()[0]).toMatchObject({ id, status: "working", notLooked: false });
    await advance(950);
    // the answer ended while nobody looked: the same lane, its mark unchanged, and not looked at
    expect(rows()[0]).toMatchObject({ id, status: "not_run", notLooked: true });
    expect(rows()[0].finishedAt).toBeGreaterThanOrEqual(began);
    expect(rows()[0].finishedAt).toBeLessThanOrEqual(Date.now());
    expect(ss.getState().unseen[id]).toBe("end");

    // opening the lane (SessionView, when the window shows it) says it seen
    ss.seen(id);
    expect(rows()[0]).toMatchObject({ status: "not_run", notLooked: false });
    expect("finishedAt" in rows()[0]).toBe(false);

    // another answer nobody watched: not looked at again, and the next turn takes it away
    await advance(50);
    await ss.send(id, "again");
    await advance(950);
    expect(rows()[0].notLooked).toBe(true);
    await ss.send(id, "/slow");
    expect(rows()[0]).toMatchObject({ status: "working", notLooked: false });
    await ss.interrupt(id);
  });

  it("is never one for the lane on screen: a turn that ends while the person watches it flags nothing", async () => {
    const { ss, store, rows } = setup();
    await ss.loadAgents();
    const id = ss.draft("claude");
    ss.setDraft(id, { cwd: "/w/web-app" });
    await ss.start(id, "hello");
    // the lane is open in the main column and the window is in front of them
    store.actions.openSession(id);
    watching(true);
    await advance(950);
    expect(ss.getState().unseen[id]).toBeUndefined();
    expect(rows()[0]).toMatchObject({ id, status: "not_run", notLooked: false });
    expect("finishedAt" in rows()[0]).toBe(false);
  });

  it("is one for a lane open in a window nobody is looking at, and is put behind when the person comes back to it", async () => {
    const { ss, store, rows } = setup();
    await ss.loadAgents();
    const id = ss.draft("claude");
    ss.setDraft(id, { cwd: "/w/web-app" });
    await ss.start(id, "hello");
    store.actions.openSession(id);
    // the window is behind another: the lane is open but nobody sees its answer
    watching(false);
    await advance(950);
    expect(rows()[0]).toMatchObject({ notLooked: true });
    watching(true);
    ss.seen(id);
    expect(rows()[0]).toMatchObject({ notLooked: false });
  });

  it("is kept in memory for this run: nothing of it is written to this computer, so a restarted app has none", async () => {
    const written: string[] = [];
    const { ss } = setup();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: (k: string, v: string) => void written.push(`${k}=${v}`), removeItem: () => {} };
    await ss.loadAgents();
    const id = ss.draft("claude");
    ss.setDraft(id, { cwd: "/w/web-app" });
    await ss.start(id, "hello");
    await advance(950);
    expect(ss.getState().unseen[id]).toBe("end");
    // the spy does see this store write (the sessions it keeps), and none of it is the flag
    expect(written.length).toBeGreaterThan(0);
    expect(written.join("\n")).not.toMatch(/unseen/);
  });
});
