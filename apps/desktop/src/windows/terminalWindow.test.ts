// A session terminal shown in the second window (item 163j), end to end over the fake shell: the real owner of the terminal
// (sessions/termOwner.ts) and the real binding on main's side, the real display on the window's side, a real unopened xterm at each
// end, and a fake host that records every call the owner makes of it. What the person does in the window, and what the window and
// the shell do on their own (closing, crashing, hanging), is driven here, and each case ends with the same count: the program was
// not started (the fake host has no `start`), not closed unless the sessions store closes it, and acknowledged once per message.
import { ImageAddon } from "@xterm/addon-image";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachImages } from "../sessions/term/engine-image";
import type { OwnerHooks } from "../sessions/termOwner";
import { createViewClient } from "./viewClient";
import { assignedTo, FakeShell } from "./testkit";
import { bindTerminalOwner, END_TELLS, type BindOptions, type TerminalBinding } from "./terminalBinding";
import { createTerminalDisplay, pieces, type DisplayOptions, type Phase } from "./terminalDisplay";
import { ownerRig, rowsOf, screenOf, until } from "./termkit";
import { PAGE_BYTES } from "./terminalWire";
import { explainRefusal, whyWords } from "./terminalWords";
import type { EndWhy } from "./terminalWire";
import type { Target } from "./protocol";

const cleanups: (() => void)[] = [];
afterEach(() => {
  try {
    for (const dispose of cleanups.splice(0).reverse()) dispose();
  } finally {
    vi.unstubAllGlobals();
  }
});

const session: Target = { kind: "session-terminal", sessionId: "session-1" };
const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Both ends of one terminal's display, joined by the fake shell. `bind` starts main's side; the display's side starts at once. */
function rig(options: { hooks?: OwnerHooks; binding?: Partial<BindOptions>; display?: DisplayOptions; cols?: number; rows?: number } = {}) {
  const base = ownerRig({ hooks: options.hooks, cols: options.cols, rows: options.rows });
  const shell = new FakeShell(assignedTo(session));
  const client = createViewClient(shell.assigned, shell.bridgeFor("secondary"));
  const display = createTerminalDisplay(client, {}, { settleMs: 5, retryMs: 60, ...options.display });
  const phases: Phase["kind"][] = [];
  display.subscribe(() => phases.push(display.getSnapshot().kind));
  const ends: [EndWhy, string | undefined][] = [];
  let binding: TerminalBinding | null = null;
  cleanups.push(() => {
    void binding?.stop();
    display.stop();
    client.stop();
    base.dispose();
  });
  return {
    ...base,
    shell, client, display, phases, ends,
    get binding() { return binding!; },
    /** Main starts carrying the display: the window's page has read nothing yet. */
    async bind() {
      await client.connect();
      binding = await bindTerminalOwner(shell.assigned, shell.bridgeFor("main"), base.owner, {
        onEnd: (why, reason) => void ends.push([why, reason]),
        keepaliveMs: 40,
        pollMs: 15,
        stallMs: 400,
        ...options.binding,
      });
      return binding;
    },
    /** What the window's terminal holds and what the program's terminal holds: the same, cell for cell. */
    same: () => expect(screenOf(display.presentation.term)).toEqual(screenOf(base.canonical)),
    live: () => until(() => display.getSnapshot().kind === "live", "the display to be live"),
    type: (data: string) => display.presentation.term.input(data, true),
  };
}

const TUI = "\x1b[?1049h\x1b[H\x1b[2J╭────╮\r\n│TUI │\x1b[?25l\x1b[5 q\x1b[?2004h";

