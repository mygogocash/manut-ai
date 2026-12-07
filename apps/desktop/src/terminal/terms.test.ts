// Drive the panel's real retry wiring without a browser or a real login shell.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  runs: [] as { out: (s: string) => void; exit: (code: number) => void }[],
  ack: vi.fn(),
  close: vi.fn(async () => {}),
  closePane: vi.fn(),
  feed: vi.fn(),
  startError: false,
  launches: [] as unknown[],
  keptArgs: [] as unknown[],
  gate: null as Promise<void> | null,
  localName: null as string | null,
  paneDaemons: [] as [number, string | undefined][],
  pendingAdopt: new Map<number, string>(),
  readyWait: null as Promise<void> | null,
  adoptImpl: null as null | ((id: string, onData: (d: Uint8Array | string) => void, onExit: (c: number | null) => void) => Promise<unknown>),
  hostClose: vi.fn(async () => {}),
  hostResize: vi.fn(async () => {}),
  hostAck: vi.fn(),
  setPaneFg: vi.fn(),
  setPaneCwd: vi.fn(),
  restored: null as string | null,
}));
vi.mock("./host", () => ({ getShellHost: () => ({
  start: async (_cwd: string, _cols: number, _rows: number, out: (s: string) => void, exit: (n: number) => void, _shell?: string, script?: unknown, kept?: unknown) => {
    h.launches.push(script);
    h.keptArgs.push(kept);
    if (h.gate && h.startError) await h.gate;
    if (h.startError) throw Error("no shell");
    h.runs.push({ out, exit });
    if (h.gate) await h.gate;
    return { id: h.runs.length, cwd: "/work" };
  }, ack: h.ack, close: h.close,
}) }));
vi.mock("@xterm/xterm", () => ({ Terminal: class {
  cols = 80; rows = 24;
  parser = { registerOscHandler() {} };
  loadAddon() {} onData() {} onResize() {} onBell() {} open() {} focus() {} dispose() {} resize(c: number, r: number) { this.cols = c; this.rows = r; }
} }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} proposeDimensions() { return { cols: 80, rows: 24 }; } } }));
vi.mock("../sessions/term/engine", () => ({
  CELLS_EVENT: "cells", PICTURE_EVENT: "picture",
  live: (t: unknown) => t, afterOpen: () => () => {}, isParked: () => false, onVisible() {}, keepLive() {}, loadSerialize: async () => class {}, programEnded() {},
  feed: (_t: unknown, d: string, done?: () => void) => { h.feed(d); done?.(); },
}));
vi.mock("../sessions/term/daemon-attach", () => ({
  attachFromDaemon: async ({ replay }: { replay: Uint8Array[] }) => {
    for (const chunk of replay) h.feed(new TextDecoder().decode(chunk));
  },
}));
vi.mock("../sessions/term/fonts", () => ({ termFontsReady: async () => {} }));
vi.mock("../sessions/term/look", () => ({ applyLook() {}, termOptions: () => ({}) }));
vi.mock("../sessions/term/themes", () => ({ termTheme: () => ({}) }));
vi.mock("../sessions/term/engine-paths", () => ({ setTermFolder() {} }));
vi.mock("../sessions/term/engine-marks", () => ({ onCwd: () => () => {} }));
vi.mock("../sessions/term/history", () => ({ trackHistory: () => ({ touch() {}, stop() {} }), forgetHistory() {}, restoredText: async () => h.restored }));
vi.mock("../sessions/fg", () => ({ onSessionFg: () => () => {} }));
vi.mock("../sessions/host", () => ({
  getHost: () => ({
    ...(h.adoptImpl ? { daemonAdopt: h.adoptImpl } : {}),
    sessionLocalName: async () => h.localName,
    close: h.hostClose,
    resize: h.hostResize,
    ack: h.hostAck,
    write: async () => {},
  }),
}));
vi.mock("./state", () => ({
  closePane: h.closePane,
  setPaneFg: h.setPaneFg,
  setPaneCwd: h.setPaneCwd,
  setPaneDaemon: (id: number, d: string | undefined) => void h.paneDaemons.push([id, d]),
  claimPaneAdopt: (id: number) => {
    const v = h.pendingAdopt.get(id);
    h.pendingAdopt.delete(id);
    return v;
  },
  restorePaneAdopt: (id: number, d: string) => {
    h.pendingAdopt.set(id, d);
    h.paneDaemons.push([id, d]);
  },
  hasPanePendingAdopt: (id: number) => h.pendingAdopt.has(id),
  waitPanelReady: () => h.readyWait ?? Promise.resolve(),
  paneIn: () => ({}),
}));

