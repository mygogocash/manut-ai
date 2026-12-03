// Whether Settings › MCP and Skills shows "Manut AI's servers" (docs/mcp-servers.md, slice a). The list and its page are built and tested, but
// nothing hands a server to an agent until slice b, so the section is off by default: a person on a build made before slice b must not be
// offered a list that nothing uses. The owner turns it on, on this computer, in Settings › Under the hood › Developer, to try the list, and
// slice b takes the switch away. While it is off the page asks the shell nothing about the list, and nothing else in the app changes.
//
// The same kind of switch as the second window's (`windows/secondWindowSetting.ts`, item 163n), whose shape this follows: kept on this
// computer only (`manut.appServers`), read again whenever it changes, and a leaf, so the page and the Developer row may both read it without
// pulling the rest of Settings in with it.
import { useSyncExternalStore } from "react";
import { changes } from "../../lib/changes";

export const APP_SERVERS_KEY = "manut.appServers";
/** The one value that turns it on. Anything else kept under the key, or nothing, or storage that cannot be read, is off. */
const ON = "on";

const listeners = changes();
let cached: boolean | null = null;

/** Whether the section is shown on this computer. Off unless the owner turned it on. */
export function appServersOn(): boolean {
  if (cached !== null) return cached;
  try {
    cached = typeof localStorage !== "undefined" && localStorage.getItem(APP_SERVERS_KEY) === ON;
  } catch {
    cached = false;
  }
  return cached;
}

/** Turns it on or off on this computer. Off removes the key, so this computer is as it was before the switch existed. */
export function setAppServersOn(on: boolean): void {
  cached = on;
  try {
    if (on) localStorage.setItem(APP_SERVERS_KEY, ON);
    else localStorage.removeItem(APP_SERVERS_KEY);
  } catch {
    /* no storage: the choice holds until the app closes */
  }
  listeners.emitSnapshot();
}

export const onAppServersChange = (fn: () => void) => listeners.subscribe(fn);

/** The switch, for a view: drawn again when it changes. A page drawn on a server (a test's `renderToString`) reads it as it is. */
export function useAppServersOn(): boolean {
  return useSyncExternalStore(onAppServersChange, appServersOn, appServersOn);
}

/** For tests: forget what was read, so the next read is from storage. */
export function forgetAppServersSetting(): void {
  cached = null;
  listeners.emitSnapshot();
}
