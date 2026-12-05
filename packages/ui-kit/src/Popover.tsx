// The one anchored popover (moved here from apps/desktop/src/ui/Popover.tsx in item 321, which passes it on): render it
// inside a `position: relative` wrapper next to its trigger. It closes on an outside click and on Escape, and `onClose`
// gets which one, so a trigger can take focus back on Escape. It arrives with a short Rise and, once closed, fades out
// where it stands (inert, showing what it showed last) before it leaves the page (controls.css `.ui-pop`, leave.ts).
// The kit's Menu is this popover with `role="menu"`.
import { useEffect, useRef, type AriaRole, type KeyboardEventHandler, type ReactNode } from "react";
import { useLeaving } from "./leave";

export interface PopoverProps {
  open: boolean;
  onClose: (why: "escape" | "outside") => void;
  children: ReactNode;
  align?: "left" | "right" | undefined;
  side?: "top" | "bottom" | undefined;
  /** px, or any CSS width (e.g. a `min()` that keeps a menu inside the sidebar) */
  width?: number | string | undefined;
  className?: string | undefined;
  label?: string | undefined;
  /** What the popover is to a screen reader: a dialog unless it is itself a menu or a list. */
  role?: AriaRole | undefined;
  /** Keys pressed inside it (a menu moves between its items with the arrows). */
  onKeyDown?: KeyboardEventHandler<HTMLDivElement> | undefined;
  /** Its id, for the trigger's aria-controls. */
  id?: string | undefined;
  testId?: string | undefined;
}

export function Popover({ open, onClose, children, align = "right", side = "bottom", width = 248, className, label, role = "dialog", onKeyDown, id, testId }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { drawn, leaving } = useLeaving(open);
  // what it showed while open, so a parent that draws nothing once closed does not empty a popover that is fading
  const shown = useRef(children);
  if (open) shown.current = children;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const el = ref.current;
      const anchor = el?.parentElement;
      if (el && anchor && !anchor.contains(e.target as Node)) onClose("outside");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose("escape");
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  if (!drawn) return null;
  return (
    <div
      ref={ref}
      id={id}
      role={role}
      aria-label={label}
      className={`ui-pop ui-pop-${side} ui-pop-${align}${className ? ` ${className}` : ""}`}
      style={{ width }}
      onKeyDown={onKeyDown}
      data-testid={testId}
      {...(leaving ? { "data-leaving": "", inert: true, "aria-hidden": true } : {})}
    >
      {leaving ? shown.current : children}
    </div>
  );
}
