// Remote shells are separate from agent sessions and their input routes. Only serve.ts and local Close reach this store.
import { EventJournal } from "./journal";
import type { Timers } from "./link";
import type { ShellHost } from "../terminal/host";
import { TerminalScrollback } from "@manut/machine-client";

export const TERMINAL_IDLE_MS = 15 * 60_000;
export const TERMINAL_REQUESTS = ["term_open", "term_input", "term_resize", "term_close"] as const;
export interface TerminalOpen { project: string | null; cols: number; rows: number }
export interface RemoteTerminalRow { terminal: string; device: string }
export type TerminalEvent = { k: "opened" | "closed"; terminal: string; device: string };
type Message = Record<string, unknown>;
interface Live extends RemoteTerminalRow {
  session: string; native: number | null; timer: unknown; active: boolean; pending: number;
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
  constructor(readonly host: Pick<ShellHost, "start" | "write" | "resize" | "close" | "ack">,
    readonly folder: (project: string | null) => Promise<string | null | undefined>, readonly timers: Timers) {
    this.journal.open("terminals");
  }
  list(): RemoteTerminalRow[] { return [...this.#live.values()].map(({ terminal, device }) => ({ terminal, device })); }
  subscribe(run: () => void): () => void { this.#listeners.add(run); return () => this.#listeners.delete(run); }
  #changed() { for (const run of this.#listeners) run(); }
  #arm(t: Live) {
    if (t.timer !== null) this.timers.clear(t.timer);
    t.timer = this.timers.set(() => { void this.close(t.terminal, "idle").catch(() => undefined); }, TERMINAL_IDLE_MS);
  }
  #owns(device: string, session: string, terminal: string): Live | undefined {
    const t = this.#live.get(terminal);
    return t?.active && t.device === device && t.session === session ? t : undefined;
  }
  async open(device: string, session: string, p: TerminalOpen, may: () => string | null, emit: Live["emit"]): Promise<string> {
    const cwd = await this.folder(p.project);
    if (cwd === undefined) throw new Error("no_project");
    if (may()) throw new Error("level");
    // A UUID never exposes the native PTY id to a client or an agent's session route.
    const terminal = crypto.randomUUID();
    const t: Live = { terminal, device, session, native: null, timer: null, active: true, pending: 0,
      buffer: new TerminalScrollback(), output: Promise.resolve(), may, emit };
    this.#live.set(terminal, t);
    this.journal.record("terminals", { k: "opened", terminal, device });
    this.#arm(t); this.#changed();
    try {
      // Deliberately supply only these six arguments: no shell selection, script, agent or initial input.
      const started = await this.host.start(cwd, p.cols, p.rows, (data) => {
        if (!t.active) return;
        if (may()) { void this.close(terminal, "permission").catch(() => undefined); return; }
        const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
        t.buffer.append(bytes);
        t.pending += bytes.length;
        if (t.pending > 8 * 1024 * 1024) { void this.close(terminal, "slow").catch(() => undefined); return; }
        // Keep native output credit until the encrypted send has drained. Frames stay small even for a large PTY read.
        for (let at = 0; at < bytes.length; at += 16 * 1024) {
          const part = bytes.slice(at, at + 16 * 1024);
          t.output = t.output.then(async () => {
            if (!t.active || may()) return;
            await emit({ t: "term_output", terminal, data: Array.from(part) });
            if (t.active && t.native !== null) this.host.ack(t.native, part.length);
            t.pending -= part.length;
          }).catch(() => { void this.close(terminal, "failed").catch(() => undefined); });
        }
      }, () => { void this.close(terminal, "exit").catch(() => undefined); });
      t.native = started.id;
      if (!t.active || may()) {
        await this.host.close(started.id);
        if (t.active) await this.close(terminal, "permission");
        throw new Error("closed");
      }
      return terminal;
    } catch {
      await this.close(terminal, "failed");
      throw new Error("not_taken");
    }
  }
  async input(device: string, session: string, terminal: string, data: string): Promise<boolean> {
    const t = this.#owns(device, session, terminal);
    if (!t || t.native === null || t.may()) return false;
    await this.host.write(t.native, data);
    if (t.active) this.#arm(t);
    return true;
  }
  async resize(device: string, session: string, terminal: string, cols: number, rows: number): Promise<boolean> {
    const t = this.#owns(device, session, terminal);
    if (!t || t.native === null || t.may()) return false;
    await this.host.resize(t.native, cols, rows); return true;
  }
  async closeOwned(device: string, session: string, terminal: string): Promise<boolean> {
    if (!this.#owns(device, session, terminal)) return false;
    await this.close(terminal); return true;
  }
  async close(terminal: string, reason = "closed"): Promise<void> {
    const t = this.#live.get(terminal);
    if (!t) return;
    t.active = false; this.#live.delete(terminal);
    this.timers.clear(t.timer); t.buffer.clear();
    this.journal.record("terminals", { k: "closed", terminal, device: t.device });
    this.#changed();
    void Promise.resolve(t.emit({ t: "term_closed", terminal, reason })).catch(() => undefined);
    if (t.native !== null) await this.host.close(t.native);
  }
  endSession(device: string, session?: string): void {
    for (const t of this.#live.values()) if (t.device === device && (session === undefined || session === t.session)) void this.close(t.terminal).catch(() => undefined);
  }
  clear(): void { for (const t of this.#live.values()) void this.close(t.terminal).catch(() => undefined); }
  enforce(): void { for (const t of this.#live.values()) if (t.may()) void this.close(t.terminal, "permission").catch(() => undefined); }
  scrollback(terminal: string): Uint8Array { return this.#live.get(terminal)?.buffer.bytes() ?? new Uint8Array(); }
}
