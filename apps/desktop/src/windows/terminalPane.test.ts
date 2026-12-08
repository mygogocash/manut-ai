// A bottom-panel pane's shell shown in the second window (item 163k), end to end over the fake shell host: the panel's own `terms.ts` (its
// real record, owner and wiring, with a real unopened xterm), the real placeholder state of `terminal/state.ts`, the real mover and binding
// on main's side and the real display on the window's side. Four things must hold, and each case ends on the host's own books:
//   1. a pane is named by its tab and its own id, which are never read as a session's id (the typed target, `paneOwner`);
//   2. a split slot returns where it was (the layout is the one it was, the pane's terminal is the very one);
//   3. a move never starts a shell (`shell_start` is the host's `start`: one call, at the pane's first mount, and no more);
//   4. disposing a window never closes a shell (the host's `close` is called only for the pane's own close, once).
import type { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  /** The shell host's books: every call the panel's terminal makes of it, in order. */
  const shell = {
    starts: [] as { cwd: string | null; cols: number; rows: number; script?: unknown; kept?: boolean | "local" }[],
    outs: [] as ((d: Uint8Array | string) => void)[],
    exits: [] as ((code: number | null) => void)[],
    writes: [] as [number, string][],
    resizes: [] as [number, number, number][],
    acks: [] as [number, number][],
    closes: [] as number[],
    fits: 0,
    /** printed by the shell before `start` answers, as a shell that is quick does: the page has no id for it yet */
    printOnStart: null as string | null,
    /** `start` waits for this before it answers, so the page's size can change while a shell starts */
    gate: null as Promise<void> | null,
  };
  /** every xterm made while the test runs: the panel's panes, and the second window's copies after them */
  return { shell, made: [] as Terminal[] };
});

vi.mock("../terminal/host", () => ({
  getShellHost: () => ({
    start: async (cwd: string | null, cols: number, rows: number, onData: (d: Uint8Array | string) => void, onExit: (code: number | null) => void, _shell?: string, script?: unknown, kept?: boolean | "local") => {
      h.shell.starts.push({ cwd, cols, rows, script, kept });
      h.shell.outs.push(onData);
      h.shell.exits.push(onExit);
      if (h.shell.printOnStart !== null) onData(h.shell.printOnStart);
      if (h.shell.gate) await h.shell.gate;
      return { id: 100 + h.shell.starts.length, cwd: cwd ?? "/home/you" };
    },
    write: async (id: number, data: string) => void h.shell.writes.push([id, data]),
    resize: async (id: number, cols: number, rows: number) => void h.shell.resizes.push([id, cols, rows]),
    ack: (id: number, bytes: number) => void h.shell.acks.push([id, bytes]),
    close: async (id: number) => void h.shell.closes.push(id),
  }),
}));
// a real xterm that is never opened (the owner's own tests use one too): there is no page to open it in
vi.mock("@xterm/xterm", async (importOriginal) => {
  const real = await importOriginal<typeof import("@xterm/xterm")>();
  return {
    ...real,
    Terminal: class extends real.Terminal {
      constructor(options?: ConstructorParameters<typeof real.Terminal>[0]) {
        super(options);
        h.made.push(this);
      }
      open() {}
      focus() {}
    },
  };
});
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { activate() {} dispose() {} fit() { h.shell.fits++; } } }));
vi.mock("../sessions/term/engine", async (importOriginal) => ({ ...(await importOriginal<typeof import("../sessions/term/engine")>()), afterOpen: () => () => undefined }));
vi.mock("../sessions/term/fonts", () => ({ termFontsReady: async () => undefined }));
vi.mock("../sessions/term/look", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../sessions/term/look")>()),
  applyLook() {},
  termOptions: () => ({ cols: 60, rows: 12, scrollback: 200, allowProposedApi: true, vtExtensions: { kittyKeyboard: true } }),
}));
vi.mock("../sessions/term/themes", () => ({ termTheme: () => ({}) }));
vi.mock("../sessions/term/settings", () => ({ readTermSettings: () => ({}), onTermSettings: () => () => undefined }));
vi.mock("../sessions/term/engine-paths", () => ({ setTermFolder() {} }));
vi.mock("../sessions/term/engine-marks", () => ({ onCwd: () => () => undefined }));
vi.mock("../sessions/term/history", () => ({ trackHistory: () => ({ touch() {}, stop() {} }), forgetHistory() {}, restoredText: async () => "" }));
vi.mock("../sessions/fg", () => ({ onSessionFg: () => () => undefined }));
vi.mock("../sessions/host", () => ({ getHost: () => ({ saveFile: async (_id: string, name: string) => `/saved/${name}`, removeFiles: async () => undefined }) }));

