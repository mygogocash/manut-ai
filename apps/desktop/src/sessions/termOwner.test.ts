// sessions/termOwner.ts (item 163i): the one owner of a session terminal's program, over a fake host and a real unopened xterm.
// The fake host records every call the owner makes of it, so what a display may and may not cause is read off its lists.
import { ImageAddon } from "@xterm/addon-image";
import type { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachImages } from "./term/engine-image";
import type { TermIo } from "./sessionTypes";
import { TRANSFER_LIMITS, TermOwner, type OwnedTerm, type OwnerHooks, type Run } from "./termOwner";
import { TransferPresentation, transferTerminal } from "../windows/terminalTransfer";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanups.splice(0).reverse()) dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The host's side of one program: every call the owner makes of it, in order. It has no `start`: the owner is never given a
 *  way to start a program, only the calls a running one takes. */
class FakePty {
  closes: number[] = [];
  /** What the host answers a close: true is a confirmed exit (item crfj). */
  exits = true;
  writes: [number, string][] = [];
  acks: [number, number][] = [];
  resizes: [number, number, number][] = [];
  onAck: ((id: number, bytes: number) => void) | null = null;
  readonly io: TermIo = {
    write: async (id, data) => void this.writes.push([id, data]),
    ack: (id, bytes) => {
      this.acks.push([id, bytes]);
      this.onAck?.(id, bytes);
    },
    resize: async (id, cols, rows) => void this.resizes.push([id, cols, rows]),
    close: async (id) => (this.closes.push(id), this.exits),
  };
}

function setup(opts: { hooks?: OwnerHooks; watch?: boolean } = {}) {
  const term = transferTerminal();
  const pty = new FakePty();
  const t: OwnedTerm = { get term() { return term; }, hostId: null, closed: false, held: false, io: pty.io, run: 0, told: null, reflowed: false, settle: null };
  const input = vi.fn();
  const owner = new TermOwner(t, { input, ...opts.hooks });
  const watching = opts.watch === false ? { dispose: () => undefined } : owner.watch(term);
  const views: TransferPresentation[] = [];
  cleanups.push(() => { views.forEach((v) => v.dispose()); watching.dispose(); owner.dispose(); term.dispose(); });
  return {
    term, pty, t, owner, input,
    /** What the sessions store does to start a program: a new run, which has no id until the host answers. */
    begin: (): Run => owner.forRun(++t.run, pty.io),
    /** The host answered: the program has an id, and what was parsed before it is acknowledged. */
    bind: (port: Run, id: number) => { t.hostId = id; port.known(id); port.release(); },
    view: () => {
      const v = new TransferPresentation((generation, data) => { owner.user("presentation", generation, data); });
      views.push(v);
      return v;
    },
  };
}

async function drain(owner: TermOwner, view: TransferPresentation) {
  let stamp;
  while (owner.next()) {
    stamp = await view.receive(owner.next()!);
    expect(owner.delivered(stamp)).toBe(true);
  }
  expect(stamp).toBeDefined();
  if (!stamp) throw new Error("expected stamp");
  expect(owner.ready(stamp)).toBe(true);
  return stamp;
}

const lines = (t: Terminal) => {
  const b = t.buffer.active;
  return { cursor: [b.cursorX, b.cursorY], rows: Array.from({ length: b.length }, (_, y) => b.getLine(y)!.translateToString(true)) };
};
const firstLine = (t: Terminal) => t.buffer.active.getLine(0)!.translateToString(true);
const bytes = (text: string) => new TextEncoder().encode(text).length;