describe("showing a terminal in the second window", () => {
  it("copies its screen, makes the window the one that types, and carries what the program prints after: the same screen, cell for cell", async () => {
    const r = rig();
    await r.port.output("one\r\n\x1b[32mtwo\x1b[0m\r\n" + "x".repeat(70) + "\r\n한글 👨‍👩‍👧‍👦\r\n");
    await r.bind();
    await r.live();
    expect(r.owner.active).toBe("presentation");
    r.same();
    await r.port.output("\r\nthree\x1b[?1049h\x1b[HTUI\x1b[?1049l\r\nfour");
    await until(() => rowsOf(r.display.presentation.term).includes("four"), "the output to reach the window");
    r.same();
    expect(r.phases).toContain("syncing");
    // the program was neither started nor closed, and every message was acknowledged once, in order
    expect(r.pty.closes).toEqual([]);
    expect(r.pty.resizes).toEqual([]);
    expect(r.pty.writes).toEqual([]);
    expect(r.pty.acks.map(([, n]) => n)).toEqual([bytes("one\r\n\x1b[32mtwo\x1b[0m\r\n" + "x".repeat(70) + "\r\n한글 👨‍👩‍👧‍👦\r\n"), bytes("\r\nthree\x1b[?1049h\x1b[HTUI\x1b[?1049l\r\nfour")]);
    expect(r.t.hostId).toBe(7);
    expect(r.t.closed).toBe(false);
  });

  it("moves a screen of many pages one page at a time, each only after the window took in the one before, and it is whole", async () => {
    const r = rig({ cols: 100, rows: 30 });
    // a colour for every character: the screen and its scrollback are far larger as escapes than as text
    const text = Array.from({ length: 260 }, (_, i) => Array.from({ length: 98 }, (_, j) => `\x1b[3${(i + j) % 8}m${String.fromCharCode(97 + ((i * 7 + j) % 26))}`).join("") + "\x1b[0m").join("\r\n");
    await r.port.output(text + TUI);
    await r.bind();
    await r.live();
    r.same();
    const published = r.shell.published.map((s) => s.view);
    const pages = published.filter((v) => v.kind === "terminal" && v.offset >= 0);
    expect(pages.length).toBeGreaterThan(4);
    for (const page of pages) expect(page.kind === "terminal" && page.data.length <= PAGE_BYTES).toBe(true);
    // consecutive sequences, and no page went out while the one before it was waiting for its receipt: the receipts are the window's
    expect(r.shell.published.map((s) => s.identity.sequence)).toEqual(r.shell.published.map((_, i) => i + 1));
    const delivered = [...r.shell.completed.values()].filter((receipt) => receipt.state === "accepted");
    expect(delivered.length).toBeGreaterThanOrEqual(pages.length - 1);
    expect(r.pty.closes).toEqual([]);
  });

  it("types for the person only once the owner said so, at the screen's generation, in order, and the program hears it once", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    // before the owner says this window holds the keys, nothing typed there goes anywhere
    r.type("early");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(r.pty.writes).toEqual([]);
    await r.live();
    r.type("k");
    r.type("é");
    await until(() => r.pty.typed.join("") === "ké", "the keys to reach the program");
    expect(r.pty.typed).toEqual(["k", "é"]);
    // the row is marked used by its keys, which the sessions store hears through the owner's hook
    expect(r.input.mock.calls).toEqual([["k", "user"], ["é", "user"]]);
    expect(r.pty.closes).toEqual([]);
  });

  it("answers its program's queries once, from the terminal in the main window, and never from the copy", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    await r.port.output("\x1b[5n\x1b[6n");
    await until(() => r.pty.writes.length >= 2, "the terminal's replies");
    await until(() => rowsOf(r.display.presentation.term)[0] === "ready", "the copy to take in the query");
    await new Promise((resolve) => setTimeout(resolve, 60));
    // the copy parsed the same two queries and answered neither: only the owner's terminal did, once each
    expect(r.pty.typed).toEqual(["\x1b[0n", expect.stringMatching(/^\x1b\[\d+;\d+R$/)]);
    expect(r.input.mock.calls.map(([, origin]) => origin)).toEqual(["reply", "reply"]);
  });

  it("is the only writer: the main window's keys are refused while the window holds them, and its own typing and dropped files still go", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    r.canonical.input("m", true);
    expect(r.pty.writes).toEqual([]);
    r.type("w");
    await until(() => r.pty.typed.includes("w"), "the window's key");
    // a path the person dropped on the row, or a bot's prompt they allowed, is typed by the store through the owner's write: it is the
    // person's own act in the main window, and does not wait for the keys to come back
    await r.owner.write("/tmp/file.png ");
    expect(r.pty.typed).toEqual(["w", "/tmp/file.png "]);
    expect(r.owner.mayFit()).toBe(false);
  });

  it("refuses a key typed against a screen that is gone: an old generation reaches neither the program nor the new screen", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    const generation = r.display.presentation.stamp.generation;
    // another size ends the screen the window shows: its generation moves on and the keys are the page's until a new one is taken
    expect(await r.owner.userResize("presentation", generation, 50, 10)).toBe(true);
    // The window has not yet heard of the new screen, so it still types as it did: a key made against the old one, on its way
    r.type("late");
    await until(() => [...r.shell.completed.values()].some((receipt) => receipt.state === "refused" && receipt.reason === "stale_display"), "the owner's refusal of the late key");
    // the new screen is taken in and made the one that types (the window was live on the old one the whole time, so wait for the new)
    await until(() => r.display.presentation.stamp.generation > generation && r.display.getSnapshot().kind === "live", "the window to be live on the new screen");
    // the new screen is live, took nothing of it, and the program heard nothing
    expect(r.pty.typed).toEqual([]);
    r.type("fresh");
    await until(() => r.pty.typed.includes("fresh"), "a key on the new screen");
    expect(r.pty.typed).toEqual(["fresh"]);
  });

  it("refuses a size or a key made against a screen that is gone, and a receipt for a page that is not the one waiting, with no effect", async () => {
    // a stall long enough that the quiet window below is not given up on while this runs
    const r = rig({ binding: { stallMs: 5000 } });
    await r.port.output("ready");
    await r.bind();
    await r.live();
    const generation = r.display.presentation.stamp.generation;
    const seen = r.client.getSnapshot().snapshot!.identity;
    // These are sent last: an operation id that jumps ahead makes every id below it read as old to the shell, so the window's own
    // receipts would stop being taken, as they are meant to once a window has used an id.
    const send = (operationId: number, identity: typeof seen, action: object) =>
      r.client.send({ kind: "intent", operationId, startDeadline: Date.now() + 5000, seen: identity, action });
    // the window goes quiet first, so the page waiting in the shell's slot stays the one waiting, and what main would do on a wrong
    // receipt (send the next page) can be seen not to happen
    r.display.stop();
    await new Promise((resolve) => setTimeout(resolve, 80));
    const published = r.shell.published.length;
    // above every id the window used, which count from the clock (terminalDisplay.ts)
    const id = Math.floor(Date.now() * 1000) + 1_000_000;
    await send(id + 1, seen, { kind: "terminal-resize", generation: generation + 7, columns: 30, rows: 8 });
    await send(id + 2, { ...seen, sequence: 1 }, { kind: "terminal-delivered" });
    await send(id + 3, seen, { kind: "terminal-input", generation: generation + 7, data: "late" });
    await until(() => [id + 1, id + 2, id + 3].every((n) => r.shell.completed.has(n)), "the owner's answers");
    expect(r.shell.completed.get(id + 1)).toMatchObject({ state: "refused", reason: "stale_display" });
    expect(r.shell.completed.get(id + 2)).toMatchObject({ state: "refused", reason: "stale_sequence" });
    expect(r.shell.completed.get(id + 3)).toMatchObject({ state: "refused", reason: "stale_display" });
    // nothing was resized, typed or sent on: the same screen is still the one that types, and no page went out on a wrong receipt
    expect(r.shell.published).toHaveLength(published);
    expect(r.pty.typed).toEqual([]);
    expect(r.pty.resizes).toEqual([]);
    expect([r.canonical.cols, r.canonical.rows]).toEqual([60, 12]);
    expect(r.owner.active).toBe("presentation");
  });

  it("takes the window's size for the terminal and the program together, once, then shows the screen the program made at it", async () => {
    const r = rig();
    await r.port.output("ready\r\n");
    await r.bind();
    await r.live();
    r.display.fitted(50, 9);
    await until(() => r.display.presentation.term.cols === 50 && r.display.getSnapshot().kind === "live", "the screen at the window's size");
    expect([r.canonical.cols, r.canonical.rows]).toEqual([50, 9]);
    expect(r.pty.resizes).toEqual([[7, 50, 9]]);
    r.same();
    // the same size asked again changes nothing
    r.display.fitted(50, 9);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(r.pty.resizes).toEqual([[7, 50, 9]]);
    expect(r.pty.closes).toEqual([]);
  });

  it("cuts a large paste into pieces that arrive whole and in order, once each, and wraps it as one paste when the program asked for that", async () => {
    const r = rig();
    await r.port.output("\x1b[?2004hready");
    await r.bind();
    await r.live();
    const text = Array.from({ length: 6000 }, (_, i) => `line ${i} é`).join("\n");
    // xterm's paste encoder needs its textarea even without a renderer, as the proof's own paste test supplies
    (r.display.presentation.term as unknown as { _core: { textarea: { value: string } } })._core.textarea = { value: "" };
    r.display.presentation.term.paste(text);
    const expected = `\x1b[200~${text.replace(/\r?\n/g, "\r")}\x1b[201~`;
    await until(() => r.pty.typed.join("").length >= expected.length, "the paste to reach the program", 8000);
    expect(r.pty.typed.join("")).toBe(expected);
    expect(r.pty.typed.length).toBeGreaterThan(3);
    expect(r.pty.typed.every((chunk) => bytes(chunk) <= 16 * 1024)).toBe(true);
  });

  it("cuts text only between characters", () => {
    const text = "a界🙂".repeat(20);
    for (const limit of [4, 5, 7, 10]) {
      const parts = pieces(text, limit);
      expect(parts.join("")).toBe(text);
      expect(parts.every((p) => bytes(p) <= limit)).toBe(true);
    }
    expect(pieces("")).toEqual([]);
  });
});

