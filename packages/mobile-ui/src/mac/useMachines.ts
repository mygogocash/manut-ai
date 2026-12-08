// The one list of the person's Macs that a screen draws from. Item 335b moved it here from apps/web/src/app/mac/MacTab.tsx,
// which imports it back, so the web's Your Mac tab and the phone's frame make it the same way.
import { useEffect, useState } from "react";
import { Machines, type MacBackend } from "@manut/machine-client";

/// One shared list per backend, counted by the screens using it. The relay accepts one socket per paired device and closes
/// the older one with code 4409, which the client reads as "replaced" and waits a minute before it reconnects, so two lists
/// to the same Macs (the Your Mac page and the Search overlay opened over it, item 348c) would keep cutting each other's live
/// session. Every caller therefore takes the list that already exists for its backend, and the last one out closes it.
interface Shared { machines: Machines; users: number; off: () => void }
const shared = new WeakMap<MacBackend, Shared>();

function acquire(backend: MacBackend): Shared {
  const held = shared.get(backend);
  if (held) {
    held.users += 1;
    return held;
  }
  const made = new Machines(backend);
  const visible = () => made.setVisible(document.visibilityState !== "hidden");
  const online = () => made.setOnline(true), offline = () => made.setOnline(false);
  // The list starts true and true and hears only later changes, so a phone that opens in the background or offline is
  // told first, and no Mac connects as if it were in view while it waits for an event that may never come.
  visible();
  made.setOnline(navigator.onLine);
  void made.start();
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", online); window.addEventListener("offline", offline);
  const entry: Shared = {
    machines: made,
    users: 1,
    off: () => { made.dispose(); document.removeEventListener("visibilitychange", visible); window.removeEventListener("online", online); window.removeEventListener("offline", offline); },
  };
  shared.set(backend, entry);
  return entry;
}

function release(backend: MacBackend, entry: Shared): void {
  entry.users -= 1;
  if (entry.users > 0) return;
  // Only forget the entry if it is still the one in the map, so a late release can never drop a newer list.
  if (shared.get(backend) === entry) shared.delete(backend);
  entry.off();
}

/// One `MacRemote` for as long as a screen shows it: made and started when the first screen mounts, and its session closed and
/// what it showed forgotten when the last one leaves. The iPhone app's chat (item 330) makes its own with this and hands it
/// to the tab too, so both screens read one session to each Mac; with no backend it makes nothing.
export function useMachines(backend: MacBackend | null): Machines | null {
  const [machines, setMachines] = useState<Machines | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!backend) {
      setMachines(null);
      return;
    }
    const entry = acquire(backend);
    setMachines(entry.machines);
    const off = entry.machines.subscribe(() => redraw((n) => n + 1));
    return () => { off(); release(backend, entry); };
  }, [backend]);
  return machines;
}
