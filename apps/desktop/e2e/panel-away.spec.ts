// A bottom-panel pane open in the second window (item 163k), in a real browser against the mock host: the panel's own React tree (Panel.tsx
// `PaneBody`, `PanePlaceholder`), its state (terminal/state.ts), its terminals and their owners (terminal/terms.ts), and 163j's mover,
// binding and display in the same page. The page has no second window to put a terminal in, so the window is stood in for as the unit
// tests stand it in: the shell's registry is `FakeShell` and the window's display is the real one over an unopened terminal. What this
// spec shows that those cannot is the page itself:
//   1. a pane that goes away leaves a placeholder in its slot, the slots of the others are where they were, and it comes back into its slot
//      with its screen and its shell, which were never touched (the mock host's `start` and `close` are counted);
//   2. with the real mover: what is typed in the window reaches that pane's shell and not the page's, the placeholder's button brings the
//      pane back, a window that goes (the shell revokes it) brings it back by itself, and none of it starts or closes a shell;
//   3. closing a pane that is in the window closes its shell once, because the pane was closed, and tells the window it was;
//   4. a pane is named by its tab and its own id: the same two numbers under another tab name nothing;
//   5. the pane that had the keyboard takes it again when it comes back;
//   6. the placeholder fits the slot it is in (its title and button whole in a short split, its note too where there is room, the title
//      never cut off at the top even at the panel's least height), and its words are in the chosen language.
// Chromium (Playwright's headless shell); nothing here ran in a Tauri window.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { mock, openApp, platformIsMac } from "./term-find-helpers";

const PROJECT = "/home/you/code/web-app";
const SHOTS = process.env.MANUT_SHOTS;
type Call = { op: string; id: number; cwd?: string | null; at?: string; cols?: number; rows?: number; data?: string };
const calls = (page: Page) => page.evaluate(() => ((window as unknown as { __manutShellCalls?: Call[] }).__manutShellCalls ?? []) as Call[]);
const starts = async (page: Page) => (await calls(page)).filter((c) => c.op === "start");
const closes = async (page: Page) => (await calls(page)).filter((c) => c.op === "close");
const writesTo = async (page: Page, id: number) => (await calls(page)).filter((c) => c.op === "write" && c.id === id).map((c) => c.data ?? "").join("");
const wraps = (page: Page) => page.locator('[data-testid="termpanel-layout"]:not([hidden]) [data-testid="termpanel-terminal"]');
const wrap = (page: Page, paneId: number) => page.locator(`[data-testid="termpanel-layout"]:not([hidden]) [data-testid="termpanel-terminal"][data-pane="${paneId}"]`);
const focusedPane = (page: Page) => page.evaluate(() => document.activeElement?.closest('[data-testid="termpanel-terminal"]')?.getAttribute("data-pane") ?? null);
const printTo = (page: Page, pty: number, text: string) => page.evaluate(([p, d]) => (window as unknown as { __manutMockOut(p: number, d: string): boolean }).__manutMockOut(p as number, d as string), [pty, text] as const);
/** Where each pane's slot is, in reading order: its id and its box in whole pixels. */
const slots = (page: Page) =>
  wraps(page).evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return [e.getAttribute("data-pane"), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    }),
  );

async function keys(page: Page) {
  const mac = await platformIsMac(page);
  return { right: mac ? "Meta+d" : "Control+Shift+D", down: mac ? "Meta+Shift+D" : "Alt+Shift+D" };
}

/** The panel open on its first tab, one pane. `text` waits for the shell's first line, which a panel only a row or two tall has scrolled off. */
async function onePane(page: Page, text = true) {
  await openApp(page);
  await page.evaluate(async (p) => {
    const m = (await import("/src/terminal/state.ts" as string)) as { setTerminalCwd(p: string | null): void };
    m.setTerminalCwd(p);
  }, PROJECT);
  await page.keyboard.press("Control+Backquote");
  await expect(page.getByTestId("termpanel")).toBeVisible();
  if (text) await expect(wraps(page).first().locator(".xterm-rows")).toContainText(`login shell in ${PROJECT}`);
  else await expect.poll(async () => (await starts(page)).length).toBe(1);
}