describe("a terminal the window can keep showing", () => {
  it("goes on showing the same screen when the program turns on a state a copy could not have been made in", async () => {
    const r = rig();
    await r.port.output("one\r\ntwo\r\n");
    await r.bind();
    await r.live();
    for (const [on, off] of [["\x1b[?1000h\x1b[?1006h", "\x1b[?1000l\x1b[?1006l"], ["\x1b[?6h", "\x1b[?6l"], ["\x1b[2;8r", "\x1b[r"], ["\x1b[?2026h", "\x1b[?2026l"], ["\x1b(0", "\x1b(B"], ["half\x1b[3", "1mdone\x1b[0m"], ["x".repeat(60), "Y"]]) {
      await r.port.output(on);
      await until(() => r.display.presentation.stamp.sequence === r.owner.sequence, "the state to reach the window");
      r.same();
      expect(r.display.getSnapshot()).toEqual({ kind: "live", input: true });
      await r.port.output(off);
      await until(() => r.display.presentation.stamp.sequence === r.owner.sequence, "the state to leave the window");
      r.same();
    }
    // and the window still types, whatever the program did
    r.type("k");
    await until(() => r.pty.typed.includes("k"), "a key after those states");
    expect(r.ends).toEqual([]);
    expect(r.pty.closes).toEqual([]);
  });

  it("is told, and the terminal comes back to the main window, when a picture is placed in it", async () => {
    // the image add-on reads window.ImageBitmap when it drops a picture; the window's client adds and removes its listeners
    vi.stubGlobal("window", Object.assign(Object.create(globalThis), { addEventListener: () => undefined, removeEventListener: () => undefined }));
    const r = rig();
    const made: ImageAddon[] = [];
    class Probe extends ImageAddon {
      constructor(o?: ConstructorParameters<typeof ImageAddon>[0]) {
        super(o);
        made.push(this);
      }
    }
    attachImages(r.canonical, Probe, false, () => r.owner.pictureAdded());
    await r.port.output("text");
    await r.bind();
    await r.live();
    (made.at(-1) as unknown as { _storage: { addImage(i: { width: number; height: number }, o: object): number } })._storage.addImage({ width: 14, height: 28 }, { scrolling: true, layer: "top", zIndex: 0, cursorPos: "vt340" });
    await until(() => r.ends.length === 1, "the display to end");
    expect(r.ends).toEqual([["refused", "images"]]);
    expect(r.owner.active).toBe("main");
    await until(() => r.display.getSnapshot().kind === "end", "the window to say so");
    expect(r.display.getSnapshot()).toEqual({ kind: "end", why: "refused", reason: "images" });
    expect(whyWords("images")).toContain("picture");
    // the keys are the main window's again, and the program was not touched
    r.canonical.input("m", true);
    expect(r.pty.typed).toEqual(["m"]);
    expect(r.pty.closes).toEqual([]);
  });
});

