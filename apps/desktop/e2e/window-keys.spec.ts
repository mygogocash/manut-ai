// Close Window (⌘W) with two windows (item 163l, docs/second-window.md "Focus, keys, menus and closing"): one press closes one intended thing.
// The real pages, the main window and the second window, each in a browser page of its own over a stood-in shell. The shell here is a model of
// the registry's menu rules (src-tauri/src/windows/focus.rs, tested there against Tauri's own windows and events): the window that has the
// keyboard is given one request and is the only one sent the hint, and a page takes its request from the shell, once. What is read is what
// the pages do with that: the main window closes its window, the second window gives its lane back to main (it asks, and never does), and
// neither does anything for a hint the shell has no request behind.
import { expect, test, type Page } from "@playwright/test";

const PORT = Number(process.env.MANUT_PORT || 5307);

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: `http://127.0.0.1:${PORT}`,
        localStorage: [
          { name: "manut.onboarded", value: "1" },
          { name: "manut.lang", value: "en" },
          { name: "manut.notify.quiet", value: "00:00-00:00" },
        ],
      },
    ],
  },
});

type Label = "main" | "secondary";
const LANE = { kind: "lane", laneId: "lane-1" };
const REGISTRATION = {
  main: { label: "main", role: "main", target: null, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 },
  secondary: { label: "secondary", role: "secondary", target: LANE, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 },
};
const FRESH_MS = 2_000;

/** The registry's rules for the menu, as the real one has them (windows/focus.rs): which window has the keyboard, one request kept for
 *  that window alone, taken once and gone when it is old, and a hint sent to that window alone. Every command a page calls goes through
 *  `reply`, which notes it; the rest answers as an empty shell does (null). */
class Shell {
  focused: Label | null = null;
  pending: Record<Label, number | null> = { main: null, secondary: null };
  pages = {} as Record<Label, Page>;
  commands: Record<Label, string[]> = { main: [], secondary: [] };
  intents: { action: { kind: string } }[] = [];
  snapshot: unknown = null;
  polls = new Map<number, number>();
  /** The menu's Close Window was chosen: the window that has the keyboard gets the request and the hint, and no other window does. */
  async menuClose() {
    const window = this.focused;
    if (!window) return;
    this.pending[window] = Date.now();
    await this.pages[window].evaluate(() => (window as any).__hint("menu-close"));
  }
  take(label: Label) {
    const at = this.pending[label];
    this.pending[label] = null;
    return at !== null && Date.now() - at <= FRESH_MS ? "close" : null;
  }
  async publish(view: unknown) {
    this.snapshot = { kind: "snapshot", identity: { version: 1, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target: LANE, sequence: 1 }, view };
    await this.pages.secondary.evaluate(() => (window as any).__hint("windows-changed"));
  }
  reply(label: Label, command: string, args: any): { value: unknown } | { throw: unknown } {
    this.commands[label].push(command);
    switch (command) {
      case "windows_bootstrap":
        return { value: REGISTRATION[label] };
      case "windows_menu_take":
        return { value: this.take(label) };
      case "windows_snapshot":
        return this.snapshot ? { value: this.snapshot } : { throw: "snapshot_required" };
      case "windows_enqueue":
        this.intents.push(args.input);
        return { value: { kind: "receipt", operationId: args.input.operationId, identity: args.input.seen, state: "pending", reason: "queued" } };
      case "windows_receipt": {
        const polled = (this.polls.get(args.operationId) ?? 0) + 1;
        this.polls.set(args.operationId, polled);
        const base = { kind: "receipt", operationId: args.operationId, identity: args.seen };
        return { value: polled < 2 ? { ...base, state: "pending", reason: "started" } : { ...base, state: "accepted", reason: "completed" } };
      }
      // an empty list where the app asks for one, so the page starts quietly; everything else a shell with nothing in it answers is null
      case "sessions_agents":
        return { value: [] };
      default:
        return { value: null };
    }
  }
  count(label: Label, command: string) {
    return this.commands[label].filter((c) => c === command).length;
  }
  returns() {
    return this.intents.filter((i) => i.action.kind === "return").length;
  }
}

/** One page as the desktop shell runs it: the window's own label, a `windows_*` command answered by the shell model, and the events the
 *  shell sends it, which the test fires by name (`__hint`), as the shell's hint reaches a page that listened. */
