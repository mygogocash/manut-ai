// Item 214 in the page: a page that loads takes up the terminals the app's own process still runs, where its reset used to end them
// (`session_close_all`). The shell's half (a ring of each terminal's output with its modes, kept across the load, and the adoption)
// is tested in Rust with real programs (`sessions/keep.rs`); here a stand-in shell answers, and what is asserted is what the page
// names and asks: which terminals its reset keeps, that it adopts each under the saved name, and that it never keeps one it will not take up.
import { beforeEach, expect, test } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { MockHost, type SessionHost } from "./host";
import { TauriHost } from "./host.tauri";
import { plainModes, type DaemonAdopted } from "./term/daemon";
import type { SavedSession } from "../app/resume";
import { setLang } from "../i18n";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const LOCAL = "local-00000001deadbeef";
const HELPER = "s12-0123456789abcdef";
const saved = (over: Partial<SavedSession> = {}): SavedSession => ({ id: "s1", agent: "shell", cwd: "/w/project", startedAt: 1, running: true, view: "terminal", daemon: LOCAL, ...over });

beforeEach(() => {
  setLang("en");
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

async function rig(rows: SavedSession[]) {
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"] };
  const host: SessionHost = new MockHost(g);
  const resets: { keep?: string[]; terminals?: string[] }[] = [];
  const adopted: string[] = [];
  host.reset = async (keep?: string[], terminals?: string[]) => {
    resets.push({ keep, terminals });
  };
  host.daemonAdopt = async (id: string): Promise<DaemonAdopted> => {
    adopted.push(id);
    return { id: 41, label: "terminal", folder: "/w/project", cols: 80, rows: 24, startedAtMs: 1, dropped: 0, running: true, modes: plainModes(), replay: new TextEncoder().encode("still here\r\n") };
  };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  sessions.restore(rows);
  await new Promise<void>((done) => setTimeout(done, 0));
  await new Promise<void>((done) => setTimeout(done, 0));
  return { sessions, resets, adopted };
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