describe("the window going, and the terminal coming back", () => {
  it("gives the terminal back when the window's page is made again while it is idle, so the main window types again", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    // the window's page goes (a crash WebKit reloads, or a reload) while nothing prints: main only says it still holds the screen
    r.display.stop();
    r.client.stop();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const client = createViewClient(r.shell.assigned, r.shell.bridgeFor("secondary"));
    const again = createTerminalDisplay(client, {}, { settleMs: 5, retryMs: 60 });
    cleanups.push(() => {
      again.stop();
      client.stop();
    });
    await client.connect();
    await until(() => r.ends.length === 1, "the terminal to come back");
    expect(r.ends).toEqual([["returned", undefined]]);
    expect(again.getSnapshot().kind).toBe("unreadable");
    r.canonical.input("m", true);
    expect(r.pty.typed).toEqual(["m"]);
  });

  it("tells the shell how the window's return ended even when its first telling failed, so the shell's one slot is free again", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const before = r.shell.completed.size;
    // the shell does not take main's first word on how the return ended
    r.shell.failNext.set("complete", 1);
    r.display.giveBack();
    await until(() => r.ends.length === 1, "the terminal to come back");
    await until(() => r.shell.completed.size === before + 1, "the shell to hear how the return ended");
    expect(r.owner.active).toBe("main");
  });

  it("tells the shell again, a poll apart, when the end's own telling fails too, and gives up after a bounded number of tries", async () => {
    // train 18 review: one more telling at the end was all there was, so a refusal there held the shell's one slot until a restart
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const before = r.shell.completed.size;
    // the shell takes neither the pass's telling nor the end's first: the end tells it again
    r.shell.failNext.set("complete", 2);
    r.display.giveBack();
    await until(() => r.ends.length === 1, "the terminal to come back");
    await until(() => r.shell.completed.size === before + 1, "the shell to hear how the return ended");
    expect(r.owner.active).toBe("main");
    // a shell that takes none of them is told no more than the pass's telling and the end's `END_TELLS`
    const q = rig();
    await q.port.output("ready");
    await q.bind();
    await q.live();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const refusals = 1_000_000;
    q.shell.failNext.set("complete", refusals);
    q.display.giveBack();
    await until(() => q.ends.length === 1, "the terminal to come back");
    expect(q.owner.active).toBe("main");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(refusals - (q.shell.failNext.get("complete") ?? 0)).toBe(1 + END_TELLS);
  });

  it("is the main window's again at once when the window asks to return it: the keys and the size, with the program as it was", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    r.display.giveBack();
    await until(() => r.ends.length === 1, "the terminal to come back");
    expect(r.ends).toEqual([["returned", undefined]]);
    expect(r.owner.active).toBe("main");
    expect(r.owner.mayFit()).toBe(true);
    await until(() => r.display.getSnapshot().kind === "end", "the window to say so");
    expect(r.display.getSnapshot()).toEqual({ kind: "end", why: "returned" });
    // nothing the window typed is taken now, and the main window types again
    r.type("late");
    await new Promise((resolve) => setTimeout(resolve, 30));
    r.canonical.input("m", true);
    expect(r.pty.typed).toEqual(["m"]);
    expect(r.pty.closes).toEqual([]);
    expect(r.t.closed).toBe(false);
    expect(r.pty.acks.map(([, n]) => n)).toEqual([bytes("ready")]);
  });

  it("comes back, and the program is not closed, when the window is gone with nothing printing: the shell refuses the next page", async () => {
    const r = rig();
    await r.port.output("ready");
    await r.bind();
    await r.live();
    r.shell.revoked = true;
    await until(() => r.ends.length === 1, "the terminal to come back");
    expect(r.ends).toEqual([["lost", undefined]]);
    expect(r.owner.active).toBe("main");
    r.canonical.input("m", true);
    expect(r.pty.typed).toEqual(["m"]);
    expect(r.pty.closes).toEqual([]);
    expect(r.t.closed).toBe(false);
    expect(r.t.hostId).toBe(7);
  });

  it("comes back, and the program is not closed, when the window is hung: nothing it was sent is ever taken in", async () => {
    const r = rig({ binding: { stallMs: 120 } });
    await r.port.output("ready");
    await r.bind();
    await r.live();
    // the window stops answering: no receipt of any page reaches main, and nothing is typed
    r.display.stop();
    await r.port.output("\r\nmore");
    await until(() => r.ends.length === 1, "the terminal to come back");
    expect(r.ends).toEqual([["lost", undefined]]);
    expect(r.owner.active).toBe("main");
    expect(r.pty.closes).toEqual([]);
    // the output that came meanwhile is the terminal's own and was acknowledged, once, whatever the window did
    expect(r.pty.acks.map(([, n]) => n)).toEqual([bytes("ready"), bytes("\r\nmore")]);
    expect(rowsOf(r.canonical).slice(0, 2)).toEqual(["ready", "more"]);
  });

  it("waits for a slow window rather than giving the terminal up, and keeps nothing without bound while it waits", async () => {
    const r = rig({ binding: { stallMs: 2000 } });
    await r.port.output("ready");
    await r.bind();
    await r.live();
    // the receipts do not reach main for a while
    r.shell.failNext.set("enqueue", 1_000_000);
    for (let n = 0; n < 200; n++) await r.port.output(`\r\nline ${n}`);
    expect(r.owner.queued.frames).toBeLessThanOrEqual(32);
    expect(r.owner.queued.bytes).toBeLessThanOrEqual(64 * 1024);
    expect(r.ends).toEqual([]);
    expect(r.pty.acks).toHaveLength(201);
    r.shell.failNext.set("enqueue", 0);
    await until(() => rowsOf(r.display.presentation.term).includes("line 199"), "the window to catch up", 8000);
    r.same();
    expect(r.pty.closes).toEqual([]);
  });

  // Item 163n, docs/second-window.md "Excess output / windows": main hidden (Keep running, or run as a machine) while the window shows its
  // terminal. A hidden WebKit page runs no animation frame and holds its timers to a coarse beat; nothing of the app pauses the owner's work
  // then (item 136 only stills the page's drawn loops), so what must hold is the owner's and the binding's own work with no frame at all and
  // a poll of a second: every message parsed and acknowledged once, at most the owner's limits kept for a window that takes nothing in, and
  // the window caught up whole once it does. To verify in a built app: how often a hidden main's timers really run (docs/second-window-checks.md).
  it("keeps up with high output while main is hidden: no animation frame, a coarse beat, a stalled window, and nothing kept past its bounds", async () => {
    let asked = 0;
    vi.stubGlobal("requestAnimationFrame", () => ++asked);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const r = rig({ binding: { pollMs: 1000, keepaliveMs: 1000, stallMs: 20_000 } });
    await r.port.output("ready");
    await r.bind();
    await r.live();
    // the window stops taking pages in while the program prints far more than a display may hold
    r.shell.failNext.set("enqueue", 1_000_000);
    const line = "x".repeat(200);
    let most = { frames: 0, bytes: 0 };
    for (let n = 0; n < 600; n++) {
      await r.port.output(`\r\n${n} ${line}`);
      const q = r.owner.queued;
      most = { frames: Math.max(most.frames, q.frames), bytes: Math.max(most.bytes, q.bytes) };
    }
    // the owner never held more for the window than its limits, and the terminal's own bytes were all parsed and acknowledged, once each
    expect(most.frames).toBeLessThanOrEqual(32);
    expect(most.bytes).toBeLessThanOrEqual(64 * 1024);
    expect(r.pty.acks).toHaveLength(601);
    expect(rowsOf(r.canonical).some((row) => row.startsWith("599 x"))).toBe(true);
    expect(r.ends).toEqual([]);
    // the window takes pages in again and catches up with the same screen, with no frame ever run and only the coarse beat
    r.shell.failNext.set("enqueue", 0);
    await until(() => rowsOf(r.display.presentation.term).some((row) => row.startsWith("599 ")), "the window to catch up", 15_000);
    r.same();
    expect(r.pty.acks).toHaveLength(601);
    expect(r.pty.closes).toEqual([]);
    // none of it waited on a frame: whatever asked for one (a display's drawing may) was never given it
    expect(asked).toBeGreaterThanOrEqual(0);
  });
});

