// A small confirm dialog over the app: a title, a body, and the buttons the caller draws. The focus starts on the `primary` button
// (the one that is safe), Tab stays inside, and Esc runs `onCancel`. The Update button's own confirm (sidebar/UpdateConfirm.tsx)
// draws the same classes; this one is for a card whose words and buttons are its caller's (the terminal helper's quit card and its
// Stop everything, item 153f).
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function ConfirmDialog({ title, testId, onCancel, children, buttons, footClass }: { title: string; testId: string; onCancel: () => void; children: ReactNode; buttons: (primary: React.RefObject<HTMLButtonElement | null>) => ReactNode; /** more classes for the row of buttons (a card with three answers wraps them) */ footClass?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The caller unmounts this dialog on every way out (a button, Esc, a click on the veil), so the one place that sees them all is
    // this cleanup: the focus goes back to what held it before the dialog opened, so a keyboard user is not dropped at the page's top.
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    primary.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    // keep the focus inside while it is open, and take Esc and Tab at the document so they work after a click on the text
    const onFocus = (e: FocusEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) primary.current?.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel.current();
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const els = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!els.length) return;
      const first = els[0];
      const last = els[els.length - 1];
      const at = document.activeElement;
      const inside = !!at && box.current.contains(at);
      if (e.shiftKey && (at === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return createPortal(
    <div className="upd-veil" data-testid={`${testId}-veil`} onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={box} className="upd-dlg" role="alertdialog" aria-modal="true" aria-labelledby={`${testId}-t`} aria-describedby={`${testId}-b`} data-testid={testId}>
        <h2 id={`${testId}-t`} className="upd-dlg-t">
          {title}
        </h2>
        <div id={`${testId}-b`} className="upd-dlg-b">
          {children}
        </div>
        <div className={`upd-dlg-f${footClass ? ` ${footClass}` : ""}`}>{buttons(primary)}</div>
      </div>
    </div>,
    document.body,
  );
}