import { PICTURE_EVENT } from "../sessions/term/engine";
import { createViewClient } from "./viewClient";
import { assignedTo, FakeShell, lane } from "./testkit";
import { bindTerminalOwner } from "./terminalBinding";
import { createTerminalDisplay } from "./terminalDisplay";
import { createTerminalMover, type TerminalMover } from "./terminalMove";
import { followPlacement } from "./panePlacement";
import { rowsOf, until as waitUntil } from "./termkit";
import { sameTarget, type Target, type TerminalTarget } from "./protocol";
import { addTerminalTab, closePane, getTermPanel, resetTermPanel, splitPane } from "../terminal/state";
import { attachTerm, disposeTerm, dropOnPane, paneOwner, showTerm } from "../terminal/terms";
import { panesOf } from "../terminal/layout";

// A real xterm, real timers and dynamic imports run here, and a runner under load is slow: every wait and every test gets room for it, so a
// slow machine is a slow pass and not a failure (what each case asserts is the host's own books, which do not depend on the time taken).
vi.setConfig({ testTimeout: 30_000 });
const until = (fn: () => boolean, what?: string, ms = 15_000) => waitUntil(fn, what, ms);
const eventually = (fn: () => void) => vi.waitFor(fn, { timeout: 15_000, interval: 10 });

/** The page's stand-in for an element: just what `terms.ts` reads of one. */
class Box extends EventTarget {
  className = "";
  clientWidth = 600;
  clientHeight = 200;
  isConnected = true;
  child: Box | null = null;
  parentElement: Box | null = null;
  appendChild(el: Box) {
    this.child = el;
    el.parentElement = this;
  }
  removeChild(el: Box) {
    if (this.child === el) this.child = null;
    el.parentElement = null;
  }
  remove() {
    this.parentElement?.removeChild(this);
  }
}