describe("the program's output and its credit", () => {
  it("acknowledges each message once, after the terminal parsed it, in order, with its UTF-8 size", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    const shown: string[] = [];
    h.pty.onAck = () => shown.push(firstLine(h.term));
    await Promise.all([port.output("é"), port.output(new Uint8Array([0x61, 0x62])), port.output("")]);
    expect(h.pty.acks).toEqual([[7, 2], [7, 2], [7, 0]]);
    // each acknowledgement came when its message was already in the terminal, not before
    expect(shown).toEqual(["é", "éab", "éab"]);
  });

  it("owes what is parsed before the host gives the program an id, and acknowledges it once when it has one", async () => {
    const h = setup();
    const port = h.begin();
    await port.output("abc");
    await port.output(new Uint8Array(5));
    expect(h.pty.acks).toEqual([]);
    h.t.hostId = 9;
    port.known(9);
    await port.output("de");
    expect(h.pty.acks).toEqual([[9, 2]]);
    port.release();
    expect(h.pty.acks).toEqual([[9, 2], [9, 8]]);
    port.release();
    expect(h.pty.acks).toHaveLength(2);
  });

  it("draws, but does not acknowledge, the output of a replaced run to the program that took its place", async () => {
    const h = setup();
    const first = h.begin();
    h.bind(first, 7);
    // a CLI ended and the login shell goes on in the same terminal: a second run, a second program
    const second = h.begin();
    h.bind(second, 8);
    await first.output("late");
    await second.output("new");
    expect(h.pty.acks).toEqual([[8, 3]]);
    expect(firstLine(h.term)).toBe("latenew");
  });

  it("draws what the app prints, which is not the program's output and so earns no credit", async () => {
    const h = setup();
    h.bind(h.begin(), 7);
    await h.owner.print("[ended]\r\n");
    expect(h.pty.acks).toEqual([]);
    expect(firstLine(h.term)).toBe("[ended]");
  });

  it("hands each message to the terminal in the tick it arrives while no display is connected, and holds the ones that come after a snapshot", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    const write = vi.spyOn(h.term, "write");
    void port.output("a");
    void port.output("b");
    // no promise hop between a message and the terminal: output reads as fast as it did before this owner
    expect(write.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
    const capture = h.owner.capture();
    const late = port.output("c");
    expect(write.mock.calls.map((c) => c[0])).not.toContain("c");
    const result = await capture;
    if (!result.supported) throw new Error(result.reason);
    expect(result.frame.data).toContain("ab");
    expect(result.frame.data).not.toContain("abc");
    await late;
    expect(write.mock.calls.map((c) => c[0])).toContain("c");
    expect(h.owner.next()).toMatchObject({ kind: "snapshot", sequence: 2 });
    expect(h.pty.acks).toEqual([[7, 1], [7, 1], [7, 1]]);
  });
});