/** The panel open on one tab of three panes: pane 1 on the left, panes 2 and 3 stacked on the right, each its own shell (the mock's). */
async function threePanes(page: Page) {
  await onePane(page);
  const k = await keys(page);
  await page.keyboard.press(k.right);
  await expect(wraps(page)).toHaveCount(2);
  await page.keyboard.press(k.down);
  await expect(wraps(page)).toHaveCount(3);
  await expect.poll(async () => (await starts(page)).length).toBe(3);
  await expect.poll(() => focusedPane(page)).toBe("3");
  await expect.poll(async () => (await slots(page)).map((s) => s[0])).toEqual(["1", "2", "3"]);
  // the panes' sizes have settled: a shell is told its size once after each change
  await page.waitForTimeout(250);
}

const setAway = (page: Page, at: { tabId: number; paneId: number } | null) =>
  page.evaluate(async (a) => {
    const m = (await import("/src/terminal/state.ts" as string)) as typeof import("../src/terminal/state");
    return m.setPaneAway(a);
  }, at);

type Rig = {
  mover: { show(t: object): Promise<{ ok: boolean; reason?: string }>; back(): Promise<void>; placement(): string; shown(): unknown };
  opened: object[];
  closed: object[];
  displays: { getSnapshot(): { kind: string; why?: string }; presentation: { term: { input(d: string, user: boolean): void; buffer: { active: { length: number; getLine(y: number): { translateToString(t: boolean): string } | undefined } } } } }[];
  shells: Map<string, { revoked: boolean }>;
};
/** The real mover over the panel's own owners, with a stand-in shell registry and a real display for each window it makes, and the panel's
 *  placeholder following it, as windows/owner.ts wires them in the app. */
async function mounted(page: Page) {
  await page.evaluate(async () => {
    const load = async (p: string) => (await import(/* @vite-ignore */ p)) as never;
    const move = (await load("/src/windows/terminalMove.ts")) as typeof import("../src/windows/terminalMove");
    const place = (await load("/src/windows/panePlacement.ts")) as typeof import("../src/windows/panePlacement");
    const bind = (await load("/src/windows/terminalBinding.ts")) as typeof import("../src/windows/terminalBinding");
    const disp = (await load("/src/windows/terminalDisplay.ts")) as typeof import("../src/windows/terminalDisplay");
    const view = (await load("/src/windows/viewClient.ts")) as typeof import("../src/windows/viewClient");
    const kit = (await load("/src/windows/testkit.ts")) as typeof import("../src/windows/testkit");
    const proto = (await load("/src/windows/protocol.ts")) as typeof import("../src/windows/protocol");
    const terms = (await load("/src/terminal/terms.ts")) as typeof import("../src/terminal/terms");
    const shells = new Map<string, InstanceType<typeof kit.FakeShell>>();
    const opened: object[] = [];
    const closed: object[] = [];
    const displays: ReturnType<typeof disp.createTerminalDisplay>[] = [];
    let held: object | null = null;
    const key = (t: object) => JSON.stringify(t);
    const mover = move.createTerminalMover({
      owner: (t) => (t.kind === "panel-pane" ? terms.paneOwner(t.tabId, t.paneId) : null),
      open: async (t) => {
        opened.push(t);
        if (held) throw new Error("a window is registered already");
        held = t;
        const shell = new kit.FakeShell(kit.assignedTo(t));
        shells.set(key(t), shell);
        const client = view.createViewClient(shell.assigned, shell.bridgeFor("secondary"));
        displays.push(disp.createTerminalDisplay(client, {}, { settleMs: 5, retryMs: 60 }));
        await client.connect();
        return { label: "secondary", role: "secondary", target: t, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1 };
      },
      close: async (t) => {
        closed.push(t);
        if (held && proto.sameTarget(held as never, t)) held = null;
      },
      bind: async (role, owner, options) => {
        const shell = shells.get(key(role.target!))!;
        return bind.bindTerminalOwner(shell.assigned, shell.bridgeFor("main"), owner, { keepaliveMs: 100, pollMs: 50, stallMs: 5000, ...options });
      },
    });
    place.followPlacement(mover);
    (window as unknown as { __rig: unknown }).__rig = { mover, opened, closed, displays, shells };
  });
}
const pane = (tabId: number, paneId: number) => ({ kind: "panel-pane", tabId, paneId }) as const;
const show = (page: Page, tabId: number, paneId: number) => page.evaluate(([t, p]) => (window as unknown as { __rig: Rig }).__rig.mover.show({ kind: "panel-pane", tabId: t, paneId: p }), [tabId, paneId] as const);
const placement = (page: Page) => page.evaluate(() => (window as unknown as { __rig: Rig }).__rig.mover.placement());
const windowText = (page: Page, index = 0) =>
  page.evaluate((i) => {
    const t = (window as unknown as { __rig: Rig }).__rig.displays[i]?.presentation.term;
    return t ? Array.from({ length: t.buffer.active.length }, (_, y) => t.buffer.active.getLine(y)?.translateToString(true) ?? "").join("\n") : "";
  }, index);
