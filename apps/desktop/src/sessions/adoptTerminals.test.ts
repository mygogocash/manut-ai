// Item 214 in the page: a page that loads takes up the terminals the app's own process still runs, where its reset used to end them
// (`session_close_all`). The shell's half (a ring of each terminal's output with its modes, kept across the load, and the adoption)
// is tested in Rust with real programs (`sessions/keep.rs`); here a stand-in shell answers, and what is asserted is what the page
// names and asks: which terminals its reset keeps, that it adopts each under the saved name, and that it never keeps one it will not take up.
import { afterEach, beforeEach, expect, test } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { MockHost, type SessionHost } from "./host";
import { TauriHost } from "./host.tauri";
import { plainModes, type DaemonAdopted } from "./term/daemon";
import type { SavedSession } from "../app/resume";
import { closeTerminalTab, onPendingPanelClose, resetTermPanel } from "../terminal/state";
import { exitLocalKeep, registerLocalKeep, resetLocalKeep, type LocalKeepGlobals } from "./localKeepMock";
import { setLang } from "../i18n";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const LOCAL = "local-00000001deadbeef";
const PANEL_LOCAL = "local-00000001cafebabe";
const HELPER = "s12-0123456789abcdef";
const saved = (over: Partial<SavedSession> = {}): SavedSession => ({ id: "s1", agent: "shell", cwd: "/w/project", startedAt: 1, running: true, view: "terminal", daemon: LOCAL, ...over });

beforeEach(() => {
  setLang("en");
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  resetTermPanel();
});

afterEach(() => {
  resetTermPanel();
});

async function rig(rows: SavedSession[], opts: { manual?: boolean; holdReset?: () => Promise<void> } = {}) {
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"] };
  const host: SessionHost = new MockHost(g);
  const resets: { keep?: string[]; terminals?: string[] }[] = [];
  const adopted: string[] = [];
  const closed: number[] = [];
  let nextAdopted = 40;
  host.reset = async (keep?: string[], terminals?: string[]) => {
    resets.push({ keep, terminals });
    if (opts.holdReset) await opts.holdReset();
  };
  host.daemonAdopt = async (id: string): Promise<DaemonAdopted> => {
    adopted.push(id);
    return { id: ++nextAdopted, label: "terminal", folder: "/w/project", cols: 80, rows: 24, startedAtMs: 1, dropped: 0, running: true, modes: plainModes(), replay: new TextEncoder().encode("still here\r\n") };
  };
  host.close = async (id: number) => {
    closed.push(id);
    return true;
  };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  sessions.restore(rows, opts.manual);
  await new Promise<void>((done) => setTimeout(done, 0));
  await new Promise<void>((done) => setTimeout(done, 0));
  return { sessions, resets, adopted, closed };
}

// The adoption itself runs when a row's terminal is mounted, which a store test has no view for: it is tested in `adopt.test.ts`, over a
// real xterm, with the app's own name as with the helper's.
test("a load names the app's own terminals its rows will take up", async () => {
  const t = await rig([saved()]);
  expect(t.resets).toHaveLength(1);
  expect(t.resets[0].terminals).toEqual([LOCAL]);
  expect(t.resets[0].keep ?? []).toEqual([]);
  // the row is starting, to take it up, and is not shown ended or paused meanwhile
  expect(t.sessions.getState().list.find((r) => r.id === "s1")).toMatchObject({ status: "starting" });
});

test("a row whose adoption is pending keeps the terminal's name, so a snapshot saved now still names it", async () => {
  const t = await rig([saved()]);
  expect(t.sessions.getState().list.find((r) => r.id === "s1")).toMatchObject({ status: "starting", daemon: LOCAL });
});

test("the helper's names are not named to the reset: the helper keeps those whatever a load does", async () => {
  const t = await rig([saved({ daemon: HELPER })]);
  expect(t.resets).toHaveLength(1);
  expect(t.resets[0].terminals).toBeUndefined();
});

