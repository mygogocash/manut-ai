// Leaving a text field of the Settings window saves it (item 326): its fields save on Enter or when they are left, and a field is left
// when the keyboard goes elsewhere. The window going away takes a field with it without the keyboard going anywhere (the browser sends
// no blur for an element that is removed, and React ignores one that is sent while it removes the tree), so a name that was typed
// and not yet saved is lost. Every way out of the window therefore lets go of the field first, while the field is still there:
// the window's own (its ✕, a press outside it, Esc: SettingsWindow.tsx) and the keys of the app that close it or go elsewhere
// (app/shortcuts.ts). One function does it for all of them, so they cannot differ (CodeRabbit on #478).

/** The window, by the id that the browser specs and the search field (settings/search/state.ts) find it by. */
const WINDOW = '[data-testid="settings-window"]';

/** What can hold a draft: the places a person types. A button, a tab or the window itself holds nothing that leaving would save. */
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role=textbox]';

/** Let go of the field that holds the keyboard inside the Settings window, so it saves what was typed in it, and say which field it was
 *  (null when the keyboard was on none, or outside the window: that is left where it is). `box` is the window for a caller that has
 *  it; a key of the app finds it in the page, and with no window drawn there is nothing to let go of. A caller that did not take the
 *  person out of the window gives the keyboard back to the field it was told of. */
export function settleField(box?: Element | null): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const own = box === undefined ? document.querySelector(WINDOW) : box;
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || !own?.contains(at) || !at.matches(FIELD)) return null;
  at.blur();
  return at;
}
