import { useEffect, useRef } from "react";

/// Staff sessions end after 30 minutes without use (the design's "Session timed out"). The API's own admin gate has no session
/// to end (it is Cloudflare Access and a bearer key), so this ends the one thing the console holds, the operator key kept for
/// this tab, and that is what makes the page ask for it again.
export const IDLE_MS = 30 * 60 * 1000;

/// What counts as using the console. Only a person does any of these: the console's own reads on a timer never do, so a page
/// left open on a desk still ends.
const ACTIVITY = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/// Calls `onTimeout` once, after `ms` with none of the activity above, while `active` is true. The time is compared with the
/// clock rather than counted by one long timer: a tab asleep in the background, or a laptop with its lid shut, may run a timer
/// late or not at all, so the time is checked again the moment the page is seen again.
export function useIdleTimeout(active: boolean, onTimeout: () => void, ms: number = IDLE_MS): void {
  const timeout = useRef(onTimeout);
  timeout.current = onTimeout;

  useEffect(() => {
    if (!active) return;
    let lastUsed = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;

    const check = () => {
      if (done) return;
      const idle = Date.now() - lastUsed;
      if (idle >= ms) {
        done = true;
        timeout.current();
        return;
      }
      timer = setTimeout(check, ms - idle);
    };
    const used = () => {
      // A person's input after the deadline must not give the session another 30 minutes. A browser may serve input before a
      // timer that has been due for a while, so the clock is asked first, and the time of use is recorded only if the
      // session is still alive.
      if (Date.now() - lastUsed >= ms) {
        check();
        return;
      }
      lastUsed = Date.now();
    };
    const seen = () => {
      if (document.visibilityState === "hidden") return;
      clearTimeout(timer);
      check();
    };

    timer = setTimeout(check, ms);
    for (const name of ACTIVITY) window.addEventListener(name, used, { capture: true, passive: true });
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", seen);
    return () => {
      done = true;
      clearTimeout(timer);
      for (const name of ACTIVITY) window.removeEventListener(name, used, { capture: true });
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("focus", seen);
    };
  }, [active, ms]);
}