async function install(page: Page, label: Label, shell: Shell) {
  shell.pages[label] = page;
  await page.exposeFunction("__shellCall", (command: string, args: unknown) => shell.reply(label, command, args));
  await page.addInitScript((own) => {
    const w = window as unknown as Record<string, any>;
    w.__MANUT_IN_PROCESS__ = true;
    let n = 0;
    const handlers: Record<string, number[]> = {};
    // the second window hears the shell on a channel it gives `windows_hear` (item 266), and main is refused it and listens for events
    const channels: string[] = [];
    const words: Record<string, string> = { "menu-close": "menu", "windows-changed": "changed" };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: own }, currentWebview: { label: own, windowLabel: own } },
      transformCallback: (callback: unknown) => {
        const id = ++n;
        w[`_${id}`] = callback;
        return id;
      },
      invoke: async (command: string, args: any) => {
        if (command === "plugin:event|listen") {
          (handlers[args.event] ??= []).push(args.handler);
          return args.handler;
        }
        if (command === "plugin:event|unlisten") return null;
        if (command === "windows_hear") {
          await w.__shellCall(command, null);
          if (own !== "secondary") throw "not_available";
          channels.push(String(args.onHint.id));
          return null;
        }
        const answer = await w.__shellCall(command, args ?? null);
        if (answer && "throw" in answer) throw answer.throw;
        return answer ? answer.value : null;
      },
    };
    let sent = 0;
    w.__hint = (name: string) => {
      (handlers[name] ?? []).forEach((id) => w[`_${id}`]?.({ event: name, id: 0, payload: null }));
      // a channel carries its callback id, and the shell writes each message with its index
      for (const channel of channels) w[`_${channel}`]?.({ message: words[name], index: sent++ });
    };
    w.__listening = (name: string) => (handlers[name] ?? []).length + channels.length;
  }, label);
}

const laneView = (draft = "") => ({
  kind: "lane",
  title: "Fix the cart",
  draft,
  offset: 0,
  hasMore: false,
  items: [{ kind: "text", itemId: "t1", text: "Add a PromptPay QR to the checkout." }],
});

/** Both windows up: main has started the app and listens for the menu's hint, and the second window shows its lane. */
async function twoWindows(context: import("@playwright/test").BrowserContext, withLane = true) {
  const shell = new Shell();
  const main = await context.newPage();
  const secondary = await context.newPage();
  await install(main, "main", shell);
  await install(secondary, "secondary", shell);
  await main.goto("/");
  await expect(main.getByTestId("page-home")).toBeVisible();
  await secondary.goto("/");
  // each page listens for the hint before anything asks it to close
  await expect.poll(() => main.evaluate(() => (window as any).__listening("menu-close"))).toBe(1);
  await expect.poll(() => secondary.evaluate(() => (window as any).__listening("menu-close"))).toBe(1);
  if (withLane) {
    await shell.publish(laneView());
    await expect(secondary.getByTestId("second-title")).toHaveText("Fix the cart");
  }
  return { shell, main, secondary };
}
/** The press: the keyboard is in `label`, and the menu hears ⌘W. */
async function commandW(shell: Shell, label: Label | null) {
  shell.focused = label;
  await shell.menuClose();
}
const quiet = (page: Page) => page.waitForTimeout(500);

test("⌘W with the main window in front closes what the main window closes, once, and the second window hears nothing of it", async ({ context }) => {
  const { shell, main, secondary } = await twoWindows(context);
  await commandW(shell, "main");
  await expect.poll(() => shell.count("main", "window_close")).toBe(1);
  await quiet(main);
  expect(shell.count("main", "window_close")).toBe(1);
  expect(shell.count("main", "windows_menu_take")).toBe(1);
  // the other window was not told, took no request, asked its main for nothing and closed nothing
  expect(shell.count("secondary", "windows_menu_take")).toBe(0);
  expect(shell.count("secondary", "windows_close_self")).toBe(0);
  expect(shell.returns()).toBe(0);
  await expect(secondary.getByTestId("second-window")).toBeVisible();
});

