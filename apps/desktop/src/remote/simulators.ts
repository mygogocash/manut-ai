// This Mac's phone simulators for a paired device with Work (item 110, docs/phone-simulators.md): `sim_list` and
// `sim_power`, served by serve.ts. Since item 206i the desktop app answers both in the shell (src-tauri/src/remote_sim_acts.rs)
// and a phone's request never reaches the page, so this serves the web build's preview and tests that hand in no shell;
// the server still offers both in its `requests` while it has simulators, which is what tells the phone to show them. A
// simulator's screen is not here: it is one of 108g's views (`view_open` with
// `simulator`), served by views.ts through the simulator view host (viewsShell.ts) in the web build's preview and tests,
// and by the shell in the desktop app since item 206j (src-tauri/src/remote_sim_acts/views.rs).
//
// A device may list the simulators, start one and shut one down. Erasing stays on the Mac (`sim_erase` is in
// levels.ts's `STAYS_ON_MACHINE`): it takes away a simulator's apps and their data, which the person at the phone cannot
// see. Only fixed words leave: the shell's refusals are its own fixed words, and anything else is `not_taken`.
import type { SimAction, SimListing } from "@manut/machine-client";
import { refusal, simulatorShell, type SimulatorShell } from "../simulators/shell";

export const SIM_REQUESTS = ["sim_list", "sim_power"] as const;

export interface MachineSimulators {
  list(): Promise<SimListing>;
  /** Starts or shuts down one simulator; null once done, else why not. `may` is asked before acting and after. */
  power(id: string, action: SimAction, may: () => string | null): Promise<string | null>;
}

/** The words of the shell a device may hear; any other is `not_taken`, so nothing of a tool's own output can cross. */
const WORDS = new Set(["unknown_device", "not_off", "not_on", "not_started", "not_stopped", "busy"]);

export function machineSimulators(shell: SimulatorShell | null = simulatorShell()): MachineSimulators | undefined {
  if (!shell) return undefined;
  return {
    list: () => shell.list(),
    power: async (id, action, may) => {
      const before = may();
      if (before) return before;
      try {
        await (action === "boot" ? shell.start(id) : shell.stop(id));
      } catch (error) {
        const word = refusal(error);
        return WORDS.has(word) ? word : "not_taken";
      }
      // Asked again once it is done: a level narrowed meanwhile is said (and renews nothing), though what was done stands.
      return may();
    },
  };
}
