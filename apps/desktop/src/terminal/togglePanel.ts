// Show or hide the bottom terminal panel, as its key does (app/shortcuts.ts), as the lane's "Open a terminal" row does and as the
// command palette's "Show terminals" row does (item 354): one function, so the three never drift. A maximised side panel goes back to
// its own width first, or the terminal would open behind it.
import { getStore } from "../state/store";
import { getTermPanel, toggleTerminal } from "./state";

export function toggleTerminalPanel(): void {
  const store = getStore();
  if (!getTermPanel().open && store.getState().ui.panelMax) store.actions.setPanelMax(false);
  toggleTerminal();
}
