// Whether this window has a connection, as the browser says (`navigator.onLine`, and its `online` and `offline` events), for a screen
// that says so while it lasts (the Code room's offline line, item 328). It only reads: nothing waits on it or is held back by it, and a
// window with no navigator (a test in node) counts as online, since nothing there says otherwise. machines/client.ts reads the same two
// events for the paired machines' own connections.
import { useSyncExternalStore } from "react";

/** Whether the browser says this window is online now. */
export const isOnline = (): boolean => typeof navigator === "undefined" || navigator.onLine !== false;

/** Calls `changed` on each of the browser's two events until the function it returns is called. */
export function subscribeOnline(changed: () => void): () => void {
  if (typeof window === "undefined" || !window.addEventListener) return () => {};
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}

/** The same, followed while the caller is drawn. A page drawn to a string (a test) reads the same navigator, and where there is none it
 *  counts as online, as `isOnline` says. */
export const useOnline = (): boolean => useSyncExternalStore(subscribeOnline, isOnline, isOnline);
