// The display side of a session terminal's copy in another window (item 163a's proof, built on by 163i). The live engine never
// moves or restarts. The canonical side, which owns the program and everything it is acknowledged, answered and typed to, is
// sessions/termOwner.ts; this file is a passive copy of the screen, plus the stand-in the proof's tests drive the owner with.
import { Terminal, type IDisposable } from "@xterm/xterm";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { putCarried } from "../sessions/term/park";
import { terminalInput } from "../sessions/term/input-origin";
import { TRANSFER_LIMITS, TermOwner, type Capture, type TransferFrame } from "../sessions/termOwner";

export { TRANSFER_LIMITS, terminalInput };
export type { Capture, TransferFrame };

type Stamp = { generation: number; sequence: number };

/** Both sides use the engine's grapheme and Kitty configuration, without opening a DOM renderer. */
export function transferTerminal(cols = 60, rows = 12): Terminal {
  const term = new Terminal({ cols, rows, scrollback: 200, allowProposedApi: true, vtExtensions: { kittyKeyboard: true } });
  term.loadAddon(new UnicodeGraphemesAddon());
  return term;
}

type Effects = {
  credit(bytes: number): void;
  input(data: string, origin: "user" | "reply"): void;
  resize(cols: number, rows: number): void;
  history(data: string | Uint8Array): void;
};

/** 163a's stand-in: a canonical terminal and four spies where the session terminal's program would be. Everything it does is
 *  the real owner's (`TermOwner`); it only makes the program's record the owner reads. */
export class TerminalTransfer extends TermOwner {
  private readonly watching: IDisposable;

  constructor(readonly canonical: Terminal, private readonly effects: Effects) {
    super(
      {
        get term() { return canonical; },
        hostId: 1,
        closed: false,
        held: false,
        run: 1,
        told: null,
        reflowed: false,
        settle: null,
        io: { write: async () => undefined, ack: () => undefined, close: async () => undefined, resize: async (_id, cols, rows) => effects.resize(cols, rows) },
      },
      { input: (data, origin) => effects.input(data, origin) },
    );
    this.watching = this.watch(canonical);
  }

  /** The proof's PTY message: credited to its spy once it was parsed, and told to its history spy. */
  override output(data: string | Uint8Array, credit: (bytes: number) => void = (bytes) => this.effects.credit(bytes)): Promise<void> {
    this.effects.history(data);
    return super.output(data, credit);
  }

  override dispose(): void {
    super.dispose();
    this.watching.dispose();
  }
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
