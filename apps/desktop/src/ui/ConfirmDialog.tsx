// A small confirm dialog over the app: a title, a body, and the buttons the caller draws. The focus starts on the `primary` button
// (the one that is safe), Tab stays inside, and Esc runs `onCancel`. The Update button's own confirm (sidebar/UpdateConfirm.tsx)
// draws the same classes; this one is for a card whose words and buttons are its caller's (the terminal helper's quit card and its
// Stop everything, item 153f).
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { composing } from "../lib/ime";

// A radio group is one stop for Tab, at its chosen radio, so only that one counts among the dialog's first and last.
const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]):not([type='radio']), input[type='radio']:checked:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** Keeps the keyboard inside an open dialog (`box`): the focus starts on `first` and goes back to it when it wanders out, Tab
 *  and Shift+Tab go round the dialog's own controls, and Esc runs `onEscape`. A caller that names another `first` while the
 *  dialog is open (the look editor's Keep editing while it asks) moves the focus there. When the dialog goes, the focus goes
 *  back to what held it before it opened. ConfirmDialog keeps its card this way, and the look editor (pages/LookEditor.tsx) its own. */
export function useDialogFocus(box: RefObject<HTMLElement | null>, first: RefObject<HTMLElement | null>, onEscape: () => void) {
  useEffect(() => {
    // The caller unmounts this dialog on every way out (a button, Esc, a click on the veil), so the one place that sees them all is
    // this cleanup: the focus goes back to what held it before the dialog opened, so a keyboard user is not dropped at the page's top.
    // Nothing held it (the page itself, as when the menu entry that opened the dialog went with its menu): the caller puts the
    // focus back where it belongs, and this leaves it there. What held it is read once, as the dialog opens, and given the focus
    // only as the dialog goes: another `first` named while it is open is no way out, and handing the focus to the page behind
    // then would let Enter press whatever opened the dialog.
    const held = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const before = held === document.body ? null : held;
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
  // The focus moves to `first`, and to each control named after it, only once the effect above has read what held it: effects
  // run in the order they are written, so this one must stay below that one.
  useEffect(() => {
    first.current?.focus();
  }, [first]);
  const cancel = useRef(onEscape);
  cancel.current = onEscape;
  useEffect(() => {
    // keep the focus inside while it is open, and take Esc and Tab at the document so they work after a click on the text
    const onFocus = (e: FocusEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) first.current?.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // An Escape that ends an input method's composition (a Thai, Japanese or Chinese word being typed in the look editor's
        // name) belongs to the input method: it drops the word and leaves the dialog as it is.
        if (composing(e)) return;
        e.preventDefault();
        e.stopPropagation();
        cancel.current();
        return;
      }
      if (e.key !== "Tab" || !box.current) return;
      const els = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!els.length) return;
      const head = els[0];
      const tail = els[els.length - 1];
      const at = document.activeElement;
      const inside = !!at && box.current.contains(at);
      if (e.shiftKey && (at === head || !inside)) {
        e.preventDefault();
        tail.focus();
      } else if (!e.shiftKey && (at === tail || !inside)) {
        e.preventDefault();
        head.focus();
      }
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [box, first]);
}

export function ConfirmDialog({ title, testId, onCancel, children, buttons, footClass }: { title: string; testId: string; onCancel: () => void; children: ReactNode; buttons: (primary: React.RefObject<HTMLButtonElement | null>) => ReactNode; /** more classes for the row of buttons (a card with three answers wraps them) */ footClass?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useDialogFocus(box, primary, onCancel);
  return createPortal(
    <div
      className="upd-veil"
      data-testid={`${testId}-veil`}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // Stop the browser's default mousedown focus clear so focus stays on the dialog while busy or returns cleanly to the opener.
        e.preventDefault();
        onCancel();
      }}
    >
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