class Box extends EventTarget {
  className = ""; clientWidth = 600; clientHeight = 200; isConnected = true;
  child: Box | null = null; parentElement: Box | null = null;
  appendChild(el: Box) { this.child = el; el.parentElement = this; }
  removeChild(el: Box) { if (this.child === el) this.child = null; el.parentElement = null; }
  remove() { this.parentElement?.removeChild(this); }
}
const { attachTerm, disposeTerm, paneOwner } = await import("./terms");
let box: Box;
let detach: () => void;
beforeEach(() => {
  h.runs.length = 0; h.launches.length = 0; h.keptArgs.length = 0; h.paneDaemons.length = 0;
  h.pendingAdopt.clear(); h.readyWait = null; h.adoptImpl = null; h.localName = null; h.restored = null;
  h.startError = false; h.gate = null; vi.clearAllMocks();
  vi.stubGlobal("document", { createElement: () => new Box() });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  box = new Box();
});
afterEach(() => { detach?.(); disposeTerm(800); vi.unstubAllGlobals(); });
function enter() {
  const e = new Event("keydown", { cancelable: true });
  Object.assign(e, { key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false });
  box.child!.dispatchEvent(e);
  return e;
}
describe("the panel's shell Return wiring", () => {
  it("retries an ended shell once and rejects its old output and exit callbacks", async () => {
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    expect(enter().defaultPrevented).toBe(false);
    h.runs[0].exit(1);
    expect(h.closePane).not.toHaveBeenCalled();
    expect(enter().defaultPrevented).toBe(true);
    enter();
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));
    h.feed.mockClear(); h.ack.mockClear();
    h.runs[0].out("late old bytes"); h.runs[0].exit(1);
    expect(h.feed).not.toHaveBeenCalled(); expect(h.ack).not.toHaveBeenCalled();
    expect(enter().defaultPrevented).toBe(false);
    h.runs[1].out("new bytes");
    expect(h.feed).toHaveBeenCalledWith("new bytes");
  });
  it("also retries when the shell could not be started", async () => {
    h.startError = true;
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith(expect.stringContaining("no shell")));
    h.startError = false;
    expect(enter().defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
  });
});

it("hands the complete one-shot script to shell_start and never replays it on Return", async () => {
  const script = { commands: ["echo first", "pwd"], mode: "sequence" as const, index: 0 };
  detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark", false, undefined, script);
  await vi.waitFor(() => expect(h.runs).toHaveLength(1));
  expect(h.launches).toEqual([script]);
  h.runs[0].exit(1); enter();
  await vi.waitFor(() => expect(h.runs).toHaveLength(2));
  expect(h.launches).toEqual([script, undefined]);
});

