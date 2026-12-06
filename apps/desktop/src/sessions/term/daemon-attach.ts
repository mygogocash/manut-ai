// Item 153c's page-only replay helper. Item 153f wires it to the existing session backend behind the daemon switch.
import type { Terminal } from "@xterm/xterm";
import { restoreReclaim } from "./engine-reclaim";
import type { LeakedInputModeReclaimerSnapshot } from "./leaked-input-modes";
import { extras, putKitty, type KittyState } from "./park";

/** The decoded payload of Rust's independently versioned modes record, never a daemon frame or descriptor. */
export interface TerminalModesSnapshot {
  version: 1;
  decModes: number[];
  insert: boolean;
  /** Insert mode where the retained history starts, which can be on after the `CSI 4 h` that set it left the ring. Absent from a record written before this field. */
  replayInsert?: boolean;
  mouseMode: 0 | 9 | 1000 | 1002 | 1003;
  mouseEncoding: 0 | 1006 | 1016;
  alternate: boolean;
  keyboard: KittyState;
  parser: { state: "ground" | "escape" | "csi" | "osc" | "string"; sequence: string | null; utf8Remaining: number; utf8Lead: number };
  reclaimer?: LeakedInputModeReclaimerSnapshot | null;
  cursorStyle: "block" | "underline" | "bar" | null;
  cursorBlink: boolean | null;
}

const DEC_MODES = [1, 6, 7, 25, 45, 66, 1004, 2004, 2026, 2031];

/** Matches TerminalModesSnapshot::build_preamble, including Paradev's DECOM and synchronized output exceptions. */
export function modePreamble(s: TerminalModesSnapshot): string {
  let out = s.alternate ? "\x1b[?1049h" : "";
  for (const mode of DEC_MODES) {
    const enabled = s.decModes.includes(mode);
    if ((mode === 6 && !enabled) || (mode === 2026 && enabled)) continue;
    out += `\x1b[?${mode}${enabled ? "h" : "l"}`;
  }
  out += `\x1b[4${s.insert ? "h" : "l"}`;
  out += s.mouseMode ? `\x1b[?${s.mouseMode}h` : "\x1b[?1003l";
  out += s.mouseEncoding ? `\x1b[?${s.mouseEncoding}h` : "\x1b[?1006l";
  out += `\x1b[=${s.keyboard.flags};1u`;
  // Visibility is in DEC 25 above; park.ts owns the cursor shape escapes for both restore paths.
  return out + extras({ cursorHidden: false, cursorStyle: s.cursorStyle ?? undefined, cursorBlink: s.cursorBlink ?? undefined });
}

interface Size { cols: number; rows: number }
interface Attach {
  /** A fresh xterm with attachReclaim already installed, created at the daemon's recorded size. */
  term: Terminal;
  el: HTMLElement;
  modes: TerminalModesSnapshot;
  /** Ordered, buffered replay chunks, with the daemon's SGR reset first. Live output waits for this promise. */
  replay: readonly Uint8Array[];
  /** Read after parsing, since layout can change while replay is being written. */
  realSize(): Size;
  /** The existing backend's resize, which signals the owned foreground process group. */
  resize(size: Size): Promise<void>;
}

/** xterm 6's own flag for ANSI insert mode (`CSI 4 h`), set without writing an escape. False when insert mode must be on and this
 *  xterm has no such flag; off needs no change, since the preamble left it off. */
function putInsertMode(term: Terminal, on: boolean): boolean {
  const modes = (term as unknown as { _core?: { coreService?: { modes?: { insertMode?: unknown } } } })._core?.coreService?.modes;
  if (!modes || typeof modes.insertMode !== "boolean") return !on;
  modes.insertMode = on;
  return true;
}

const write = (term: Terminal, bytes: string | Uint8Array) => new Promise<void>((resolve) => term.write(bytes, resolve));

/** Preamble, replay, carried input state, then a real resize signal. It sends no terminal input. */
export async function attachFromDaemon(a: Attach): Promise<void> {
  const disabled = a.term.options.disableStdin;
  // Xterm answers device/Kitty queries and focus changes through onData. Replaying them must never send input
  // to the program again, even when the caller already installed its input forwarder.
  a.term.options.disableStdin = true;
  try {
    // The history is parsed with the insert mode it started in (`replayInsert`, which the ring keeps after the `CSI 4 h` that set
    // it was evicted), not the one it ended in: a program that enabled insert only at the end drew its overwrites as overwrites.
    // The end-of-history state is put in directly afterwards, as the Kitty state is, since an escape written there could cut a
    // control the history left unfinished.
    await write(a.term, modePreamble({ ...a.modes, insert: a.modes.replayInsert ?? false }));
    for (const chunk of a.replay) await write(a.term, chunk);
    if (!putInsertMode(a.term, a.modes.insert)) throw new Error("Unsupported xterm insert mode state");
    // Replaying pushes or buffer switches must not double the saved Kitty stacks. Direct state restoration also
    // leaves a trailing unfinished control intact, so the next live bytes can complete it.
    if (!putKitty(a.term, a.modes.keyboard)) throw new Error("Unsupported xterm Kitty state");
    restoreReclaim(a.el, a.modes.reclaimer ?? undefined);
    const size = { ...a.realSize() };
    if (!Number.isInteger(size.cols) || !Number.isInteger(size.rows) || size.cols < 1 || size.rows < 1 || size.cols > 65535 || size.rows > 65535) {
      throw new Error("Invalid terminal size");
    }
    a.term.resize(size.cols, size.rows);
    // One column cannot be reduced to zero. Use two for that case, then always return to the actual size.
    try {
      await a.resize({ cols: size.cols === 1 ? 2 : size.cols - 1, rows: size.rows });
    } finally {
      await a.resize(size);
    }
  } finally {
    a.term.options.disableStdin = disabled;
  }
}
