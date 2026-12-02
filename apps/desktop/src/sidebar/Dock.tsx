// The dock at the bottom of the sidebar (Arc favourites), BOTS ONLY: while BOTS is scrolled, one rounded tile per bot
// whose row went out of view at the top (dockState.useBotsAbove), in list order, at most six, 3 per row (1 row on a
// short window). At the top of BOTS there is no dock and no space kept for it. It fades and slides in and out
// (150ms; reduced motion: at once). A tile shows the bot's state as Arc and Gmail do: needs you = a small orange dot,
// failed = a small red dot, running = a thin ring (static with reduced motion); done and idle show nothing. Click =
// the bot click: its chat opens and its row slides to the top of BOTS (revealBotTop), and the tiles follow. Tiles
// are one roving-tabindex group (arrow keys move, Enter opens).

/** Tiles per row for `n` tiles: rows filled edge to edge, never one tile alone under a full row (4 = 2x2). */
export function dockCols(n: number): number {
  return n <= 3 ? Math.max(1, n) : n === 4 ? 2 : 3;
}

/** How many of the dock's 6 grid columns tile `i` of `n` spans: a full row's tiles share the width evenly, and a
 *  short last row stretches to fill it too (5 tiles = 3 over 2). */
export function dockSpan(i: number, n: number): number {
  const per = dockCols(n);
  const last = n % per;
  return last && i >= n - last ? 6 / last : 6 / per;
}

export const DOCK_FADE_MS = 150;
