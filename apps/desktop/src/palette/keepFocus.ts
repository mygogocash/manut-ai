// A modal keeps the focus: while the palette is open, a focus that lands outside it (the chat box taking it late, as it
// does once its member has loaded) is taken back to the field. Without this the palette's keys, which live on its own
// dialog, stop hearing Escape and the palette cannot be closed from the keyboard (a CI flake on 9 Dec 2026).
import { useEffect, type RefObject } from "react";

/** Give `field` the focus back whenever something outside `dialog` takes it while `isOpen()` says the modal is open.
 *  `isOpen` is read when the focus moves, not when React last drew: closing gives the focus back to the opener before the
 *  overlay has drawn itself as leaving, and that move must not be taken back. */
export function useKeepFocus(dialog: RefObject<HTMLElement | null>, field: RefObject<HTMLElement | null>, isOpen: () => boolean): void {
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const box = dialog.current;
      if (!isOpen() || !box || !(e.target instanceof Node) || box.contains(e.target)) return;
      field.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [dialog, field, isOpen]);
}
