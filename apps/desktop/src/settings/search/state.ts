// What is typed in Settings' search (item 167i). One query for the whole of Settings, kept apart from the store since nothing
// else reads it: the field writes it, the list, the banner and every row read it. It is forgotten when Settings is left, so a
// person who comes back finds every row, not the ones the last search kept.
import { useSyncExternalStore } from "react";
import { OWN_FIND } from "../../chat/find/host";

let query = "";
const listeners = new Set<() => void>();

export const getSettingsQuery = (): string => query;

export function setSettingsQuery(next: string): void {
  if (next === query) return;
  query = next;
  for (const l of [...listeners]) l();
}

export const clearSettingsQuery = (): void => setSettingsQuery("");

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The query now, drawn again when it changes. */
export const useSettingsQuery = (): string => useSyncExternalStore(subscribe, getSettingsQuery, getSettingsQuery);

/** The page whose rows are being drawn, when it is one the search covers (`entries.ts`), else null: a row held back or marked only
 *  while this is set. Settings sets it as it draws a page, so `Row` (which uses no hooks, so a test can walk a view's elements by
 *  calling it) reads it as it draws; Settings draws its pages again whenever the query changes, since it reads the query itself. */
let scope: string | null = null;

export const scopeNow = (): string | null => scope;

export function scopeTo(page: string | null): void {
  scope = page;
}

/** Where the field's own key goes (⌘F): the field says it is on screen and takes the keyboard. */
let focusField: (() => void) | null = null;

/** The field of Settings' search is on screen; the returned function says it left. */
export function registerSettingsSearch(focus: () => void): () => void {
  focusField = focus;
  return () => {
    if (focusField === focus) focusField = null;
  };
}

/** ⌘F in Settings: the field takes the keyboard with its words selected. False when Settings' search is not on screen. */
export function focusSettingsSearch(): boolean {
  if (!focusField) return false;
  focusField();
  return true;
}

/** The Settings window, which is a dialog (window/SettingsWindow.tsx draws it with this id). */
const WINDOW = '[data-testid="settings-window"]';

/** Does the place ⌘F went to inside Settings keep the key for a find of its own? The chat's rule (chat/find/host.ts) keeps ⌘F for
 *  any dialog, and the window is one, so the window itself does not count: its ⌘F is the search field's. A place nearer than the
 *  window does: a terminal, a menu or list that is open, a card over the page. */
export function keepsFindInSettings(target: EventTarget | null): boolean {
  const near = (target as Element | null)?.closest?.(OWN_FIND);
  return !!near && !near.matches?.(WINDOW);
}
