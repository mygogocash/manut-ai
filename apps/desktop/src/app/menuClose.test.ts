// Close Window (⌘W) in the main window, as the page now takes it (item 163l): the shell sends a hint to the window that has the keyboard and
// keeps one request for it, and this page closes something only when the shell hands that request over. What it closes (a split pane, a
// terminal, the window) is the existing rule and is covered by the browser specs (e2e/term-split-panes.spec.ts); this is what makes it
// run at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  wake: null as null | (() => void),
  requests: [] as (string | null)[],
  taken: 0,
  invoked: [] as string[],
  /** the key listeners the page installed (`watchCloseKey`), by event type */
  heard: {} as Record<string, ((e: unknown) => void)[]>,
}));
vi.mock("../windows/menuRequest", () => ({
  shellMenu: {
    listen: async (fn: () => void) => {
      shell.wake = fn;
      return () => {};
    },
    take: async () => {
      shell.taken += 1;
      return shell.requests.shift() ?? null;
    },
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (command: string) => void shell.invoked.push(command) }));
vi.mock("../state/store", () => ({ getStore: () => ({ getState: () => ({ ui: { view: "chat", session: null } }) }) }));
vi.mock("../terminal/state", () => ({ closePane: () => {}, getTermPanel: () => ({ open: false, tabs: [], active: "" }) }));
vi.mock("../sessions/splitState", () => ({ getSplit: () => ({ groups: [] }), groupOf: () => null, splitPaneOf: () => null }));
// the split actions pull in the sessions and the store; this test never reaches them (no split, no terminal is open)
vi.mock("../sessions/splitActions", () => ({ closeLone: () => false, leaveSplit: () => {} }));

/** The page as the desktop shell runs it, with a fresh copy of the module (it keeps one listener per page). */
async function page() {
  vi.resetModules();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("addEventListener", (type: string, fn: (e: unknown) => void) => void (shell.heard[type] ??= []).push(fn));
  const { listenMenuClose } = await import("./menuClose");
  listenMenuClose();
  await vi.waitFor(() => expect(shell.wake).not.toBeNull());
}
/** The keyboard as the page hears it: ⌘W going down (`repeat`: the system's repeat of a key that is held), and either key coming up. */
const keydown = (repeat = false) => shell.heard.keydown?.forEach((fn) => fn({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, code: "KeyW", key: "w", repeat }));
const keyup = () => shell.heard.keyup?.forEach((fn) => fn({ key: "w", code: "KeyW" }));
/** A second press is slower than the guard's 60 ms, which is how it tells the menu's close for this press from the last one's. */
const pause = () => new Promise((resolve) => setTimeout(resolve, 80));
/** The shell's hint, and the time for the page's question and answer. */
const hint = async () => {
  shell.wake!();
  await new Promise((resolve) => setTimeout(resolve, 5));
};

beforeEach(() => {
  shell.wake = null;
  shell.requests.length = 0;
  shell.taken = 0;
  shell.invoked.length = 0;
  shell.heard = {};
});
afterEach(() => vi.unstubAllGlobals());

describe("the main window's Close Window", () => {
  it("closes what it closes for the one request the shell handed over, and for nothing else", async () => {
    await page();
    shell.requests.push("close");
    await hint();
    expect(shell.invoked).toEqual(["window_close"]);
    // the same hint heard again (a held key repeats it) finds no request
    await hint();
    await hint();
    expect(shell.invoked).toEqual(["window_close"]);
    expect(shell.taken).toBe(3);
  });

  it("closes nothing for a hint the shell has no request for: one an event of any page made, or one meant for the other window", async () => {
    await page();
    for (let i = 0; i < 4; i++) await hint();
    expect(shell.invoked).toEqual([]);
    expect(shell.taken).toBe(4);
    // and a hint that was nothing does not count as a press: the next real request still closes
    shell.requests.push("close");
    await hint();
    expect(shell.invoked).toEqual(["window_close"]);
  });

  it("asks the shell for its request each time it is told, and takes whatever else it answers as no request", async () => {
    await page();
    for (const answer of ["quit", "", "Close", null]) {
      shell.requests.push(answer);
      await hint();
    }
    expect(shell.invoked).toEqual([]);
  });

  it("is a plain page's Close Window with no shell: the mock host's own entry runs the same close, and no listener is installed", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", { activeElement: null });
    vi.stubGlobal("addEventListener", () => {});
    const { listenMenuClose } = await import("./menuClose");
    listenMenuClose();
    const mock = (window as unknown as { __manutMenuClose?: () => Promise<void> }).__manutMenuClose;
    expect(typeof mock).toBe("function");
    await mock!();
    expect((window as unknown as { __manutWindowCloses?: number }).__manutWindowCloses).toBe(1);
    expect(shell.wake).toBeNull();
    expect(shell.taken).toBe(0);
  });

  // One press, one close: a held ⌘W repeats, and the menu hears every repeat. The page arms its guard on the key's going down.
  it("closes one thing for a press that is held, and the next press once the key has come up", async () => {
    await page();
    keydown();
    shell.requests.push("close");
    await hint();
    for (let repeat = 0; repeat < 4; repeat++) {
      keydown(true);
      shell.requests.push("close");
      await hint();
    }
    expect(shell.invoked).toEqual(["window_close"]);
    keyup();
    await pause();
    keydown();
    shell.requests.push("close");
    await hint();
    expect(shell.invoked).toEqual(["window_close", "window_close"]);
  });

  // Item 163p, the lead's review of 163l: a hold that began in the other window outlives it, and its repeats reach main as requests, each of
  // which closed what a press closes, since main's guard armed only on a key going down that was not a repeat.
  it("closes at most one thing in main for a hold that began in the other window, whose first key event here is a repeat", async () => {
    await page();
    for (let repeat = 0; repeat < 5; repeat++) {
      keydown(true);
      shell.requests.push("close");
      await hint();
    }
    expect(shell.invoked).toEqual(["window_close"]);
    // letting go ends the hold, and the next press is a press
    keyup();
    await pause();
    keydown();
    shell.requests.push("close");
    await hint();
    expect(shell.invoked).toEqual(["window_close", "window_close"]);
  });

  it("closes at most one thing for that hold when the menu's request comes before the key event, as it can", async () => {
    await page();
    shell.requests.push("close");
    await hint();
    for (let repeat = 0; repeat < 5; repeat++) {
      keydown(true);
      shell.requests.push("close");
      await hint();
    }
    expect(shell.invoked).toEqual(["window_close"]);
  });

  // A key repeats about every 30 to 90 ms, which is slower than the guard's 60 ms for telling the menu's close for this press from the last one's:
  // a repeat that armed the guard again would find nothing closed in the last 60 ms and let its request close the next thing.
  it("does not take a slow repeat of a press main saw begin for a press either, whatever order its key event and its request come in", async () => {
    await page();
    keydown();
    shell.requests.push("close");
    await hint();
    expect(shell.invoked).toEqual(["window_close"]);
    for (let repeat = 0; repeat < 3; repeat++) {
      await pause();
      keydown(true);
      shell.requests.push("close");
      await hint();
    }
    for (let repeat = 0; repeat < 3; repeat++) {
      await pause();
      shell.requests.push("close");
      await hint();
      keydown(true);
    }
    expect(shell.invoked).toEqual(["window_close"]);
  });

  it("does not take a repeat of a press main saw begin for the start of another: the press that closed something stays used up", async () => {
    await page();
    keydown();
    shell.requests.push("close");
    await hint();
    expect(shell.invoked).toEqual(["window_close"]);
    // repeats while the key is held do not arm a new press, whichever way round the hint and the key event come
    for (let repeat = 0; repeat < 3; repeat++) {
      keydown(true);
      shell.requests.push("close");
      await hint();
      shell.requests.push("close");
      await hint();
      keydown(true);
    }
    expect(shell.invoked).toEqual(["window_close"]);
  });
});
