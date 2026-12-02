// Moving one terminal to the second window, and back (item 163j; a bottom-panel pane as well since 163k): the display state machine
// `main -> opening -> secondary -> returning -> main` for a terminal, in the main window.
//
// A terminal is named by a typed target (`session-terminal` or `panel-pane`), never by a bare id: a session `"1"` and the panel's pane 1 are
// different terminals, and a tab's key and a pane's id overlap as numbers, so everything here compares targets with `sameTarget`, which
// compares the kind first (item 163k). Whose owner a target names is the caller's to say (`MoveDeps.owner`); the machine is the same.
//
// Nothing here starts, closes or signals a program. Opening asks the owner whether the screen can be copied at all (`capture`), and a
// terminal that cannot move (a picture in its scrollback, a screen mode the copy cannot reproduce) stays exactly as it was, with the
// reason in the person's words. Only then is the window made, and only then is the owner's display carried to it. Going back, for any
// reason (the person's own request, the window closed or crashed or stopped answering, the terminal removed, its state refused a
// fresh copy), is the binding's `finish`: the keys and the size go back to the main window and the program goes on as it was.
//
// The entry that asks is a terminal's own menu, Open in its own window, and the key the person set for it (item 163n,
// windows/openInWindow.ts), which shows `words` to the person; both are there only while the switch in Settings › Under the hood ›
// Developer is on (secondWindowSetting.ts), which it is not by default.
import type { TermOwner } from "../sessions/termOwner";
import type { Registration } from "./bridge";
import { sameTarget, type Target, type TerminalTarget } from "./protocol";
import type { BindOptions, TerminalBinding } from "./terminalBinding";
import { explainRefusal } from "./terminalWords";
import { t } from "../i18n";

export type Placement = "main" | "opening" | "secondary" | "returning";

/** What a request to show a terminal came to. A refusal carries the reason as the owner words it (for a log) and `words`, which is
 *  what the person is told, in their language: why it cannot move, and that it stays and keeps running. */
export type Shown = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly words: string };

export interface MoveDeps {
  /** The owner of the terminal `target` names (a session's, or a bottom-panel pane's), null while it has none. */
  owner(target: TerminalTarget): TermOwner | null;
  /** Makes the second window for the target, registered first (windows_open_secondary); rejects when it could not. */
  open(target: Target): Promise<Registration>;
  /** Gives back the window the shell holds for `target`, if it holds one (windows_close_secondary): revoked and closed, so the
   *  next window can be made. Nothing for a window of another target, or none. */
  close(target: Target): Promise<void>;
  /** Carries the owner's display to the window the registration names (terminalBinding.ts). */
  bind(role: Registration, owner: TermOwner, options: BindOptions): Promise<TerminalBinding>;
  /** Brings the second window forward when the shell holds it for `target` (windows_focus_target), and says whether it did. */
  focus?(target: Target): Promise<boolean>;
  /** Brings main forward (windows_focus_main). */
  focusMain?(): Promise<void>;
}

export interface TerminalMover {
  placement(): Placement;
  /** The terminal shown in the second window, or null. */
  shown(): TerminalTarget | null;
  subscribe(listener: () => void): () => void;
  show(target: TerminalTarget): Promise<Shown>;
  /** Takes the terminal back to the main window; nothing when none is shown. */
  back(): Promise<void>;
  /** Gives the one second window up for a lane the person is opening there (item 163n, windows/openInWindow.ts): a terminal shown there
   *  comes back as it does to make room for another terminal, with main not brought forward (the window about to be made takes the
   *  keyboard), and a window this mover still holds, one saying why its terminal went back, is given back so the shell can make the next. */
  yieldWindow(): Promise<void>;
}

