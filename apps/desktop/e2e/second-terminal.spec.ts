// A session terminal in the second window (item 163j: src/windows/terminalDisplay.ts, terminalSurface.ts, TerminalView.tsx), in a real
// browser, against the desktop shell stood in the page. The stand-in is main as far as this window can tell: `windows_bootstrap` names
// the window a secondary whose target is a terminal, `windows_snapshot` answers the page the spec published last (and `windows-changed`
// is heard when it does), and every intent the window enqueues is kept, in order, on `window.__intents`. Messages are written with the
// wire module itself (src/windows/terminalWire.ts), so what the page reads is exactly what main sends.
//   1. a screen main sent is shown, its page is acknowledged, and the window types only once the owner says it holds the keys, at the
//      screen's generation; a terminal's own reply to a query is never sent;
//   2. its box's size is asked of the owner once it holds the size, and again only for another size;
//   3. a multi-line paste is confirmed first unless the program asked for bracketed paste, and is sent once;
//   4. the one button asks for the terminal back, once per press;
//   5. what the owner said when it ended the display is shown in the chosen language, over the last screen, and nothing more is typed;
//   6. a window that cannot reach main keeps the terminal on the page, says so, and types nothing meanwhile;
//   7. a page it cannot read makes it ask for the terminal back and say it could not show it;
//   8. it calls nothing but the window commands, whatever happens.
// Chromium (Playwright's headless shell); nothing here ran in a Tauri window.
import { expect, test, type Page } from "@playwright/test";
import { encode, pagesOf, type Message, type WireFrame } from "../src/windows/terminalWire";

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

type Intent = { kind: "intent"; operationId: number; seen: { sequence: number }; action: { kind: string; data?: string; generation?: number; columns?: number; rows?: number } };
type Stand = Window & { __publish(view: object): void; __commands: string[]; __intents: Intent[]; __failReads: boolean; __request: boolean; __menuHint(): void };

/** The desktop shell stood in the page, as the window of a terminal sees it. */
async function shell(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Stand & { __MANUT_IN_PROCESS__: boolean; __TAURI_INTERNALS__: unknown };
    w.__MANUT_IN_PROCESS__ = true;
    w.__commands = [];
    w.__intents = [];
    w.__failReads = false;
    const callbacks: Record<number, (event: object) => void> = {};
    const listeners: ((event: object) => void)[] = [];
    // the menu's Close Window (item 163l): the shell's hint to this window, and the one request it keeps for it, taken once
    const menuListeners: ((event: object) => void)[] = [];
    w.__request = false;
    w.__menuHint = () => menuListeners.forEach((listener) => listener({ event: "menu-close", id: 2, payload: null }));
    let n = 0;
    let sequence = 0;
    let current: object | null = null;
    const target = { kind: "session-terminal", sessionId: "s1" };
    const secondary = { label: "secondary", role: "secondary", target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
    w.__publish = (view: object) => {
      current = { kind: "snapshot", identity: { version: 1, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target, sequence: ++sequence }, view };
      for (const listener of listeners) listener({ event: "windows-changed", id: 1, payload: null });
    };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "secondary" }, currentWebview: { label: "secondary", windowLabel: "secondary" } },
      transformCallback: (callback: (event: object) => void) => {
        callbacks[++n] = callback;
        return n;
      },
      invoke: async (cmd: string, args: { input?: Intent; event?: string; handler?: number }) => {
        w.__commands.push(cmd);
        switch (cmd) {
          case "windows_bootstrap":
            return secondary;
          case "windows_snapshot":
            if (w.__failReads) throw "not_available";
            if (!current) throw "snapshot_required";
            return current;
          case "windows_enqueue": {
            const input = args.input!;
            w.__intents.push(input);
            return { kind: "receipt", operationId: input.operationId, identity: input.seen, state: "pending", reason: "queued" };
          }
          case "windows_menu_take": {
            const asked = w.__request;
            w.__request = false;
            return asked ? "close" : null;
          }
          case "plugin:event|listen":
            if (args.event === "windows-changed" && args.handler) listeners.push(callbacks[args.handler]);
            if (args.event === "menu-close" && args.handler) menuListeners.push(callbacks[args.handler]);
            return args.handler ?? null;
          default:
            return null;
        }
      },
    };
  });
}

