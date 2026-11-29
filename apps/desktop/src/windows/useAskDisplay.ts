import { useSyncExternalStore } from "react";
import { askDisplay, askDisplayVersion, onAskDisplay, type Display } from "./askDisplay";

/** Where the live buttons of chat `chat`'s asks are, redrawn when that lane's asks move to another window or come back. */
export function useAskDisplay(chat: string): Display {
  return useSyncExternalStore(onAskDisplay, () => askDisplay(chat), () => "main");
}

/** Redraws a page that lists the asks of every lane (Home) when any lane's asks move or come back. */
export function useAskDisplays(): number {
  return useSyncExternalStore(onAskDisplay, askDisplayVersion, () => 0);
}