test("⌘W with the second window in front gives its lane back once, and the main window closes nothing", async ({ context }) => {
  const { shell, main, secondary } = await twoWindows(context);
  await commandW(shell, "secondary");
  await expect.poll(() => shell.returns()).toBe(1);
  await quiet(secondary);
  expect(shell.returns()).toBe(1);
  expect(shell.count("secondary", "windows_menu_take")).toBe(1);
  // it asked main to give the lane back, and did not close its own window or end anything: closing is main's, after the lane is back
  expect(shell.count("secondary", "windows_close_self")).toBe(0);
  // the main window heard nothing: it took no request and closed nothing, however much was open there
  expect(shell.count("main", "windows_menu_take")).toBe(0);
  expect(shell.count("main", "window_close")).toBe(0);
  await expect(main.getByTestId("page-home")).toBeVisible();
});

test("a held ⌘W in the second window is one return: the menu hears every repeat, and the lane goes back once", async ({ context }) => {
  const { shell, secondary } = await twoWindows(context);
  for (let i = 0; i < 4; i++) await commandW(shell, "secondary");
  await expect.poll(() => shell.returns()).toBe(1);
  await quiet(secondary);
  expect(shell.returns()).toBe(1);
  expect(shell.count("main", "window_close")).toBe(0);
});

test("the words in the second window's box go to main before the lane goes back, as the Return button's do", async ({ context }) => {
  const { shell, secondary } = await twoWindows(context);
  await secondary.getByTestId("second-input").fill("half typed in the window");
  await commandW(shell, "secondary");
  await expect.poll(() => shell.returns()).toBe(1);
  const kinds = shell.intents.map((i) => i.action.kind);
  expect(kinds.indexOf("draft")).toBeGreaterThanOrEqual(0);
  expect(kinds.indexOf("draft")).toBeLessThan(kinds.indexOf("return"));
});

test("no window has the keyboard: the menu reaches no page, and a window that had it before is not closed in its place", async ({ context }) => {
  const { shell, main, secondary } = await twoWindows(context);
  await commandW(shell, null);
  await quiet(main);
  for (const label of ["main", "secondary"] as const) expect(shell.count(label, "windows_menu_take"), label).toBe(0);
  expect(shell.count("main", "window_close")).toBe(0);
  expect(shell.returns()).toBe(0);
  // the main window had the keyboard and lost it (hidden to the tray, or behind a dialog): the request it would have had is nobody's
  await commandW(shell, "main");
  await expect.poll(() => shell.count("main", "window_close")).toBe(1);
  await commandW(shell, null);
  await quiet(secondary);
  expect(shell.count("main", "window_close")).toBe(1);
  expect(shell.returns()).toBe(0);
});

test("a hint a page made itself, or one that came with no request behind it, closes nothing in either window", async ({ context }) => {
  const { shell, main, secondary } = await twoWindows(context);
  // an event does not say who emitted it: any page can emit the shell's event, and the shell has made no request
  await main.evaluate(() => (window as any).__hint("menu-close"));
  await secondary.evaluate(() => (window as any).__hint("menu-close"));
  await expect.poll(() => shell.count("main", "windows_menu_take") + shell.count("secondary", "windows_menu_take")).toBe(2);
  await quiet(main);
  expect(shell.count("main", "window_close")).toBe(0);
  expect(shell.returns()).toBe(0);
  expect(shell.count("secondary", "windows_close_self")).toBe(0);
  // and the one real request is still taken once, by the window it was made for, though both have heard hints since
  await commandW(shell, "secondary");
  await expect.poll(() => shell.returns()).toBe(1);
  await secondary.evaluate(() => (window as any).__hint("menu-close"));
  await quiet(secondary);
  expect(shell.returns()).toBe(1);
  expect(shell.count("main", "window_close")).toBe(0);
});

test("a second window with nothing to give back closes itself for ⌘W, and the main window closes nothing", async ({ context }) => {
  // its first view has not come: there is no lane to return, so the window closes as its red button would
  const { shell, main } = await twoWindows(context, false);
  await commandW(shell, "secondary");
  await expect.poll(() => shell.count("secondary", "windows_close_self")).toBe(1);
  await quiet(main);
  expect(shell.returns()).toBe(0);
  expect(shell.count("main", "window_close")).toBe(0);
  expect(shell.count("main", "windows_menu_take")).toBe(0);
});