const BUFFER = { savedX: 0, savedRow: 0, savedFg: 0, savedBg: 0, tabs: [8, 16, 24, 32, 40, 48, 56, 64, 72], savedCharset: null };
const snapshot = (generation: number, text: string, cols = 80, rows = 24): WireFrame => ({ kind: "snapshot", generation, sequence: 1, data: text, carried: { normal: BUFFER, alt: BUFFER, scrolledUp: 0, kitty: null }, cols, rows });
const output = (generation: number, sequence: number, data: string): WireFrame => ({ kind: "output", generation, sequence, data });
const live = (generation: number, input = true): Message => ({ t: "state", generation, live: true, input });

/** Main publishes `message`, which fits one page. */
async function publish(page: Page, message: Message) {
  const [one] = pagesOf(encode(message));
  await page.evaluate((view) => (window as unknown as Stand).__publish(view), { kind: "terminal", offset: one.offset, totalBytes: one.totalBytes, data: one.data, columns: 80, rows: 24 });
}
const intents = (page: Page, kind?: string) => page.evaluate((k) => (window as unknown as Stand).__intents.filter((i) => !k || i.action.kind === k), kind);
const commands = (page: Page) => page.evaluate(() => (window as unknown as Stand).__commands);
const screenOf = (page: Page) => page.getByTestId("second-window");
const rows = (page: Page) => page.locator(".xterm-rows");
const status = (page: Page) => page.getByTestId("second-term-status");

/** The window, open on a screen that says `text`, and told that it holds the keys. */
async function opened(page: Page, text = "ready", generation = 3) {
  await shell(page);
  await page.goto("/");
  await expect(screenOf(page)).toHaveAttribute("data-screen", "loading");
  await publish(page, { t: "frames", frames: [snapshot(generation, text)] });
  await expect(screenOf(page)).toHaveAttribute("data-screen", "terminal");
  // what a person reads of the first line: the text without its escapes or its trailing space
  await expect(rows(page)).toContainText(text.split("\r\n")[0].replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim());
  await publish(page, live(generation));
  await expect(screenOf(page)).toHaveAttribute("data-phase", "live");
}

test("shows the screen main sent, acknowledges each page, and types only once the owner says it holds the keys, at the screen's generation", async ({ page }) => {
  await shell(page);
  await page.goto("/");
  await expect(screenOf(page)).toHaveAttribute("data-screen", "loading");
  await publish(page, { t: "frames", frames: [snapshot(3, "hello\r\n\x1b[32mgreen\x1b[0m")] });
  await expect(rows(page)).toContainText("hello");
  await expect(rows(page)).toContainText("green");
  await expect(screenOf(page)).toHaveAttribute("data-phase", "syncing");
  await expect(status(page)).toHaveText("Copying this terminal's screen...");
  // the page was taken in, and said so, once
  await expect.poll(async () => (await intents(page, "terminal-delivered")).length).toBe(1);
  expect((await intents(page, "terminal-delivered"))[0].seen.sequence).toBe(1);
  // keys before the owner says so go nowhere
  await page.keyboard.type("early");
  await page.waitForTimeout(150);
  expect(await intents(page, "terminal-input")).toEqual([]);
  await publish(page, live(3));
  await expect(screenOf(page)).toHaveAttribute("data-phase", "live");
  await page.keyboard.type("ls");
  await expect.poll(async () => (await intents(page, "terminal-input")).map((i) => i.action.data).join("")).toBe("ls");
  const typed = await intents(page, "terminal-input");
  expect(typed.every((i) => i.action.generation === 3)).toBe(true);
  const ids = (await intents(page)).map((i) => i.operationId);
  expect(ids).toEqual([...ids].sort((a, b) => a - b));
  expect(new Set(ids).size).toBe(ids.length);
  // output reaches the screen, and a query in it is answered by main's terminal, never from here
  await publish(page, { t: "frames", frames: [output(3, 2, "\r\nmore\x1b[5n\x1b[6n")] });
  await expect(rows(page)).toContainText("more");
  await page.waitForTimeout(150);
  expect((await intents(page, "terminal-input")).map((i) => i.action.data).join("")).toBe("ls");
});

