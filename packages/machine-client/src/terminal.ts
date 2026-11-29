// Terminal bytes have no vault, history, notification or logging path. The machine and client use the same memory caps.
export const TERMINAL_LINES = 5_000;
export const TERMINAL_BYTES = 8 * 1024 * 1024;
export class TerminalScrollback {
  #chunks: Uint8Array[] = [];
  #size = 0;
  #lines = 0;
  append(bytes: Uint8Array): void {
    if (!bytes.length) return;
    const chunk = bytes.slice(-TERMINAL_BYTES);
    this.#chunks.push(chunk); this.#size += chunk.length;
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
      if (count === first.length) this.#chunks.shift(); else this.#chunks[0] = first.slice(count);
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
  input(data: string): Promise<boolean> { return !this.#closed && data.length > 0 && new TextEncoder().encode(data).length <= 16 * 1024 ? this.send("term_input", { data }) : Promise.resolve(false); }
  resize(cols: number, rows: number): Promise<boolean> { return this.#closed ? Promise.resolve(false) : this.send("term_resize", { cols, rows }); }
  async close(): Promise<void> { if (this.#closed) return; this.ended(); await this.send("term_close", {}); }
}
