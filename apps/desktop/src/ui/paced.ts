// A live region that is told at most every few seconds (the flow's "The working line is an aria-live polite region updated at most every
// 5s"). A turn changes its step many times a second at the busiest: a screen reader that spoke each word would never stop, and the
// person who listens wants where the work is now, not where it was. The picture changes at once; only what is read out waits.
import { useEffect, useRef, useState } from "react";

/** The least time between two things a working line says, in milliseconds. */
export const PACE_MS = 5000;

/** How long until a new word may be said, when the last one was said at `lastAt`: nothing once the time has passed (it is said at
 *  once), never negative. */
export function paceWait(lastAt: number, now: number, every: number = PACE_MS): number {
  return Math.max(0, lastAt + every - now);
}

/** `value` as a region should read it: the first word at once, then each change after at least `every`, and only the latest of
 *  several that came in between (the ones before it were already out of date). The same string comes back while nothing is due. */
export function usePaced(value: string, every: number = PACE_MS): string {
  const [said, setSaid] = useState(value);
  const at = useRef(Date.now());
  useEffect(() => {
    if (value === said) return;
    const id = setTimeout(() => {
      at.current = Date.now();
      setSaid(value);
    }, paceWait(at.current, Date.now(), every));
    return () => clearTimeout(id);
  }, [value, said, every]);
  return said;
}
