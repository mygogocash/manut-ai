// Terminal bytes have no vault, history, notification or logging path. The machine and client use the same memory caps.
import { fromBase64Url } from "@manut/remote-channel";

export const TERMINAL_LINES = 5_000;
export const TERMINAL_BYTES = 8 * 1024 * 1024;
/** The most bytes one `term_output` carries, and one `term_input`: the machine and the client refuse more, so a reply
 *  to a keystroke never waits behind a large frame. */
export const TERMINAL_PART = 16 * 1024;

/** Output as the machine sends it: base64url, a third of the size a list of numbers would be on the relay's budget.
 *  Null for anything that is not a string of that kind and of at most one part. */
export function terminalBytes(data: unknown): Uint8Array | null {
  if (typeof data !== "string" || data.length === 0 || data.length > Math.ceil(TERMINAL_PART / 3) * 4) return null;
  try {
    const bytes = fromBase64Url(data);
    return bytes.length > 0 && bytes.length <= TERMINAL_PART ? bytes : null;
  } catch {
    return null;
  }
}

/** The newest `TERMINAL_LINES` lines and `TERMINAL_BYTES` bytes of a terminal's output, in memory only. A line is one
 *  line feed, which is what a terminal's own scrollback counts; a part of a line at the front goes with the rest of it
 *  only when the limit needs it. */
export class TerminalScrollback {
  #chunks: Uint8Array[] = [];
  #size = 0;
  #lines = 0;
  append(bytes: Uint8Array): void {
    if (!bytes.length) return;
    // Always a copy, so a caller that reuses its buffer cannot change what was kept.
    const chunk = bytes.slice(-TERMINAL_BYTES);
    const last = this.#chunks.at(-1);
    // A small write joins the one before it: a program that prints a character at a time must not make millions of tiny
    // arrays that the byte count does not see.
    if (last && last.length + chunk.length <= TERMINAL_PART) {
      const joined = new Uint8Array(last.length + chunk.length);
      joined.set(last); joined.set(chunk, last.length);
      this.#chunks[this.#chunks.length - 1] = joined;
    } else this.#chunks.push(chunk);
    this.#size += chunk.length;
    for (const b of chunk) if (b === 10) this.#lines++;
    let drop = Math.max(0, this.#size - TERMINAL_BYTES);
    while (this.#chunks.length && (drop || this.#lines >= TERMINAL_LINES)) {
      const first = this.#chunks[0]!;
      let count = 0;
      while (count < first.length && (drop || this.#lines >= TERMINAL_LINES)) {
        if (first[count++] === 10) this.#lines--;
        if (drop) drop--;
      }
      this.#size -= count;
      // A view, not a copy: a full buffer trims a line at a time, and copying the front chunk each time would cost
      // as much as the output itself.
      if (count === first.length) this.#chunks.shift(); else this.#chunks[0] = first.subarray(count);
    }
  }
  bytes(): Uint8Array { const out = new Uint8Array(this.#size); let at = 0; for (const c of this.#chunks) { out.set(c, at); at += c.length; } return out; }
  clear(): void { this.#chunks = []; this.#size = 0; this.#lines = 0; }
}

/** One session's terminal. Closing erases its replay bytes before notifying its screen. */
export class MachineTerminal {
  readonly buffer = new TerminalScrollback();
  #closed = false;
  #listeners = new Set<(data: Uint8Array | null) => void>();
  constructor(readonly id: string, readonly send: (name: string, fields: Record<string, unknown>) => Promise<boolean>) {}
  get closed(): boolean { return this.#closed; }
  subscribe(run: (data: Uint8Array | null) => void): () => void { this.#listeners.add(run); return () => this.#listeners.delete(run); }
  receive(data: Uint8Array): void { if (!this.#closed) { this.buffer.append(data); for (const run of this.#listeners) run(data); } }
  ended(): void { this.#closed = true; this.buffer.clear(); for (const run of this.#listeners) run(null); }
  input(data: string): Promise<boolean> { return !this.#closed && data.length > 0 && new TextEncoder().encode(data).length <= TERMINAL_PART ? this.send("term_input", { data }) : Promise.resolve(false); }
  resize(cols: number, rows: number): Promise<boolean> { return this.#closed ? Promise.resolve(false) : this.send("term_resize", { cols, rows }); }
  async close(): Promise<void> { if (this.#closed) return; this.ended(); await this.send("term_close", {}); }
}
