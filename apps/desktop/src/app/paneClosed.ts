// A leaf module: the "a pane just closed on the key" mark. It lived in menuClose.ts, which now loads the split actions
// (splitActions.tsx), which mark a closed pane: the mark moved here so neither imports the other.

/** How long after a pane closed on the key the menu's Close counts as the same press. */
const SAME_PRESS_MS = 300;
let lastPaneClose = -Infinity;

/** A pane closed on the ⌘W key now (the menu may hear the same press). */
export function markPaneClosed(): void {
  lastPaneClose = performance.now();
}

export const paneJustClosed = (): boolean => performance.now() - lastPaneClose < SAME_PRESS_MS;