// The one place a pane's shell is closed is the pane's own close (item 163k): a window that shows it coming or going never reaches it.
describe("closing a pane", () => {
  it("closes its shell once, and a pane that is gone has none left to close", async () => {
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    await vi.waitFor(() => expect(h.ack).not.toHaveBeenCalled());
    disposeTerm(800);
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.close).toHaveBeenCalledWith(1);
    disposeTerm(800);
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it("closes no shell for a pane whose shell had ended by itself", async () => {
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    h.runs[0].exit(1);
    disposeTerm(800);
    expect(h.close).not.toHaveBeenCalled();
  });

  it("closes the shell that was started while the pane was being closed, which the pane no longer owns", async () => {
    let release!: () => void;
    h.gate = new Promise<void>((resolve) => (release = resolve));
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    // closed before the host answered: there was no id to close yet, so nothing is closed now...
    disposeTerm(800);
    expect(h.close).not.toHaveBeenCalled();
    // ...and the id arrives for a pane that is gone, and the shell it names is closed, once
    release();
    await vi.waitFor(() => expect(h.close).toHaveBeenCalledTimes(1));
    expect(h.close).toHaveBeenCalledWith(1);
  });
});

// Item 163p, the lead's review of 163k: a pane shown in the second window has its keys there, and a window's display takes no key once the
// program has ended, so the line that says "press Return" would promise what the person cannot do. In the main window it is true, and stays.
describe("the line that says how to start an ended panel shell again", () => {
  const marker = expect.stringContaining("ended with code 1");
  const advice = expect.stringContaining("to start a new shell");
  it("is printed when the shell ends while the pane's keys are the main window's", async () => {
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    h.runs[0].exit(1);
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith(marker));
    expect(h.feed).toHaveBeenCalledWith(advice);
  });

  it("is not printed while a display in the window holds the pane's keys, and the end is still said", async () => {
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    paneOwner(1, 800)!.active = "presentation";
    h.runs[0].exit(1);
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith(marker));
    expect(h.feed).not.toHaveBeenCalledWith(advice);
  });

  it("is not printed for a shell that could not start while the window holds the pane's keys either, and the failure is still said", async () => {
    let release!: () => void;
    h.startError = true;
    h.gate = new Promise<void>((resolve) => (release = resolve));
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.launches).toHaveLength(1));
    paneOwner(1, 800)!.active = "presentation";
    release();
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith(expect.stringContaining("no shell")));
    expect(h.feed).not.toHaveBeenCalledWith(advice);
  });
});