export function createTerminalMover(deps: MoveDeps): TerminalMover {
  let placement: Placement = "main";
  let shown: TerminalTarget | null = null;
  let binding: TerminalBinding | null = null;
  /** The window this mover made and has not given back: still registered with the shell while it shows why its terminal went back
   *  (a Return of its own, a window that stopped answering), and the shell makes no other until it is given back. */
  let lentWindow: Target | null = null;
  const giveWindowBack = async (): Promise<void> => {
    const window = lentWindow;
    lentWindow = null;
    if (window) await deps.close(window).catch(() => undefined);
  };
  const listeners = new Set<() => void>();
  const move = (to: Placement, target: TerminalTarget | null = shown) => {
    placement = to;
    shown = to === "main" ? null : target;
    for (const fn of [...listeners]) fn();
  };
  const refused = (reason: string, words: string): Shown => ({ ok: false, reason, words });
  // read through a function: a move made by a callback (the binding's end) is not seen by the type checker's narrowing of `placement`
  const at = (): Placement => placement;

  /** Main comes forward, for a return the person asked for (item 163l: "restore main focus on return"). A return nobody asked for (the
   *  window stopped answering, the terminal was closed, its state refused a fresh copy) leaves the keyboard where it is. */
  const bringMainBack = async (): Promise<void> => {
    try {
      await deps.focusMain?.();
    } catch {
      /* the terminal is back whether or not main could be brought forward */
    }
  };

  /** True while the terminal is being sent back only to make room for another: the window about to be made takes the keyboard, not main. */
  let replacing = false;
  async function goBack(replace: boolean): Promise<void> {
    if (!binding || at() !== "secondary") return;
    replacing = replace;
    move("returning");
    try {
      // the binding's own end puts everything back (`onEnd` below), and main comes forward there; then the window is given back, so
      // another can be made (163j review)
      await binding.stop();
      await giveWindowBack();
    } finally {
      replacing = false;
    }
  }
  /** The person's request for the terminal back. */
  const back = (): Promise<void> => goBack(false);

  async function show(target: TerminalTarget): Promise<Shown> {
    // the one second window shows one terminal: the one already shown stays, and its window comes forward ("Asking for the target already
    // there focuses it", item 163l); another sends it back first, and the window about to be made takes the keyboard, not main. Whether it
    // is the same one is the typed target's to say, so a session "1" is never taken for the panel's pane 1 (item 163k).
    if (at() === "secondary" && shown && sameTarget(shown, target)) {
      try {
        await deps.focus?.(target);
      } catch {
        /* the terminal is shown all the same */
      }
      return { ok: true };
    }
    if (at() === "secondary") await goBack(true);
    if (at() !== "main") return refused("superseded", explainRefusal("superseded"));
    const owner = deps.owner(target);
    if (!owner) return refused("closed", explainRefusal("closed"));
    // a window of this mover's that still says why its terminal went back is given back first: the shell makes one at a time
    if (lentWindow) {
      await giveWindowBack();
      if (at() !== "main") return refused("superseded", explainRefusal("superseded"));
    }
    move("opening", target);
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
      role = await deps.open(target);
      lentWindow = target;
    } catch {
      // no window was made: the owner takes back the keys and the size it was about to lend, and the program never knew
      owner.close();
      move("main");
      return refused("window", t("second.termNoWindow"));
    }
    let made: TerminalBinding;
    try {
      made = await deps.bind(role, owner, {
        onEnd: (why) => {
          binding = null;
          move("main");
          // A return the person asked for, by the window's own Return or by `back`, brings main forward; any other end (the window stopped
          // answering, the terminal was closed or refused a fresh copy) leaves the keyboard where it is, as does making room for another.
          if (why === "returned" && !replacing) void bringMainBack();
        },
      });
    } catch {
      owner.close();
      binding = null;
      move("main");
      // a window was made for a display that never came: it is given back
      await giveWindowBack();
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
    shown: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    show,
    back,
    async yieldWindow() {
      if (at() === "secondary") await goBack(true);
      await giveWindowBack();
    },
  };
}
