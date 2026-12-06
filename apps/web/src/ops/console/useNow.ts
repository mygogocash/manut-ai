import { useEffect, useState } from "react";

/// The time now, in epoch milliseconds, drawn again every `everyMs` while `running`. It reads nothing from the API: a page that
/// says how long something has waited needs the clock to move, not another request. While it is not running (the browser is
/// offline) the time stands where it was, so a page that says it is frozen says what it said when it froze, and it catches up
/// when it runs again.
export function useNow(everyMs: number, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs, running]);
  return now;
}
