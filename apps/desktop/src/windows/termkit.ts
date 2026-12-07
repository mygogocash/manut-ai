// What the tests of a session terminal shown in the second window share (item 163j): a fake host that records every call the owner
// makes of it, the owner and its terminal over it, and a reader of everything a screen holds. Nothing but tests imports it.
import type { IBuffer, IBufferCell, Terminal } from "@xterm/xterm";
import { vi } from "vitest";
import type { TermIo } from "../sessions/sessionTypes";
import { carriedOf, innerOf } from "../sessions/term/park";
import { TermOwner, type OwnedTerm, type OwnerHooks, type Run } from "../sessions/termOwner";
import { transferTerminal } from "./terminalPresentation";

/** The host's side of one program: every call the owner makes of it, in order. It has no `start`: the owner is never given a way to
 *  start a program, only the calls a running one takes. */
export class FakePty {
  closes: number[] = [];
  /** What the host answers a close: true is a confirmed exit (item crfj). */
  exits = true;
  writes: [number, string][] = [];
  acks: [number, number][] = [];
  resizes: [number, number, number][] = [];
  readonly io: TermIo = {
    write: async (id, data) => void this.writes.push([id, data]),
    ack: (id, bytes) => void this.acks.push([id, bytes]),
    resize: async (id, cols, rows) => void this.resizes.push([id, cols, rows]),
    close: async (id) => (this.closes.push(id), this.exits),
  };
  /** What reached the program, in order, as text. */
  get typed(): string[] {
    return this.writes.map(([, data]) => data);
  }
}

/** A session terminal's owner over a fake host, with its program running (id 7), as the sessions store leaves one that has started. */
export function ownerRig(options: { hooks?: OwnerHooks; cols?: number; rows?: number } = {}) {
  const canonical = transferTerminal(options.cols, options.rows);
  const pty = new FakePty();
  const t: OwnedTerm = { get term() { return canonical; }, hostId: null, closed: false, held: false, io: pty.io, run: 0, told: null, reflowed: false, settle: null };
  const input = vi.fn();
  const owner = new TermOwner(t, { input, ...options.hooks });
  const watching = owner.watch(canonical);
  const port: Run = owner.forRun(++t.run, pty.io);
  t.hostId = 7;
  port.known(7);
  port.release();
  return {
    canonical, pty, t, owner, port, input,
    dispose: () => {
      watching.dispose();
      owner.dispose();
      canonical.dispose();
    },
  };
}

// Palette indices 0-15 have two equivalent encodings; compare what the renderer draws.
const colorMode = (n: number) => (n === 0x1000000 || n === 0x2000000 ? "palette" : n);
function cell(c: IBufferCell) {
  return [c.getChars() || " ", c.getWidth(), colorMode(c.getFgColorMode()), c.getFgColor(), colorMode(c.getBgColorMode()), c.getBgColor(), c.isBold(), c.isItalic(), c.isUnderline(), c.isInverse(), c.isDim(), c.isInvisible(), c.isStrikethrough()];
}
function buffer(t: Terminal, b: IBuffer) {
  return {
    cursor: [b.cursorX, b.cursorY, b.baseY],
    viewport: b.viewportY,
    lines: Array.from({ length: b.length }, (_, y) => {
      const line = b.getLine(y)!;
      return { wrapped: line.isWrapped, cells: Array.from({ length: t.cols }, (_, x) => cell(line.getCell(x)!)) };
    }),
  };
}
/** Everything a screen holds that the person can see or a program can rely on: every cell's text, width, colour and style in both
 *  buffers, wrapping, cursors, viewport, the public modes, and the engine state the owner's copy carries. */
export function screenOf(t: Terminal) {
  return { cols: t.cols, rows: t.rows, active: t.buffer.active.type, normal: buffer(t, t.buffer.normal), alt: buffer(t, t.buffer.alternate), modes: t.modes, inner: innerOf(t), carried: carriedOf(t) };
}
/** The screen's text, one string per row. */
export const rowsOf = (t: Terminal) => Array.from({ length: t.buffer.active.length }, (_, y) => t.buffer.active.getLine(y)!.translateToString(true));

/** Polls until `fn` holds: the pieces under test pass messages through promises, timers and an xterm's write queue. */
export async function until(fn: () => boolean, what = "the condition", ms = 4000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
}
