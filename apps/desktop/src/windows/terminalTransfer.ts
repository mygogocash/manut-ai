// The stand-in the proof's tests drive the owner with (item 163a, built on by 163i and 163j). The live engine never moves or
// restarts. The canonical side, which owns the program and everything it is acknowledged, answered and typed to, is
// sessions/termOwner.ts; the passive copy of the screen is windows/terminalPresentation.ts, re-exported here for those tests.
import type { IDisposable, Terminal } from "@xterm/xterm";
import { terminalInput } from "../sessions/term/input-origin";
import { TRANSFER_LIMITS, TermOwner, type Capture, type TransferFrame } from "../sessions/termOwner";
import { TransferPresentation, transferTerminal } from "./terminalPresentation";

// The presentation lives in terminalPresentation.ts, which imports no owner, so the second window can reach it (item 163j).
export { TRANSFER_LIMITS, TransferPresentation, terminalInput, transferTerminal };
export type { Capture, TransferFrame };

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
