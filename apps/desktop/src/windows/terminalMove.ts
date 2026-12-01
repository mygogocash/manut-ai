// Moving one session terminal to the second window, and back (item 163j): the display state machine
// `main -> opening -> secondary -> returning -> main` for a terminal, in the main window.
//
// Nothing here starts, closes or signals a program. Opening asks the owner whether the screen can be copied at all (`capture`), and a
// terminal that cannot move (a picture in its scrollback, a screen mode the copy cannot reproduce) stays exactly as it was, with the
// reason in the person's words. Only then is the window made, and only then is the owner's display carried to it. Going back, for any
// reason (the person's own request, the window closed or crashed or stopped answering, the terminal removed, its state refused a
// fresh copy), is the binding's `finish`: the keys and the size go back to the main window and the program goes on as it was.
//
// No page calls this yet. The entry that asks (a row's menu, the palette) and shows `words` to the person is 163n's, with the rest of
// what enables the second window for a person.
import type { TermOwner } from "../sessions/termOwner";
import type { Registration } from "./bridge";
import type { Target } from "./protocol";
import type { BindOptions, TerminalBinding } from "./terminalBinding";
import { explainRefusal } from "./terminalWords";
import { t } from "../i18n";

export type Placement = "main" | "opening" | "secondary" | "returning";

/** What a request to show a terminal came to. A refusal carries the reason as the owner words it (for a log) and `words`, which is
 *  what the person is told, in their language: why it cannot move, and that it stays and keeps running. */
export type Shown = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly words: string };

export interface MoveDeps {
  /** The owner of session `id`'s terminal, null while it has none. */
  owner(sessionId: string): TermOwner | null;
  /** Makes the second window for the target, registered first (windows_open_secondary); rejects when it could not. */
  open(target: Target): Promise<Registration>;
  /** Carries the owner's display to the window the registration names (terminalBinding.ts). */
  bind(role: Registration, owner: TermOwner, options: BindOptions): Promise<TerminalBinding>;
}

export interface TerminalMover {
  placement(): Placement;
  /** The session shown in the second window, or null. */
  shown(): string | null;
  subscribe(listener: () => void): () => void;
  show(sessionId: string): Promise<Shown>;
  /** Takes the terminal back to the main window; nothing when none is shown. */
  back(): Promise<void>;
}

export function createTerminalMover(deps: MoveDeps): TerminalMover {
  let placement: Placement = "main";
  let session: string | null = null;
  let binding: TerminalBinding | null = null;
  const listeners = new Set<() => void>();
  const move = (to: Placement, id: string | null = session) => {
    placement = to;
    session = to === "main" ? null : id;
    for (const fn of [...listeners]) fn();
  };
  const refused = (reason: string, words: string): Shown => ({ ok: false, reason, words });
  // read through a function: a move made by a callback (the binding's end) is not seen by the type checker's narrowing of `placement`
  const at = (): Placement => placement;

  async function back(): Promise<void> {
    if (!binding || at() !== "secondary") return;
    move("returning");
    // the binding's own end puts everything back (`onEnd` below); asking it to stop is the one thing this does
    await binding.stop();
  }

  async function show(sessionId: string): Promise<Shown> {
    // the one second window shows one terminal: the one already shown stays; another sends it back first
    if (at() === "secondary" && session === sessionId) return { ok: true };
    if (at() === "secondary") await back();
    if (at() !== "main") return refused("superseded", explainRefusal("superseded"));
    const owner = deps.owner(sessionId);
    if (!owner) return refused("closed", explainRefusal("closed"));
    move("opening", sessionId);
    // Can the screen be copied at all? Asked before any window exists, so a terminal that cannot move makes no window and is left as
    // it was. A copy that can be made is kept by the owner for the display, which reuses it if it is still the newest.
    const probe = await owner.capture();
    if (!probe.supported) {
      // Any refusal gives the keys and the size back to main: `capture` took them for the display it was copying for, and one
      // that was overtaken while it ran (a refit of main's terminal, a picture) does not give them back by itself (163j review).
      owner.close();
      move("main");
      return refused(probe.reason, explainRefusal(probe.reason));
    }
    let role: Registration;
    try {
      role = await deps.open({ kind: "session-terminal", sessionId });
    } catch {
      // no window was made: the owner takes back the keys and the size it was about to lend, and the program never knew
      owner.close();
      move("main");
      return refused("window", t("second.termNoWindow"));
    }
    let made: TerminalBinding;
    try {
      made = await deps.bind(role, owner, {
        onEnd: () => {
          binding = null;
          move("main");
        },
      });
    } catch {
      owner.close();
      binding = null;
      move("main");
      return refused("window", t("second.termNoWindow"));
    }
    // The display may already have ended while it was being bound (the window closed at once): the terminal is the main window's again
    // already, there is no binding to keep, and the person is told it could not be shown.
    if (at() !== "opening") return refused("window", t("second.termNoWindow"));
    binding = made;
    move("secondary");
    return { ok: true };
  }

  return {
    placement: () => placement,
    shown: () => session,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    show,
    back,
  };
}
