import { useEffect, useState } from "react";

/** How long "Connecting…" may last before the page says it cannot reach the app's service (item 307). */
export const STUCK_MS = 8000;

/** True once `active` has held for `ms` without a break. Going inactive resets it, so a reconnect that works never shows the
 *  banner and one that drops again waits its full time once more. */
export function useStuck(active: boolean, ms = STUCK_MS): boolean {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!active) {
      setStuck(false);
      return;
    }
    const id = setTimeout(() => setStuck(true), ms);
    return () => clearTimeout(id);
  }, [active, ms]);
  return stuck;
}
