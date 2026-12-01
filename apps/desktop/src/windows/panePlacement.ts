// What moving a bottom-panel pane to the second window does to the panel in the main window (item 163k): while the pane is there its slot in
// its tab's layout holds a placeholder (terminal/state.ts `setPaneAway`, drawn by `PaneBody`), and the placeholder's button asks the mover to
// bring it back. Nothing else of the panel is touched: the pane's terminal is kept, its shell runs on, and the slot is the one it comes back
// to, so a split returns where it was.
//
// The placeholder follows the mover and never leads it. It is up only while the terminal is in the second window (`secondary`): while it is
// being copied or the window made (`opening`) the pane is still drawn, so a terminal that cannot move, or a window that cannot be made,
// leaves the panel exactly as it was with nothing flickering in and out, and once it is coming back (`returning`) the keys are the main
// window's again, so the terminal is drawn again at once. A session's terminal has no place in the panel, so it sets none.
import type { PaneAddress } from "../terminal/state";
import { onPaneReturn, setPaneAway } from "../terminal/state";
import type { TerminalMover } from "./terminalMove";

/** The two things the panel offers the mover: the placeholder, and the place to hang the placeholder's button. */
export interface PanelPlacement {
  /** The pane in the second window, or none (`null`). */
  place(at: PaneAddress | null): void;
  /** Hears the placeholder's button; returns what takes the handler away. */
  onReturn(handler: () => void): () => void;
}

const panelPlacement: PanelPlacement = { place: (at) => void setPaneAway(at), onReturn: onPaneReturn };

/** Makes the panel's placeholder follow `mover`, and the placeholder's button bring the pane back through it. Returns what undoes both. */
export function followPlacement(mover: Pick<TerminalMover, "placement" | "shown" | "subscribe" | "back">, panel: PanelPlacement = panelPlacement): () => void {
  const sync = () => {
    const shown = mover.placement() === "secondary" ? mover.shown() : null;
    panel.place(shown?.kind === "panel-pane" ? { tabId: shown.tabId, paneId: shown.paneId } : null);
  };
  const off = [mover.subscribe(sync), panel.onReturn(() => void mover.back())];
  return () => off.forEach((fn) => fn());
}