const cleanups: (() => void)[] = [];
beforeEach(() => {
  resetTermPanel();
  for (const list of [h.shell.starts, h.shell.outs, h.shell.exits, h.shell.writes, h.shell.resizes, h.shell.acks, h.shell.closes, h.made]) list.length = 0;
  h.shell.fits = 0;
  h.shell.printOnStart = null;
  h.shell.gate = null;
  // the panel's state reads where the keyboard was when it opens (`activeElement`), and the page's own element class
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("document", { createElement: () => new Box(), activeElement: null });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => {
  try {
    for (const dispose of cleanups.splice(0).reverse()) dispose();
  } finally {
    // what the panel's own effect does for a pane that left the tab list (a pane whose shell ended closed itself): no terminal outlives its test
    for (let paneId = 1; paneId <= 12; paneId++) disposeTerm(paneId);
    resetTermPanel();
    vi.unstubAllGlobals();
  }
});

const pane = (tabId: number, paneId: number): TerminalTarget => ({ kind: "panel-pane", tabId, paneId });
const bytes = (text: string) => new TextEncoder().encode(text).length;

/** What a pane's view does: puts the pane's terminal into a box, once xterm has loaded, and takes it out again. Returns the detach. */
async function mount(paneId: number, want: string | null = "/work") {
  const box = new Box();
  const detach = attachTerm(paneId, want, box as unknown as HTMLElement, "dark");
  cleanups.push(detach);
  return { box, detach };
}
/** The panel's first tab, with its pane mounted and its shell started. */
async function firstPane() {
  addTerminalTab();
  const view = await mount(1);
  await eventually(() => expect(h.shell.starts).toHaveLength(1));
  await eventually(() => expect(paneOwner(1, 1)).not.toBeNull());
  return view;
}
const print = (index: number, text: string) => h.shell.outs[index](text);
const typedInMain = (paneIndex: number, data: string) => h.made[paneIndex].input(data, true);

/** The mover over the panel's own owners, with a fake shell and a real display for each window it makes, and the panel's placeholder
 *  following it as `owner.ts` wires it. */
function movers() {
  const shells = new Map<string, FakeShell>();
  const opened: Target[] = [];
  const closed: Target[] = [];
  const displays: ReturnType<typeof createTerminalDisplay>[] = [];
  let held: Target | null = null;
  const key = (t: Target) => JSON.stringify(t);
  const mover: TerminalMover = createTerminalMover({
    owner: (t) => (t.kind === "panel-pane" ? paneOwner(t.tabId, t.paneId) : null),
    open: async (t) => {
      opened.push(t);
      if (held) throw new Error("a window is registered already");
      held = t;
      const shell = new FakeShell(assignedTo(t));
      shells.set(key(t), shell);
      const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
      const display = createTerminalDisplay(client, {}, { settleMs: 5, retryMs: 60 });
      displays.push(display);
      await client.connect();
      cleanups.push(() => {
        display.stop();
        client.stop();
      });
      return { label: "secondary", role: "secondary", target: t, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
    },
    close: async (t) => {
      closed.push(t);
      if (held && sameTarget(held, t)) held = null;
    },
    bind: async (role, owner, options) => {
      const shell = shells.get(key(role.target!))!;
      return bindTerminalOwner(shell.assigned, shell.bridgeFor("main"), owner, { keepaliveMs: 40, pollMs: 15, stallMs: 400, ...options });
    },
  });
  const unfollow = followPlacement(mover);
  cleanups.push(() => {
    unfollow();
    void mover.back();
  });
  return { mover, opened, closed, displays, shellOf: (t: Target) => shells.get(key(t))! };
}
const live = (display: ReturnType<typeof createTerminalDisplay>) => until(() => display.getSnapshot().kind === "live", "the window to show the pane");
const awayPanes = () => getTermPanel().tabs.flatMap((t) => t.panes.filter((p) => p.away).map((p) => [t.key, p.id]));

describe("a panel pane's shell, in the panel", () => {
  it("runs through the pane's owner as a TERMINALS terminal's does: the person's keys, the size it was started at, and the credit for its output", async () => {
    await firstPane();
    // The shell was asked for once, at the size the panel's terminal had, and kept locally in the app across page reloads rather than in the helper (item 214b).
    expect(h.shell.starts).toEqual([{ cwd: "/work", cols: 60, rows: 12, script: undefined, kept: "local" }]);
    const text = "hello\r\n\x1b[32mgreen\x1b[0m\r\n한글";
    print(0, text);
    await until(() => rowsOf(h.made[0])[0] === "hello", "the output to be drawn");
    // acknowledged once, after it was parsed, to the shell that printed it, and with its UTF-8 size
    await until(() => h.shell.acks.length === 1, "the credit");
    expect(h.shell.acks).toEqual([[101, bytes(text)]]);
    // the person's keys reach the shell through the owner
    typedInMain(0, "ls");
    await until(() => h.shell.writes.length === 1, "the keys");
    expect(h.shell.writes).toEqual([[101, "ls"]]);
    // it was started at the size it has, so nobody tells it that size again
    expect(h.shell.resizes).toEqual([]);
    expect(h.shell.closes).toEqual([]);
  });

  it("credits what the shell printed before the host had named it once, when the id is known: not before, and not twice", async () => {
    // the host has not answered yet, and the shell has printed: the page draws it and owes the credit, which it has no shell to give
    let release!: () => void;
    h.shell.gate = new Promise<void>((resolve) => (release = resolve));
    h.shell.printOnStart = "early";
    addTerminalTab();
    await mount(1);
    await eventually(() => expect(paneOwner(1, 1)).not.toBeNull());
    await until(() => rowsOf(h.made[0])[0] === "early", "the early output to be drawn");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.shell.acks).toEqual([]);
    // the id arrives: what was owed is acknowledged to that shell, once
    release();
    await until(() => h.shell.acks.length >= 1, "the owed credit");
    print(0, "later");
    await until(() => h.shell.acks.length >= 2, "the credit");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.shell.acks).toEqual([[101, bytes("early")], [101, bytes("later")]]);
  });

  it("tells a shell the size the panel became while it was starting, once it has an id, and not before", async () => {
    let release!: () => void;
    h.shell.gate = new Promise<void>((resolve) => (release = resolve));
    addTerminalTab();
    await mount(1);
    await eventually(() => expect(h.shell.starts).toHaveLength(1));
    // the panel was fitted while the shell was starting: its settle passes with no shell to tell
    h.made[0].resize(50, 10);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(h.shell.resizes).toEqual([]);
    release();
    await until(() => h.shell.resizes.length === 1, "the size to reach the shell");
    expect(h.shell.resizes).toEqual([[101, 50, 10]]);
  });

  it("tells a shell a size the panel changed to after it started, once the drag settles", async () => {
    await firstPane();
    h.made[0].resize(40, 8);
    h.made[0].resize(44, 9);
    await until(() => h.shell.resizes.length === 1, "the settled size");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(h.shell.resizes).toEqual([[101, 44, 9]]);
  });

  it("ends a copy of its screen when a picture is placed in it, as a TERMINALS terminal does, and does nothing when none is shown", async () => {
    const view = await firstPane();
    const owner = paneOwner(1, 1)!;
    const g = owner.generation;
    // no display: a picture placed changes nothing
    view.box.child!.dispatchEvent(new Event(PICTURE_EVENT));
    expect(owner.generation).toBe(g);
    const m = movers();
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    await live(m.displays[0]);
    const shown = owner.generation;
    view.box.child!.dispatchEvent(new Event(PICTURE_EVENT));
    expect(owner.generation).toBeGreaterThan(shown);
  });
});

