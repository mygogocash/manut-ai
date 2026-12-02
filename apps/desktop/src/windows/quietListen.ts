import { listen } from "@tauri-apps/api/event";

// The one place a window of the app hears an event of the shell, so that the second window's capability needs `listen` and nothing more (item
// 163p, the lead's review of 163o). Tauri's own way to stop listening is a command, `unlisten`, and the shell removes the id from every window's
// listeners, with the ids from one app-wide counter: a script bug in the second window could remove main's listeners with it. So that window
// is not granted it (src-tauri/capabilities/secondary.json), and Tauri removes the listeners of a window that is closed itself. What the page
// does when it is done with a listener is call the function it was given, which for the second window is refused: the handler on the page is
// dropped first (the JavaScript half of the call), and the refusal is a promise that rejects, which no caller reads. It is ignored here.
// Main has the grant, so the same call works there as it always did.

/** Hears event `name`, calling `wake` with nothing of the event's own (an event does not say who sent it, so a page reads its state from the
 *  shell and takes the event only as a hint). Resolves to how to stop hearing, which never throws and leaves no rejection behind. */
export async function listenQuietly(name: string, wake: () => void): Promise<() => void> {
  const off = await listen(name, () => wake());
  return () => {
    try {
      // Tauri's function is typed to return nothing and returns a promise: a refusal is that promise rejecting
      void Promise.resolve(off()).catch(() => undefined);
    } catch {
      /* nothing is left to undo: a closed window's listeners are dropped by Tauri */
    }
  };
}
