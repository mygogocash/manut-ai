// The one way a person opens a lane or a terminal in its own window (item 163n, docs/second-window.md "What a person gets"): a lane's
// More menu and its header's button, the palette's row, a terminal's own menu, and the key the person set for it all come here. Nothing
// here opens anything while the switch is off (secondWindowSetting.ts), whichever of them asks, so a caller that forgot to hide itself
// still opens no window.
//
// There is one second window, so it shows one thing: asking for another target first gives back what it shows (a lane comes back with
// the words its window passed on, a terminal with its program running), with main not brought forward, since the window about to be
// made takes the keyboard; asking for the target already there brings its window forward (display.ts `again`, terminalMove.ts `show`).
// A lane that cannot be opened says why above its chat (`LaneDisplayNote`); a terminal that cannot says why in the main window's note
// (openRefusal.ts), and stays where it was, running.
import { getDisplay } from "./display";
import { displayState } from "./displayState";
import { ownerTerminalMover } from "./owner";
import type { TerminalTarget } from "./protocol";
import { secondWindowOn } from "./secondWindowSetting";
import { sayWindowNote } from "./openRefusal";
import { getTermPanel } from "../terminal/state";

/** Opens lane `laneId` in its own window. True when it is there (or its window came forward); false when the switch is off or it could
 *  not be opened, which the lane's own note says. */
export async function openLaneInItsWindow(laneId: string): Promise<boolean> {
  if (!secondWindowOn()) return false;
  // the window shows a terminal, or still holds one saying why it went back: it is given up first
  const mover = ownerTerminalMover();
  await mover.yieldWindow();
  // another lane is there: it comes back first; this one there already is brought forward by `open`
  const shown = displayState.get();
  if (shown.phase !== "main" && shown.laneId !== laneId) await getDisplay().giveBack(null);
  return (await getDisplay().open(laneId)).ok;
}

/** Opens terminal `target` in its own window. True when it is there; false when the switch is off or it cannot move now, which the
 *  main window's note says in the owner's words (why, and that it stays here and keeps running). */
export async function openTerminalInItsWindow(target: TerminalTarget): Promise<boolean> {
  if (!secondWindowOn()) return false;
  // a lane is there: it comes back first (another terminal there is sent back by the mover itself)
  if (displayState.get().phase !== "main") await getDisplay().giveBack(null);
  const shown = await ownerTerminalMover().show(target);
  if (!shown.ok) sayWindowNote(shown.words);
  return shown.ok;
}

/** The terminal an element of the page is in: a TERMINALS session's (`data-session`) or a bottom-panel pane's (`data-pane`, with the tab
 *  that holds it), named by its typed target so a session "1" is never taken for the panel's pane 1 (item 163k). Null for anything else. */
export function terminalTargetAt(el: Element | null): TerminalTarget | null {
  const sessionId = el?.closest?.('[data-testid="terminal"][data-session]')?.getAttribute("data-session");
  if (sessionId) return { kind: "session-terminal", sessionId };
  const raw = el?.closest?.('[data-testid="termpanel-terminal"][data-pane]')?.getAttribute("data-pane");
  const paneId = raw ? Number(raw) : NaN;
  if (!Number.isInteger(paneId)) return null;
  const tab = getTermPanel().tabs.find((x) => x.panes.some((p) => p.id === paneId));
  return tab ? { kind: "panel-pane", tabId: tab.key, paneId } : null;
}

/** The key the person set (keys.ts `open-window`): the terminal that has the keyboard, else the lane in view. Nothing for anything else,
 *  and nothing while the switch is off. True when the key was for something here. */
export function openFromKey(focused: Element | null, laneInView: string | null): boolean {
  if (!secondWindowOn()) return false;
  const terminal = terminalTargetAt(focused);
  if (terminal) {
    void openTerminalInItsWindow(terminal);
    return true;
  }
  if (!laneInView) return false;
  void openLaneInItsWindow(laneInView);
  return true;
}
