// Item 153f: a TERMINALS row whose program the terminal helper kept through a quit takes it up again instead of starting a new one.
// The terminals are the real ones (`createTerminals`) over a real xterm and a stand-in host that stands for the shell's answer to
// `daemon_adopt`: it answers with the replay and the modes, and can let the program's output and its end reach the page before the
// answer does, as the real shell's channel can. What is asserted is what the person sees (the screen, the row, the line on it) and
// what the page asks of the host: it never starts a program for a row the helper has, and never closes one it adopted.
import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { createTerminals, type Adoptable, type TerminalsDeps } from "./terminals";
import type { DaemonAdopted, DaemonHeld } from "./term/daemon";
import { plainModes } from "./term/daemon";
import { dispatchSessionFg } from "./fg";
import { setLang, t } from "../i18n";
import type { SessionHost } from "./host";
import type { SessionRec } from "./agents";
import type { Term } from "./sessionTypes";

const ID = "s12-0123456789abcdef";
const T = 1_800_000_000_000;
const enc = new TextEncoder();
const flush = () => new Promise((r) => setTimeout(r, 10));

interface Heard {
  data: (d: Uint8Array | string) => void;
  exit: (c: number | null) => void;
}

function setup(rec: Partial<SessionRec> = {}, adopt?: Adoptable | null, opts: { adopted?: Partial<DaemonAdopted>; before?: (heard: Heard) => void; gone?: boolean; refused?: string; held?: DaemonHeld[]; enabled?: boolean; bare?: boolean; resizeFails?: boolean; localName?: string | null } = {}) {
  const calls: string[] = [];
  const acks: [number, number][] = [];
  const sizes: [number, number, number][] = [];
  const patches: Partial<SessionRec>[] = [];
  const fgs: [string, string | null][] = [];
  let current: SessionRec = { id: "s9", agent: "claude", cwd: "/w/shop", startedAt: T, status: "starting", view: "terminal", ...rec };
  let status = 0;
  const host = {
    start: async (agent: string) => (calls.push(`start:${agent}`), 7),
    daemonAdopt: async (id: string, data: Heard["data"], exit: Heard["exit"]): Promise<DaemonAdopted> => {
      calls.push(`adopt:${id}`);
      if (opts.gone) throw new Error("gone");
      // the real shell rejects with its error's words, a plain string
      if (opts.refused !== undefined) throw opts.refused;
      opts.before?.({ data, exit });
      return { id: 41, label: "claude", folder: "/w/shop", cols: 100, rows: 30, startedAtMs: T - 1000, dropped: 0, running: true, modes: plainModes(), replay: enc.encode("first line\r\n"), ...opts.adopted };
    },
    daemonStatus: async () => {
      status++;
      return opts.enabled === false ? { enabled: false, state: "off", version: null, sessions: 0, quit: "ask", held: [] } : { enabled: true, state: "running", version: "0.1.1", sessions: 1, quit: "ask", held: opts.held ?? [] };
    },
    // item 214: the shell's name for a terminal the app keeps itself across a page load (null for one it does not)
    sessionLocalName: async (id: number) => (opts.localName !== undefined && calls.push(`name:${id}`), opts.localName ?? null),
    ack: (id: number, bytes: number) => void acks.push([id, bytes]),
    resize: async (id: number, cols: number, rows: number) => {
      sizes.push([id, cols, rows]);
      if (opts.resizeFails) throw new Error("terminal session detached");
    },
    close: async (id: number) => void calls.push(`close:${id}`),
    historyRead: async () => null,
    historySave: async () => {},
  } as unknown as SessionHost;
  // a shell older than the item has neither
  if (opts.bare) {
    delete (host as { daemonAdopt?: unknown }).daemonAdopt;
    delete (host as { daemonStatus?: unknown }).daemonStatus;
    delete (host as { sessionLocalName?: unknown }).sessionLocalName;
  }
  const adopts = new Map<string, Adoptable>(adopt ? [["s9", adopt]] : []);
  const ended: unknown[] = [];
  const closed: string[] = [];
  const deps: TerminalsDeps = {
    host,
    rec: (id) => (id === current.id ? current : undefined),
    patchRec: (_id, p) => {
      patches.push(p);
      current = { ...current, ...p };
    },
    agents: () => [{ id: "claude", label: "Claude Code", mode: "terminal", path: "/bin/claude" }],
    accountOf: () => undefined,
    nameOf: () => "",
    flag: () => false,
    seen: () => {},
    notifyState: () => null,
    tellEnd: (...a) => void ended.push(a),
    setSessionFg: (id, agent) => void fgs.push([id, agent]),
    ready: async () => undefined,
    close: (id) => void closed.push(id),
    graceFinish: () => {},
    terms: new Map(),
    histOf: new Map([["s9", { touch: () => {}, stop: () => {}, flush: () => {} }]]),
    termAgain: new Set(adopt?.auto ? ["s9"] : []),
    histBack: new Set(["s9"]),
    adopts,
  };
  const term = new Terminal({ cols: 80, rows: 24, allowProposedApi: true, logLevel: "off", vtExtensions: { kittyKeyboard: true } } as never);
  const t0 = { term, raw: term, el: new EventTarget() as unknown as HTMLElement, fit: { proposeDimensions: () => ({ cols: 100, rows: 30 }) }, run: 0, closed: false, hostId: null, settle: null, told: null, reflowed: false, keyed: false, heard: false, keyedHeard: false } as unknown as Term;
  const x = createTerminals(deps);
  deps.terms.set("s9", t0);
  const screen = () => Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)?.translateToString(true) ?? "").join("\n");
  return { x, t: t0, term, calls, acks, sizes, patches, fgs, ended, closed, adopts, screen, rec: () => current, statusLooks: () => status, start: () => x.startTerm("s9", t0) };
}

