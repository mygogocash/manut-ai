// The terminal helper as the page may read it (item 153i; docs/terminal-daemon.md, rules S9 and S12). The shell gives a
// read-only status and takes one press that ends the helper's terminals. The page never sees a path, a key, a frame or a
// descriptor of the helper, and nothing here ends anything by itself: a degraded helper is a card the person reads, and
// Restart is a press that names the exact count, which the shell checks against its own before it ends anything.
import { useSyncExternalStore } from "react";
import { inTauri } from "../lib/tauri";

export type HelperState = "off" | "unavailable" | "not_running" | "running";
export type HelperHealth = "unknown" | "healthy" | "degraded";

export interface HelperStatus {
  /** The saved switch. With it off the page shows nothing of the helper, as before 153. */
  readonly enabled: boolean;
  readonly state: HelperState;
  readonly version: string | null;
  /** Running terminals this app keeps in the helper. */
  readonly sessions: number;
  /** What the helper said of its own context when this app connected; unknown while there is no connection. */
  readonly health: HelperHealth;
}

export const HELPER_OFF: HelperStatus = { enabled: false, state: "off", version: null, sessions: 0, health: "unknown" };

/** What a press found. `count_changed` means nothing was ended: the number differs from the one the card named. */
export type StopResult =
  | { readonly result: "stopped"; readonly ended: number }
  | { readonly result: "count_changed"; readonly now: number }
  | { readonly result: "still_running"; readonly left: number }
  | { readonly result: "no_helper" };

export type HelperNote =
  | { readonly kind: "stopped"; readonly ended: number }
  | { readonly kind: "count_changed"; readonly now: number }
  | { readonly kind: "still_running"; readonly left: number }
  | { readonly kind: "failed" };

export interface HelperShell {
  read(): Promise<HelperStatus>;
  stop(count: number): Promise<StopResult>;
}

const STATES: readonly HelperState[] = ["off", "unavailable", "not_running", "running"];
const HEALTHS: readonly HelperHealth[] = ["unknown", "healthy", "degraded"];
const MAX_COUNT = 10_000;

const count = (value: unknown): number => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_COUNT ? value : 0);

/** The shell's answer as the type says it, whatever arrived: anything else reads as a helper that is not there. */
export function cleanHelper(value: unknown): HelperStatus {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return HELPER_OFF;
  const v = value as Record<string, unknown>;
  const state = STATES.find((s) => s === v.state) ?? "off";
  const health = HEALTHS.find((h) => h === v.health) ?? "unknown";
  return {
    enabled: v.enabled === true,
    state,
    version: typeof v.version === "string" && v.version.length <= 64 ? v.version : null,
    sessions: count(v.sessions),
    health,
  };
}

export function cleanStop(value: unknown): StopResult {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { result: "no_helper" };
  const v = value as Record<string, unknown>;
  if (v.result === "stopped") return { result: "stopped", ended: count(v.ended) };
  if (v.result === "count_changed") return { result: "count_changed", now: count(v.now) };
  if (v.result === "still_running") return { result: "still_running", left: count(v.left) };
  return { result: "no_helper" };
}

export interface HelperSnapshot {
  readonly status: HelperStatus;
  readonly busy: boolean;
  readonly note: HelperNote | null;
  /** The number the helper said runs when a press found another (`count_changed`): the button names it, so the next press
   *  carries the helper's own count and never sticks on one the helper would always refuse (the status can count this app's
   *  own terminals, which a stop does not compare with). Null: the status's number. */
  readonly named: number | null;
}

