import { useSyncExternalStore } from "react";
import { CODE_VIEW_KEY, isCodeView, type CodeView } from "../code/viewChoice";

// The choice of view as the lane's own window reads it (item 251b). The choice is the person's, kept on this Mac by the main window
// (`code/codeView.ts`), and this window reads it and never writes it, as `secondaryPage.tsx` reads the theme: only main decides a default,
// at its start, so a window made later finds a choice there. This file imports nothing of the app but the key (`code/viewChoice.ts`),
// since the window's import graph is pinned (`secondary.test.ts`).

/** The stored choice. A key that holds neither view, is missing, or cannot be read is the owner's view, which is what main draws too
 *  when it cannot read its storage: the view that draws less, since a window that cannot tell must not draw the code. */
export function savedCodeView(): CodeView {
  try {
    const raw = localStorage.getItem(CODE_VIEW_KEY);
    return isCodeView(raw) ? raw : "owner";
  } catch {
    return "owner";
  }
}

/** The window hears a change made in main in two ways. A `storage` event is how a page learns that another of the same origin wrote a key,
 *  and a window is told nothing when it is behind another, so its coming back to the front reads the key again: whichever arrives first,
 *  the view it draws is the one in storage. A reader of storage is as cheap as these two events, so no copy of the choice is kept here. */
export function subscribeSavedCodeView(changed: () => void): () => void {
  window.addEventListener("storage", changed);
  window.addEventListener("focus", changed);
  return () => {
    window.removeEventListener("storage", changed);
    window.removeEventListener("focus", changed);
  };
}

/** The view this window draws, which follows the choice made in the main window. */
export const useSavedCodeView = (): CodeView => useSyncExternalStore(subscribeSavedCodeView, savedCodeView, savedCodeView);