test("closes the keys with every new screen and opens them again only for the screen the owner names", async ({ page }) => {
  await opened(page, "one", 3);
  await publish(page, { t: "frames", frames: [snapshot(4, "two")] });
  await expect(rows(page)).toContainText("two");
  await page.keyboard.type("x");
  await page.waitForTimeout(150);
  expect(await intents(page, "terminal-input")).toEqual([]);
  // a state for the old screen opens nothing
  await publish(page, live(3));
  await page.keyboard.type("y");
  await page.waitForTimeout(150);
  expect(await intents(page, "terminal-input")).toEqual([]);
  await publish(page, live(4));
  await page.keyboard.type("z");
  await expect.poll(async () => (await intents(page, "terminal-input")).map((i) => `${i.action.generation}:${i.action.data}`)).toEqual(["4:z"]);
  // the program ended: the window says so and takes no more
  await publish(page, live(4, false));
  await expect(status(page)).toHaveText("This program has ended. The screen below is how it finished.");
  await page.keyboard.type("w");
  await page.waitForTimeout(150);
  expect(await intents(page, "terminal-input")).toHaveLength(1);
});

test("asks the owner for its box's size once it holds the size, and again only for another size", async ({ page }) => {
  await opened(page, "size", 3);
  await expect.poll(async () => (await intents(page, "terminal-resize")).length).toBe(1);
  const first = (await intents(page, "terminal-resize"))[0].action;
  expect(first.generation).toBe(3);
  expect(first.columns!).toBeGreaterThan(40);
  expect(first.rows!).toBeGreaterThan(8);
  // the box did not change: nothing more is asked
  await page.waitForTimeout(400);
  expect(await intents(page, "terminal-resize")).toHaveLength(1);
  await page.setViewportSize({ width: 800, height: 500 });
  await expect.poll(async () => (await intents(page, "terminal-resize")).length).toBe(2);
  const second = (await intents(page, "terminal-resize"))[1].action;
  expect(second.columns!).toBeLessThan(first.columns!);
  expect(second.rows!).toBeLessThan(first.rows!);
});