export class HelperStore {
  #snapshot: HelperSnapshot = { status: HELPER_OFF, busy: false, note: null, named: null };
  readonly #listeners = new Set<() => void>();
  #revision = 0;
  constructor(readonly shell: HelperShell) {}
  snapshot = (): HelperSnapshot => this.#snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  #publish(change: Partial<HelperSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of this.#listeners) listener();
  }
  /** Reads the status. A read that fails leaves what was shown, since a helper that cannot be asked is not news. */
  async load(): Promise<void> {
    const revision = ++this.#revision;
    try {
      const status = cleanHelper(await this.shell.read());
      if (revision === this.#revision) this.#publish({ status });
    } catch {
      /* keep the last reading */
    }
  }
  clearNote(): void {
    if (this.#snapshot.note) this.#publish({ note: null });
  }
  /** The press. `named` is the number the card showed, and the shell ends exactly that many or none: a different number
   *  there means the card was stale, so nothing is ended and the card is drawn again with the new number. */
  async restart(named: number): Promise<void> {
    if (this.#snapshot.busy) return;
    this.#publish({ busy: true, note: null });
    let note: HelperNote;
    try {
      const done = cleanStop(await this.shell.stop(named));
      note =
        done.result === "stopped"
          ? { kind: "stopped", ended: done.ended }
          : done.result === "count_changed"
            ? { kind: "count_changed", now: done.now }
            : done.result === "still_running"
              ? { kind: "still_running", left: done.left }
              : { kind: "failed" };
    } catch {
      note = { kind: "failed" };
    }
    this.#publish({ busy: false, note, named: note.kind === "count_changed" ? note.now : null });
    await this.load();
  }
}

/** Browser previews and the specs: a helper that lives in local storage, answering as the shell does, and recording
 *  each press, so a spec sees the card, the count it names and what the press did without a real helper. */
const MOCK_KEY = "manut.mock.helper";

/** What the stand-in's helper runs by its own list (`running`), which is what a press is compared with, as the shell compares with
 *  the helper's list and not with the number the card shows; without one, the shown number. */
function mockRunning(shown: number): number {
  try {
    const raw = JSON.parse(localStorage.getItem(MOCK_KEY) ?? "null") as { running?: unknown } | null;
    return typeof raw?.running === "number" && Number.isInteger(raw.running) && raw.running >= 0 ? raw.running : shown;
  } catch {
    return shown;
  }
}

/** The stand-in's helper: what a browser preview and the specs see, read the same way by the machine section's stand-in. */
export function mockStatus(): HelperStatus {
  try {
    const raw = localStorage.getItem(MOCK_KEY);
    return raw ? cleanHelper(JSON.parse(raw)) : HELPER_OFF;
  } catch {
    return HELPER_OFF;
  }
}

function shell(): HelperShell {
  if (inTauri()) {
    const invoke = async <T>(cmd: string, args?: Record<string, unknown>) => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args);
    return { read: () => invoke("daemon_status"), stop: (named) => invoke("daemon_stop", { count: named }) };
  }
  return {
    read: async () => mockStatus(),
    async stop(named) {
      const mock = window as unknown as { __manutHelperCalls?: number[] };
      (mock.__manutHelperCalls ??= []).push(named);
      const status = mockStatus();
      if (!status.enabled || status.state !== "running") return { result: "no_helper" };
      const running = mockRunning(status.sessions);
      if (running !== named) return { result: "count_changed", now: running };
      try {
        localStorage.setItem(MOCK_KEY, JSON.stringify({ ...status, state: "not_running", health: "unknown", sessions: 0, running: 0 }));
      } catch {
        /* the stand-in keeps nothing */
      }
      return { result: "stopped", ended: running };
    },
  };
}

let store: HelperStore | undefined;
let enabled: Promise<boolean> | undefined;
/** For tests: the next reader starts from nothing, as a fresh page does. */
export function resetHelper(): void {
  store = undefined;
  enabled = undefined;
}
export const helperStore = (): HelperStore => (store ??= new HelperStore(shell()));

/** Whether the saved switch is on, read once for the life of the page (a change of it takes effect at the next terminal
 *  start in any case). A page that cannot ask reads as off. */
export const helperEnabled = (): Promise<boolean> => (enabled ??= shell().read().then((s) => cleanHelper(s).enabled, () => false));

export function useHelper(): HelperSnapshot {
  const s = helperStore();
  return useSyncExternalStore(s.subscribe, s.snapshot, s.snapshot);
}

/** Whether a degraded helper keeps terminals: the one case that asks the person anything. A helper that holds none is
 *  replaced at the next terminal start, with nothing to end and so nothing to ask. */
export const degradedWithSessions = (s: HelperStatus): boolean => s.enabled && s.health === "degraded" && s.sessions > 0;