describe("the program ending while it is shown", () => {
  it("keeps its final screen in the window, takes no more keys, and the row's removal later ends the display with nothing left to close", async () => {
    const r = rig();
    await r.port.output("working\r\n");
    await r.bind();
    await r.live();
    // what the sessions store does when the program exits: the row ends, the app's own line is drawn
    r.t.closed = true;
    await r.owner.print("\r\n[claude ended]\r\n");
    await until(() => r.display.getSnapshot().kind === "live" && !(r.display.getSnapshot() as { input: boolean }).input, "the window to hear that the program ended");
    await until(() => rowsOf(r.display.presentation.term).includes("[claude ended]"), "the window to show the last line");
    r.same();
    // a key typed in the window now goes nowhere
    r.type("k");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(r.pty.writes).toEqual([]);
    expect(r.owner.accepts()).toBe(false);
    expect(r.ends).toEqual([]);
    // the person closes the row: the program is already gone, so the store has nothing to close, and the window is told the terminal is
    r.owner.stopProgram();
    r.owner.dispose();
    await until(() => r.ends.length === 1, "the display to end");
    expect(r.ends).toEqual([["removed", undefined]]);
    expect(r.pty.closes).toEqual([]);
    await until(() => r.display.getSnapshot().kind === "end", "the window to say so");
    expect(r.display.getSnapshot()).toEqual({ kind: "end", why: "removed" });
  });

  it("closes a program that still runs once, when the person closes its row in the main window, and the window is told the terminal is gone", async () => {
    const r = rig();
    await r.port.output("working\r\n");
    await r.bind();
    await r.live();
    // the one place a program is closed: the sessions store, on the row's own close. The window being there changes nothing about it.
    r.owner.stopProgram();
    r.owner.stopProgram();
    r.owner.dispose();
    await until(() => r.ends.length === 1, "the display to end");
    expect(r.ends).toEqual([["removed", undefined]]);
    expect(r.pty.closes).toEqual([7]);
    await until(() => r.display.getSnapshot().kind === "end", "the window to say so");
  });

  it("hears of a program that starts again in the same terminal: the window types again", async () => {
    const r = rig();
    await r.port.output("one\r\n");
    await r.bind();
    await r.live();
    r.t.held = true;
    await until(() => r.display.getSnapshot().kind === "live" && !(r.display.getSnapshot() as { input: boolean }).input, "the window to hear the row waits to be undone");
    r.type("x");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(r.pty.writes).toEqual([]);
    r.t.held = false;
    await until(() => (r.display.getSnapshot() as { input?: boolean }).input === true, "the window to type again");
    r.type("y");
    await until(() => r.pty.typed.includes("y"), "a key after the undo");
    expect(r.pty.typed).toEqual(["y"]);
  });
});

describe("what cannot move is told in words, in every language", () => {
  it("says, in the person's words, why each state the copy refuses is refused, and that the terminal stays", () => {
    for (const reason of ["images", "selection", "mouse tracking", "origin mode", "scroll region", "synchronized output", "charset", "mid sequence", "pending wrap", "truncated wrapped scrollback", "win32 input mode", "snapshot limit", "serialization failed", "superseded"]) {
      const words = explainRefusal(reason);
      expect(words, reason).toContain("stays here and keeps running");
      expect(words, reason).not.toContain("{why}");
    }
    // the ones a person can do something different about read differently from one another
    const distinct = new Set(["images", "selection", "mid sequence", "mouse tracking", "snapshot limit", "serialization failed"].map((reason) => whyWords(reason)));
    expect(distinct.size).toBe(6);
    expect(whyWords("images")).toMatch(/picture/);
    expect(whyWords("selection")).toMatch(/selected/);
    expect(whyWords(undefined)).toBe(whyWords("a reason nobody wrote"));
  });
});
