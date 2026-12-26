// What had the focus on Home when the person left it by pressing something there (UX H01, #1150), so that coming back puts the keyboard where
// it was. Kept for each workspace by its id, a named number of them, in memory only, and dropped when the person signs out.
import { useEffect, useRef } from "react";
import { draftGen, onDraftGen } from "../app/draftScope";

/** The most workspaces remembered; the one remembered longest ago goes first. */
export const MAX_KEPT_HOME_SHOPS = 20;

const focusByShop = new Map<string, string>();
let keptGen = draftGen();

/** Drops every place kept: called when the person signs out, and by the tests. */
export function clearHomeFocus(): void {
  focusByShop.clear();
  keptGen = draftGen();
}

function syncGen(): void {
  if (draftGen() !== keptGen) clearHomeFocus();
}

onDraftGen(clearHomeFocus);

/** Remembers the control the person left Home by, by its test id. */
export function rememberHomeFocus(shopId: string, focusId: string): void {
  syncGen();
  if (!focusId) return;
  focusByShop.delete(shopId);
  focusByShop.set(shopId, focusId);
  while (focusByShop.size > MAX_KEPT_HOME_SHOPS) focusByShop.delete(focusByShop.keys().next().value!);
}

/** Reads what was remembered for the workspace and forgets it; null when there is nothing. */
export function takeHomeFocus(shopId: string): string | null {
  syncGen();
  const found = focusByShop.get(shopId) ?? null;
  focusByShop.delete(shopId);
  return found;
}

/** Nobody has put the keyboard anywhere: it is on the page as a whole. */
const nowhere = (at: Element | null): boolean => !at || at === document.body || at.matches("main");

/** Puts the keyboard back on what the person left Home by, once it is drawn. Home's sentence and lists come from reads that answer after the page
 *  has opened, so the place is looked for after each drawing until `read` says that everything has answered, and then let go.
 *
 *  It never takes the keyboard from the person: once it is in Home (⌘N puts the cursor in the box), or anywhere else than when the page opened,
 *  it stays there. The place is read once, as the caller is first drawn, so give the caller the workspace as its key. */
export function useHomeFocusBack(shopId: string, read: boolean): void {
  const kept = useRef<{ readonly id: string; readonly from: Element | null } | null | undefined>(undefined);
  useEffect(() => {
    const at = document.activeElement;
    if (kept.current === undefined) {
      const id = takeHomeFocus(shopId);
      kept.current = id === null ? null : { id, from: at };
    }
    const back = kept.current;
    if (!back) return;
    const theirs = !nowhere(at) && (at !== back.from || !!at?.closest(".home"));
    const found = theirs ? null : document.querySelector<HTMLElement>(`.home [data-testid="${CSS.escape(back.id)}"]`);
    found?.focus({ preventScroll: true });
    if (found || theirs || read) kept.current = null;
  });
}