const windowPhase = (page: Page, index = 0) => page.evaluate((i) => (window as unknown as { __rig: Rig }).__rig.displays[i]?.getSnapshot(), index);
const revoke = (page: Page, target: object) => page.evaluate((t) => void ((window as unknown as { __rig: Rig }).__rig.shells.get(JSON.stringify(t))!.revoked = true), target);

test.beforeEach(async () => {
  await mock("mock.reset");
});

test("a pane that goes away leaves a placeholder in its slot and comes back into it with its screen and its shell, which start and close nothing", async ({ page }) => {
  await threePanes(page);
  const ptys = (await starts(page)).map((c) => c.id);
  await printTo(page, ptys[1], "kept text\r\n$ ");
  await expect(wrap(page, 2).locator(".xterm-rows")).toContainText("kept text");
  const before = await slots(page);
  expect(await setAway(page, { tabId: 1, paneId: 2 })).toBe(true);
  await expect(wrap(page, 2)).toHaveAttribute("data-away", "true");
  await expect(wrap(page, 2).getByTestId("termpanel-away")).toBeVisible();
  await expect(wrap(page, 2).getByTestId("termpanel-away")).toContainText("Open in its own window");
  await expect(wrap(page, 2).locator(".xterm")).toHaveCount(0);
  // the placeholder is the slot's whole content: the pane's box is not left beside it to share the room
  await expect(wrap(page, 2).locator(".term-box")).toHaveCount(0);
  // the others are drawn as they were, and every slot, the placeholder's included, is where it was
  await expect(wrap(page, 1).locator(".xterm")).toHaveCount(1);
  await expect(wrap(page, 3).locator(".xterm")).toHaveCount(1);
  expect(await slots(page)).toEqual(before);
  expect(await starts(page)).toHaveLength(3);
  expect(await closes(page)).toEqual([]);
  // back into the slot it left: its screen is what it was, nobody started a shell, and the tab's focused pane has the keyboard
  expect(await setAway(page, null)).toBe(true);
  await expect(wrap(page, 2)).not.toHaveAttribute("data-away", "true");
  await expect(wrap(page, 2).locator(".xterm")).toHaveCount(1);
  await expect(wrap(page, 2).locator(".term-box")).toHaveCount(1);
  await expect(wrap(page, 2).locator(".xterm-rows")).toContainText("kept text");
  await expect(page.getByTestId("termpanel-away")).toHaveCount(0);
  expect(await slots(page)).toEqual(before);
  await expect.poll(() => focusedPane(page)).toBe("3");
  expect(await starts(page)).toHaveLength(3);
  expect(await closes(page)).toEqual([]);
  // and its shell still answers the page's keys, as the one shell it always was
  await page.keyboard.type("echo third\r");
  await expect.poll(() => writesTo(page, ptys[2])).toBe("echo third\r");
  expect(await writesTo(page, ptys[1])).toBe("");
});