// Item 214b: ordinary bottom panel shells opt into app-local keep (`"local"`), learn their name, and adopt across reload.
describe("bottom panel reload adoption (item 214b)", () => {
  const LOCAL = "local-0000000100000007";

  it("starts ordinary panel shells with local keep and learns their local name, while scripts are never kept", async () => {
    h.localName = LOCAL;
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.paneDaemons).toEqual([[800, LOCAL]]));
    expect(h.keptArgs).toEqual(["local"]);
    disposeTerm(800);

    h.paneDaemons.length = 0;
    h.keptArgs.length = 0;
    const script = { commands: ["echo hi"], mode: "sequence" as const, index: 0 };
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark", false, undefined, script);
    await vi.waitFor(() => expect(h.runs).toHaveLength(2));
    expect(h.keptArgs).toEqual([undefined]);
    expect(h.paneDaemons).toEqual([]);
  });

  it("adopts a restored panel shell after waitPanelReady, replays its screen, and starts no new shell", async () => {
    let releaseReady!: () => void;
    h.readyWait = new Promise<void>((resolve) => (releaseReady = resolve));
    h.pendingAdopt.set(800, LOCAL);
    h.restored = "old-dimmed-history";
    const adoptedIds: string[] = [];
    h.adoptImpl = async (id: string) => {
      adoptedIds.push(id);
      return { id: 55, label: "shell", folder: "/work", cols: 80, rows: 24, startedAtMs: 1, dropped: 0, running: true, fg: "claude", modes: { version: 1, decModes: [], insert: false, mouseMode: 0, mouseEncoding: 0, alternate: false, keyboard: 0, parser: 0, cursorStyle: 0, cursorBlink: true }, replay: new TextEncoder().encode("live panel replay\r\n") };
    };
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark", true);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(adoptedIds).toEqual([]);
    releaseReady();
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith("live panel replay\r\n"));
    expect(adoptedIds).toEqual([LOCAL]);
    expect(h.runs).toHaveLength(0);
    expect(h.feed).not.toHaveBeenCalledWith("old-dimmed-history");
    expect(h.setPaneFg).toHaveBeenCalledWith(800, "claude");
    expect(h.setPaneCwd).toHaveBeenCalledWith(800, "/work");
  });

  it("falls back to dimmed history and a fresh login shell when the kept local shell is gone (app restart)", async () => {
    h.pendingAdopt.set(800, LOCAL);
    h.restored = "--- restored ---\r\n";
    h.adoptImpl = async () => {
      throw new Error("gone");
    };
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark", true);
    await vi.waitFor(() => expect(h.runs).toHaveLength(1));
    expect(h.paneDaemons).toContainEqual([800, undefined]);
    expect(h.feed).toHaveBeenCalledWith("--- restored ---\r\n");
  });

  it("closes an adopted panel shell immediately if its pane is disposed while daemonAdopt is in flight", async () => {
    let releaseAdopt!: () => void;
    const adoptGate = new Promise<void>((resolve) => (releaseAdopt = resolve));
    h.pendingAdopt.set(800, LOCAL);
    h.adoptImpl = async () => {
      await adoptGate;
      return { id: 66, label: "shell", folder: "/work", cols: 80, rows: 24, startedAtMs: 1, dropped: 0, running: true, modes: { version: 1, decModes: [], insert: false, mouseMode: 0, mouseEncoding: 0, alternate: false, keyboard: 0, parser: 0, cursorStyle: 0, cursorBlink: true }, replay: new Uint8Array() };
    };
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark", true);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    disposeTerm(800);
    releaseAdopt();
    await vi.waitFor(() => expect(h.hostClose).toHaveBeenCalledWith(66));
  });

  it("keeps daemon and retries adoption on Return after a non-gone refusal, never spawning a second shell", async () => {
    let attempt = 0;
    h.pendingAdopt.set(800, LOCAL);
    h.adoptImpl = async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("attached");
      return { id: 77, label: "shell", folder: "/work", cols: 80, rows: 24, startedAtMs: 1, dropped: 0, running: true, modes: { version: 1, decModes: [], insert: false, mouseMode: 0, mouseEncoding: 0, alternate: false, keyboard: 0, parser: 0, cursorStyle: 0, cursorBlink: true }, replay: new TextEncoder().encode("retried live replay\r\n") };
    };
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark", true);
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith(expect.stringContaining("attached")));
    // Non-gone refusal must not start a fresh shell and must keep the retryable adoption marker intact.
    expect(h.runs).toHaveLength(0);
    expect(h.pendingAdopt.get(800)).toBe(LOCAL);
    expect(h.paneDaemons).not.toContainEqual([800, undefined]);

    // Pressing Return retries `daemonAdopt` rather than clearing daemon and starting a second login shell.
    expect(enter().defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith("retried live replay\r\n"));
    expect(attempt).toBe(2);
    expect(h.runs).toHaveLength(0);
  });

  it("returns null from paneOwner while panel adoption replay is in flight so a second window cannot capture a blank screen", async () => {
    let releaseAdopt!: () => void;
    const adoptGate = new Promise<void>((resolve) => (releaseAdopt = resolve));
    h.pendingAdopt.set(800, LOCAL);
    h.adoptImpl = async () => {
      await adoptGate;
      return { id: 88, label: "shell", folder: "/work", cols: 80, rows: 24, startedAtMs: 1, dropped: 0, running: true, modes: { version: 1, decModes: [], insert: false, mouseMode: 0, mouseEncoding: 0, alternate: false, keyboard: 0, parser: 0, cursorStyle: 0, cursorBlink: true }, replay: new TextEncoder().encode("ready\r\n") };
    };
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark", true);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(paneOwner(1, 800)).toBeNull();
    releaseAdopt();
    await vi.waitFor(() => expect(h.feed).toHaveBeenCalledWith("ready\r\n"));
    expect(paneOwner(1, 800)).not.toBeNull();
  });
});
