// Item 163a's in-memory proof, not a window bridge. The live engine never moves or restarts.
import { Terminal, type IDisposable } from "@xterm/xterm";
import { SerializeAddon } from "@xterm/addon-serialize";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { feed } from "../sessions/term/engine";
import { holdsPicture } from "../sessions/term/engine-image";
import { cannotPark, carriedOf, extras, innerOf, putCarried, type Carried } from "../sessions/term/park";

const utf8 = new TextEncoder();
const sizeOf = (data: string | Uint8Array) => typeof data === "string" ? utf8.encode(data).byteLength : data.byteLength;
export const TRANSFER_LIMITS = { snapshotBytes: 4 * 1024 * 1024, batchBytes: 64 * 1024, batches: 32 } as const;

/** Both sides use the engine's grapheme and Kitty configuration, without opening a DOM renderer. */
export function transferTerminal(cols = 60, rows = 12): Terminal {
  const term = new Terminal({ cols, rows, scrollback: 200, allowProposedApi: true, vtExtensions: { kittyKeyboard: true } });
  term.loadAddon(new UnicodeGraphemesAddon());
  return term;
}

/** onData alone has no provenance. xterm fires onUserInput synchronously before the matching onData.
 * Unlike a recent DOM-event flag, this cannot be left armed by a shortcut that produces no data. */
export function terminalInput(term: Terminal, send: (data: string, origin: "user" | "reply") => void): IDisposable {
  type InputCore = { coreService?: { onUserInput?: (fn: () => void) => IDisposable } };
  const core = (term as unknown as { _core?: InputCore })._core?.coreService;
  if (typeof core?.onUserInput !== "function") throw new Error("Unsupported xterm input provenance");
  let user = false;
  const mark = core.onUserInput(() => { user = true; });
  const data = term.onData((text) => {
    const origin = user ? "user" : "reply";
    user = false;
    send(text, origin);
  });
  return { dispose: () => { mark.dispose(); data.dispose(); } };
}

type Stamp = { generation: number; sequence: number };
export type TransferFrame = Stamp & (
  | { kind: "snapshot"; data: string; carried: Carried; cols: number; rows: number }
  | { kind: "output"; data: string | Uint8Array }
);
export type Capture = { supported: true; frame: TransferFrame } | { supported: false; reason: string };
type Location = "main" | "presentation";
type Effects = {
  credit(bytes: number): void;
  input(data: string, origin: "user" | "reply"): void;
  resize(cols: number, rows: number): void;
  history(data: string | Uint8Array): void;
};

/** Owns the canonical parser and the only PTY callbacks. No presentation object gets these callbacks. */
export class TerminalTransfer {
  private tail: Promise<unknown> = Promise.resolve();
  private frames: TransferFrame[] = [];
  private bytes = 0;
  private acknowledged = -1;
  private connected = false;
  private inputWatch: IDisposable;
  generation = 0;
  sequence = 0;
  active: Location | null = "main";
  needsSnapshot = false;

  constructor(readonly canonical: Terminal, private effects: Effects) {
    this.inputWatch = terminalInput(canonical, (data, origin) => {
      if (origin === "reply" || this.active === "main") effects.input(data, origin);
    });
  }

  private ordered<T>(run: () => Promise<T> | T): Promise<T> {
    const result = this.tail.then(run);
    // A refused capture must not prevent the canonical parser taking later output.
    this.tail = result.catch(() => undefined);
    return result;
  }

  private invalidate(): void {
    this.generation++;
    this.frames = [];
    this.bytes = 0;
    this.acknowledged = -1;
    this.active = null;
    this.needsSnapshot = true;
  }

  /** A PTY message gets one credit after parsing, irrespective of display delivery or resync. */
  output(data: string | Uint8Array): Promise<void> {
    const owned = typeof data === "string" ? data : data.slice();
    return this.ordered(async () => {
      await new Promise<void>((done) => feed(this.canonical, owned, done));
      this.sequence++;
      this.effects.history(owned);
      this.effects.credit(sizeOf(owned));
      if (!this.connected || this.needsSnapshot) return;
      const bytes = sizeOf(owned);
      if (this.frames.length >= TRANSFER_LIMITS.batches || this.bytes + bytes > TRANSFER_LIMITS.batchBytes) {
        this.invalidate();
        return;
      }
      this.frames.push({ kind: "output", data: owned, generation: this.generation, sequence: this.sequence });
      this.bytes += bytes;
    });
  }