test("the pane that had the keyboard takes it again when it comes back, and the page's keys have nowhere to go meanwhile", async ({ page }) => {
  await threePanes(page);
  const ptys = (await starts(page)).map((c) => c.id);
  const mac = await platformIsMac(page);
  // the keyboard moves from pane 3 to the pane above it, pane 2
  await page.keyboard.press(mac ? "Meta+Alt+ArrowUp" : "Control+Alt+ArrowUp");
  await expect.poll(() => focusedPane(page)).toBe("2");
  await setAway(page, { tabId: 1, paneId: 2 });
  await expect(wrap(page, 2)).toHaveAttribute("data-away", "true");
  // its terminal left the page with the keyboard in it: nothing in the page has it now, so a key typed reaches no shell
  await expect.poll(() => focusedPane(page)).toBeNull();
  await page.keyboard.type("lost");
  await page.waitForTimeout(100);
  expect((await calls(page)).filter((c) => c.op === "write")).toEqual([]);
  // back, and it has the keyboard again without being clicked
  await setAway(page, null);
  await expect.poll(() => focusedPane(page)).toBe("2");
  await page.keyboard.type("found\r");
  await expect.poll(() => writesTo(page, ptys[1])).toBe("found\r");
});

/** a 1x1 red PNG in iTerm2's inline image protocol (as e2e/term-images.spec.ts): a picture a program prints, which a copy of its screen cannot carry */
const OSC_1337 = `\x1b]1337;File=inline=1;size=70:iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==\x07`;

// Item 163p, the lead's review of 163k: a pane that comes back on its own took the keyboard, so the rest of what the person was typing in the chat
// box, Enter included, ran in the shell. It takes the keyboard only when nothing else has it, or in the panel, or when the person pressed the button.
test("a pane that comes back by itself (its program printed a picture) leaves the keyboard in the chat box, and the rest of what is typed there never reaches a shell", async ({ page }) => {
  await onePane(page);
  const [pty] = (await starts(page)).map((c) => c.id);
  await mounted(page);
  expect(await show(page, 1, 1)).toEqual({ ok: true });
  await expect(wrap(page, 1)).toHaveAttribute("data-away", "true");
  await expect.poll(async () => (await windowPhase(page))?.kind).toBe("live");
  // the person is writing a message in the chat box
  const box = page.getByTestId("composer");
  await box.click();
  await page.keyboard.type("half of a message");
  // the program prints a picture while the window holds it: a copy of its screen would drift, so the pane comes back, by itself
  await printTo(page, pty, `${OSC_1337}\r\n`);
  await expect(wrap(page, 1)).not.toHaveAttribute("data-away", "true");
  await expect.poll(() => placement(page)).toBe("main");
  await expect(wrap(page, 1).locator(".xterm")).toHaveCount(1);
  // the keyboard did not move, so the rest of the message, Enter included, goes where it was going
  await expect(box).toBeFocused();
  await expect.poll(() => focusedPane(page)).toBeNull();
  await page.keyboard.type(", and the rest");
  await expect(box).toHaveValue("half of a message, and the rest");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  expect((await calls(page)).filter((c) => c.op === "write")).toEqual([]);
});

test("the placeholder's button gives the pane the keyboard, even when the click moves no focus and the keyboard was in the chat box", async ({ page }) => {
  await onePane(page);
  const [pty] = (await starts(page)).map((c) => c.id);
  await mounted(page);
  expect(await show(page, 1, 1)).toEqual({ ok: true });
  await expect(wrap(page, 1)).toHaveAttribute("data-away", "true");
  await expect.poll(async () => (await windowPhase(page))?.kind).toBe("live");
  const box = page.getByTestId("composer");
  await box.click();
  await expect(box).toBeFocused();
  // a click that leaves the keyboard where it is, as a button does in Safari: the person pressed it, so the pane they asked for takes the keyboard
  await page.getByTestId("termpanel-away-return").evaluate((button) => (button as HTMLButtonElement).click());
  await expect(wrap(page, 1)).not.toHaveAttribute("data-away", "true");
  await expect.poll(() => focusedPane(page)).toBe("1");
  await page.keyboard.type("echo asked\r");
  await expect.poll(() => writesTo(page, pty)).toBe("echo asked\r");
});