describe("a panel pane named by its tab and its own id", () => {
  it("is found only in the tab that holds it: a tab's key and a pane's id overlap, and a session's id is never one of them", async () => {
    addTerminalTab(); // tab 1, pane 1
    addTerminalTab(); // tab 2, pane 2
    splitPane("right"); // pane 3, in the tab in front (tab 2)
    addTerminalTab(); // tab 3, pane 4
    for (const paneId of [1, 2, 3, 4]) await mount(paneId);
    await eventually(() => expect(h.shell.starts).toHaveLength(4));
    await eventually(() => expect(paneOwner(3, 4)).not.toBeNull());
    expect(getTermPanel().tabs.map((t) => [t.key, t.panes.map((p) => p.id)])).toEqual([[1, [1]], [2, [2, 3]], [3, [4]]]);
    const owners = new Map<string, unknown>();
    for (const [tab, paneId] of [[1, 1], [2, 2], [2, 3], [3, 4]]) {
      const owner = paneOwner(tab, paneId);
      expect(owner, `${tab}/${paneId}`).not.toBeNull();
      owners.set(`${tab}/${paneId}`, owner);
    }
    expect(new Set(owners.values()).size).toBe(4);
    // the same numbers read the other way round, or under another tab, name nothing
    for (const [tab, paneId] of [[2, 1], [1, 2], [3, 3], [3, 2], [4, 4], [4, 3], [0, 0], [1, 9]]) expect(paneOwner(tab, paneId), `${tab}/${paneId}`).toBeNull();
    // a pane that was closed is not found any more, though its number was a tab's
    closePane(3);
    disposeTerm(3);
    expect(paneOwner(2, 3)).toBeNull();
  });

  it("is carried by the binding as a session's terminal is, and a lane's target is the one kind it refuses", async () => {
    await firstPane();
    const owner = paneOwner(1, 1)!;
    const shell = new FakeShell(assignedTo(lane("lane-1")));
    await expect(bindTerminalOwner(shell.assigned, shell.bridgeFor("main"), owner, {})).rejects.toThrow("terminal_required");
    for (const target of [pane(1, 1), { kind: "session-terminal", sessionId: "1" } as const]) {
      const ok = new FakeShell(assignedTo(target));
      const binding = await bindTerminalOwner(ok.assigned, ok.bridgeFor("main"), owner, { keepaliveMs: 40, pollMs: 15, stallMs: 400 });
      await binding.stop();
    }
    expect(h.shell.closes).toEqual([]);
  });

  it("is shown beside a session of the same number without either being taken for the other", async () => {
    await firstPane();
    const m = movers();
    // a session "1" has no owner here (this mover knows only the panel's): asking for it opens nothing, and the pane is still its own
    expect(await m.mover.show({ kind: "session-terminal", sessionId: "1" })).toMatchObject({ ok: false, reason: "closed" });
    expect(m.opened).toEqual([]);
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    expect(m.mover.shown()).toEqual(pane(1, 1));
    expect(m.opened).toEqual([pane(1, 1)]);
  });
});

