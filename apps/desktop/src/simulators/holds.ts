// Which simulators a paired phone holds Take control of now (item 110, docs/phone-simulators.md), so the band
// (SimulatorsBand.tsx) shows the person at the Mac that their simulator is being driven from elsewhere, as 108g's preview
// window says so in its own title. It keeps names in memory and nothing else.
//
// Two sources: a view host on this page sets a hold by its view's name (the web build's page-session path and the tests,
// remote/viewsShell.ts), and since item 206j the shell, which answers a phone's view of a simulator itself, says which
// simulators a phone holds (`remote_sim_holds`, read again whenever the shell's `remote-sim-holds` wakes the page). The
// shell tells only that: never a frame, a phone or a tap.
import { SIM_ID } from "@manut/machine-client";

/** A view's name is `<device id>#<n>` (one a view, so two phones watching one simulator stay apart). */
const deviceOf = (view: string): string => view.slice(0, Math.max(0, view.lastIndexOf("#")));

/** The most simulators one reading of the shell's holds may name: the shell holds at most 16 views. A reading past it is
 *  not taken, and the holds shown stay as they were. */
export const SHELL_HOLDS_MAX = 64;

export class SimulatorHolds {
  readonly #held = new Set<string>();
  /** What the shell said last, and the count of changes it said it at. */
  #shell: ReadonlySet<string> = new Set();
  #shellVersion = -1;
  readonly #listeners = new Set<() => void>();
  #version = 0;
  /** Counts the changes, so a screen that subscribes draws again when a phone takes or lets go of control. */
  get version(): number { return this.#version; }
  #changed(): void {
    this.#version++;
    for (const run of this.#listeners) run();
  }
  set(view: string, held: boolean): void {
    const had = this.#held.has(view);
    if (held) this.#held.add(view); else this.#held.delete(view);
    if (had !== held) this.#changed();
  }
  /** The shell's reading, taken only when it is newer than the last one taken: two reads that cross keep the later. */
  fromShell(version: number, simulators: readonly string[]): boolean {
    if (version <= this.#shellVersion) return false;
    this.#shellVersion = version;
    const next = new Set(simulators);
    const same = next.size === this.#shell.size && [...next].every((s) => this.#shell.has(s));
    this.#shell = next;
    if (!same) this.#changed();
    return true;
  }
  /** Whether any phone holds control of this device now. */
  has(device: string): boolean {
    if (this.#shell.has(device)) return true;
    for (const view of this.#held) if (deviceOf(view) === device) return true;
    return false;
  }
  /** Whether a view other than `view` holds control of the device `view` shows: one phone in control of a device at a time
   *  (item 110a), so the view host refuses another Take control of it as busy. */
  heldElsewhere(view: string): boolean {
    const device = deviceOf(view);
    for (const other of this.#held) if (other !== view && deviceOf(other) === device) return true;
    return false;
  }
  subscribe(run: () => void): () => void {
    this.#listeners.add(run);
    return () => { this.#listeners.delete(run); };
  }
}

export const simulatorHolds = new SimulatorHolds();

/** The shell's answer to `remote_sim_holds`, read whole: a count and at most `SHELL_HOLDS_MAX` simulator ids, or null. */
export function readShellHolds(raw: unknown): { version: number; simulators: string[] } | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { version, simulators } = raw as Record<string, unknown>;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) return null;
  if (!Array.isArray(simulators) || simulators.length > SHELL_HOLDS_MAX) return null;
  if (!simulators.every((s) => typeof s === "string" && SIM_ID.test(s))) return null;
  return { version, simulators: simulators as string[] };
}

export interface ShellHoldsDeps {
  read: () => Promise<unknown>;
  listen: (wake: () => void) => Promise<unknown>;
}

/** Follows the shell's holds into `holds`: listens for the shell's wake, then reads once, so a change between the two is not
 *  missed. A read that fails, or that does not read whole, changes nothing shown; the next wake reads again. */
export async function followShellHolds(deps: ShellHoldsDeps, holds: SimulatorHolds = simulatorHolds): Promise<void> {
  const read = async () => {
    try {
      const got = readShellHolds(await deps.read());
      if (got) holds.fromShell(got.version, got.simulators);
    } catch { /* kept as it was: the shell said nothing this time */ }
  };
  await deps.listen(() => void read());
  await read();
}

let following = false;

/** Starts following the shell's holds once for the page's life, in the app's main window only. */
export function followAppShellHolds(): void {
  if (following || typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  following = true;
  void Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")])
    .then(([{ listen }, { invoke }]) => followShellHolds({
      read: () => invoke<unknown>("remote_sim_holds"),
      listen: (wake) => listen<unknown>("remote-sim-holds", wake),
    }))
    .catch(() => { following = false; });
}
