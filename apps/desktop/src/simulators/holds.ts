// Which simulators a paired phone holds Take control of now (item 110, docs/phone-simulators.md). The phone's view host
// (remote/viewsShell.ts) sets a hold when the machine arms one and lets go when the phone does or the view ends; the band
// (SimulatorsBand.tsx) reads it, so the person at the Mac sees that their simulator is being driven from elsewhere, as
// 108g's preview window says so in its own title. It keeps view names in memory and nothing else.

/** A view's name is `<device id>#<n>` (one a view, so two phones watching one simulator stay apart). */
const deviceOf = (view: string): string => view.slice(0, Math.max(0, view.lastIndexOf("#")));

export class SimulatorHolds {
  readonly #held = new Set<string>();
  readonly #listeners = new Set<() => void>();
  #version = 0;
  /** Counts the changes, so a screen that subscribes draws again when a phone takes or lets go of control. */
  get version(): number { return this.#version; }
  set(view: string, held: boolean): void {
    const had = this.#held.has(view);
    if (held) this.#held.add(view); else this.#held.delete(view);
    if (had === held) return;
    this.#version++;
    for (const run of this.#listeners) run();
  }
  /** Whether any phone holds control of this device now. */
  has(device: string): boolean {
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
