// The one list of the person's Macs that a screen draws from. Item 335b moved it here from apps/web/src/app/mac/MacTab.tsx,
// which imports it back, so the web's Your Mac tab and the phone's frame make it the same way.
import { useEffect, useState } from "react";
import { Machines, type MacBackend } from "@manut/machine-client";

/// One `MacRemote` for as long as the tab is shown: made and started when it mounts, and its session closed and what
/// it showed forgotten when the person leaves the tab. The iPhone app's chat (item 330) makes its own with this and hands it
/// to the tab too, so both screens read one session to each Mac; with no backend it makes nothing.
export function useMachines(backend: MacBackend | null): Machines | null {
  const [machines, setMachines] = useState<Machines | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!backend) {
      setMachines(null);
      return;
    }
    const made = new Machines(backend);
    setMachines(made);
    const off = made.subscribe(() => redraw((n) => n + 1));
    const visible = () => made.setVisible(document.visibilityState !== "hidden");
    const online = () => made.setOnline(true), offline = () => made.setOnline(false);
    // The list starts true and true and hears only later changes, so a phone that opens in the background or offline is
    // told first, and no Mac connects as if it were in view while it waits for an event that may never come.
    visible();
    made.setOnline(navigator.onLine);
    void made.start();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", online); window.addEventListener("offline", offline);
    return () => { off(); made.dispose(); document.removeEventListener("visibilitychange", visible); window.removeEventListener("online", online); window.removeEventListener("offline", offline); };
  }, [backend]);
  return machines;
}