describe("a display of the terminal", () => {
  it("coming and going, over and over, never closes the program or sends it anything", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    await port.output("hello\x1b[?2004h");
    for (let n = 0; n < 3; n++) {
      const view = h.view();
      expect((await h.owner.capture()).supported).toBe(true);
      await drain(h.owner, view);
      await port.output(`\r\nround ${n}`);
      await drain(h.owner, view);
      view.dispose();
      h.owner.close();
    }
    expect(h.pty.closes).toEqual([]);
    expect(h.pty.writes).toEqual([]);
    expect(h.pty.resizes).toEqual([]);
    expect(h.t.closed).toBe(false);
    expect(h.t.hostId).toBe(7);
    // one acknowledgement per message, whatever displays came and went
    expect(h.pty.acks).toEqual([[7, bytes("hello\x1b[?2004h")], [7, bytes("\r\nround 0")], [7, bytes("\r\nround 1")], [7, bytes("\r\nround 2")]]);
    // the one way a program is closed: once, and only when the terminal itself goes
    h.owner.stopProgram();
    h.owner.stopProgram();
    expect(h.pty.closes).toEqual([7]);
    expect(h.t.closed).toBe(true);
  });

  // CodeRabbit on #526: a chat that takes a conversation back from the terminal must wait until the program is really closed.
  it("closeProgram says whether the program is closed, and a refused close leaves the terminal holding it", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    const real = h.pty.io.close;
    h.pty.io.close = async () => { throw new Error("refused"); };
    expect(await h.owner.closeProgram()).toBe(false);
    expect(h.t.closed).toBe(false);
    h.pty.io.close = real;
    expect(await h.owner.closeProgram()).toBe(true);
    expect(h.t.closed).toBe(true);
    // closed once: a second ask, or the disposal after it, closes nothing more
    expect(await h.owner.closeProgram()).toBe(true);
    h.owner.stopProgram();
    expect(h.pty.closes).toEqual([7]);
  });

  // CodeRabbit on #615 (item crfj): the host's acceptance of a close is not an exit. Only its confirmed exit closes the program.
  it("closeProgram is true only on a confirmed exit, and an unconfirmed one leaves the terminal holding its program", async () => {
    const h = setup();
    h.bind(h.begin(), 7);
    h.pty.exits = false;
    expect(await h.owner.closeProgram()).toBe(false);
    expect(h.t.closed).toBe(false);
    // asked again, the host is asked again: the earlier unconfirmed answer is not kept
    h.pty.exits = true;
    expect(await h.owner.closeProgram()).toBe(true);
    expect(h.t.closed).toBe(true);
    expect(h.pty.closes).toEqual([7, 7]);
  });

  it("closeProgram reads only the host's exact true as an exit", async () => {
    const h = setup();
    h.bind(h.begin(), 7);
    for (const answer of [undefined, null, 1, "true", {}]) {
      h.pty.io.close = async () => answer as boolean;
      expect(await h.owner.closeProgram()).toBe(false);
      expect(h.t.closed).toBe(false);
    }
  });

  it("a second closeProgram while the first waits shares its answer and sends no second close", async () => {
    const h = setup();
    h.bind(h.begin(), 7);
    let exit!: (exited: boolean) => void;
    const calls: number[] = [];
    h.pty.io.close = (id) => { calls.push(id); return new Promise<boolean>((r) => { exit = r; }); };
    const first = h.owner.closeProgram();
    const second = h.owner.closeProgram();
    expect(calls).toEqual([7]);
    expect(h.t.closed).toBe(false); // nothing is closed before the exit is
    exit(true);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(h.t.closed).toBe(true);
  });

  it("an exit answered after the terminal was given another program does not close the new one", async () => {
    const h = setup();
    h.bind(h.begin(), 7);
    let exit!: (exited: boolean) => void;
    h.pty.io.close = () => new Promise<boolean>((r) => { exit = r; });
    const asked = h.owner.closeProgram();
    h.bind(h.begin(), 8); // Restart: a new program while the old close still waits
    exit(true);
    expect(await asked).toBe(false);
    expect(h.t.closed).toBe(false);
  });

  it("replays passively: its bell, its clipboard, its links and its replies are the terminal's own, once", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    const bell = vi.fn();
    const clipboard = vi.fn();
    const link = vi.fn();
    const subs = [h.term.onBell(bell), h.term.parser.registerOscHandler(52, () => { clipboard(); return true; }), h.term.parser.registerOscHandler(8, () => { link(); return true; })];
    cleanups.push(() => subs.forEach((s) => s.dispose()));
    await port.output("ready");
    const view = h.view();
    await h.owner.capture();
    await drain(h.owner, view);
    const noisy = "\x07\x1b]52;c;dGVzdA==\x07\x1b]8;;https://example.com\x07link\x1b]8;;\x07\x1b[5n\x1b[6n";
    await port.output(noisy);
    const replies = h.pty.writes.slice();
    // the terminal answered its program's two queries, once each
    expect(replies.map(([id]) => id)).toEqual([7, 7]);
    expect(replies[0][1]).toBe("\x1b[0n");
    await drain(h.owner, view);
    // the display parsed the same bytes: it rang nothing, opened no link, copied nothing and answered nothing
    expect(bell).toHaveBeenCalledTimes(1);
    expect(clipboard).toHaveBeenCalledTimes(1);
    expect(link).toHaveBeenCalledTimes(2);
    expect(h.pty.writes).toEqual(replies);
    expect(h.pty.acks).toEqual([[7, 5], [7, bytes(noisy)]]);
    expect(lines(view.term).rows[0]).toBe(lines(h.term).rows[0]);
  });

  it("keeps a message as it was sent while it waits or is kept for a display, whatever its sender does with the bytes after", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    await h.owner.capture();
    const sent = new Uint8Array([0x61, 0x62]);
    const parsed = port.output(sent);
    sent.fill(0x7a);
    await parsed;
    expect(firstLine(h.term)).toBe("ab");
    expect(h.owner.next()).toMatchObject({ kind: "snapshot" });
    const view = h.view();
    await drain(h.owner, view);
    expect(firstLine(view.term)).toBe("ab");
  });

  it("takes what the app prints in the same order as the program's output, and never before the snapshot it was drawn after", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    await port.output("one");
    const view = h.view();
    const capture = h.owner.capture();
    const notice = h.owner.print("\r\n[ended]");
    const result = await capture;
    if (!result.supported) throw new Error(result.reason);
    expect(result.frame.data).not.toContain("ended");
    await notice;
    await drain(h.owner, view);
    expect(lines(view.term)).toEqual(lines(h.term));
    expect(lines(view.term).rows.slice(0, 2)).toEqual(["one", "[ended]"]);
    expect(h.pty.acks).toEqual([[7, 3]]);
  });

  it.each(["count", "bytes"])("is bounded by %s: a slow display is asked for a fresh snapshot and the terminal's bytes are all parsed and acknowledged", async (limit) => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    const view = h.view();
    await port.output("start");
    await h.owner.capture();
    const stale = h.owner.next()!;
    const count = limit === "count" ? TRANSFER_LIMITS.batches + 4 : 1;
    for (let n = 0; n < count; n++) await port.output(limit === "count" ? `\r\n${n}` : "x\r\n".repeat(TRANSFER_LIMITS.batchBytes / 2));
    expect(h.owner.queued).toEqual({ frames: 0, bytes: 0 });
    expect(h.owner.needsSnapshot).toBe(true);
    expect(h.owner.active).toBeNull();
    expect(h.owner.delivered(stale)).toBe(false);
    expect(h.pty.acks).toHaveLength(count + 1);
    expect((await h.owner.capture()).supported).toBe(true);
    await drain(h.owner, view);
    expect(lines(view.term)).toEqual(lines(h.term));
    expect(h.pty.acks).toHaveLength(count + 1);
    expect(h.pty.writes).toEqual([]);
  });

  it("ends when a picture is placed in the terminal, and is refused a fresh snapshot while the picture is held", async () => {
    vi.stubGlobal("window", globalThis); // the add-on reads window.ImageBitmap when it drops a picture
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    const made: ImageAddon[] = [];
    class Probe extends ImageAddon {
      constructor(o?: ConstructorParameters<typeof ImageAddon>[0]) {
        super(o);
        made.push(this);
      }
    }
    attachImages(h.term, Probe, false, () => h.owner.pictureAdded());
    const view = h.view();
    // pictures on and none placed: the terminal can be shown elsewhere
    await port.output("text");
    expect((await h.owner.capture()).supported).toBe(true);
    await drain(h.owner, view);
    const generation = h.owner.generation;
    expect(h.owner.active).toBe("presentation");
    // a picture arrives: the display's copy has no add-on and would drift, so its generation ends
    (made.at(-1) as unknown as { _storage: { addImage(i: { width: number; height: number }, o: object): number } })._storage.addImage({ width: 14, height: 28 }, { scrolling: true, layer: "top", zIndex: 0, cursorPos: "vt340" });
    expect(h.owner.generation).toBeGreaterThan(generation);
    expect(h.owner.needsSnapshot).toBe(true);
    expect(h.owner.active).toBeNull();
    expect(h.owner.user("presentation", generation, "late")).toBe(false);
    expect(await h.owner.capture()).toEqual({ supported: false, reason: "images" });
    expect(h.owner.active).toBe("main");
    expect(h.pty.writes).toEqual([]);
    // and a picture with no display connected changes nothing
    const idle = h.owner.generation;
    h.owner.pictureAdded();
    expect(h.owner.generation).toBe(idle);
  });

  it("does not wedge the terminal's output when the serializer cannot load, and says it could not copy", async () => {
    const h = setup({ hooks: { serialize: () => Promise.reject(new Error("offline")) } });
    const port = h.begin();
    h.bind(port, 7);
    const capture = h.owner.capture();
    const after = h.owner.output("after");
    expect(await capture).toEqual({ supported: false, reason: "serialization failed" });
    await after;
    await port.output("more");
    expect(firstLine(h.term)).toBe("aftermore");
    expect(h.owner.active).toBe("main");
  });

  it("abandons what waits for it when it goes with its terminal: a pending snapshot says closed, a held message is let through", async () => {
    const h = setup();
    h.bind(h.begin(), 7);
    const capture = h.owner.capture();
    const held = h.owner.output("held");
    h.owner.dispose();
    expect(await capture).toEqual({ supported: false, reason: "closed" });
    await held;
    expect(h.owner.active).toBe("main");
  });
});

