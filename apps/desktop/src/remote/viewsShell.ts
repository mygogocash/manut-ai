import { inTauri } from "../lib/tauri";
import { t } from "../i18n";
import { toBase64Url } from "@manut/remote-channel";
import { SIM_ID, simTakesInput } from "@manut/machine-client";
import type { ViewHost } from "./views";
import { simulatorShell, type SimulatorShell } from "../simulators/shell";
import { simulatorHolds, type SimulatorHolds } from "../simulators/holds";

/** Only the machine's trusted main page calls these commands. A remote client cannot choose a window or an address. */
export function previewViewHost(): ViewHost {
  const invoke = async <T>(command: string, args: Record<string, unknown>): Promise<T> => {
    if (!inTauri()) throw new Error("unavailable");
    return (await import("@tauri-apps/api/core")).invoke<T>(command, args);
  };
  return {
    open: async (target) => {
      if (!("port" in target)) throw new Error("unavailable");
      return invoke("preview_view_open", { port: target.port, title: t("machines.preview.title"), controlTitle: t("machines.preview.controlTitle") });
    },
    picture: (view) => invoke("preview_view_picture", { view }),
    control: (view, held) => invoke("preview_view_control", { view, held }),
    input: (view, input) => invoke("preview_view_input", { view, input }),
    close: (view) => invoke("preview_view_close", { view }),
  };
}

/** A phone simulator as a view (item 110, docs/phone-simulators.md), for the web build's preview and the tests: since item
 *  206j the desktop app answers a phone's view of a simulator in the shell (remote_sim_acts/views.rs), with these same rules,
 *  and hands the page no simulator view host (state.ts). It opens only on a device the shell lists as on, and
 *  its pictures are the shell's (`simulators_picture`). Control and input are an Android device's alone: an iPhone
 *  simulator refuses control as `unsupported` (`simctl` has no tap or key), which ends that view. One view holds a device's
 *  control at a time (item 110a): another view's Take control of it is refused as busy, which arms nothing and leaves that
 *  view watching, since two phones tapping and typing into one device would interleave and the band could not say whose
 *  they are. Closing stops only the pictures, since the simulator is the person's and keeps running. While a phone holds
 *  control the band says so. */
export function simulatorViewHost(shell: SimulatorShell | null = simulatorShell(), holds: SimulatorHolds = simulatorHolds): ViewHost {
  let opened = 0;
  const device = (view: string): string => {
    const id = view.slice(0, Math.max(0, view.lastIndexOf("#")));
    if (!SIM_ID.test(id)) throw new Error("no_view");
    return id;
  };
  const need = (): SimulatorShell => {
    if (!shell) throw new Error("unavailable");
    return shell;
  };
  return {
    open: async (target) => {
      if (!("simulator" in target) || !SIM_ID.test(target.simulator)) throw new Error("unavailable");
      const listing = await need().list();
      if (!listing.devices.some((d) => d.id === target.simulator && d.state === "on")) throw new Error("not_on");
      return { view: `${target.simulator}#${++opened}` };
    },
    picture: async (view) => {
      const p = await need().picture(device(view));
      return { mime: "image/png", data: toBase64Url(p.bytes), width: p.width, height: p.height };
    },
    control: async (view, held) => {
      if (held && !simTakesInput(device(view))) throw new Error("unsupported");
      // Checked and taken with nothing awaited between, so two presses can never both win.
      if (held && holds.heldElsewhere(view)) throw new Error("busy");
      holds.set(view, held);
    },
    input: async (view, input) => {
      if (!simTakesInput(device(view))) throw new Error("unsupported");
      await need().input(device(view), input);
      return true;
    },
    close: async (view) => { holds.set(view, false); },
  };
}

/** One host for both kinds of view: an opening goes to the host its target names, and every later call to the host that
 *  opened that view, so a preview's name can never reach the simulators or the other way round. */
export function viewHosts(preview: ViewHost, simulators: ViewHost): ViewHost {
  const ofSimulators = new Set<string>();
  const host = (view: string) => (ofSimulators.has(view) ? simulators : preview);
  return {
    open: async (target) => {
      if (!("simulator" in target)) return preview.open(target);
      const opened = await simulators.open(target);
      ofSimulators.add(opened.view);
      return opened;
    },
    picture: (view) => host(view).picture(view),
    control: (view, held) => host(view).control(view, held),
    input: (view, input) => host(view).input(view, input),
    close: async (view) => {
      const which = host(view);
      ofSimulators.delete(view);
      await which.close(view);
    },
  };
}