/** Pastes `text` at the terminal the way the Edit menu does: a paste event on its input. */
const paste = (page: Page, text: string) =>
  page.evaluate((t) => {
    const area = document.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")!;
    const data = new DataTransfer();
    data.setData("text/plain", t);
    area.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);

test("asks before it sends a multi-line paste the program did not ask for as one, and sends what is confirmed once", async ({ page }) => {
  await opened(page, "$ ", 3);
  await paste(page, "one\ntwo\nthree");
  const confirm = page.getByTestId("term-paste-confirm");
  await expect(confirm).toBeVisible();
  await expect(page.getByTestId("term-paste-preview")).toContainText("one");
  expect(await intents(page, "terminal-input")).toEqual([]);
  await page.getByTestId("term-paste-cancel").click();
  await expect(confirm).toHaveCount(0);
  await page.waitForTimeout(150);
  expect(await intents(page, "terminal-input")).toEqual([]);
  await paste(page, "one\ntwo\nthree");
  await page.getByTestId("term-paste-ok").click();
  await expect.poll(async () => (await intents(page, "terminal-input")).map((i) => i.action.data).join("")).toBe("one\rtwo\rthree");
  // one line needs no asking
  await paste(page, "single");
  await expect(confirm).toHaveCount(0);
  await expect.poll(async () => (await intents(page, "terminal-input")).map((i) => i.action.data).join("")).toBe("one\rtwo\rthreesingle");
});

test("sends a multi-line paste as one marked paste, with no asking, when the program asked for that", async ({ page }) => {
  await opened(page, "$ \x1b[?2004h", 3);
  await paste(page, "a\nb");
  await expect.poll(async () => (await intents(page, "terminal-input")).map((i) => i.action.data).join("")).toBe("\x1b[200~a\rb\x1b[201~");
  await expect(page.getByTestId("term-paste-confirm")).toHaveCount(0);
});

test("asks for the terminal back each time its one button is pressed, with the page it saw", async ({ page }) => {
  await opened(page, "back", 3);
  const button = page.getByTestId("second-term-return");
  await expect(button).toHaveText("Return to the main window");
  await button.click();
  await expect.poll(async () => (await intents(page, "return")).length).toBe(1);
  expect((await intents(page, "return"))[0].seen.sequence).toBeGreaterThan(1);
  await button.click();
  await expect.poll(async () => (await intents(page, "return")).length).toBe(2);
});

const ENDS: [Message, string, string][] = [
  [{ t: "end", why: "returned" }, "This terminal is back in the main window", "You can close this window."],
  [{ t: "end", why: "removed" }, "This terminal was closed", "It no longer exists, so there is nothing left to show."],
  [{ t: "end", why: "lost" }, "This terminal went back to the main window", "The main window stopped hearing from this window"],
  [{ t: "end", why: "refused", reason: "images" }, "This terminal went back to the main window", "It is showing a picture, and pictures cannot be copied to another window yet."],
];
for (const [message, title, note] of ENDS) {
  test(`says, over the last screen, what the owner said when it ended the display (${message.t === "end" ? message.why : ""}), and takes no more keys`, async ({ page }) => {
    await opened(page, "last words", 3);
    await publish(page, message);
    await expect(screenOf(page)).toHaveAttribute("data-phase", "end");
    await expect(page.getByTestId("second-term-note").getByRole("alert")).toHaveCount(0);
    await expect(page.getByTestId("second-term-note")).toContainText(title);
    await expect(page.getByTestId("second-term-note")).toContainText(note);
    await expect(rows(page)).toContainText("last words");
    // the one button asks for the terminal back, and there is nothing left to ask for
    await expect(page.getByTestId("second-term-return")).toHaveCount(0);
    await page.keyboard.type("k");
    await page.waitForTimeout(150);
    expect(await intents(page, "terminal-input")).toEqual([]);
  });
}

test("says the same in the language chosen in the main window", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ja"));
  await opened(page, "最後", 3);
  await expect(page.getByTestId("second-term-return")).toHaveText("メインウインドウに戻す");
  await publish(page, { t: "end", why: "refused", reason: "images" });
  await expect(page.getByTestId("second-term-note")).toContainText("このターミナルはメインウインドウに戻りました");
  await expect(page.getByTestId("second-term-note")).toContainText("画像が表示されていて");
  // and the button goes with the display, in any language
  await expect(page.getByTestId("second-term-return")).toHaveCount(0);
});

test("keeps the terminal on the page and says the window cannot reach main when the shell cannot answer, and types nothing meanwhile", async ({ page }) => {
  await opened(page, "still here", 3);
  await page.evaluate(() => ((window as unknown as Stand).__failReads = true));
  await expect(page.getByTestId("second-term-note")).toContainText("Waiting for the main window");
  await expect(rows(page)).toContainText("still here");
  await page.keyboard.type("k");
  await page.waitForTimeout(150);
  expect(await intents(page, "terminal-input")).toEqual([]);
  await page.evaluate(() => ((window as unknown as Stand).__failReads = false));
  await expect(page.getByTestId("second-term-note")).toHaveCount(0);
  await page.keyboard.type("j");
  await expect.poll(async () => (await intents(page, "terminal-input")).map((i) => i.action.data).join("")).toBe("j");
});