// Item 163n, the lead's review of 163p: being in the panel is not enough, since the panel holds controls and fields that are not a terminal (its
// buttons, its find bar, a script's fields). Only the page body or a panel terminal's own textarea counts as free.
test("a pane that comes back by itself leaves the keyboard on a control of the panel that is not a terminal", async ({ page }) => {
  await onePane(page);
  const [pty] = (await starts(page)).map((c) => c.id);
  await setAway(page, { tabId: 1, paneId: 1 });
  await expect(wrap(page, 1)).toHaveAttribute("data-away", "true");
  // the keyboard is on a control of the panel (its New tab button)
  await page.getByTestId("termpanel-new").focus();
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-testid="termpanel"]') !== null)).toBe(true);
  await setAway(page, null);
  await expect(wrap(page, 1)).not.toHaveAttribute("data-away", "true");
  await page.waitForTimeout(150);
  await expect(page.getByTestId("termpanel-new")).toBeFocused();
  expect(await focusedPane(page)).toBeNull();
  await page.keyboard.type("not for the shell");
  await page.waitForTimeout(150);
  expect(await writesTo(page, pty)).toBe("");
});

test("a pane that comes back by itself takes the keyboard when nothing in the page has it", async ({ page }) => {
  await onePane(page);
  const [pty] = (await starts(page)).map((c) => c.id);
  await setAway(page, { tabId: 1, paneId: 1 });
  await expect(wrap(page, 1)).toHaveAttribute("data-away", "true");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await setAway(page, null);
  await expect.poll(() => focusedPane(page)).toBe("1");
  await page.keyboard.type("in panel\r");
  await expect.poll(() => writesTo(page, pty)).toBe("in panel\r");
});

// Item 163p, the lead's review of 163k: the line "press Return to start a new shell" showed in the window, where Return does nothing (a window's display
// takes no key once its program has ended).
test("a shell that ends by itself while its pane is in the window says it ended, and does not promise a Return that does nothing there", async ({ page }) => {
  await onePane(page);
  const [pty] = (await starts(page)).map((c) => c.id);
  await mounted(page);
  expect(await show(page, 1, 1)).toEqual({ ok: true });
  await expect(wrap(page, 1)).toHaveAttribute("data-away", "true");
  await expect.poll(async () => (await windowPhase(page))?.kind).toBe("live");
  // the program ends with an error before anyone typed in it, so its pane stays (the mock host's own exit)
  await page.evaluate(async (id) => {
    const host = ((await import("/src/terminal/host.ts" as string)) as typeof import("../src/terminal/host")).getShellHost() as unknown as { live: Map<number, { exit(code: number | null): void }> };
    host.live.get(id)!.exit(1);
  }, pty);
  await expect.poll(() => windowText(page)).toContain("ended with code 1");
  expect(await windowText(page)).not.toContain("to start a new shell");
  // back in the main window the same screen says the same, and Return there still starts a new shell, once
  await wrap(page, 1).getByTestId("termpanel-away-return").click();
  await expect(wrap(page, 1)).not.toHaveAttribute("data-away", "true");
  await expect(wrap(page, 1).locator(".xterm-rows")).toContainText("ended with code 1");
  await expect.poll(() => focusedPane(page)).toBe("1");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await starts(page)).length).toBe(2);
});

