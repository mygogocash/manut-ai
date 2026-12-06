import { invoke } from "@tauri-apps/api/core";
import { hearHint } from "./hearHints";
import { listenQuietly } from "./quietListen";

// The menu's request for this window (item 163l, src-tauri windows/focus.rs). Close Window (⌘W) is chosen in the menu bar, which is the
// shell's. The shell reads which window has the keyboard, keeps one request for exactly that window and sends that window alone a hint
// that it has one. The hint says nothing: an event does not say who emitted it, so any page can emit one. What a page does is ask the
// shell for its own request, which the shell answers for the webview the call came from and hands over once. A page that was only
// emitted at, or hears a repeat of a hint whose request was already taken, asks and is told there is none, and does nothing.
//
// Both windows read their request here, so this module imports nothing of the app: a second window's module graph is pinned to a
// handful (windows/secondary.test.ts), and this is one of them. The second window hears the hint on a channel (hearHints.ts, item 266); main hears it
// through `quietListen.ts`.

/** The event the shell sends the window that has a request. Its name is the one Close Window has always sent. */
export const MENU_HINT = "menu-close";

/** What the menu may ask of a window. A closed list, as the shell's is. */
export type MenuRequest = "close";

export interface MenuSource {
  /** Hears the hint that the menu has a request for this window. Returns how to stop hearing. */
  listen(wake: () => void): Promise<() => void>;
  /** This window's own request, once: null when none waits, when it was taken already or when it is too old to act on. Never throws,
   *  since a page that could not ask has no request. */
  take(): Promise<MenuRequest | null>;
}

export const shellMenu: MenuSource = {
  // the second window hears it on the channel it gives the shell, main as the event (hearHints.ts)
  listen: async (wake) => (await hearHint("menu", wake)) ?? listenQuietly(MENU_HINT, wake),
  take: async () => {
    try {
      // anything but the one word the shell sends is no request, whatever answered
      return (await invoke<unknown>("windows_menu_take")) === "close" ? "close" : null;
    } catch {
      return null;
    }
  },
};
