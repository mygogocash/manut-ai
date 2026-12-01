import { invoke } from "@tauri-apps/api/core";
import { shellMenu, type MenuSource } from "./menuRequest";

// Close Window (⌘W) in the second window (item 163l, docs/second-window.md "Focus, keys, menus and closing"). The window holds one lane or
// one terminal, so there is no pane to close before it: what Close means here is what Return means, the target goes back to main and the
// window closes after it, and nothing is ended. The agent, the terminal, the preview and the lane stay as they were.
//
// The page says how its target goes back (`onCloseRequest`); a window that has nothing to give back yet (its first view has not come, or
// main stopped answering before it did) closes itself, as its red button would. A window that has a lane in it never closes itself
// instead of returning it: a return that could not pass on the words in the box leaves them there and says so, and closing would lose them.
//
// The request is the shell's (menuRequest.ts), taken once. This page holds no copy of the keyboard, calls nothing for a hint it has no
// request for, and has no same-press guard of its own: a return is one return however often it is asked (laneActions.ts, terminalDisplay.ts),
// so a held ⌘W returns the target once.

type GiveBack = () => unknown;
let giveBack: GiveBack | null = null;

/** The window's page says how its target goes back to main. The newest registration is the one used, and what this returns takes it
 *  back, so a page that is replaced by another does not leave its handler behind. */
export function onCloseRequest(fn: GiveBack): () => void {
  giveBack = fn;
  return () => {
    if (giveBack === fn) giveBack = null;
  };
}

/** The shell closes the caller's own window (windows_close_self), which only a registered secondary may ask: for a window with nothing
 *  to give back, as a terminal's whose display has ended is. It is what the red button does, and the shell sees the window go. */
export const closeOwnWindow = async (): Promise<unknown> => invoke("windows_close_self");

/** Listens for the menu's hint and, for each request the shell hands over, gives the target back or closes the window. Returns how to
 *  stop. A listener that could not be installed costs the menu's Close Window in this window and nothing else: the red button works. */
export async function watchMenu(source: MenuSource = shellMenu, close: () => Promise<unknown> = closeOwnWindow): Promise<() => void> {
  const wake = async () => {
    if ((await source.take()) !== "close") return;
    try {
      const handler = giveBack;
      if (handler) await handler();
      else await close();
    } catch {
      // the page's own note says a return did not go; a close the shell refused leaves the window as it was
    }
  };
  return source.listen(() => void wake()).catch(() => () => {});
}