test("asks for the terminal back and says it could not show it when what main sent cannot be read", async ({ page }) => {
  await opened(page, "keep", 3);
  await page.evaluate(() => (window as unknown as Stand).__publish({ kind: "terminal", offset: 0, totalBytes: 12, data: "not base64 !", columns: 80, rows: 24 }));
  await expect(screenOf(page)).toHaveAttribute("data-phase", "unreadable");
  await expect(page.getByTestId("second-term-note")).toContainText("This window could not show the terminal");
  await expect.poll(async () => (await intents(page, "return")).length).toBe(1);
  await expect(rows(page)).toContainText("keep");
});

test("calls nothing but the window commands, whatever happens", async ({ page }) => {
  await opened(page, "commands", 3);
  await page.keyboard.type("a");
  await paste(page, "x");
  await page.getByTestId("second-term-return").click();
  await publish(page, { t: "end", why: "returned" });
  await expect(screenOf(page)).toHaveAttribute("data-phase", "end");
  const seen = await commands(page);
  expect(new Set(seen)).toEqual(new Set(["windows_bootstrap", "windows_snapshot", "windows_enqueue", "windows_hint", "plugin:event|listen"]));
  expect(seen[0]).toBe("windows_bootstrap");
  // and it drew its own screen and not the app
  await expect(page.getByTestId("page-home")).toHaveCount(0);
});

// item 163l: Close Window (⌘W) in a terminal's window is Return while there is a terminal to give back, and closes the window when there
// is not, and the program is never closed or signalled by either
const menuClose = (page: Page, asked = true) =>
  page.evaluate((request) => {
    const w = window as unknown as Stand;
    w.__request = request;
    w.__menuHint();
  }, asked);

test("Close Window is the terminal's Return, once, for the request the shell handed over, and does nothing for a hint with none", async ({ page }) => {
  await opened(page, "ready", 3);
  await menuClose(page, false);
  await page.waitForTimeout(200);
  expect(await intents(page, "return")).toEqual([]);
  await menuClose(page);
  await expect.poll(async () => (await intents(page, "return")).length).toBe(1);
  // a held key repeats the hint: the request was taken once, so the second finds none
  await menuClose(page, false);
  await page.waitForTimeout(200);
  expect(await intents(page, "return")).toHaveLength(1);
  // the window asked main for the terminal back and nothing else: it closed nothing and typed nothing
  expect((await commands(page)).filter((c) => c === "windows_close_self")).toEqual([]);
  expect(await intents(page, "terminal-input")).toEqual([]);
});

test("Close Window closes the window of a terminal that has no screen yet, and one whose display has ended, and gives nothing back", async ({ page }) => {
  await shell(page);
  await page.goto("/");
  await expect(screenOf(page)).toHaveAttribute("data-screen", "loading");
  await menuClose(page);
  await expect.poll(async () => (await commands(page)).filter((c) => c === "windows_close_self").length).toBe(1);
  expect(await intents(page, "return")).toEqual([]);
  // the display ended (the terminal went back): its Return button is gone, and the window still closes for the key
  await publish(page, { t: "frames", frames: [snapshot(3, "done")] });
  await publish(page, live(3));
  await expect(screenOf(page)).toHaveAttribute("data-phase", "live");
  await publish(page, { t: "end", why: "returned" });
  await expect(screenOf(page)).toHaveAttribute("data-phase", "end");
  await menuClose(page);
  await expect.poll(async () => (await commands(page)).filter((c) => c === "windows_close_self").length).toBe(2);
  expect(await intents(page, "return")).toEqual([]);
  // still only the window's own commands: its hints to main go by `windows_hint`, never an emit (item 163o)
  expect(new Set(await commands(page))).toEqual(new Set(["windows_bootstrap", "windows_snapshot", "windows_enqueue", "windows_menu_take", "windows_close_self", "plugin:event|listen", "windows_hint"]));
});
