import { useSyncExternalStore } from "react";
import { askDisplay, askDisplayVersion, onAskDisplay, type Display } from "./askDisplay";

// This app is drawn in the browser only, so the server snapshot is the client's: a page drawn to a string in a test shows the display
// that is held when it is drawn.

/** Where the live buttons of chat `chat`'s asks are, redrawn when that lane's asks move to another window or come back. */
export function useAskDisplay(chat: string): Display {
  const now = () => askDisplay(chat);
  return useSyncExternalStore(onAskDisplay, now, now);
}

/** Redraws a page that lists the asks of every lane (Home) when any lane's asks move or come back. */
export function useAskDisplays(): number {
  return useSyncExternalStore(onAskDisplay, askDisplayVersion, askDisplayVersion);
}
