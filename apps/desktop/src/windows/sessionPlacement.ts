// What moving a TERMINALS session's terminal to the second window does to the main window (item 266, after 163j's "not done, on purpose"): while
// the terminal is there its pane in main is a placeholder (termPlacement.ts, drawn by `MovedTerminal`) and not a terminal whose keys are refused;
// the placeholder's Return asks the mover to bring it back; and while the person is in that window the session counts as looked at, so main's
// notifications and unseen marks for it stay quiet, as they do for a lane there (displayState.ts `focused`).
//
// It follows the mover and never leads it, as panePlacement.ts does for a panel's pane: the placeholder is up only while the terminal is in the
// second window (`secondary`). While it is being copied or the window made (`opening`) the terminal is still drawn, so one that cannot move leaves
// main as it was with nothing flickering, and once it is coming back (`returning`) the keys are main's again, so it is drawn again at once.
// The terminal itself is kept: its engine stays live while a display holds it (term/engine.ts `keepLive`), so the pane that is drawn again attaches
// to the same screen and history.
import type { TerminalMover } from "./terminalMove";
import { sameTarget, type Target } from "./protocol";
import { onSessionReturn, setTermPlacement } from "./termPlacement";
import type { DisplayView } from "./displayShell";

/** How often the shell is asked whether the window has the keyboard when no hint came, as display.ts does for a lane. */
export const FOCUS_WATCH_MS = 1_000;

export interface FocusSource {
  /** What the shell knows of the second window (displayShell.ts `read`). */
  read(): Promise<DisplayView | null>;
  /** Hears the shell's hint that a window changed, as the event main hears (bridge.ts `listen`): the window's focus is one of them. */
  listen(wake: () => void): Promise<() => void>;
}

/** Makes the session's placeholder and its being looked at follow `mover`, and the placeholder's Return bring the terminal back through it.
 *  Returns what undoes it all. A shell that cannot be read says nothing, so the terminal is not counted as looked at, which is the safe side:
 *  a notification is shown that was not needed rather than one lost. */
export function followSession(mover: Pick<TerminalMover, "placement" | "shown" | "subscribe" | "back">, source: FocusSource, seen: (sessionId: string) => void = () => undefined): () => void {
  let watching: { target: Target; stop: () => void } | null = null;
  const stopWatching = () => {
    watching?.stop();
    watching = null;
  };
  const watch = (target: Target, sessionId: string) => {
    if (watching && sameTarget(watching.target, target)) return;
    stopWatching();
    let stopped = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unlisten: (() => void) | undefined;
    const check = async () => {
      if (stopped || checking) return;
      checking = true;
      try {
        const shown = await source.read();
        if (stopped) return;
        // only the window that holds exactly this terminal, ready, and with the keyboard, is the person looking at it
        const focused = !!shown && shown.lifecycle === "ready" && sameTarget(shown.target, target) && shown.focused;
        setTermPlacement({ sessionId, focused });
        // a bell that rang while both windows were elsewhere is seen now, since opening the session raises this window and never selects it in main
        if (focused) seen(sessionId);
      } catch {
        // the shell could not be read, so focus is not confirmed: a notification shown that was not needed is safer than one lost
        if (!stopped) setTermPlacement({ sessionId, focused: false });
      } finally {
        checking = false;
      }
    };
    const later = () => {
      if (stopped) return;
      timer = setTimeout(() => void check().finally(later), FOCUS_WATCH_MS);
    };
    void source.listen(() => void check()).then(
      (off) => (stopped ? off() : (unlisten = off)),
      () => undefined,
    );
    later();
    void check();
    watching = {
      target,
      stop: () => {
        stopped = true;
        clearTimeout(timer);
        unlisten?.();
      },
    };
  };
  const sync = () => {
    const shown = mover.placement() === "secondary" ? mover.shown() : null;
    if (shown?.kind === "session-terminal") {
      // a different session clears the focus of the one before it (termPlacement.ts), so the new one starts as not looked at
      setTermPlacement({ sessionId: shown.sessionId });
      watch(shown, shown.sessionId);
    } else {
      stopWatching();
      setTermPlacement({ sessionId: null });
    }
  };
  const off = [mover.subscribe(sync), onSessionReturn(() => void mover.back())];
  return () => {
    off.forEach((fn) => fn());
    stopWatching();
    setTermPlacement({ sessionId: null });
  };
}