describe("a pane moved to the second window", () => {
  it("starts no shell: the shell is the one it had, its screen is what the window shows, and the placeholder is its slot", async () => {
    await firstPane();
    print(0, "hello\r\n");
    await until(() => rowsOf(h.made[0])[0] === "hello", "the output");
    const m = movers();
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    await live(m.displays[0]);
    expect(rowsOf(m.displays[0].presentation.term)[0]).toBe("hello");
    expect(awayPanes()).toEqual([[1, 1]]);
    // what the shell prints while it is there is shown there, and credited once by the main window
    print(0, "more\r\n");
    await until(() => rowsOf(m.displays[0].presentation.term).includes("more"), "the output to reach the window");
    expect(h.shell.acks.map(([, n]) => n)).toEqual([bytes("hello\r\n"), bytes("more\r\n")]);
    // and what is typed there reaches the shell once, while the page's own keys are refused
    m.displays[0].presentation.term.input("window", true);
    await until(() => h.shell.writes.length === 1, "the window's keys");
    typedInMain(0, "page");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(h.shell.writes).toEqual([[101, "window"]]);
    // no shell was started by showing it, and none was closed
    expect(h.shell.starts).toHaveLength(1);
    expect(h.shell.closes).toEqual([]);
    await m.mover.back();
    expect(awayPanes()).toEqual([]);
    typedInMain(0, "m");
    await until(() => h.shell.writes.length === 2, "the page's keys");
    expect(h.shell.writes[1]).toEqual([101, "m"]);
    // once it is back, in the box the placeholder left, and shown again, still the same shell
    expect(h.shell.starts).toHaveLength(1);
    expect(h.shell.closes).toEqual([]);
  });

  it("comes back to the slot it left: the tab's layout is the one it was, and the pane's terminal is the very one, mounted again with no shell", async () => {
    addTerminalTab();
    splitPane("right");
    splitPane("down");
    const before = structuredClone(getTermPanel().tabs[0].layout);
    expect(before).toEqual({ dir: "row", ratio: 0.5, a: { pane: 1 }, b: { dir: "col", ratio: 0.5, a: { pane: 2 }, b: { pane: 3 } } });
    const views = new Map<number, Awaited<ReturnType<typeof mount>>>();
    for (const paneId of [1, 2, 3]) views.set(paneId, await mount(paneId));
    await eventually(() => expect(h.shell.starts).toHaveLength(3));
    await eventually(() => expect(paneOwner(1, 3)).not.toBeNull());
    print(1, "pane two\r\n");
    await until(() => rowsOf(h.made[1])[0] === "pane two", "pane two's output");
    const owner = paneOwner(1, 2);
    const m = movers();
    expect(await m.mover.show(pane(1, 2))).toEqual({ ok: true });
    await live(m.displays[0]);
    // the panel's pane view for it gives way to the placeholder, as `PaneBody` does when the pane is away: its box lets go of the terminal
    expect(awayPanes()).toEqual([[1, 2]]);
    views.get(2)!.detach();
    expect(views.get(2)!.box.child).toBeNull();
    // while it is there the others carry on, and the slot is still pane 2's
    expect(getTermPanel().tabs[0].layout).toEqual(before);
    expect(panesOf(getTermPanel().tabs[0].layout)).toEqual([1, 2, 3]);
    print(0, "pane one\r\n");
    await until(() => rowsOf(h.made[0])[0] === "pane one", "pane one's output");
    await m.mover.back();
    expect(awayPanes()).toEqual([]);
    // the pane's view mounts its terminal again, into its box
    const again = await mount(2);
    await eventually(() => expect(again.box.child).not.toBeNull());
    expect(getTermPanel().tabs[0].layout).toEqual(before);
    expect(panesOf(getTermPanel().tabs[0].layout)).toEqual([1, 2, 3]);
    // the same terminal, the same owner and the same screen, and no new shell (a pane made again would have a new owner and an empty screen)
    expect(paneOwner(1, 2)).toBe(owner);
    expect(rowsOf(h.made[1])[0]).toBe("pane two");
    expect(h.shell.starts).toHaveLength(3);
    expect(h.shell.closes).toEqual([]);
  });

  it("is given back for a second window made for another pane, and the first stays running", async () => {
    addTerminalTab();
    splitPane("right");
    for (const paneId of [1, 2]) await mount(paneId);
    await eventually(() => expect(h.shell.starts).toHaveLength(2));
    await eventually(() => expect(paneOwner(1, 2)).not.toBeNull());
    const m = movers();
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    await live(m.displays[0]);
    expect(await m.mover.show(pane(1, 2))).toEqual({ ok: true });
    expect(awayPanes()).toEqual([[1, 2]]);
    expect(m.closed).toEqual([pane(1, 1)]);
    expect(h.shell.starts).toHaveLength(2);
    expect(h.shell.closes).toEqual([]);
  });
});

