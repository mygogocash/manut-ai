// A modal keeps the focus: while the palette is open, a focus that lands outside it (the chat box taking it late, as it
// does once its member has loaded) is taken back to the field. Without this the palette's keys, which live on its own
// dialog, stop hearing Escape and the palette cannot be closed from the keyboard (a CI flake on 9 Dec 2026).
import { useEffect, type RefObject } from "react";

/** While `active`, give `field` the focus back whenever something outside `dialog` takes it. */
export function useKeepFocus(dialog: RefObject<HTMLElement | null>, field: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const onFocusIn = (e: FocusEvent) => {
      const box = dialog.current;
      if (!box || !(e.target instanceof Node) || box.contains(e.target)) return;
      field.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [dialog, field, active]);
}
