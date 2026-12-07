// Remote shells (item 108f) are separate from agent sessions and their input routes. Only serve.ts and the machine's own
// Close reach this store, and a terminal is known to the client by a UUID made here, never by the shell's own number.
import { toBase64Url } from "@manut/remote-channel";
import { TERMINAL_PART, TerminalScrollback } from "@manut/machine-client";
import { EventJournal } from "./journal";
import type { Timers } from "./link";

export const TERMINAL_IDLE_MS = 15 * 60_000;
export const TERMINAL_REQUESTS = ["term_open", "term_input", "term_resize", "term_close"] as const;
/** Output leaves a terminal at no more than this after a first burst. A person's screen needs far less, and a flood (a
 *  big file printed, a loop that never stops) must not queue megabytes ahead of the reply to the next keystroke, which a
 *  client waits 20 seconds for, nor fill the socket's own buffer, which the page cannot see. The shell is held back by
 *  its output credit, as a slow terminal would hold it. */
export const OUTPUT_BYTES_PER_SECOND = 512 * 1024;
export const OUTPUT_BURST = 256 * 1024;
/** What may wait to be sent before a terminal that cannot keep up is closed. */
const BACKLOG_BYTES = 8 * 1024 * 1024;

/** What a remote terminal uses of the app's shell host (`terminal/host.ts`, whose `ShellHost` satisfies it). `start` has no
 *  place for a shell choice or a script, so no code that holds this can start anything but the person's own login shell.
 *  It is written out here rather than imported so the machine's side stays free of the page's modules, which the API's
 *  tests run it without. */
export interface TerminalShell {
  start(cwd: string | null, cols: number, rows: number, onData: (data: Uint8Array | string) => void, onExit: (code: number | null) => void): Promise<{ id: number }>;
  write(id: number, data: string): Promise<void>;
  resize(id: number, cols: number, rows: number): Promise<void>;
  /** The answer (the app's shell says whether the exit was confirmed, item crfj) is not read here: a remote terminal's close starts nothing after it. */
  close(id: number): Promise<unknown>;
  ack(id: number, bytes: number): void;
}
export interface TerminalOpen { project: string | null; cols: number; rows: number }
export interface RemoteTerminalRow { terminal: string; device: string }
/** What the machine's journal keeps of a terminal: that it opened and closed, and why, in fixed words. Never a byte that
 *  was typed or printed, and never the folder. */
export type TerminalEvent = { k: "opened"; terminal: string; device: string } | { k: "closed"; terminal: string; device: string; reason: string };
type Message = Record<string, unknown>;
interface Live extends RemoteTerminalRow {
  session: string; native: number | null; timer: unknown; active: boolean;
  /** Bytes read from the shell and not yet sent. */
  pending: number;
  /** Output credit owed to the shell for bytes sent before its number was known. */
  owed: number;
  /** What the pacing allows now, and when it was last counted. */
  tokens: number; at: number;
  buffer: TerminalScrollback; output: Promise<void>;
  emit(message: Message): Promise<void> | void;
  may(): string | null;
}
export function terminalSize(cols: unknown, rows: unknown): boolean {
  return typeof cols === "number" && Number.isInteger(cols) && cols >= 2 && cols <= 500
    && typeof rows === "number" && Number.isInteger(rows) && rows >= 1 && rows <= 200;
}

