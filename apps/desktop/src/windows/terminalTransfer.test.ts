import { ImageAddon } from "@xterm/addon-image";
import type { IBuffer, IBufferCell, Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImeInput } from "../sessions/term/engine-ime";
import { attachImages, detachImages, drawsImages, holdsPicture } from "../sessions/term/engine-image";
import { carriedOf, innerOf } from "../sessions/term/park";
import { TRANSFER_LIMITS, TerminalTransfer, TransferPresentation, terminalInput, transferTerminal, type TransferFrame } from "./terminalTransfer";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanups.splice(0).reverse()) dispose();
  vi.unstubAllGlobals();
});

function setup() {
  const term = transferTerminal();
  const effects = { credit: vi.fn(), input: vi.fn(), resize: vi.fn(), history: vi.fn() };
  const owner = new TerminalTransfer(term, effects);
  const view = new TransferPresentation((generation, data) => { owner.user("presentation", generation, data); });
  cleanups.push(() => { view.dispose(); owner.dispose(); detachImages(term); term.dispose(); });
  return { term, owner, view, effects };
}

// Palette indices 0-15 have two equivalent encodings; compare what the renderer draws.
const colorMode = (n: number) => n === 0x1000000 || n === 0x2000000 ? "palette" : n;
function cell(c: IBufferCell) {
  return [c.getChars() || " ", c.getWidth(), colorMode(c.getFgColorMode()), c.getFgColor(), colorMode(c.getBgColorMode()), c.getBgColor(),
    c.isBold(), c.isItalic(), c.isUnderline(), c.isInverse(), c.isDim(), c.isInvisible(), c.isStrikethrough()];
}
function buffer(t: Terminal, b: IBuffer) {
  return {
    cursor: [b.cursorX, b.cursorY, b.baseY], viewport: b.viewportY,
    lines: Array.from({ length: b.length }, (_, y) => {
      const line = b.getLine(y)!;
      return { wrapped: line.isWrapped, cells: Array.from({ length: t.cols }, (_, x) => cell(line.getCell(x)!)) };
    }),
  };
}
function screen(t: Terminal) {
  return { cols: t.cols, rows: t.rows, active: t.buffer.active.type, normal: buffer(t, t.buffer.normal), alt: buffer(t, t.buffer.alternate), modes: t.modes, inner: innerOf(t), carried: carriedOf(t) };
}