describe("the window of a pane", () => {
  it("counts its operation ids from the clock, as a session terminal's and a lane's window do, so a page made again is not answered with its old page's receipts", async () => {
    await firstPane();
    const m = movers();
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    await live(m.displays[0]);
    const shell = m.shellOf(pane(1, 1));
    m.displays[0].presentation.term.input("x", true);
    await until(() => h.shell.writes.length === 1, "the window's key");
    const ids = [...shell.completed.keys()];
    expect(ids.length).toBeGreaterThan(0);
    // microseconds since the epoch: far above any counter that restarts from 0 or 1 with the page
    for (const id of ids) expect(id).toBeGreaterThan(1e15);
  });
});

describe("disposing the window of a pane", () => {
  /** Shows pane 1, and returns what a case needs to end its window its own way. */
  async function shown() {
    await firstPane();
    print(0, "ready\r\n");
    await until(() => rowsOf(h.made[0])[0] === "ready", "the output");
    const m = movers();
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    await live(m.displays[0]);
    return m;
  }
  const backInMain = async (m: ReturnType<typeof movers>) => {
    await until(() => m.mover.placement() === "main", "the pane to come back");
    expect(awayPanes()).toEqual([]);
    // nothing was closed, nothing was started, and the shell takes the page's keys again
    expect(h.shell.closes).toEqual([]);
    expect(h.shell.starts).toHaveLength(1);
    typedInMain(0, "k");
    await until(() => h.shell.writes.length > 0, "the page's keys");
    expect(h.shell.writes.at(-1)).toEqual([101, "k"]);
  };

  it("closes no shell when the person returns it from the window", async () => {
    const m = await shown();
    m.displays[0].giveBack();
    await backInMain(m);
  });

  it("closes no shell when the window is closed or crashes, which the shell reports by refusing what main publishes", async () => {
    const m = await shown();
    m.shellOf(pane(1, 1)).revoked = true;
    await backInMain(m);
  });

  it("closes no shell when main takes it back, from the placeholder or by itself", async () => {
    const m = await shown();
    await m.mover.back();
    await backInMain(m);
  });

  it("closes no shell when the window stops answering", async () => {
    const m = await shown();
    // a window that is alive but takes in nothing: the shell no longer hears it, and main finds out by its own silence
    m.shellOf(pane(1, 1)).dropHints = true;
    m.shellOf(pane(1, 1)).failNext.set("snapshot", 1000);
    await until(() => m.mover.placement() === "main", "the stalled window to be given up on", 8000);
    expect(awayPanes()).toEqual([]);
    expect(h.shell.closes).toEqual([]);
    expect(h.shell.starts).toHaveLength(1);
  });

  it("closes the shell once, and only because the pane was closed, when the person closes a pane that is in the window", async () => {
    const m = await shown();
    // what the panel does for a closed pane: the pane leaves the tab list, and its terminal is disposed
    closePane(1);
    disposeTerm(1);
    await until(() => m.mover.placement() === "main", "the window to be told it was closed");
    expect(h.shell.closes).toEqual([101]);
    expect(h.shell.starts).toHaveLength(1);
    expect(paneOwner(1, 1)).toBeNull();
    // the window is told it was closed, not that the terminal came back
    await until(() => m.displays[0].getSnapshot().kind === "end", "the window to say so");
    expect(m.displays[0].getSnapshot()).toMatchObject({ kind: "end", why: "removed" });
  });

  it("marks the pane typed by what was typed in the window, so a shell that exits there with an error closes its pane as one exited here does", async () => {
    const m = await shown();
    m.displays[0].presentation.term.input("x", true);
    await until(() => h.shell.writes.length === 1, "the window's key");
    // exit status 1 closes a pane only when the person typed in it, and the person typed here, in the window
    h.shell.exits[0](1);
    await until(() => getTermPanel().tabs.length === 0, "the pane to close with its shell");
    // the shell ended by itself, so there was nothing for the pane to close
    expect(h.shell.closes).toEqual([]);
    expect(m.mover.placement()).not.toBe("opening");
  });

  it("leaves a pane that nobody typed in standing when its shell exits with an error, whichever window it was in", async () => {
    const m = await shown();
    h.shell.exits[0](1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(getTermPanel().tabs).toHaveLength(1);
    expect(paneOwner(1, 1)).not.toBeNull();
    expect(m.mover.placement()).toBe("secondary");
  });
});

describe("the panel's one resize authority", () => {
  it("does not fit a terminal whose size the window holds, and fits it again once it is back", async () => {
    await firstPane();
    const base = h.shell.fits;
    showTerm(1, true);
    expect(h.shell.fits).toBeGreaterThan(base);
    const m = movers();
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    await live(m.displays[0]);
    const held = h.shell.fits;
    showTerm(1, true);
    expect(h.shell.fits).toBe(held);
    await m.mover.back();
    showTerm(1, true);
    expect(h.shell.fits).toBeGreaterThan(held);
  });
});

describe("a file dropped on a pane", () => {
  it("reaches the shell through the owner's own gate, whichever window holds the keys, and not after the shell ended", async () => {
    await firstPane();
    const m = movers();
    expect(await m.mover.show(pane(1, 1))).toEqual({ ok: true });
    await live(m.displays[0]);
    await dropOnPane(1, [{ name: "a b.txt", read: async () => new Uint8Array([1]) }], false);
    expect(h.shell.writes).toHaveLength(1);
    expect(h.shell.writes[0][1]).toContain("a b.txt");
    h.shell.exits[0](1);
    await dropOnPane(1, [{ name: "c.txt", read: async () => new Uint8Array([1]) }], false);
    expect(h.shell.writes).toHaveLength(1);
  });
});