export class MachineTerminals {
  readonly #live = new Map<string, Live>();
  readonly #listeners = new Set<() => void>();
  readonly journal = new EventJournal<TerminalEvent>();
  constructor(readonly host: TerminalShell,
    /** A project id the machine listed (`projects`) to its folder; null for home; undefined for an id it does not know. */
    readonly folder: (project: string | null) => Promise<string | null | undefined>, readonly timers: Timers, readonly now: () => number = Date.now,
    /** Where a terminal's scrollback is kept; a test hands in its own to see that it is erased when the terminal closes. */
    readonly buffers: () => TerminalScrollback = () => new TerminalScrollback()) {
    this.journal.open("terminals");
  }
  list(): RemoteTerminalRow[] { return [...this.#live.values()].map(({ terminal, device }) => ({ terminal, device })); }
  subscribe(run: () => void): () => void { this.#listeners.add(run); return () => this.#listeners.delete(run); }
  #changed() { for (const run of this.#listeners) run(); }
  /** The idle close counts from the opening and from each input, never from output or a resize: a program that prints
   *  by itself does not make a forgotten terminal worth keeping. */
  #arm(t: Live) {
    if (t.timer !== null) this.timers.clear(t.timer);
    t.timer = this.timers.set(() => { void this.close(t.terminal, "idle").catch(() => undefined); }, TERMINAL_IDLE_MS);
  }
  #owns(device: string, session: string, terminal: string): Live | undefined {
    const t = this.#live.get(terminal);
    return t?.active && t.device === device && t.session === session ? t : undefined;
  }
  /** `may` answers null while the connection still holds Work and Terminal on this very channel. It is asked again at
   *  every step that follows an await, because the person can narrow it, or the channel can end, at any of them. */
  async open(device: string, session: string, p: TerminalOpen, may: () => string | null, emit: Live["emit"]): Promise<string> {
    const cwd = await this.folder(p.project);
    if (cwd === undefined) throw new Error("no_project");
    if (may()) throw new Error("level");
    // A UUID never exposes the native PTY id to a client or an agent's session route.
    const terminal = crypto.randomUUID();
    const t: Live = { terminal, device, session, native: null, timer: null, active: true, pending: 0, owed: 0, tokens: OUTPUT_BURST, at: this.now(),
      buffer: this.buffers(), output: Promise.resolve(), may, emit };
    this.#live.set(terminal, t);
    this.journal.record("terminals", { k: "opened", terminal, device });
    this.#arm(t); this.#changed();
    try {
      // Deliberately a folder, a size and the two callbacks only: no shell choice, no script, no agent and no first
      // input, so the shell is the person's own login shell, decided by the app's shell as for a terminal at the machine.
      const started = await this.host.start(cwd, p.cols, p.rows, (data) => this.#read(t, data), () => { void this.close(terminal, "exit").catch(() => undefined); });
      t.native = started.id;
      if (t.owed) { this.host.ack(started.id, t.owed); t.owed = 0; }
      // The channel ended while the shell was starting: it has no terminal to be given, and the shell goes now.
      if (!t.active) { await this.host.close(started.id); throw new Error("closed"); }
      if (may()) { await this.close(terminal, "permission"); throw new Error("closed"); }
      return terminal;
    } catch {
      await this.close(terminal, "failed");
      throw new Error("not_taken");
    }
  }
  /** What the shell printed: kept for the scrollback, then sent in parts, each acknowledged to the shell once sent and
   *  paced. Nothing here reads, logs or journals a byte. */
  #read(t: Live, data: Uint8Array | string): void {
    if (!t.active) return;
    if (t.may()) { void this.close(t.terminal, "permission").catch(() => undefined); return; }
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    t.buffer.append(bytes);
    t.pending += bytes.length;
    if (t.pending > BACKLOG_BYTES) { void this.close(t.terminal, "slow").catch(() => undefined); return; }
    for (let at = 0; at < bytes.length; at += TERMINAL_PART) {
      const part = bytes.slice(at, at + TERMINAL_PART);
      t.output = t.output.then(async () => {
        if (!t.active) return;
        if (t.may()) { void this.close(t.terminal, "permission").catch(() => undefined); return; }
        await t.emit({ t: "term_output", terminal: t.terminal, data: toBase64Url(part) });
        await this.#pace(t, part.length);
        // Credit goes back only after the part was sent and the pace allowed it, so the shell cannot outrun the road.
        if (!t.active) return;
        if (t.native !== null) this.host.ack(t.native, part.length); else t.owed += part.length;
        t.pending -= part.length;
      }).catch(() => { void this.close(t.terminal, "failed").catch(() => undefined); });
    }
  }
  /** Spends `n` bytes of the terminal's allowance, and waits when it is used up. */
  async #pace(t: Live, n: number): Promise<void> {
    const now = this.now();
    // A clock set back must not read as a debt: the wait is never longer than one part needs.
    t.tokens = Math.min(OUTPUT_BURST, t.tokens + Math.max(0, now - t.at) * OUTPUT_BYTES_PER_SECOND / 1000) - n;
    t.at = now;
    if (t.tokens >= 0 || !t.active) return;
    const wait = Math.ceil(-t.tokens * 1000 / OUTPUT_BYTES_PER_SECOND);
    await new Promise<void>((resolve) => { this.timers.set(resolve, wait); });
    // Counted from when the allowance was due, not from when the timer was heard, so a late timer costs nothing.
    t.tokens = 0; t.at = now + wait;
  }
  async input(device: string, session: string, terminal: string, data: string): Promise<boolean> {
    const t = this.#owns(device, session, terminal);
    if (!t || t.native === null) return false;
    if (t.may()) { void this.close(terminal, "permission").catch(() => undefined); return false; }
    await this.host.write(t.native, data);
    if (t.active) this.#arm(t);
    return true;
  }
  async resize(device: string, session: string, terminal: string, cols: number, rows: number): Promise<boolean> {
    const t = this.#owns(device, session, terminal);
    if (!t || t.native === null) return false;
    if (t.may()) { void this.close(terminal, "permission").catch(() => undefined); return false; }
    await this.host.resize(t.native, cols, rows);
    return true;
  }
  async closeOwned(device: string, session: string, terminal: string): Promise<boolean> {
    if (!this.#owns(device, session, terminal)) return false;
    await this.close(terminal); return true;
  }
  /** Ends a terminal for any reason, once: the shell is stopped, the scrollback erased, the journal told that it closed
   *  and why, and the client told if it is still there to hear it. */
  async close(terminal: string, reason = "closed"): Promise<void> {
    const t = this.#live.get(terminal);
    if (!t) return;
    t.active = false; this.#live.delete(terminal);
    this.timers.clear(t.timer); t.buffer.clear();
    this.journal.record("terminals", { k: "closed", terminal, device: t.device, reason });
    this.#changed();
    try { void Promise.resolve(t.emit({ t: "term_closed", terminal, reason })).catch(() => undefined); } catch { /* the channel is gone */ }
    if (t.native !== null) await this.host.close(t.native);
  }
  /** A channel dropped (with its `session`), or every channel of the device went: its terminals close with it. */
  endSession(device: string, session?: string): void {
    for (const t of this.#live.values()) if (t.device === device && (session === undefined || session === t.session)) void this.close(t.terminal, "session").catch(() => undefined);
  }
  /** The remote switch went off: every terminal closes. */
  clear(): void { for (const t of this.#live.values()) void this.close(t.terminal, "off").catch(() => undefined); }
  /** The person narrowed a connection (Terminal off, a lower level) or it was unpaired: its terminals close at once, not
   *  at the next thing the shell prints or the client types. */
  enforce(): void { for (const t of this.#live.values()) if (t.may()) void this.close(t.terminal, "permission").catch(() => undefined); }
  scrollback(terminal: string): Uint8Array { return this.#live.get(terminal)?.buffer.bytes() ?? new Uint8Array(); }
}
