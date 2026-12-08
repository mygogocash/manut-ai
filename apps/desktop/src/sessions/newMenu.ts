// Open the SESSIONS + menu from elsewhere (⌘⇧N, the first-run card's "New session"). The menu's header registers here.
// Also: the shells this computer offers for a Shell row (the + menu's Shell ▸ list, Settings › Terminal), asked once.
import { useEffect, useState, useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import type { AskPick } from "../jobs/ask";
import type { LaneSource } from "../code/laneBranch";
import { getShellHost, type ShellInfo } from "../terminal/host";

/** How the menu opens when something other than the + button asks for it. `chat` puts the focus on the first Chat with Kit
 *  row, and `folder` makes the folder chip start on that folder (the Lanes band's New lane: a lane of this project). */
export interface NewMenuStart {
  source?: LaneSource;
  chat?: boolean;
  folder?: string;
  /** The side-by-side view's Ask them again (item 102b): the menu opens on Ask several agents' panel with these rows. Nothing is sent. */
  again?: AskPick[];
}

const openers = new Set<(start?: NewMenuStart) => void>();
/** A press made while no + menu was on screen. The menu lives on the Code page, so a button elsewhere opens that page
 *  first, and the header that mounts with it opens its menu at once. */
let pending: { start?: NewMenuStart } | null = null;
/** Told when a press starts or stops waiting for a header. The Code page's Developer view draws the header only on its Terminals tab
 *  (item 351), so a press on its Lanes tab's New lane waits, and the page turns to that tab for the header to open the menu. */
const waiting = changes();
/** Whether a press waits for a + menu's header to mount. */
export const newMenuWaiting = (): boolean => pending !== null;
/** `newMenuWaiting()` for a component, drawn again when it changes. */
export const useNewMenuWaiting = (): boolean => useSyncExternalStore(waiting.subscribe, newMenuWaiting, newMenuWaiting);
const closed = changes();
/** A + menu closed, by any of its ways (a row picked, Escape, a press outside): the Code page goes back to the tab it turned from. */
export const noteNewMenuClosed = (): void => closed.emit();
export const onNewMenuClosed = (f: () => void): (() => void) => closed.subscribe(f);
/** Tests: hear each change of `newMenuWaiting()`. */
export const onNewMenuWaiting = (f: () => void): (() => void) => waiting.subscribe(f);

let shellsAsked: Promise<ShellInfo[]> | null = null;
/** The shells a Shell row may run here (the shell's `shells_available`, default first); [] when it cannot say. */
function loadShells(): Promise<ShellInfo[]> {
  return (shellsAsked ??= getShellHost()
    .shells()
    .then((l) => (Array.isArray(l) ? l : []))
    .catch(() => {
      shellsAsked = null;
      return [];
    }));
}

/** `loadShells()` for a component: null until it answers. */
export function useShells(): ShellInfo[] | null {
  const [list, setList] = useState<ShellInfo[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadShells().then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, []);
  return list;
}

export function onOpenNewSessionMenu(f: (start?: NewMenuStart) => void): () => void {
  openers.add(f);
  if (pending) {
    const { start } = pending;
    pending = null;
    waiting.emit();
    f(start);
  }
  return () => {
    openers.delete(f);
  };
}

export function openNewSessionMenu(start?: NewMenuStart): void {
  if (!openers.size) {
    pending = { start };
    waiting.emit();
    return;
  }
  for (const f of [...openers]) f(start);
}