test("a row that was not running, or that has no saved name, keeps nothing", async () => {
  const t = await rig([saved({ id: "s1", running: false }), saved({ id: "s2", daemon: undefined })]);
  expect(t.resets).toHaveLength(1);
  expect(t.resets[0].terminals).toBeUndefined();
  expect(t.adopted).toEqual([]);
});

// The shell's own commands, as the page sends them.
class Shell extends TauriHost {
  sent: [string, unknown][] = [];
  constructor(private answers: Record<string, unknown> = {}) {
    super();
  }
  protected override async core() {
    const invoke = async (cmd: string, args?: unknown) => {
      this.sent.push([cmd, args]);
      if (cmd in this.answers) {
        const answer = this.answers[cmd];
        if (answer instanceof Error) throw answer;
        return answer;
      }
      return null;
    };
    return { invoke, Channel: class {} } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}

test("the reset sends the terminals' names to the shell only when there are any", async () => {
  const none = new Shell();
  await none.reset();
  expect(none.sent.filter(([c]) => c === "session_close_all")).toEqual([["session_close_all", undefined]]);
  const some = new Shell();
  await some.reset([], [LOCAL]);
  expect(some.sent.filter(([c]) => c === "session_close_all")).toEqual([["session_close_all", { keep: [LOCAL] }]]);
  // the chats' keep is its own, unchanged
  expect(some.sent.filter(([c]) => c === "chat_close_all")).toEqual([["chat_close_all", undefined]]);
});

test("the name of a terminal comes from the shell, and a shell older than the item, or a refusal, names none", async () => {
  expect(await new Shell({ session_local_name: LOCAL }).sessionLocalName(7)).toBe(LOCAL);
  expect(await new Shell({ session_local_name: null }).sessionLocalName(7)).toBeNull();
  expect(await new Shell({ session_local_name: new Error("command session_local_name not found") }).sessionLocalName(7)).toBeNull();
  expect(await new Shell({ session_local_name: 12 }).sessionLocalName(7)).toBeNull();
});

test("a failed chat cleanup does not reject the reset until the terminals' cleanup has finished", async () => {
  let release: () => void = () => {};
  const shell = new Shell({ chat_close_all: new Error("chat cleanup failed") });
  const core = shell["core"].bind(shell);
  let finished = false;
  shell["core"] = async () => {
    const real = await core();
    const invoke = async (cmd: string, args?: unknown) => {
      if (cmd === "session_close_all") {
        await new Promise<void>((done) => (release = done));
        finished = true;
      }
      return real.invoke(cmd as never, args as never);
    };
    return { ...real, invoke } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  };
  let rejected = false;
  const reset = shell.reset([], [LOCAL]).catch(() => {
    rejected = true;
  });
  await new Promise<void>((done) => setTimeout(done, 5));
  expect(rejected, "the reset rejected while the terminals were still being closed").toBe(false);
  release();
  await reset;
  expect(finished).toBe(true);
  expect(rejected).toBe(true);
});

// Item 214b: closing a kept terminal row before adoption runs ends it on this page, after reset has detached it.
test("closing a kept local terminal row before adoption runs adopts and closes it on this page", async () => {
  const t = await rig([saved()]);
  expect(t.adopted).toEqual([]);
  expect(t.closed).toEqual([]);
  t.sessions.close("s1");
  await new Promise<void>((done) => setTimeout(done, 0));
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(t.adopted).toEqual([LOCAL]);
  expect(t.closed).toEqual([41]);
  expect(t.sessions.getState().list).toEqual([]);
});

test("closing a kept helper terminal row before adoption runs stops it and hides it from orphan offers", async () => {
  const t = await rig([saved({ daemon: HELPER })]);
  t.sessions.close("s1");
  await new Promise<void>((done) => setTimeout(done, 0));
  await new Promise<void>((done) => setTimeout(done, 0));
  expect(t.adopted).toEqual([HELPER]);
  expect(t.closed).toEqual([41]);
  expect(t.sessions.keptIds().has(HELPER)).toBe(true);
});

test("closing a kept terminal row while reset is still in flight waits for reset before closing it", async () => {
  let releaseReset!: () => void;
  const resetGate = new Promise<void>((resolve) => (releaseReset = resolve));
  const t = await rig([saved()], { holdReset: () => resetGate });
  t.sessions.close("s1");
  await new Promise<void>((done) => setTimeout(done, 10));
  // Must not call daemonAdopt before session_close_all has finished detaching the kept terminal.
  expect(t.adopted).toEqual([]);
  expect(t.closed).toEqual([]);
  releaseReset();
  await new Promise<void>((done) => setTimeout(done, 10));
  expect(t.adopted).toEqual([LOCAL]);
  expect(t.closed).toEqual([41]);
});

// Item 214b: bottom panel shells kept locally across a page load are named to reset and stopped if closed pre-adoption.
test("restored bottom panel shells are named to reset even when SESSIONS is empty, and omitted on manual restore", async () => {
  resetTermPanel(JSON.stringify({ tabs: [{ key: 1, cwd: "/w/project", daemon: PANEL_LOCAL }], active: 1 }));
  const normal = await rig([]);
  expect(normal.resets).toHaveLength(1);
  expect(normal.resets[0].terminals).toEqual([PANEL_LOCAL]);

  resetTermPanel(JSON.stringify({ tabs: [{ key: 1, cwd: "/w/project", daemon: PANEL_LOCAL }], active: 1 }));
  const both = await rig([saved()]);
  expect(both.resets[0].terminals).toEqual([LOCAL, PANEL_LOCAL]);

  resetTermPanel(JSON.stringify({ tabs: [{ key: 1, cwd: "/w/project", daemon: PANEL_LOCAL }], active: 1 }));
  const manual = await rig([], { manual: true });
  expect(manual.resets[0].terminals).toBeUndefined();
});

test("closing a restored bottom panel tab before adoption runs stops its kept shell immediately", async () => {
  resetTermPanel(JSON.stringify({ tabs: [{ key: 1, cwd: "/w/project", daemon: PANEL_LOCAL }], active: 1 }));
  const t = await rig([]);
  const off = onPendingPanelClose((daemon) => t.sessions.stopPendingKept(daemon));
  try {
    closeTerminalTab(1);
    await new Promise<void>((done) => setTimeout(done, 10));
    expect(t.adopted).toEqual([PANEL_LOCAL]);
    expect(t.closed).toEqual([41]);
  } finally {
    off();
  }
});

test("stopPendingKept clears closingKept when helper daemonAdopt fails and never marks local ids in closingKept", async () => {
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"] };
  const host: SessionHost = new MockHost(g);
  host.reset = async () => undefined;
  host.daemonAdopt = async () => {
    throw new Error("helper unreachable");
  };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  sessions.restore([saved({ daemon: HELPER }), saved({ id: "s2", daemon: LOCAL })]);
  await new Promise<void>((done) => setTimeout(done, 10));
  sessions.close("s1");
  sessions.close("s2");
  await new Promise<void>((done) => setTimeout(done, 10));
  expect(sessions.keptIds().has(HELPER)).toBe(false);
  expect(sessions.keptIds().has(LOCAL)).toBe(false);
});

test("localKeepMock avoids id collisions after reload and records delayed exits by stable id", () => {
  const g: LocalKeepGlobals = { __manutMockLocalKeep: { boot: "00000001", held: [] } };
  const first = registerLocalKeep(g, 1, "shell", "/work", 80, 24, () => undefined);
  expect(first?.id).toBe("local-0000000100000001");
  resetLocalKeep(g, [first!.id]);
  // After reload, localId restarts at 1 and must not collide with the restored entry.
  const second = registerLocalKeep(g, 1, "shell", "/work", 80, 24, () => undefined);
  expect(second?.id).toBe("local-0000000100000002");
  // Delayed exit on the detached entry (`local === null`) still updates `running` via its stable id.
  exitLocalKeep(g, first!.id, 0);
  expect(g.__manutMockLocalKeep!.held.find((h) => h.id === first!.id)).toMatchObject({ running: false, exitCode: 0 });
});
