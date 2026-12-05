// The keys of an answer (the flow's keyboard, item 324): with the focus in an answer, C copies it and R regenerates it.
// The answer row's own buttons do the work, so a key does exactly what a click would, approvals and all.

/** The parts of a key event the keys read; a React KeyboardEvent has them all. */
export interface AnswerKey {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  nativeEvent: { isComposing: boolean };
  target: unknown;
  currentTarget: { querySelector(selector: string): { click(): void } | null };
  preventDefault(): void;
}

/** Which row button a key presses, by its test id; null for any other key. */
export function answerButton(key: string): string | null {
  const k = key.toLowerCase();
  return k === "c" ? "copy-answer" : k === "r" ? "bubble-regenerate" : null;
}

/** Presses the row's Copy or Regenerate for C or R. Not with a modifier held (⌘C copies a selection as ever), nor while an
 *  input method composes, nor from a field inside the answer, where a C or an R is only a letter typed. */
export function answerKeys(e: AnswerKey): void {
  if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
  const target = e.target as { closest?: (selector: string) => unknown } | null;
  if (target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
  const id = answerButton(e.key);
  const button = id && e.currentTarget.querySelector(`[data-testid="${id}"]`);
  if (!button) return;
  e.preventDefault();
  button.click();
}