  /** Freeze synchronously, then capture between ordered output messages. No await splits serialization. */
  capture(): Promise<Capture> {
    this.connected = true;
    this.invalidate();
    const generation = this.generation;
    return this.ordered(() => {
      if (!this.connected || this.generation !== generation) return { supported: false, reason: "superseded" };
      const fail = (reason: string): Capture => {
        this.connected = false;
        this.active = "main";
        this.needsSnapshot = false;
        return { supported: false, reason };
      };
      const inner = innerOf(this.canonical);
      const carried = carriedOf(this.canonical);
      if (!inner || !carried) return fail("unknown engine state");
      const reason = cannotPark(inner);
      if (reason) return fail(reason);
      // Parking drops image pixels and pending wrap. A live transfer cannot silently lose either. Pictures on with none
      // placed (the default) lose nothing, so only a picture still held in the scrollback refuses (item 163i).
      if (holdsPicture(this.canonical)) return fail("images");
      const buffers = [this.canonical.buffer.normal, this.canonical.buffer.alternate];
      if (buffers.some((buffer) => buffer.cursorX >= this.canonical.cols)) return fail("pending wrap");
      // A continuation at the scrollback cap has no preceding row for SerializeAddon to wrap from.
      if (buffers.some((buffer) => buffer.getLine(0)?.isWrapped)) return fail("truncated wrapped scrollback");
      if (inner.modes.win32InputMode) return fail("win32 input mode");
      const addon = new SerializeAddon();
      let data: string;
      try {
        this.canonical.loadAddon(addon);
        const at = this.canonical.buffer.active;
        data = addon.serialize() + `\x1b[${at.cursorY + 1};${at.cursorX + 1}H` + extras(inner);
      } catch {
        return fail("serialization failed");
      } finally {
        addon.dispose();
      }
      if (sizeOf(data) + sizeOf(JSON.stringify(carried)) > TRANSFER_LIMITS.snapshotBytes) return fail("snapshot limit");
      const frame: TransferFrame = { kind: "snapshot", data, carried, cols: this.canonical.cols, rows: this.canonical.rows, generation, sequence: this.sequence };
      this.frames = [frame];
      this.needsSnapshot = false;
      return { supported: true, frame };
    });
  }

  /** Retain the in-flight frame until delivery is acknowledged, so even a stalled receiver stays bounded. */
  next(): TransferFrame | null { return this.frames[0] ? structuredClone(this.frames[0]) : null; }

  delivered(stamp: Stamp): boolean {
    const head = this.frames[0];
    if (!head || stamp.generation !== this.generation || stamp.generation !== head.generation || stamp.sequence !== head.sequence) return false;
    this.frames.shift();
    if (head.kind === "output") this.bytes -= sizeOf(head.data);
    this.acknowledged = stamp.sequence;
    return true;
  }

  ready(stamp: Stamp): boolean {
    if (!this.connected || this.needsSnapshot || this.frames.length || stamp.generation !== this.generation || stamp.sequence !== this.sequence || stamp.sequence !== this.acknowledged) return false;
    this.active = "presentation";
    return true;
  }

  user(location: Location, generation: number, data: string): boolean {
    if (location !== this.active || generation !== this.generation) return false;
    this.effects.input(data, "user");
    return true;
  }

  /** Owner-side size changes update both canonical engine and PTY before another screen can be published. */
  resize(cols: number, rows: number): Promise<void> {
    const generation = this.generation;
    return this.ordered(() => {
      // A capture queued after this resize already has a newer generation and will see its resulting size.
      if (this.connected && generation === this.generation) this.invalidate();
      this.canonical.resize(cols, rows);
      this.effects.resize(this.canonical.cols, this.canonical.rows);
      this.sequence++;
    });
  }

  userResize(location: Location, generation: number, cols: number, rows: number): Promise<boolean> {
    if (location !== this.active || generation !== this.generation) return Promise.resolve(false);
    return this.resize(cols, rows).then(() => true);
  }

  close(): void {
    this.connected = false;
    this.invalidate();
    this.needsSnapshot = false;
    this.active = "main";
  }

  get queued() { return { frames: this.frames.length, bytes: this.bytes }; }
  dispose(): void { this.close(); this.inputWatch.dispose(); }
}

/** A passive parser, never afterOpen: no history, bell, clipboard, links, PTY credit or host resize wiring. */
export class TransferPresentation {
  term = transferTerminal();
  private generation = -1;
  private sequence = -1;
  private inputWatch: IDisposable | null = null;
  private receiving = false;
  private closed = false;

  constructor(private user: (generation: number, data: string) => void) {}

  async receive(frame: TransferFrame): Promise<Stamp> {
    if (this.closed) throw new Error("Display is closed");
    if (this.receiving) throw new Error("Display delivery already in progress");
    if (frame.generation < this.generation) throw new Error("Stale display generation");
    if (frame.generation === this.generation && frame.sequence <= this.sequence) return { generation: this.generation, sequence: this.sequence };
    if (frame.kind === "snapshot") {
      this.inputWatch?.dispose();
      this.term.dispose();
      this.term = transferTerminal(frame.cols, frame.rows);
      this.inputWatch = terminalInput(this.term, (data, origin) => {
        if (origin === "user") this.user(this.generation, data);
      });
      this.generation = frame.generation;
    } else if (frame.generation !== this.generation || frame.sequence !== this.sequence + 1) {
      throw new Error("Display requires a fresh snapshot");
    }
    this.receiving = true;
    this.term.options.disableStdin = true;
    try {
      await new Promise<void>((done) => this.term.write(frame.data, done));
      if (frame.kind === "snapshot") putCarried(this.term, frame.carried);
      this.sequence = frame.sequence;
      return { generation: this.generation, sequence: this.sequence };
    } finally {
      this.receiving = false;
      this.term.options.disableStdin = false;
    }
  }

  dispose(): void { this.closed = true; this.inputWatch?.dispose(); this.term.dispose(); }
}