test("the layout around an away pane carries on: a pane closed beside it gives its room to it, and it still comes back to the slot it is in", async ({ page }) => {
  await threePanes(page);
  await setAway(page, { tabId: 1, paneId: 2 });
  await expect(wrap(page, 2)).toHaveAttribute("data-away", "true");
  // pane 3 (under it) closes: the placeholder takes the room, on the right of pane 1
  await page.evaluate(async () => ((await import("/src/terminal/state.ts" as string)) as typeof import("../src/terminal/state")).closePane(3));
  await expect(wraps(page)).toHaveCount(2);
  const slotsNow = await slots(page);
  expect(slotsNow.map((s) => s[0])).toEqual(["1", "2"]);
  const [left, right] = slotsNow;
  expect(right[1]).toBeGreaterThan(left[1]);
  expect(right[2]).toBe(left[2]);
  expect(right[4]).toBe(left[4]);
  expect(await starts(page)).toHaveLength(3);
  // only pane 3's shell was closed, by its own close (the panel disposes a closed pane's terminal in an effect after it draws)
  await expect.poll(async () => (await closes(page)).length).toBe(1);
  await setAway(page, null);
  await expect(wrap(page, 2).locator(".xterm")).toHaveCount(1);
  expect(await slots(page)).toEqual(slotsNow);
  expect(await starts(page)).toHaveLength(3);
});

test("with the real mover: what is typed in the window reaches that pane's shell, the placeholder's button brings it back, and no shell starts or closes", async ({ page }) => {
  await threePanes(page);
  const ptys = (await starts(page)).map((c) => c.id);
  await mounted(page);
  expect(await show(page, 1, 2)).toEqual({ ok: true });
  await expect(wrap(page, 2)).toHaveAttribute("data-away", "true");
  await expect.poll(() => windowText(page)).toContain(`login shell in ${PROJECT}`);
  await expect.poll(async () => (await windowPhase(page))?.kind).toBe("live");
  // what is typed in the window goes to pane 2's shell, once, and what the page types goes to the pane that has its keyboard
  await page.evaluate(() => (window as unknown as { __rig: Rig }).__rig.displays[0].presentation.term.input("ls\r", true));
  await expect.poll(() => writesTo(page, ptys[1])).toBe("ls\r");
  await page.keyboard.type("echo third\r");
  await expect.poll(() => writesTo(page, ptys[2])).toBe("echo third\r");
  expect(await writesTo(page, ptys[1])).toBe("ls\r");
  // what the shell prints while it is there shows there
  await printTo(page, ptys[1], "printed away\r\n");
  await expect.poll(() => windowText(page)).toContain("printed away");
  // the button brings it back through the same mover, once, and its screen has what was printed meanwhile
  await wrap(page, 2).getByTestId("termpanel-away-return").click();
  await expect(wrap(page, 2)).not.toHaveAttribute("data-away", "true");
  await expect.poll(() => placement(page)).toBe("main");
  await expect(wrap(page, 2).locator(".xterm-rows")).toContainText("printed away");
  expect(await starts(page)).toHaveLength(3);
  expect(await closes(page)).toEqual([]);
  // and it is the page's again: a click in it and its keys go to its shell
  await wrap(page, 2).locator(".xterm").click();
  await page.keyboard.type("pwd\r");
  await expect.poll(() => writesTo(page, ptys[1])).toBe("ls\rpwd\r");
});

test("with the real mover: a window that goes brings the pane back by itself, from either end, and closes no shell", async ({ page }) => {
  await threePanes(page);
  await mounted(page);
  expect(await show(page, 1, 3)).toEqual({ ok: true });
  await expect(wrap(page, 3)).toHaveAttribute("data-away", "true");
  await expect.poll(async () => (await windowPhase(page))?.kind).toBe("live");
  // the shell's registry revokes the window: main hears it in a few seconds and takes the pane back
  await revoke(page, pane(1, 3));
  await expect(wrap(page, 3)).not.toHaveAttribute("data-away", "true", { timeout: 15_000 });
  await expect.poll(() => placement(page)).toBe("main");
  expect(await starts(page)).toHaveLength(3);
  expect(await closes(page)).toEqual([]);
  // the window's own Return: the pane comes back and the window says so
  expect(await show(page, 1, 3)).toEqual({ ok: true });
  await expect(wrap(page, 3)).toHaveAttribute("data-away", "true");
  await expect.poll(async () => (await windowPhase(page, 1))?.kind).toBe("live");
  await page.evaluate(() => (window as unknown as { __rig: { displays: { giveBack(): void }[] } }).__rig.displays[1].giveBack());
  await expect(wrap(page, 3)).not.toHaveAttribute("data-away", "true");
  await expect.poll(async () => (await windowPhase(page, 1))?.kind).toBe("end");
  expect(await starts(page)).toHaveLength(3);
  expect(await closes(page)).toEqual([]);
});