async function drain(owner: TerminalTransfer, view: TransferPresentation) {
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

const plain = Array.from({ length: 24 }, (_, i) => `line ${i}: \x1b[32mgreen\x1b[0m`).join("\r\n");
const supported = [
  { name: "normal screen, scrollback and SGR", before: plain + "\r\n\x1b[1;3;4;7;38;2;12;34;56mstyled\x1b[0m", after: "\r\nnext" },
  { name: "alternate screen and return to normal", before: plain + "\x1b[?1049h\x1b[H\x1b[2J╭────╮\r\n│TUI │\x1b[?25l\x1b[5 q", after: "\r\nnext\x1b[?1049l\r\nback" },
  { name: "saved cursor and attributes in normal", before: "\x1b[4;9H\x1b[33m\x1b7\x1b[0m\x1b[10;25Hhold", after: "\x1b8RESTORED" },
  { name: "saved cursor in alternate", before: "main\x1b[?1049h\x1b[5;7H\x1b7\x1b[Htop", after: "\x1b8RESTORED" },
  { name: "custom tab stops in both buffers", before: "\x1b[3g\x1b[1;5H\x1bH\x1b[1;14H\x1bH\x1b[H\x1b[?1049h\x1b[3g\x1b[1;7H\x1bH\x1b[H", after: "\tX\x1b[?1049l\r\tY\tZ" },
  { name: "Kitty keyboard stacks in both buffers", before: "\x1b[>1u\x1b[>3u\x1b[?1049h\x1b[>5u\x1b[>7u", after: "\x1b[<u\x1b[?1049l\x1b[<u" },
  { name: "bracketed paste and application modes", before: "\x1b[?2004h\x1b[?1h\x1b[?66h\x1b[4h\x1b[?45h\x1b[?1004h\x1b[?7lready", after: "\r\nnext" },
  { name: "combining, CJK, ZWJ family and flag graphemes", before: "é 한글 漢字 👨‍👩‍👧‍👦 🇹🇭\r\n".repeat(15), after: "á 👩🏽‍💻" },
];

describe("terminal transfer supported-state proof on real unopened xterm", () => {
  it.each(supported)("$name", async ({ before, after }) => {
    const { term, owner, view } = setup();
    expect(term.unicode.activeVersion).toBe("15-graphemes");
    await owner.output(before);
    const captured = await owner.capture();
    expect(captured.supported).toBe(true);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
    await owner.output(after);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
  });

  it("keeps the scrolled viewport through park.ts extras", async () => {
    const { term, owner, view } = setup();
    await owner.output(plain);
    term.scrollToLine(3);
    expect(term.buffer.active.viewportY).toBe(3);
    expect((await owner.capture()).supported).toBe(true);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
  });
});

describe("unsupported states stay in main without replacing the canonical engine", () => {
  it.each([
    ["mouse tracking", "\x1b[?1000h\x1b[?1006h", "\x1b[?1000l\x1b[?1006l"],
    ["mouse tracking", "\x1b[?1003h\x1b[?1016h", "\x1b[?1003l\x1b[?1016l"],
    ["origin mode", "\x1b[?6h", "\x1b[?6l"],
    ["scroll region", "\x1b[2;8r", "\x1b[r"],
    ["synchronized output", "\x1b[?2026h", "\x1b[?2026l"],
    ["charset", "\x1b(0", "\x1b(B"],
    ["mid sequence", "hello\x1b[3", "1mRED\x1b[0m"],
    ["pending wrap", "x".repeat(60), "Y"],
    ["truncated wrapped scrollback", "x".repeat(60 * 220) + "\r\n", "next"],
  ])("refuses %s", async (reason, before, after) => {
    const { term, owner, effects } = setup();
    await owner.output(before);
    const prior = screen(term);
    expect(await owner.capture()).toEqual({ supported: false, reason });
    expect(owner.canonical).toBe(term);
    expect(screen(term)).toEqual(prior);
    expect(owner.active).toBe("main");
    expect(owner.next()).toBeNull();
    expect(effects.input).not.toHaveBeenCalled();
    expect(effects.resize).not.toHaveBeenCalled();
    await owner.output(after);
    expect(effects.credit).toHaveBeenCalledTimes(2);
    if (reason === "mid sequence") expect(term.buffer.active.getLine(0)!.translateToString(true)).toBe("helloRED");
    if (reason === "pending wrap") expect(term.buffer.active.getLine(1)!.translateToString(true)).toBe("Y");
  });

  it.each([
    new Uint8Array([0xf0, 0x9f]),
    "\ud83d",
  ])("refuses an incomplete Unicode character, then parses its remainder", async (first) => {
    const { owner, term } = setup();
    await owner.output(first);
    expect(await owner.capture()).toEqual({ supported: false, reason: "mid sequence" });
    await owner.output(typeof first === "string" ? "\ude00" : new Uint8Array([0x98, 0x80]));
    expect(term.buffer.active.getLine(0)!.translateToString(true)).toBe("😀");
  });

  it("refuses an engine that holds a picture rather than losing its pixels, and accepts it again once the picture scrolled out", async () => {
    vi.stubGlobal("window", globalThis); // the add-on reads window.ImageBitmap when it drops a picture
    const { term, owner, view, effects } = setup();
    const made: ImageAddon[] = [];
    class Probe extends ImageAddon {
      constructor(o?: ConstructorParameters<typeof ImageAddon>[0]) {
        super(o);
        made.push(this);
      }
    }
    expect(attachImages(term, Probe)).toBe(true);
    // A picture is handed to the add-on's own store as a size: decoding one needs a canvas. Its tiles, end marker and
    // eviction from the scrollback are the real add-on's.
    const store = (made.at(-1) as unknown as { _storage: { addImage(img: { width: number; height: number }, o: object): number } })._storage;
    await owner.output("before\r\n");
    store.addImage({ width: 14, height: 28 }, { scrolling: true, layer: "top", zIndex: 0, cursorPos: "vt340" });
    expect(holdsPicture(term)).toBe(true);
    expect(await owner.capture()).toEqual({ supported: false, reason: "images" });
    expect(owner.active).toBe("main");
    expect(drawsImages(term)).toBe(true);
    expect(effects.input).not.toHaveBeenCalled();
    await owner.output("later\r\n".repeat(300));
    expect(holdsPicture(term)).toBe(false);
    expect((await owner.capture()).supported).toBe(true);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
  });

  it("moves an engine with pictures on and none placed, as every default terminal is", async () => {
    const { term, owner, view } = setup();
    expect(attachImages(term, ImageAddon)).toBe(true);
    expect(drawsImages(term)).toBe(true);
    await owner.output("picture-capable terminal\x1b[?2004hready");
    expect(holdsPicture(term)).toBe(false);
    expect((await owner.capture()).supported).toBe(true);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
    expect(drawsImages(term)).toBe(true);
    await owner.output("\r\nmore");
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
  });

  it("fails closed for an explicitly enabled Win32 input extension", async () => {
    const { term, owner } = setup();
    term.options.vtExtensions = { kittyKeyboard: true, win32InputMode: true };
    await owner.output("\x1b[?9001h");
    expect(term.modes.win32InputMode).toBe(true);
    expect(await owner.capture()).toEqual({ supported: false, reason: "win32 input mode" });
  });
});

describe("boundary, delivery and flow-control ownership", () => {
  it("freezes input before queued output is parsed and catches up only after the exact generation is delivered", async () => {
    const { owner, view, term, effects } = setup();
    const first = owner.output("before");
    const capture = owner.capture();
    expect(owner.active).toBeNull();
    expect(owner.user("main", owner.generation, "wrong")).toBe(false);
    expect(await owner.userResize("main", owner.generation, 80, 20)).toBe(false);
    const second = owner.output(" after");
    await first;
    const result = await capture;
    expect(result.supported).toBe(true);
    if (!result.supported) throw new Error(result.reason);
    expect(result.frame.sequence).toBe(1);
    expect(result.frame.data).toContain("before");
    expect(result.frame.data).not.toContain("after");
    await second;
    const initial = await view.receive(owner.next()!);
    expect(owner.ready(initial)).toBe(false);
    expect(owner.delivered(initial)).toBe(true);
    expect(owner.ready(initial)).toBe(false);
    const final = await view.receive(owner.next()!);
    expect(owner.delivered(final)).toBe(true);
    expect(owner.ready({ ...final, generation: final.generation - 1 })).toBe(false);
    expect(owner.ready(final)).toBe(true);
    expect(screen(view.term)).toEqual(screen(term));
    expect(owner.user("presentation", final.generation, "typed")).toBe(true);
    expect(owner.user("main", final.generation, "wrong")).toBe(false);
    expect(owner.user("presentation", final.generation - 1, "stale")).toBe(false);
    expect(effects.input.mock.calls).toEqual([["typed", "user"]]);
  });

  it("credits each PTY message once on canonical processing, including multi-byte and empty messages", async () => {
    const { owner, view, effects } = setup();
    await owner.output("é");
    await owner.output(new Uint8Array([0x61, 0x62]));
    await owner.output("");
    expect(effects.credit.mock.calls).toEqual([[2], [2], [0]]);
    await owner.capture();
    const frame = owner.next()!;
    const stamp = await view.receive(frame);
    expect(owner.delivered(stamp)).toBe(true);
    expect(owner.delivered(stamp)).toBe(false);
    await view.receive(frame);
    expect(owner.ready(stamp)).toBe(true);
    await owner.output("later");
    await drain(owner, view);
    expect(effects.credit.mock.calls).toEqual([[2], [2], [0], [5]]);
    expect(effects.history).toHaveBeenCalledTimes(4);
  });

  it.each(["count", "bytes"])("bounds a slow display by %s, resnapshots without losing canonical output", async (limit) => {
    const { owner, view, term, effects } = setup();
    await owner.output("start");
    await owner.capture();
    const stale = owner.next()!;
    const count = limit === "count" ? TRANSFER_LIMITS.batches + 4 : 1;
    for (let n = 0; n < count; n++) await owner.output(limit === "count" ? `\r\n${n}` : "x\r\n".repeat(TRANSFER_LIMITS.batchBytes / 2));
    expect(owner.queued).toEqual({ frames: 0, bytes: 0 });
    expect(owner.needsSnapshot).toBe(true);
    expect(owner.active).toBeNull();
    expect(owner.delivered(stale)).toBe(false);
    expect(owner.ready(stale)).toBe(false);
    expect(effects.credit).toHaveBeenCalledTimes(count + 1);
    expect((await owner.capture()).supported).toBe(true);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
    expect(effects.credit).toHaveBeenCalledTimes(count + 1);
  });

  it("a closed display releases its queue while canonical parsing and replies continue", async () => {
    const { owner, view, effects } = setup();
    await owner.capture();
    const stamp = await view.receive(owner.next()!);
    view.dispose();
    owner.close();
    expect(owner.ready(stamp)).toBe(false);
    expect(owner.delivered(stamp)).toBe(false);
    for (let n = 0; n < 40; n++) await owner.output("x");
    await owner.output("\x1b[5n");
    expect(owner.queued).toEqual({ frames: 0, bytes: 0 });
    expect(effects.credit).toHaveBeenCalledTimes(41);
    expect(effects.input.mock.calls).toEqual([["\x1b[0n", "reply"]]);
    expect(owner.active).toBe("main");
  });

  it("keeps one delivery in flight, copies transport data, and rejects delivery to a closed display", async () => {
    const { owner, view } = setup();
    await owner.output("before");
    await owner.capture();
    const copy = owner.next()!;
    copy.data = "tampered";
    expect(owner.next()!.data).not.toBe("tampered");
    const frame = owner.next()!;
    const pending = view.receive(frame);
    await expect(view.receive(frame)).rejects.toThrow("already in progress");
    const stamp = await pending;
    expect(owner.delivered(stamp)).toBe(true);
    expect(owner.ready(stamp)).toBe(true);
    view.dispose();
    owner.close();
    await expect(view.receive(frame)).rejects.toThrow("closed");
  });

  it("a resize during capture invalidates its generation after updating canonical and PTY together", async () => {
    const { owner, view, term, effects } = setup();
    await owner.output(plain);
    const capture = owner.capture();
    const resized = owner.resize(42, 9);
    const result = await capture;
    if (!result.supported) throw new Error(result.reason);
    const stale = await view.receive(result.frame);
    await resized;
    expect([term.cols, term.rows]).toEqual([42, 9]);
    expect(effects.resize.mock.calls).toEqual([[42, 9]]);
    expect(owner.ready(stale)).toBe(false);
    expect(owner.delivered(stale)).toBe(false);
    expect(owner.needsSnapshot).toBe(true);
    const fresh = await owner.capture();
    expect(fresh.supported).toBe(true);
    if (!fresh.supported) throw new Error(fresh.reason);
    expect(fresh.frame.sequence).toBe(2);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
    expect(effects.credit).toHaveBeenCalledTimes(1);
  });

  it("includes a resize already accepted before capture at the same ordered boundary", async () => {
    const { owner, view, term, effects } = setup();
    const output = owner.output("ready");
    const resize = owner.userResize("main", owner.generation, 45, 10);
    const capture = owner.capture();
    await output;
    expect(await resize).toBe(true);
    const result = await capture;
    expect(result.supported).toBe(true);
    if (!result.supported) throw new Error(result.reason);
    expect(result.frame).toMatchObject({ cols: 45, rows: 10, sequence: 2 });
    expect(effects.resize.mock.calls).toEqual([[45, 10]]);
    await drain(owner, view);
    expect(screen(view.term)).toEqual(screen(term));
  });

  it("refuses stale or missing output in the presentation instead of making it interactive", async () => {
    const { owner, view } = setup();
    await owner.capture();
    await drain(owner, view);
    const bad: TransferFrame = { kind: "output", data: "gap", generation: owner.generation, sequence: owner.sequence + 2 };
    await expect(view.receive(bad)).rejects.toThrow("fresh snapshot");
    await owner.capture();
    await drain(owner, view);
    await expect(view.receive({ ...bad, generation: owner.generation - 1 })).rejects.toThrow("Stale");
  });
});

describe("input provenance and passive replay", () => {
  it("distinguishes real xterm keys, paste and IME from parser-generated onData replies", async () => {
    const { term, owner } = setup();
    const sent: [string, string][] = [];
    const watch = terminalInput(term, (data, origin) => sent.push([data, origin]));
    cleanups.push(() => watch.dispose());
    term.input("k", true);
    // xterm's paste encoder needs its textarea even without a renderer.
    (term as unknown as { _core: { textarea: { value: string } } })._core.textarea = { value: "" };
    term.paste("pasted\ntext");
    const ime = new ImeInput({ send: (data) => term.input(data, true), show: () => undefined });
    ime.compositionStart();
    ime.compositionUpdate("한");
    ime.compositionEnd("한");
    await owner.output("\x1b[5n\x1b[6n\x1b[c");
    expect(sent.slice(0, 3)).toEqual([["k", "user"], ["pasted\rtext", "user"], ["한", "user"]]);
    expect(sent.slice(3).length).toBeGreaterThanOrEqual(3);
    expect(sent.slice(3).every(([, origin]) => origin === "reply")).toBe(true);
    expect(sent[3]).toEqual(["\x1b[0n", "reply"]);
    // Identical bytes do not establish provenance.
    term.input("\x1b[0n", true);
    expect(sent.at(-1)).toEqual(["\x1b[0n", "user"]);
  });

  it("routes only presentation user input; replay has no second history, bell, clipboard or reply effects", async () => {
    const { owner, view, term, effects } = setup();
    const bell = vi.fn();
    const clipboard = vi.fn();
    const subscriptions = [term.onBell(bell), term.parser.registerOscHandler(52, () => { clipboard(); return true; })];
    cleanups.push(() => subscriptions.forEach((s) => s.dispose()));
    await owner.output("ready\x1b[?2004h");
    await owner.capture();
    await drain(owner, view);
    view.term.input("k", true);
    (view.term as unknown as { _core: { textarea: { value: string } } })._core.textarea = { value: "" };
    view.term.paste("one\ntwo");
    const ime = new ImeInput({ send: (data) => view.term.input(data, true), show: () => undefined });
    ime.compositionStart(); ime.compositionEnd("語");
    expect(effects.input.mock.calls).toEqual([["k", "user"], ["\x1b[200~one\rtwo\x1b[201~", "user"], ["語", "user"]]);
    effects.input.mockClear();
    await owner.output("\x07\x1b]52;c;dGVzdA==\x07\x1b[5n\x1b[6n");
    const replies = effects.input.mock.calls.slice();
    expect(replies.length).toBe(2);
    await drain(owner, view);
    // A reply emitted while interactive is still not a user intent.
    view.term.input("\x1b[0n", false);
    expect(effects.input.mock.calls).toEqual(replies);
    expect(bell).toHaveBeenCalledTimes(1);
    expect(clipboard).toHaveBeenCalledTimes(1);
    expect(effects.history).toHaveBeenCalledTimes(2);
    expect(effects.credit).toHaveBeenCalledTimes(2);
    expect(effects.resize).not.toHaveBeenCalled();
    owner.close();
    view.term.input("late", true);
    expect(effects.input.mock.calls).toEqual(replies);
  });
});
