// Shared timer hook for approval actions that take longer than expected (item 363; flows/approvals.md):
// after STILL_SENDING_MS the card tells the person it is safe to leave the page while the request finishes.
import { useEffect, useState } from "react";

/** Milliseconds before an in-flight approval answer adds "Still sending. You can leave this page." */
export const STILL_SENDING_MS = 10_000;

/** Returns true once `active` has remained true for STILL_SENDING_MS, resetting and clearing its timer on settle or unmount. */
export function useStillSending(active: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), STILL_SENDING_MS);
    return () => clearTimeout(timer);
  }, [active]);
  return slow;
}
