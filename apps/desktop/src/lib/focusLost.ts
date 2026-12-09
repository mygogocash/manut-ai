// Focus handover after the focused control is removed (CodeRabbit on #846, #849 and #863: the same finding on each opener and button).
//
// A control that is replaced or filtered away while it holds the focus leaves the focus on the page body, where a keyboard user
// loses their place. Called from an effect that runs after the change commits, this moves the focus to `target` only when it was
// lost that way: if the person has already moved on to another control, or the focus is still where it was, it does nothing.

/** True when nothing useful holds the focus: the page body, nothing, or an element that is no longer in the page. */
export function focusLost(doc: Document = document): boolean {
  const at = doc.activeElement;
  return !at || at === doc.body || !at.isConnected;
}

/** Focus `target` if the focus was lost to the body. Returns whether it moved the focus. A disabled or missing target is left alone. */
export function focusIfLost(target: HTMLElement | null | undefined): boolean {
  if (!target || !target.isConnected || (target as HTMLButtonElement).disabled) return false;
  if (!focusLost(target.ownerDocument)) return false;
  target.focus({ preventScroll: true });
  return true;
}
