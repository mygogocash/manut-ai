// Attach a document Escape listener in useLayoutEffect so it is live the moment a dialog or inline confirmation
// commits to the DOM, before paint or any Escape keypress arriving ahead of React's passive useEffect queue.
// Storing the latest callback in a ref prevents tearing down and re-attaching the listener across re-renders.
import { useLayoutEffect, useRef } from "react";

/** Closes an open panel or modal sheet on Escape without sending any network or approval action. */
export function useEscape(open: boolean, close: () => void): void {
  const onClose = useRef(close);
  useLayoutEffect(() => {
    onClose.current = close;
  }, [close]);

  useLayoutEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);
}