describe("a terminal whose program the helper kept", () => {
  it("takes it up: the replay is its screen, the real size is told to it, and nothing is started or closed", async () => {
    setLang("en");
    const s = setup({}, { daemon: ID, auto: false, closedAt: T - (2 * 3600 + 10 * 60) * 1000 });
    await s.start();
    await flush();
    expect(s.calls).toEqual([`adopt:${ID}`]);
    expect(s.screen()).toContain("first line");
    // the terminal was made at the helper's size, then sent its real one, one column less first so a full-screen program repaints
    expect(s.sizes).toEqual([[41, 99, 30], [41, 100, 30]]);
    expect([s.term.cols, s.term.rows]).toEqual([100, 30]);
    expect(s.t.hostId).toBe(41);
    expect(s.rec()).toMatchObject({ status: "running", daemon: ID, keptSince: T - (2 * 3600 + 10 * 60) * 1000, exitCode: null });
    expect(s.rec().paused).toBeUndefined();
    // it has its own screen back: no dimmed history is shown on top of it
    expect(s.screen()).not.toContain("kept");
  });

  it("gives the row the CLI the app's own terminal already runs, which the watcher will not say again", async () => {
    setLang("en");
    const s = setup({}, { daemon: ID, auto: false }, { adopted: { fg: "claude" } });
    await s.start();
    await flush();
    expect(s.fgs).toEqual([["s9", "claude"]]);
    const none = setup({}, { daemon: ID, auto: false });
    await none.start();
    await flush();
    expect(none.fgs).toEqual([]);
  });

  it("lets a newer foreground change buffered before the watcher registered win over the answer's older snapshot", async () => {
    setLang("en");
    // an id of its own: the page's one watcher table is shared by every test of this file
    // the CLI left the foreground after the helper took its snapshot: the buffered change says none, the snapshot says claude
    const s = setup({}, { daemon: ID, auto: false }, { adopted: { id: 77, fg: "claude" }, before: () => dispatchSessionFg({ id: 77, agent: null }) });
    await s.start();
    await flush();
    expect(s.fgs).toEqual([["s9", "claude"], ["s9", null]]);
  });

  it("draws what the program printed before the answer came after the replay, never before it", async () => {
    const s = setup({}, { daemon: ID, auto: false, closedAt: T - 3_600_000 }, { before: ({ data }) => (data(enc.encode("live one\r\n")), data("live two\r\n")) });
    await s.start();
    await flush();
    const lines = s.screen().split("\n").filter(Boolean);
    expect(lines.slice(0, 3)).toEqual(["first line", "live one", "live two"]);
    // and it is acknowledged to the program once, in order, as for any terminal: the page is not behind
    expect(s.acks.map(([id]) => id)).toEqual([41, 41]);
    expect(s.acks.reduce((n, [, b]) => n + b, 0)).toBe("live one\r\n".length + "live two\r\n".length);
  });

  it("shows a program that ended while the app was closed with its last screen and how it ended, and leaves it on its row", async () => {
    const s = setup({}, { daemon: ID, auto: false, closedAt: T - 5 * 3600 * 1000 }, { before: ({ exit }) => exit(3) });
    await s.start();
    await flush();
    expect(s.screen()).toContain("first line");
    expect(s.screen()).toContain(t("daemon.kept.termEndedExit", { agent: "Claude Code", code: 3 }));
    expect(s.rec()).toMatchObject({ status: "exited", exitCode: 3 });
    // it stays until the person closes it: nothing closes the row or the program, and no notice goes out for an old end
    expect(s.closed).toEqual([]);
    expect(s.calls.some((c) => c.startsWith("close"))).toBe(false);
    expect(s.ended).toEqual([]);
    expect(s.calls.some((c) => c.startsWith("start"))).toBe(false);
  });

  // Item 163p: the line that says "press Return" for a shell that ended is for a page whose Return starts one. A window's display takes no key
  // once the program has ended, so while one holds this terminal's keys the line is left out and the end is still said.
  it("says how to start a shell again when it ended in the main window's hands, and not while a window holds its keys", async () => {
    // a shell program that ends with an error while the page watches, before anything was typed: its row stays, and its screen says so
    const main = setup({ agent: "shell" }, { daemon: ID, auto: false }, { before: ({ exit }) => exit(3) });
    await main.start();
    await flush();
    expect(main.screen()).toMatch(/ended/i);
    expect(main.screen()).toContain("to start a new shell");
    const away = setup({ agent: "shell" }, { daemon: ID, auto: false }, { before: ({ exit }) => exit(3) });
    away.x.ownerFor("s9")!.active = "presentation";
    await away.start();
    await flush();
    expect(away.screen()).toMatch(/ended/i);
    expect(away.screen()).not.toContain("to start a new shell");
  });

  it("sends no size to a program that had ended, and a size that fails is not an error on the screen", async () => {
    const ended = setup({}, { daemon: ID, auto: false, closedAt: T - 5 * 3600 * 1000 }, { adopted: { running: false }, before: ({ exit }) => exit(0) });
    await ended.start();
    await flush();
    expect(ended.sizes).toEqual([]);
    expect(ended.screen()).toContain("first line");
    expect(ended.screen()).not.toMatch(/detached|failed|error/i);
    // a program that ended in the moment between: its size is refused, and the screen says nothing of it
    const racing = setup({}, { daemon: ID, auto: false, closedAt: T - 3_600_000 }, { resizeFails: true });
    await racing.start();
    await flush();
    expect(racing.sizes.length).toBe(2);
    expect(racing.screen()).toContain("first line");
    expect(racing.screen()).not.toMatch(/detached|Error/);
    expect(racing.rec()).toMatchObject({ status: "running" });
  });

  it("says so too when the helper could not know how it ended", async () => {
    const s = setup({}, { daemon: ID, auto: false, closedAt: T - 5 * 3600 * 1000 }, { before: ({ exit }) => exit(null) });
    await s.start();
    await flush();
    expect(s.screen()).toContain(t("daemon.kept.termEnded", { agent: "Claude Code" }));
    expect(s.rec()).toMatchObject({ status: "exited", exitCode: null });
  });

  it("when the helper no longer has it: a row that waited for Resume waits for Resume, and nothing is started", async () => {
    const s = setup({}, { daemon: ID, auto: false, closedAt: T - 60_000 }, { gone: true });
    await s.start();
    await flush();
    expect(s.calls).toEqual([`adopt:${ID}`]);
    expect(s.rec()).toMatchObject({ status: "exited", exitCode: null, paused: true });
    expect(s.t.closed).toBe(true);
    expect(s.rec().daemon).toBeUndefined();
  });

  it("when the helper no longer has it: a row that would have started by itself starts, as a restart always did", async () => {
    const s = setup({ agentSession: "11111111-1111-4111-8111-111111111111" }, { daemon: ID, auto: true, closedAt: T - 60_000 }, { gone: true });
    await s.start().catch(() => undefined);
    await flush();
    expect(s.calls).toEqual([`adopt:${ID}`, "start:claude"]);
  });

  it("when the helper cannot be reached, even a row that would have started by itself waits, paused, says why, and starts nothing", async () => {
    setLang("en");
    for (const refused of ["terminal helper unavailable", "closing", "not a kept terminal"]) {
      const s = setup({ agentSession: "11111111-1111-4111-8111-111111111111", daemon: ID }, { daemon: ID, auto: true, closedAt: T - 60_000 }, { refused });
      await s.start().catch(() => undefined);
      await flush();
      // no `claude --resume` beside a kept copy that may still be writing the conversation
      expect(s.calls, refused).toEqual([`adopt:${ID}`]);
      expect(s.rec(), refused).toMatchObject({ status: "exited", exitCode: null, paused: true, daemon: ID, error: t("daemon.kept.unreachable") });
      expect(s.t.closed).toBe(true);
      // and a Resume asks the helper again before anything else
      expect(s.adopts.get("s9")).toEqual({ daemon: ID, auto: true, closedAt: T - 60_000 });
      await s.start().catch(() => undefined);
      await flush();
      expect(s.calls, refused).toEqual([`adopt:${ID}`, `adopt:${ID}`]);
    }
  });

  it("a Shell row's shell is one the helper may keep, unlike the bottom panel's (item 153f)", async () => {
    const g = globalThis as { __manutShellCalls?: { op: string; kept?: true }[] };
    g.__manutShellCalls = [];
    const s = setup({ agent: "shell" });
    await s.start().catch(() => undefined);
    await flush();
    expect(g.__manutShellCalls.filter((c) => c.op === "start").map((c) => c.kept)).toEqual([true]);
  });

  it("adopts a row once: a second start of the same terminal starts a program as it always did", async () => {
    const s = setup({}, { daemon: ID, auto: false });
    await s.start();
    expect(s.adopts.size).toBe(0);
    await s.start().catch(() => undefined);
    expect(s.calls.filter((c) => c.startsWith("adopt"))).toHaveLength(1);
  });

  it("the person's first key ends the line that says how long it ran without them", async () => {
    const s = setup({}, { daemon: ID, auto: false, closedAt: T - 3_600_000 });
    await s.start();
    await flush();
    expect(s.rec().keptSince).toBeDefined();
    s.x.pressed("s9", s.t);
    expect(s.rec().keptSince).toBeUndefined();
  });

  // Item 214b: closing a row while its adoption is in flight stops the adopted terminal as soon as daemonAdopt answers.
  it("closes an adopted terminal immediately when its row is closed while adoption is in flight", async () => {
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    // Drive createTerminals directly with a daemonAdopt that pauses on `gate` until disposeTerm closes the row.
    const term = new Terminal({ cols: 80, rows: 24, allowProposedApi: true, logLevel: "off" } as never);
    const el = Object.assign(new EventTarget(), { remove() {} }) as unknown as HTMLElement;
    const t0 = { term, raw: term, el, fit: { proposeDimensions: () => ({ cols: 80, rows: 24 }) }, run: 0, closed: false, hostId: null, settle: null, told: null, reflowed: false, keyed: false, heard: false, keyedHeard: false, undo: () => undefined } as unknown as Term;
    const adopts = new Map<string, Adoptable>([["s9", { daemon: "local-00000001deadbeef", auto: false }]]);
    let current: SessionRec = { id: "s9", agent: "shell", cwd: "/w/shop", startedAt: T, status: "starting", view: "terminal" };
    const host = {
      daemonAdopt: async (id: string): Promise<DaemonAdopted> => {
        calls.push(`adopt:${id}`);
        await gate;
        return { id: 77, label: "shell", folder: "/w/shop", cols: 80, rows: 24, startedAtMs: T, dropped: 0, running: true, modes: plainModes(), replay: enc.encode("bye\r\n") };
      },
      ack: () => {},
      resize: async () => {},
      close: async (id: number) => void calls.push(`close:${id}`),
      historyRead: async () => null,
      historySave: async () => {},
    } as unknown as SessionHost;
    const deps: TerminalsDeps = {
      host,
      rec: (id) => (id === current.id ? current : undefined),
      patchRec: (_id, p) => (current = { ...current, ...p }),
      agents: () => [],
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
      terms: new Map([["s9", t0]]),
      histOf: new Map(),
      termAgain: new Set(),
      histBack: new Set(),
      adopts,
    };
    const x = createTerminals(deps);
    const adopting = x.startTerm("s9", t0);
    await flush();
    expect(calls).toEqual(["adopt:local-00000001deadbeef"]);
    // Row closed before daemonAdopt resolves: disposeTerm marks t0 closed and deletes it from terms.
    x.disposeTerm("s9");
    release();
    await adopting;
    await flush();
    expect(calls).toEqual(["adopt:local-00000001deadbeef", "close:77"]);
    expect(adopts.size).toBe(0);
  });
});

