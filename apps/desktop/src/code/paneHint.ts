import { useSyncExternalStore } from "react";

// The standing line under the lane pane's chips, which tells an owner and a developer apart (item 251b), can be closed, and once it is
// closed it stays closed on this Mac (item 358, `docs/decisions/358-review-leftovers.md`). Both places that draw it, the pane beside a
// lane in the main window (`code/LanePane.tsx`) and the pane in a lane's own window (`windows/PaneView.tsx`), ask this one file whether
// it shows and close it through the same function, so a close made in either window reaches the other, unless storage refused the flag
// (`closedHere`), in which case it holds in the window that closed it alone.
// What is kept is one flag in local storage, the way the app already remembers that an offer or a tip was seen (`chatgpt/offer.ts`,
// `chat/parts/PanelButton.tsx`): no new kind of storage. This file imports nothing of the app, since the lane's own window reaches it and
// that window's import graph is pinned (`windows/secondary.test.ts`): the window has no store, so it reads and writes the key here.

export const PANE_HINT_KEY = "manut.code.paneHint";

/** Marks the line in both panes (`data-pane-hint`), so a close heard from the other window can tell whether the focus is on it. */
const HINT = "[data-pane-hint]";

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

/** Takes the focus off the line before it goes, from any element of the pane (the line itself, or the button that closes it): to the chip
 *  the pane is showing, else the first chip that can take it, else the pane itself. The last is for the lane's own window, which holds
 *  every chip while a file is being saved and whose close button can still be pressed then; the pane is made focusable for it, by a
 *  tab stop of -1, which no key reaches. A keyboard is never left on a control that is gone. */
function focusOutOf(from: Element | null | undefined): void {
  const pane = from?.closest("aside");
  const chips = pane?.querySelector('[role="group"]');
  const chip = chips?.querySelector<HTMLElement>('[aria-pressed="true"]:not(:disabled)') ?? chips?.querySelector<HTMLElement>("button:not(:disabled)");
  if (chip) {
    chip.focus();
    return;
  }
  if (!pane) return;
  if (pane.getAttribute("tabindex") === null) pane.setAttribute("tabindex", "-1");
  (pane as HTMLElement).focus();
}

/** The person closed the line: it is not drawn again, here or, when storage took the flag, in the other window. `opener` is the button
 *  they pressed, which leaves the page with the line, so focus goes first (`focusOutOf`) and only then does the line go. Closing twice
 *  changes nothing and tells no one. */
export function closePaneHint(opener?: Element | null): void {
  focusOutOf(opener);
  if (paneHintClosed()) return;
  try {
    localStorage.setItem(PANE_HINT_KEY, "1");
  } catch {
    closedHere = true;
  }
  for (const fn of listeners) fn();
}

/** A close made in the other window removes the line from under a focus that may be on it (its link, or its close button): the focus
 *  leaves first, as it does for a close made here, and only when it is on the line, so a person working elsewhere in the window is not
 *  moved. Before the flag says closed, or with no document to ask, nothing moves. */
function leaveClosedHint(): void {
  if (typeof document === "undefined" || !paneHintClosed()) return;
  const on = document.activeElement?.closest(HINT);
  if (on) focusOutOf(on);
}

/** The line hears a close in its own window through `listeners`, and in the other window in two ways: a `storage` event is how a page
 *  learns that another of the same origin wrote a key, and a window is told nothing while it is behind another, so its coming back to
 *  the front reads the key again (the way `windows/codeViewRead.ts` hears the choice of view). Whichever arrives first, what is drawn
 *  is what storage holds, and no copy of it is kept here. */
export function subscribePaneHint(changed: () => void): () => void {
  const heard = () => {
    leaveClosedHint();
    changed();
  };
  listeners.add(changed);
  window.addEventListener("storage", heard);
  window.addEventListener("focus", heard);
  return () => {
    listeners.delete(changed);
    window.removeEventListener("storage", heard);
    window.removeEventListener("focus", heard);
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