describe("one writer, and the gates before the program", () => {
  it("lets the page type until a display holds the keys, then only that display, while the terminal's replies and the store's own typing always go", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    h.term.input("k", true);
    expect(h.pty.writes).toEqual([[7, "k"]]);
    await h.owner.capture();
    const view = h.view();
    const stamp = await drain(h.owner, view);
    expect(h.owner.active).toBe("presentation");
    // the page's keys are refused: another display holds them
    h.term.input("j", true);
    expect(h.pty.writes).toEqual([[7, "k"]]);
    // the terminal's own replies are the program's, whoever holds the keys
    await port.output("\x1b[5n");
    expect(h.pty.writes).toEqual([[7, "k"], [7, "\x1b[0n"]]);
    // the display typed (a key, a paste), at its own generation
    view.term.input("p", true);
    expect(h.pty.writes.at(-1)).toEqual([7, "p"]);
    expect(h.owner.user("main", stamp.generation, "no")).toBe(false);
    expect(h.owner.user("presentation", stamp.generation - 1, "stale")).toBe(false);
    expect(h.owner.user("presentation", stamp.generation, "paste")).toBe(true);
    // the store's own typing (a dropped file's path, a bot prompt the person allowed) is main's policy
    await h.owner.write("path ");
    expect(h.pty.writes.map(([, d]) => d)).toEqual(["k", "\x1b[0n", "p", "paste", "path "]);
    // the display goes: the page holds the keys again
    h.owner.close();
    h.term.input("m", true);
    expect(h.pty.writes.at(-1)).toEqual([7, "m"]);
    expect(h.input.mock.calls.map(([, origin]) => origin)).toEqual(["user", "reply", "user", "user", "user"]);
  });

  it("takes nothing for a program that does not run, has ended or whose row waits to be undone, from the page or from a display", async () => {
    const h = setup();
    h.term.input("a", true);
    expect(h.owner.accepts()).toBe(false);
    const port = h.begin();
    h.bind(port, 7);
    expect(h.owner.accepts()).toBe(true);
    h.t.held = true;
    h.term.input("b", true);
    await port.output("\x1b[5n");
    await h.owner.write("held too");
    expect(h.owner.accepts()).toBe(false);
    h.t.held = false;
    h.t.closed = true;
    h.term.input("c", true);
    expect(h.owner.accepts()).toBe(false);
    h.t.closed = false;
    expect(h.pty.writes).toEqual([]);
    expect(h.input).not.toHaveBeenCalled();
    // and a display's typing meets the same gate
    await h.owner.capture();
    const stamp = await drain(h.owner, h.view());
    h.t.held = true;
    expect(h.owner.user("presentation", stamp.generation, "held")).toBe(false);
    h.t.held = false;
    h.t.hostId = null;
    expect(h.owner.user("presentation", stamp.generation, "no program")).toBe(false);
    expect(h.pty.writes).toEqual([]);
    expect(h.input).not.toHaveBeenCalled();
  });

  it("passes every byte as the person's, and offers no display, from an xterm that cannot say which bytes they typed", async () => {
    const h = setup({ watch: false });
    (h.term as unknown as { _core: { coreService: { onUserInput?: unknown } } })._core.coreService.onUserInput = undefined;
    const bare = h.owner.watch(h.term);
    cleanups.push(() => bare.dispose());
    h.bind(h.begin(), 7);
    h.term.input("k", true);
    expect(h.pty.writes).toEqual([[7, "k"]]);
    expect(await h.owner.capture()).toEqual({ supported: false, reason: "input provenance" });
    expect(h.owner.active).toBe("main");
    h.term.input("j", true);
    expect(h.pty.writes).toEqual([[7, "k"], [7, "j"]]);
  });
});