describe("a terminal the page started", () => {
  const started = (hostId: number): DaemonHeld => ({ id: ID, label: "claude", folder: "/w/shop", startedAtMs: T, cols: 80, rows: 24, running: true, exitCode: null, attached: true, local: hostId });

  it("learns the helper's name for it when the helper holds it, so the next load can take it up", async () => {
    const s = setup({}, null, { held: [started(7)] });
    await s.start();
    await flush();
    expect(s.calls).toEqual(["start:claude"]);
    expect(s.rec().daemon).toBe(ID);
  });

  // Item 214: a terminal the helper does not hold is the app's own, and the app keeps it through a page load under a name of its own.
  const LOCAL = "local-00000001deadbeef";
  it("learns the app's own name for it when the helper does not hold it, so a page load can take it up", async () => {
    const s = setup({}, null, { held: [started(8)], localName: LOCAL });
    await s.start();
    await flush();
    expect(s.calls).toEqual(["start:claude", "name:7"]);
    expect(s.rec().daemon).toBe(LOCAL);
  });

  it("learns the app's own name with the helper off, and the helper's name wins when it holds the terminal", async () => {
    const off = setup({}, null, { enabled: false, localName: LOCAL });
    await off.start();
    await flush();
    expect(off.rec().daemon).toBe(LOCAL);
    const helper = setup({}, null, { held: [started(7)], localName: LOCAL });
    await helper.start();
    await flush();
    expect(helper.rec().daemon).toBe(ID);
    expect(helper.calls).toEqual(["start:claude"]);
  });

  it("saves no name the shell does not make, nor one that is not a name at all", async () => {
    const none = setup({}, null, { localName: null });
    await none.start();
    await flush();
    expect(none.rec().daemon).toBeUndefined();
    const odd = setup({}, null, { localName: "../../etc" });
    await odd.start();
    await flush();
    expect(odd.rec().daemon).toBeUndefined();
  });

  it("takes up a terminal the app kept under its own name through the one adoption path, and says nothing of a helper", async () => {
    const s = setup({}, { daemon: LOCAL, auto: false }, { enabled: false });
    await s.start();
    await flush();
    expect(s.calls).toEqual([`adopt:${LOCAL}`]);
    expect(s.screen()).toContain("first line");
    expect(s.rec()).toMatchObject({ status: "running", daemon: LOCAL });
    // a terminal the app no longer holds (a restart of the app) is `gone`, and the row does what a restart always did
    const gone = setup({}, { daemon: LOCAL, auto: false }, { gone: true, enabled: false });
    await gone.start();
    await flush();
    expect(gone.calls).toEqual([`adopt:${LOCAL}`]);
    expect(gone.rec()).toMatchObject({ status: "exited", paused: true });
  });

  it("learns nothing when the helper holds a different terminal, or when the switch is off, and then asks no more", async () => {
    const other = setup({}, null, { held: [started(8)] });
    await other.start();
    await flush();
    expect(other.rec().daemon).toBeUndefined();
    const off = setup({}, null, { enabled: false });
    await off.start();
    await flush();
    expect(off.rec().daemon).toBeUndefined();
    expect(off.statusLooks()).toBe(1);
    await off.start();
    await flush();
    expect(off.statusLooks(), "the switch is known to be off: no look per start").toBe(1);
  });

  it("starts exactly as before on a shell that says nothing of a helper", async () => {
    const s = setup({}, null, { bare: true });
    await s.start();
    await flush();
    expect(s.calls).toEqual(["start:claude"]);
    expect(s.rec().daemon).toBeUndefined();
    expect(s.patches.every((p) => !("daemon" in p))).toBe(true);
  });
});
