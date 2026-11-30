// Where a byte that came out of a terminal's `onData` came from: the person (a key, a paste, a committed IME text) or the
// terminal itself (its replies to a program's queries: a cursor report, a device attribute answer). `onData` alone cannot say,
// and only the person's bytes may be refused when another display holds the keys, while the replies must always reach the
// program. Item 163a proved this on the installed xterm; the owner of a session terminal (sessions/termOwner.ts) uses it.
import type { IDisposable, Terminal } from "@xterm/xterm";

/** onData alone has no provenance. xterm fires onUserInput synchronously before the matching onData.
 * Unlike a recent DOM-event flag, this cannot be left armed by a shortcut that produces no data.
 * Throws when this xterm does not have the hook, so a caller never takes a guess for an answer. */
export function terminalInput(term: Terminal, send: (data: string, origin: "user" | "reply") => void): IDisposable {
  type InputCore = { coreService?: { onUserInput?: (fn: () => void) => IDisposable } };
  const core = (term as unknown as { _core?: InputCore })._core?.coreService;
  if (typeof core?.onUserInput !== "function") throw new Error("Unsupported xterm input provenance");
  let user = false;
  const mark = core.onUserInput(() => { user = true; });
  const data = term.onData((text) => {
    const origin = user ? "user" : "reply";
    user = false;
    send(text, origin);
  });
  return { dispose: () => { mark.dispose(); data.dispose(); } };
}