test("with the real mover: closing a pane that is in the window closes its shell once, and tells the window it was closed", async ({ page }) => {
  await threePanes(page);
  const ptys = (await starts(page)).map((c) => c.id);
  await mounted(page);
  expect(await show(page, 1, 2)).toEqual({ ok: true });
  await expect(wrap(page, 2)).toHaveAttribute("data-away", "true");
  await expect.poll(async () => (await windowPhase(page))?.kind).toBe("live");
  // the person closes the pane (the panel's own close: its key, or its shell exiting, does the same)
  await page.evaluate(async () => ((await import("/src/terminal/state.ts" as string)) as typeof import("../src/terminal/state")).closePane(2));
  await expect(wraps(page)).toHaveCount(2);
  await expect.poll(() => placement(page)).toBe("main");
  await expect.poll(async () => (await closes(page)).map((c) => c.id)).toEqual([ptys[1]]);
  await expect.poll(async () => (await windowPhase(page))?.why).toBe("removed");
  expect(await starts(page)).toHaveLength(3);
});

test("a pane is named by its tab and its own id: the same two numbers under another tab name nothing, and the pane that is named is shown", async ({ page }) => {
  await threePanes(page);
  // a second tab: key 2 and pane 4, so pane 3 is in tab 1 and tab 3 does not exist
  await page.getByTestId("termpanel-new").click();
  await expect.poll(async () => (await starts(page)).length).toBe(4);
  await mounted(page);
  for (const [tab, id] of [[2, 3], [1, 4], [3, 3], [3, 4], [4, 4]] as const) {
    expect(await show(page, tab, id), `${tab}/${id}`).toMatchObject({ ok: false, reason: "closed" });
  }
  expect(await page.evaluate(() => (window as unknown as { __rig: Rig }).__rig.opened)).toEqual([]);
  expect(await show(page, 1, 3)).toEqual({ ok: true });
  expect(await page.evaluate(() => (window as unknown as { __rig: Rig }).__rig.opened)).toEqual([pane(1, 3)]);
  // the second tab's pane is shown after it, and the first goes back
  expect(await show(page, 2, 4)).toEqual({ ok: true });
  expect(await page.evaluate(() => (window as unknown as { __rig: Rig }).__rig.closed)).toEqual([pane(1, 3)]);
  expect(await closes(page)).toEqual([]);
});

test("the placeholder fits the slot it is in at the panel's usual height, and says more where there is room", async ({ page }) => {
  await threePanes(page);
  await setAway(page, { tabId: 1, paneId: 2 });
  const box = wrap(page, 2).getByTestId("termpanel-away");
  const fits = () =>
    box.evaluate((el) => {
      const slot = el.getBoundingClientRect();
      const inside = (n: Element | null) => {
        const r = n?.getBoundingClientRect();
        return !!r && r.top >= slot.top - 0.5 && r.bottom <= slot.bottom + 0.5 && r.left >= slot.left - 0.5 && r.right <= slot.right + 0.5;
      };
      const title = el.querySelector(".termpanel-away-title")!.getBoundingClientRect();
      const button = el.querySelector("button")!.getBoundingClientRect();
      return {
        title: inside(el.querySelector(".termpanel-away-title")),
        button: inside(el.querySelector("button")),
        note: getComputedStyle(el.querySelector(".termpanel-away-note")!).display !== "none",
        height: Math.round(slot.height),
        // how far the words are from the middle of the slot, across and down
        across: Math.round(Math.abs(title.left + title.width / 2 - (slot.left + slot.width / 2))),
        down: Math.round(Math.abs(title.top - slot.top - (slot.bottom - button.bottom))),
      };
    });
  // the panel at its default height splits this pane to a short slot: the title and the button are whole in it, and the note is not drawn
  const tight = await fits();
  expect(tight, JSON.stringify(tight)).toMatchObject({ title: true, button: true, note: false });
  // the same pane alone in its tab has the room: the note shows as well, and all of it is inside
  await page.evaluate(async () => {
    const m = (await import("/src/terminal/state.ts" as string)) as typeof import("../src/terminal/state");
    m.closePane(3);
    m.closePane(1);
  });
  await expect(wraps(page)).toHaveCount(1);
  const roomy = await fits();
  expect(roomy, JSON.stringify(roomy)).toMatchObject({ title: true, button: true, note: true });
  expect(roomy.height).toBeGreaterThan(tight.height);
  // and the words are in the middle of it, across and down
  expect(roomy.across, JSON.stringify(roomy)).toBeLessThanOrEqual(2);
  expect(roomy.down, JSON.stringify(roomy)).toBeLessThanOrEqual(3);
});

