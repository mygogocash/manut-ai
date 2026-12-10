import { useSyncExternalStore } from "react";

// The standing line under the lane pane's chips, which tells an owner and a developer apart (item 251b), can be closed, and once it is
// closed it stays closed on this Mac (item 358, `docs/decisions/358-review-leftovers.md`). Both places that draw it, the pane beside a
// lane in the main window (`code/LanePane.tsx`) and the pane in a lane's own window (`windows/PaneView.tsx`), ask this one file whether
// it shows and close it through the same function, so a close in either window is a close in both.
// What is kept is one flag in local storage, the way the app already remembers that an offer or a tip was seen (`chatgpt/offer.ts`,
// `chat/parts/PanelButton.tsx`): no new kind of storage. This file imports nothing of the app, since the lane's own window reaches it and
// that window's import graph is pinned (`windows/secondary.test.ts`): the window has no store, so it reads and writes the key here.

export const PANE_HINT_KEY = "manut.code.paneHint";

/** Set when storage refused the flag, so a close still holds until the app is closed: the person pressed Close, and the line must not
 *  come back under their eyes in the same run because a disk was full. Storage that works never sets it. */
let closedHere = false;
const listeners = new Set<() => void>();

/** Whether the line was closed on this Mac. Storage that cannot be read says it was not: the line is a quiet note, so a failed read
 *  shows it (and a close still holds for the run) rather than hiding what a person never closed. */
export function paneHintClosed(): boolean {
  if (closedHere) return true;
  try {
    return localStorage.getItem(PANE_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

/** The person closed the line: it is not drawn again, here or in the other window. `opener` is the button they pressed, which leaves
 *  the page with the line, so focus goes first to the chip the pane is showing (or the first chip that can take it) and only then does
 *  the line go, and a keyboard is never left on a control that is gone. Closing twice changes nothing and tells no one. */
export function closePaneHint(opener?: Element | null): void {
  const chips = opener?.closest("aside")?.querySelector('[role="group"]');
  (chips?.querySelector<HTMLElement>('[aria-pressed="true"]:not(:disabled)') ?? chips?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
  if (paneHintClosed()) return;
  try {
    localStorage.setItem(PANE_HINT_KEY, "1");
  } catch {
    closedHere = true;
  }
  for (const fn of listeners) fn();
}

/** The line hears a close in its own window through `listeners`, and in the other window in two ways: a `storage` event is how a page
 *  learns that another of the same origin wrote a key, and a window is told nothing while it is behind another, so its coming back to
 *  the front reads the key again (the way `windows/codeViewRead.ts` hears the choice of view). Whichever arrives first, what is drawn
 *  is what storage holds, and no copy of it is kept here. */
export function subscribePaneHint(changed: () => void): () => void {
  listeners.add(changed);
  window.addEventListener("storage", changed);
  window.addEventListener("focus", changed);
  return () => {
    listeners.delete(changed);
    window.removeEventListener("storage", changed);
    window.removeEventListener("focus", changed);
  };
}

/** The one function both panes call: whether the line shows, and the close that goes with it. */
export function usePaneHint(): { shown: boolean; close: typeof closePaneHint } {
  const closed = useSyncExternalStore(subscribePaneHint, paneHintClosed, paneHintClosed);
  return { shown: !closed, close: closePaneHint };
}

/** For tests: forget a close that storage refused and every listener, so the next read is from storage alone. */
export function resetPaneHintForTests(): void {
  closedHere = false;
  listeners.clear();
}
