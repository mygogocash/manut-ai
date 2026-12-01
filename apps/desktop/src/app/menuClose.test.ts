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

/** The page as the desktop shell runs it, with a fresh copy of the module (it keeps one listener per page). */
async function page() {
  vi.resetModules();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("addEventListener", () => {});
  const { listenMenuClose } = await import("./menuClose");
  listenMenuClose();
  await vi.waitFor(() => expect(shell.wake).not.toBeNull());
}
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
});