test("at the panel's least height, in the narrowest panes, the title is never cut off at the top: what does not fit goes from the bottom", async ({ page }) => {
  // the panel as short as it can be (Panel.tsx PANEL_H_MIN), and four panes in it: the smallest slots a person can make
  await page.addInitScript(() => localStorage.setItem("manut.termpanel.h", "120"));
  await onePane(page, false);
  const k = await keys(page);
  await page.keyboard.press(k.right);
  await expect(wraps(page)).toHaveCount(2);
  await page.keyboard.press(k.down);
  await expect(wraps(page)).toHaveCount(3);
  await setAway(page, { tabId: 1, paneId: 2 });
  const box = wrap(page, 2).getByTestId("termpanel-away");
  const read = () =>
    box.evaluate((el) => {
      const slot = el.getBoundingClientRect();
      const title = el.querySelector(".termpanel-away-title")!.getBoundingClientRect();
      return { slotHeight: Math.round(slot.height), slotWidth: Math.round(slot.width), titleTop: Math.round(title.top - slot.top), titleLeft: Math.round(title.left - slot.left), titleRight: Math.round(slot.right - title.right) };
    });
  const small = await read();
  expect(small.titleTop, JSON.stringify(small)).toBeGreaterThanOrEqual(0);
  expect(small.titleLeft, JSON.stringify(small)).toBeGreaterThanOrEqual(0);
  expect(small.titleRight, JSON.stringify(small)).toBeGreaterThanOrEqual(0);
  // and it is a small slot: smaller than at the usual height, which is the point of looking
  expect(small.slotHeight).toBeLessThan(80);
});

test("the placeholder's words are in the chosen language", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manut.lang", "ja"));
  await threePanes(page);
  await setAway(page, { tabId: 1, paneId: 2 });
  await expect(wrap(page, 2).getByTestId("termpanel-away")).toContainText("専用のウインドウで開いています");
  await expect(wrap(page, 2).getByTestId("termpanel-away-return")).toHaveText("このウインドウに戻す");
});

test.describe("shots", () => {
  test.skip(!SHOTS, "MANUT_SHOTS unset");
  test.beforeAll(() => mkdirSync(SHOTS!, { recursive: true }));
  for (const theme of ["dark", "light"] as const) {
    // a pane in a split, which is a short slot (the note gives way), and a pane alone in its tab, which has room for it
    test(`panel-away-${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await threePanes(page);
      const ptys = (await starts(page)).map((c) => c.id);
      await printTo(page, ptys[0], "pnpm test\r\n 1 passed\r\n$ ");
      await setAway(page, { tabId: 1, paneId: 2 });
      await expect(wrap(page, 2).getByTestId("termpanel-away")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/panel-away-${theme}.png`, animations: "disabled" });
    });
    test(`panel-away-alone-${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await onePane(page);
      await setAway(page, { tabId: 1, paneId: 1 });
      await expect(wrap(page, 1).getByTestId("termpanel-away")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/panel-away-alone-${theme}.png`, animations: "disabled" });
    });
  }
});
