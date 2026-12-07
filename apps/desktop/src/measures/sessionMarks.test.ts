// Item 212's start time seen from the sessions: a chat that goes on by itself at a start has its first event told once, and a chat the
// person starts, or one that stays paused, is never told. `start.test.ts` holds the marks themselves; this holds the two places in
// `sessions.ts` that call them, which only a restore and a first event reach. The one kind of chat that goes on by itself at a start
// is a chat the terminal helper kept and the app takes up again: a saved chat that was not kept is never started again by the app
// (`terminalOnly` in `restore`), so it waits for the person's Resume and is not a start's to time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedSession } from "../app/resume";
import { setLang } from "../i18n";
import { MockHost, type ChatEvent } from "../sessions/host";
import { createSessions } from "../sessions/sessions";
import { createStore, type BridgeLike } from "../state/store";
import { setMeasures, type MeasureMark } from "./shell";
import { resetStart } from "./start";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const SESSION = "11111111-2222-4333-8444-555555555555";
/** A machine that is busy, as a test run on a laptop often is, still tells it in this long. */
const LONG = { timeout: 8000 };
/** The test itself is given longer than the wait inside it. */
const TEST = 20_000;
/** Step size in simulated milliseconds when advancing fake timers until a condition holds. */
const STEP_MS = 10;
/** Long enough for the mock agent to say everything it says as it starts, which is a few timers of 20 to 40 ms. */
const SETTLED = 400;

let told: { kind: MeasureMark; ms: number }[] = [];
// Fake timers let MockHost's startup timers settle deterministically without spending real wall-clock seconds.
const settled = () => vi.advanceTimersByTimeAsync(SETTLED);

/** Advances fake timers in bounded steps until `check` passes, rethrowing the last assertion failure at the limit. */
async function advanceUntil(check: () => void, limitMs: number = LONG.timeout): Promise<void> {
  let lastError: unknown;
  for (let elapsed = 0; elapsed <= limitMs; elapsed += STEP_MS) {
    try {
      check();
      return;
    } catch (error) {
      lastError = error;
    }
    await vi.advanceTimersByTimeAsync(STEP_MS);
  }
  throw lastError;
}

beforeEach(() => {
  vi.useFakeTimers();
  setLang("en");
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  resetStart();
  told = [];
  setMeasures({
    mark: async (kind, ms) => void told.push({ kind, ms }),
    ask: async () => {},
    read: async () => null,
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  setMeasures(null);
  resetStart();
});

type Globals = ConstructorParameters<typeof MockHost>[0];
const rig = (g: Globals) => createSessions(new MockHost(g), () => createStore(bridge));
/** A chat that was running when the app closed and that the terminal helper still holds. */
const kept: SavedSession = { id: "s1", agent: "claude", cwd: "/w/project", startedAt: 1, running: true, view: "chat", daemonKept: true, agentSession: SESSION };
/** A machine whose helper still holds each of these chats, each saying one thing when it is taken up again. */
const heldBy = (...ids: string[]): Globals => ({
  __manutMockAgents: ["claude", "codex"],
  __manutMockDaemonOn: true,
  __manutMockKeptChats: Object.fromEntries(ids.map((id) => [id, { events: [{ event: "turn.start", turn_id: `turn-${id}` }] satisfies ChatEvent[] }])),
});

describe("a chat that goes on by itself at a start", () => {
  it("is told once, when the chat the terminal helper kept speaks first", async () => {
    const sessions = rig(heldBy("s1"));
    sessions.restore([kept]);
    await advanceUntil(() => expect(told.map((m) => m.kind)).toEqual(["chat"]));
    expect(Number.isFinite(told[0]!.ms) && told[0]!.ms >= 0).toBe(true);
    // what it replays after that, and the live line that follows, are not another first event
    await settled();
    expect(told).toHaveLength(1);
  }, TEST);

  it("is told for each kept chat, and only once for each", async () => {
    const sessions = rig(heldBy("s1", "s2"));
    sessions.restore([kept, { ...kept, id: "s2", agentSession: "99999999-2222-4333-8444-555555555555" }]);
    await advanceUntil(() => expect(told).toHaveLength(2));
    await settled();
    expect(told.map((m) => m.kind)).toEqual(["chat", "chat"]);
  }, TEST);

  it("is not told for a chat whose automatic start failed, when a Resume the person presses later brings its first event", async () => {
    const g: Globals = { ...heldBy("s1"), __manutMockLaneUnreachable: true };
    const sessions = rig(g);
    sessions.restore([kept]);
    // the helper cannot be asked, so the chat waits paused with nothing said by it
    await advanceUntil(() => expect(sessions.getState().list[0]).toMatchObject({ status: "exited", paused: true }));
    await settled();
    expect(told).toEqual([]);
    // the person presses Resume once the helper can be asked: that start is theirs, and it is not the app's start to time
    g.__manutMockLaneUnreachable = false;
    await sessions.resume("s1");
    await advanceUntil(() => expect(sessions.getState().list[0]).toMatchObject({ status: "running" }));
    await settled();
    expect(told).toEqual([]);
  }, TEST);

  it("is told for no chat that stays paused or that the person starts", async () => {
    const sessions = rig({ __manutMockAgents: ["claude", "codex"] });
    // a chat that is not kept comes back as it was and starts nothing (the app never starts a saved chat again by itself)
    sessions.restore([{ ...kept, daemonKept: false, running: true }, { ...kept, id: "s2", running: false }]);
    await settled();
    expect(told).toEqual([]);
    // a chat the person starts now speaks, and that is not the app's start
    const id = sessions.draft("claude");
    await sessions.start(id, "hello");
    await advanceUntil(() => expect(sessions.getState().list.find((r) => r.id === id)?.status).toBe("running"));
    await settled();
    expect(told).toEqual([]);
  }, TEST);
});