describe("one resize authority", () => {
  it("is the display that holds the keys: its size reaches the terminal and the program together, once, and the page does not fit meanwhile", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    await port.output("ready");
    await h.owner.capture();
    const stamp = await drain(h.owner, h.view());
    expect(h.owner.mayFit()).toBe(false);
    expect(await h.owner.userResize("main", stamp.generation, 50, 14)).toBe(false);
    expect(await h.owner.userResize("presentation", stamp.generation - 1, 50, 14)).toBe(false);
    expect(h.pty.resizes).toEqual([]);
    expect(await h.owner.userResize("presentation", stamp.generation, 42, 9)).toBe(true);
    expect([h.term.cols, h.term.rows]).toEqual([42, 9]);
    expect(h.pty.resizes).toEqual([[7, 42, 9]]);
    // the screen the program made at that size needs a fresh snapshot, which the same display then takes
    expect(h.owner.needsSnapshot).toBe(true);
    expect((await h.owner.capture()).supported).toBe(true);
    h.owner.close();
    expect(h.owner.mayFit()).toBe(true);
    expect(h.pty.resizes).toEqual([[7, 42, 9]]);
  });

  it("tells the program a size the page's fit gave it once, after the drag settles, and ends a display of the old size", async () => {
    const h = setup();
    const port = h.begin();
    h.bind(port, 7);
    await port.output("ready");
    await h.owner.capture();
    await drain(h.owner, h.view());
    vi.useFakeTimers();
    h.term.resize(50, 12);
    h.term.resize(51, 12);
    h.term.resize(52, 12);
    expect(h.pty.resizes).toEqual([]);
    expect(h.owner.needsSnapshot).toBe(true);
    vi.advanceTimersByTime(40);
    expect(h.pty.resizes).toEqual([[7, 52, 12]]);
    vi.useRealTimers();
  });
});
