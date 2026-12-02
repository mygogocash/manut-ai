// Whether a person can open a lane or a terminal in its own window (item 163n, docs/second-window.md). The second window is built and
// tested (items 163a to 163n), but the checks only a person can make on a Mac (docs/second-window-checks.md) have not been run, so the
// switch is off by default, and while it is off nothing a person sees changes: no menu entry, no button, no palette row and no key opens
// the window, and the key's row is not listed. The owner turns it on, on this computer, in Settings › Under the hood › Developer, once
// the checks are done. It is kept on this computer only (`manut.secondWindow`), as the keys are, and read again whenever it changes.
//
// A leaf, as askDisplay.ts and displayState.ts are: the menus, the palette, the keys and Settings read it, and none of them may pull the
// window machinery in with it.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";

export const SECOND_WINDOW_KEY = "manut.secondWindow";
/** The one value that turns it on. Anything else kept under the key, or nothing, or storage that cannot be read, is off. */
const ON = "on";

const listeners = changes();
let cached: boolean | null = null;

/** Whether the person can open a lane or a terminal in its own window on this computer. Off unless the owner turned it on. */
export function secondWindowOn(): boolean {
  if (cached !== null) return cached;
  try {
    cached = typeof localStorage !== "undefined" && localStorage.getItem(SECOND_WINDOW_KEY) === ON;
  } catch {
    cached = false;
  }
  return cached;
}

/** Turns it on or off on this computer. Off removes the key, so this computer is as it was before the switch existed. */
export function setSecondWindowOn(on: boolean): void {
  cached = on;
  try {
    if (on) localStorage.setItem(SECOND_WINDOW_KEY, ON);
    else localStorage.removeItem(SECOND_WINDOW_KEY);
  } catch {
    /* no storage: the choice holds until the app closes */
  }
  listeners.emitSnapshot();
}

export const onSecondWindowChange = (fn: () => void) => listeners.subscribe(fn);

/** The switch, for a view: drawn again when it changes. A page drawn on a server (a test's `renderToString`) reads it as it is. */
export function useSecondWindowOn(): boolean {
  return useSyncExternalStore(onSecondWindowChange, secondWindowOn, secondWindowOn);
}

/** For tests: forget what was read, so the next read is from storage. */
export function forgetSecondWindowSetting(): void {
  cached = null;
  listeners.emitSnapshot();
}
