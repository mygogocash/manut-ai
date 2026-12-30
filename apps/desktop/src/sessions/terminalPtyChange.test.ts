// Producer-side PTY id notification (`onPtyChange`, item 270b): verifies `createTerminals` notifies subscribers whenever
// `t.hostId` changes on `startTerm` (including `ofChat: true` terminals where `patchRec` is skipped), `adoptKept`, and
// `disposeTerm`, and stays silent when `hostId` is unchanged.
import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTerminals, type Adoptable, type TerminalsDeps } from "./terminals";
import { plainModes, type DaemonAdopted } from "./term/daemon";
import type { SessionRec } from "./agents";
import type { SessionHost } from "./host";
import type { Term } from "./sessionTypes";

const T = 1_800_000_000_000;
const ends: (() => void)[] = [];

afterEach(() => {
  for (const end of ends.splice(0)) end();
});

function makeTerm(host: SessionHost, hostId: number | null = null): Term {
  const term = new Terminal({ cols: 80, rows: 24, allowProposedApi: true, logLevel: "off" } as never);
  ends.push(() => term.dispose());
  const el = new EventTarget() as unknown as HTMLDivElement;
  (el as unknown as { remove: () => void }).remove = () => undefined;
  return {
    term,
    raw: term,
    fit: { proposeDimensions: () => ({ cols: 80, rows: 24 }) },
    el,
    hostId,
    closed: false,
    undo: () => undefined,
    told: null,
    reflowed: false,
    settle: null,
    io: host,
    run: 0,
    keyed: false,
    heard: false,
    keyedHeard: false,
  } as unknown as Term;
}

function setup(opts: {
  rec?: Partial<SessionRec>;
  agentMode?: "chat" | "terminal";
  startIds?: number[];
  adopt?: Adoptable;
  adoptedId?: number;
} = {}) {
  const patches: Partial<SessionRec>[] = [];
  const startQueue = [...(opts.startIds ?? [19])];
  let current: SessionRec = {
    id: "s1",
    agent: "claude",
    cwd: "/w/app",
    startedAt: T,
    status: "running",
    view: "terminal",
    ...opts.rec,
  };
  const onPtyChange = vi.fn();
  const host = {
    start: async () => startQueue.shift() ?? 99,
    daemonAdopt: async (): Promise<DaemonAdopted> => ({
      id: opts.adoptedId ?? 41,
      label: "claude",
      folder: "/w/app",
      cols: 80,
      rows: 24,
      startedAtMs: T - 1000,
      dropped: 0,
      running: true,
      modes: plainModes(),
      replay: new Uint8Array(),
    }),
    daemonStatus: async () => ({ enabled: false, state: "off", version: null, sessions: 0, quit: "ask", held: [] }),
    sessionLocalName: async () => null,
    ack: () => {},
    resize: async () => {},
    close: async () => {},
    write: async () => {},
    historyRead: async () => null,
    historySave: async () => {},
  } as unknown as SessionHost;
  const adopts = new Map<string, Adoptable>(opts.adopt ? [[current.id, opts.adopt]] : []);
  const deps: TerminalsDeps = {
    host,
    rec: (id) => (id === current.id ? current : undefined),
    patchRec: (_id, p) => {
      patches.push(p);
      current = { ...current, ...p };
    },
    agents: () => [{ id: "claude", label: "Claude Code", mode: opts.agentMode ?? "chat", path: "/bin/claude" }],
    accountOf: () => undefined,
    nameOf: () => "",
    flag: () => false,
    seen: () => {},
    notifyState: () => null,
    tellEnd: () => {},
    setSessionFg: () => {},
    ready: async () => undefined,
    close: () => {},
    graceFinish: () => {},
    terms: new Map(),
    histOf: new Map([[current.id, { touch: () => {}, stop: () => {}, flush: () => {} }]]),
    termAgain: new Set(),
    histBack: new Set(),
    adopts,
    onPtyChange,
  };
  const terminals = createTerminals(deps);
  return { terminals, deps, host, patches, onPtyChange };
}

describe("createTerminals onPtyChange notifications (item 270b)", () => {
  it("fires on startTerm for an ofChat terminal (even though patchRec is skipped), stays silent on unchanged null -> null, and fires on reset + restart", async () => {
    const { terminals, deps, host, patches, onPtyChange } = setup({
      agentMode: "chat",
      startIds: [19, 23],
    });
    const t = makeTerm(host, null);
    deps.terms.set("s1", t);

    await terminals.startTerm("s1", t);
    expect(t.hostId).toBe(19);
    // ofChat: true skips patchRec, yet onPtyChange still fired once (silent on initial null -> null reset).
    expect(patches).toEqual([]);
    expect(onPtyChange).toHaveBeenCalledTimes(1);

    // Restarting from hostId 19 resets 19 -> null (1 notification) and assigns null -> 23 (1 notification).
    await terminals.startTerm("s1", t);
    expect(t.hostId).toBe(23);
    expect(onPtyChange).toHaveBeenCalledTimes(3);
  });

  it("fires on adoptKept when a kept terminal's hostId attaches and stays silent on unchanged null -> null", async () => {
    const { terminals, deps, host, onPtyChange } = setup({
      agentMode: "terminal",
      adopt: { daemon: "s12-0123456789abcdef", auto: true },
      adoptedId: 41,
    });
    const t = makeTerm(host, null);
    deps.terms.set("s1", t);

    await terminals.startTerm("s1", t);
    expect(t.hostId).toBe(41);
    expect(onPtyChange).toHaveBeenCalledTimes(1);
  });

  it("fires on disposeTerm only when the disposed terminal held a non-null hostId", () => {
    const { terminals, deps, host, onPtyChange } = setup();
    const active = makeTerm(host, 41);
    const unstarted = makeTerm(host, null);
    deps.terms.set("s1", active);
    deps.terms.set("s2", unstarted);

    terminals.disposeTerm("s2");
    expect(deps.terms.has("s2")).toBe(false);
    expect(onPtyChange).not.toHaveBeenCalled();

    terminals.disposeTerm("s1");
    expect(deps.terms.has("s1")).toBe(false);
    expect(onPtyChange).toHaveBeenCalledTimes(1);
  });
});
