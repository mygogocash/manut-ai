import { Channel, invoke } from "@tauri-apps/api/core";

// How the second window hears the shell's hints (item 266). It used to listen for two app events, `windows-changed` and `menu-close`, which
// needed a grant to listen in its capability, and Tauri lets a listener hear an event whoever aimed it. Now the page makes one channel and
// gives it to the shell (`windows_hear`, which only the registered second window may call), and the shell writes the two words a hint
// is down it: "changed" (the other window has something to read) and "menu" (a menu request waits). A channel is the page's own, so
// nothing but the shell writes to it, and the window's capability grants nothing of the event module (src-tauri/capabilities/secondary.json).
//
// Main's page is refused the command (it is not the second window) and gets `null` here, so it goes on hearing the events as it always did
// through `quietListen.ts`. A hint carries no data and no authority; a lost one costs only the time to the page's next timed read.

type Hint = "changed" | "menu";

const wanted: Record<Hint, Set<() => void>> = { changed: new Set(), menu: new Set() };
let given: Promise<boolean> | null = null;

/** Makes the channel and gives it to the shell, once for the page's life. False when the shell refused it, which is main's answer. */
function give(): Promise<boolean> {
  given ??= (async () => {
    const channel = new Channel<string>();
    channel.onmessage = (word) => {
      // anything but the two words is no hint, whatever came down the channel
      if (word === "changed" || word === "menu") for (const wake of [...wanted[word]]) wake();
    };
    try {
      await invoke("windows_hear", { onHint: channel });
      return true;
    } catch {
      return false;
    }
  })();
  return given;
}

/** Calls `wake` for each hint of `kind` the shell sends this window. Returns how to stop, or null when the shell gave no channel (this is
 *  not the second window), so the caller hears the event instead. */
export async function hearHint(kind: Hint, wake: () => void): Promise<(() => void) | null> {
  // registered before the channel is awaited, so a hint the shell writes while `windows_hear` is still answering is not dropped
  wanted[kind].add(wake);
  if (!(await give())) {
    wanted[kind].delete(wake);
    return null;
  }
  return () => void wanted[kind].delete(wake);
}
