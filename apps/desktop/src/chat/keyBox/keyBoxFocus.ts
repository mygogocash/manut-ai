// Focus hand-off from chat ("Open key box") to Settings › Manut's AI one-box input (item 396).
let wantsFocus = false;
const listeners = new Set<() => void>();

export function requestKeyBoxFocus(): void {
  wantsFocus = true;
  for (const fn of [...listeners]) fn();
}

export function consumeKeyBoxFocus(): boolean {
  if (!wantsFocus) return false;
  wantsFocus = false;
  return true;
}

export function onKeyBoxFocus(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
