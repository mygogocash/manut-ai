// A small confirm dialog over the app: a title, a body, and the buttons the caller draws. The focus starts on the `primary` button
// (the one that is safe), Tab stays inside, and Esc runs `onCancel`. When closed with `open={false}`, the veil and box fade out
// in place over Leave (`--move-fade-out`, 150 ms) while inert and click-through, and focus plus Tab/Escape release immediately as
// the fade begins. The Update button's own confirm (sidebar/UpdateConfirm.tsx) draws the same classes; this one is for a card
// whose words and buttons are its caller's (the terminal helper's quit card and its Stop everything, item 153f).
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { composing } from "../lib/ime";
import { useLeaving } from "./leave";

const useIsoLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

// A radio group is one stop for Tab, at its chosen radio, so only that one counts among the dialog's first and last.
const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]):not([type='radio']), input[type='radio']:checked:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** Keeps the keyboard inside an open dialog (`box`): the focus starts on `first` and goes back to it when it wanders out, Tab
 *  and Shift+Tab go round the dialog's own controls, and Esc runs `onEscape`. A caller that names another `first` while the
 *  dialog is open (the look editor's Keep editing while it asks) moves the focus there. When the dialog closes (`active` turns
 *  false) or unmounts, Tab/Escape release at once and the focus goes back to what held it before it opened, even if the dialog
 *  stays mounted to fade out. ConfirmDialog keeps its card this way, and the look editor (pages/LookEditor.tsx) its own. */
export function useDialogFocus(
  box: RefObject<HTMLElement | null>,
  first: RefObject<HTMLElement | null>,
  onEscape: () => void,
  active = true,
) {
  const activeRef = useRef(active);
  activeRef.current = active;
  const cancel = useRef(onEscape);
  cancel.current = onEscape;

  useEffect(() => {
    if (!active) return;
    // What held focus is read once as the dialog opens, and given focus back as soon as `active` turns false or the dialog
    // unmounts so a keyboard user is never trapped for the duration of a fade-out. Runs in a passive effect so cleanup
    // restores focus after React's commit-time selection restoration, even when the dialog stays mounted to fade out.
    const boxEl = box.current;
    const held = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const before = held === document.body ? null : held;
    return () => {
      if (before?.isConnected) {
        before.focus();
      } else if (document.activeElement instanceof HTMLElement && boxEl?.contains(document.activeElement)) {
        // When nothing held focus before opening (e.g. a WebKit mouse click) and the dialog stays mounted to fade,
        // blur the leaving control immediately so focus drops to body (matching an immediate unmount) instead of
        // remaining inside an inert fading dialog.
        document.activeElement.blur();
      }
    };
  }, [active, box]);

  // The focus moves to `first`, and to each control named after it, only once the effect above has read what held it: effects
  // run in the order they are written, so this one must stay below that one.
  useEffect(() => {
    if (!active) return;
    first.current?.focus();
  }, [active, first]);

  useEffect(() => {
    if (!active) return;
    // keep the focus inside while it is open
    const onFocus = (e: FocusEvent) => {
      if (!activeRef.current) return;
      if (box.current && !box.current.contains(e.target as Node)) first.current?.focus();
    };
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("focusin", onFocus);
    };
  }, [active, box, first]);

  useIsoLayoutEffect(() => {
    if (!active) return;
    // Take Esc and Tab synchronously before paint so reopening a dialog while its previous fade is still mounted never
    // leaves a frame where Escape passes through unheard.
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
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
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [active, box]);
}

export interface ConfirmDialogProps {
  /** Whether the dialog is open. Defaults to `true` for conditionally mounted callers; keeping the component mounted and
   *  toggling `open` plays the 150 ms Leave fade-out while releasing focus and clicks underneath immediately. */
  open?: boolean;
  title: string;
  testId: string;
  onCancel: () => void;
  children: ReactNode;
  buttons: (primary: RefObject<HTMLButtonElement | null>) => ReactNode;
  /** more classes for the row of buttons (a card with three answers wraps them) */
  footClass?: string;
}

export function ConfirmDialog({ open = true, title, testId, onCancel, children, buttons, footClass }: ConfirmDialogProps) {
  const { drawn, leaving, opened } = useLeaving(open);
  const box = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  // Keep what was shown while open so a caller whose state cleared on close does not empty the fading card.
  const snap = useRef({ title, testId, children, buttons, footClass });
  if (open) snap.current = { title, testId, children, buttons, footClass };
  useDialogFocus(box, primary, onCancel, open);
  if (!drawn) return null;
  const shown = leaving ? snap.current : { title, testId, children, buttons, footClass };
  const blockLeaving = leaving
    ? (e: { preventDefault: () => void; stopPropagation: () => void }) => {
        e.preventDefault();
        e.stopPropagation();
      }
    : undefined;
  return createPortal(
    <div
      key={opened}
      className="upd-veil"
      data-testid={leaving ? `${shown.testId}-veil-leaving` : `${shown.testId}-veil`}
      {...(leaving ? { "data-leaving": "", inert: true, "aria-hidden": true } : {})}
      style={leaving ? { animation: "var(--anim-leave)", pointerEvents: "none" } : undefined}
      onClickCapture={blockLeaving}
      onMouseDownCapture={blockLeaving}
      onKeyDownCapture={blockLeaving}
      onMouseDown={(e) => {
        if (leaving || e.target !== e.currentTarget) return;
        // Stop the browser's default mousedown focus clear so focus stays on the dialog while busy or returns cleanly to the opener.
        e.preventDefault();
        onCancel();
      }}
    >
      <div
        ref={box}
        className="upd-dlg"
        role={leaving ? undefined : "alertdialog"}
        aria-modal={leaving ? undefined : "true"}
        aria-labelledby={leaving ? undefined : `${shown.testId}-t`}
        aria-describedby={leaving ? undefined : `${shown.testId}-b`}
        data-testid={leaving ? `${shown.testId}-leaving` : shown.testId}
        {...(leaving ? { "data-leaving": "" } : {})}
      >
        <h2 id={leaving ? undefined : `${shown.testId}-t`} className="upd-dlg-t">
          {shown.title}
        </h2>
        <div id={leaving ? undefined : `${shown.testId}-b`} className="upd-dlg-b">
          {shown.children}
        </div>
        <div className={`upd-dlg-f${shown.footClass ? ` ${shown.footClass}` : ""}`}>{shown.buttons(primary)}</div>
      </div>
    </div>,
    document.body,
  );
}
