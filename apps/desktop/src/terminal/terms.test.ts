// Drive the panel's real retry wiring without a browser or a real login shell.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ runs: [] as { out: (s: string) => void; exit: (code: number) => void }[], ack: vi.fn(), close: vi.fn(async () => {}), closePane: vi.fn(), feed: vi.fn(), startError: false, launches: [] as unknown[], gate: null as Promise<void> | null, alt: [] as ((b: { type: string }) => void)[] }));
vi.mock("./host", () => ({ getShellHost: () => ({
  start: async (_cwd: string, _cols: number, _rows: number, out: (s: string) => void, exit: (n: number) => void, _shell?: string, script?: unknown) => {
    h.launches.push(script);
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
  buffer = { onBufferChange: (f: (b: { type: string }) => void) => { h.alt.push(f); } };
  loadAddon() {} onData() {} onResize() {} onBell() {} open() {} focus() {} dispose() {}
} }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("../sessions/term/engine", () => ({
  CELLS_EVENT: "cells", PICTURE_EVENT: "picture",
  live: (t: unknown) => t, afterOpen: () => () => {}, isParked: () => false, onVisible() {}, keepLive() {}, loadSerialize: async () => class {},
  feed: (_t: unknown, d: string, done?: () => void) => { h.feed(d); done?.(); },
}));
vi.mock("../sessions/term/fonts", () => ({ termFontsReady: async () => {} }));
vi.mock("../sessions/term/look", () => ({ applyLook() {}, termOptions: () => ({}) }));
vi.mock("../sessions/term/themes", () => ({ termTheme: () => ({}) }));
vi.mock("../sessions/term/engine-paths", () => ({ setTermFolder() {} }));
vi.mock("../sessions/term/engine-marks", () => ({ onCwd: () => () => {} }));
vi.mock("../sessions/term/history", () => ({ trackHistory: () => ({ touch() {}, stop() {} }), forgetHistory() {} }));
vi.mock("../sessions/fg", () => ({ onSessionFg: () => () => {} }));
vi.mock("../sessions/host", () => ({ getHost: () => ({}) }));
vi.mock("./state", () => ({ closePane: h.closePane, setPaneFg() {}, setPaneCwd() {}, paneIn: () => ({}) }));

class Box extends EventTarget {
  className = ""; clientWidth = 600; clientHeight = 200; isConnected = true;
  child: Box | null = null; parentElement: Box | null = null;
  appendChild(el: Box) { this.child = el; el.parentElement = this; }
  removeChild(el: Box) { if (this.child === el) this.child = null; el.parentElement = null; }
  remove() { this.parentElement?.removeChild(this); }
}
const { ALT_SCREEN_EVENT, attachTerm, disposeTerm, paneOwner } = await import("./terms");
let box: Box;
let detach: () => void;
beforeEach(() => {
  h.runs.length = 0; h.alt.length = 0; h.launches.length = 0; h.startError = false; h.gate = null; vi.clearAllMocks();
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

// The alternate screen is not masked yet (item 205c): the pane learns when a program enters or leaves it, so Panel.tsx can say so.
describe("the alternate screen", () => {
  it("tells the pane's element when its terminal enters and leaves the alternate screen", async () => {
    detach = attachTerm(800, "/work", box as unknown as HTMLElement, "dark");
    await vi.waitFor(() => expect(h.alt).toHaveLength(1));
    const seen: boolean[] = [];
    box.child!.addEventListener(ALT_SCREEN_EVENT, (e) => seen.push((e as CustomEvent<boolean>).detail));
    h.alt[0]({ type: "alternate" });
    h.alt[0]({ type: "normal" });
    expect(seen).toEqual([true, false]);
  });
});
