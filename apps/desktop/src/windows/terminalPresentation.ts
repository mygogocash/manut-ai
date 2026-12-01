// The display side of a session terminal's copy in another window (item 163a's proof, built on by 163i and 163j): a passive xterm that
// is only ever told what the owner's screen looks like and what the program printed since. It starts nothing, acknowledges nothing to
// a program, answers no query and closes nothing: the owner in the main window (sessions/termOwner.ts) does all of that, once. This
// file imports nothing of the owner, since the second window reaches it and a window that is not main must not reach an owner
// (windows/secondary.test.ts keeps its import graph so); `terminalTransfer.ts` re-exports it for the proof's own tests.
import { Terminal, type IDisposable } from "@xterm/xterm";
import { UnicodeGraphemesAddon } from "@xterm/addon-unicode-graphemes";
import { putCarried } from "../sessions/term/park";
import { terminalInput } from "../sessions/term/input-origin";
import type { WireFrame } from "./terminalWire";

type Stamp = { generation: number; sequence: number };

/** Both sides use the engine's grapheme and Kitty configuration, without opening a DOM renderer. */
export function transferTerminal(cols = 60, rows = 12): Terminal {
  const term = new Terminal({ cols, rows, scrollback: 200, allowProposedApi: true, vtExtensions: { kittyKeyboard: true } });
  term.loadAddon(new UnicodeGraphemesAddon());
  return term;
}

export interface PresentationOptions {
  /** Makes the terminal a screen is parsed into. The default is the proof's unopened one; the window's own opens one in the page,
   *  with the options the main window's terminals have (a different scrollback or Kitty setting would make the copy drift). */
  make?: (cols: number, rows: number) => Terminal;
  /** Called once a new terminal holds a whole screen, which is when it replaces the one shown: the window opens it where the last
   *  was and returns what takes it away again. Called before the one it replaces is disposed, so the page is never between two. */
  attach?: (term: Terminal) => () => void;
}

/** A passive parser, never `afterOpen`: no history, bell, clipboard, links, PTY credit or host resize wiring. */
export class TransferPresentation {
  term: Terminal;
  private generation = -1;
  private sequence = -1;
  private inputWatch: IDisposable | null = null;
  private detach: (() => void) | null = null;
  private receiving = false;
  private closed = false;
  /** Whether the person's keys reach `user`. Off while a screen is being taken in and until the owner says the display holds the
   *  keys (windows/terminalDisplay.ts), so a key typed meanwhile is never read as typed against a screen it did not see. */
  private typing = true;
  private readonly make: (cols: number, rows: number) => Terminal;
  private readonly attach: ((term: Terminal) => () => void) | undefined;

  constructor(private user: (generation: number, data: string) => void, options: PresentationOptions = {}) {
    this.make = options.make ?? transferTerminal;
    this.attach = options.attach;
    this.term = this.make(60, 12);
  }

  /** The generation of the screen shown, and the sequence of the last message taken into it. */
  get stamp(): Stamp {
    return { generation: this.generation, sequence: this.sequence };
  }

  setTyping(on: boolean): void {
    this.typing = on;
    if (!this.receiving) this.term.options.disableStdin = !on;
  }

  async receive(frame: WireFrame): Promise<Stamp> {
    if (this.closed) throw new Error("Display is closed");
    if (this.receiving) throw new Error("Display delivery already in progress");
    if (frame.generation < this.generation) throw new Error("Stale display generation");
    if (frame.generation === this.generation && frame.sequence <= this.sequence) return { generation: this.generation, sequence: this.sequence };
    if (frame.kind !== "snapshot" && (frame.generation !== this.generation || frame.sequence !== this.sequence + 1)) {
      throw new Error("Display requires a fresh snapshot");
    }
    this.receiving = true;
    try {
      if (frame.kind === "snapshot") {
        // A whole screen is parsed into a new terminal first, and shown only once it is whole: the person never sees it half drawn or
        // the window empty between two screens.
        const next = this.make(frame.cols, frame.rows);
        next.options.disableStdin = true;
        await new Promise<void>((done) => next.write(frame.data, done));
        putCarried(next, frame.carried);
        if (this.closed) {
          next.dispose();
          throw new Error("Display is closed");
        }
        this.detach?.();
        this.inputWatch?.dispose();
        const old = this.term;
        this.term = next;
        this.detach = this.attach?.(next) ?? null;
        this.inputWatch = terminalInput(next, (data, origin) => {
          // only what the person typed goes to the owner: the terminal's own replies to its program's queries are answered once,
          // by the owner's terminal, and never from a copy
          if (origin === "user" && this.typing) this.user(this.generation, data);
        });
        old.dispose();
        this.generation = frame.generation;
      } else {
        this.term.options.disableStdin = true;
        await new Promise<void>((done) => this.term.write(frame.data, done));
      }
      this.sequence = frame.sequence;
      return { generation: this.generation, sequence: this.sequence };
    } finally {
      this.receiving = false;
      this.term.options.disableStdin = !this.typing;
    }
  }

  dispose(): void {
    this.closed = true;
    this.detach?.();
    this.detach = null;
    this.inputWatch?.dispose();
    this.term.dispose();
  }
}
