// The one anchored popover (moved here from apps/desktop/src/ui/Popover.tsx in item 321, which passes it on): render it
// inside a `position: relative` wrapper next to its trigger. It closes on an outside click and on Escape, and `onClose`
// gets which one, so a trigger can take focus back on Escape. It arrives with a short Rise and, once closed, fades out
// where it stands (inert, showing what it showed last) before it leaves the page (controls.css `.ui-pop`, leave.ts).
// The kit's Menu is this popover with `role="menu"`.
import { useEffect, useLayoutEffect, useRef, useState, type AriaRole, type KeyboardEventHandler, type ReactNode } from "react";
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
  /** Keeps it inside the window (opt-in, so the other uses stay as they are): it opens on the side with room, flips when the
   *  other side has more, caps its height to the room left and scrolls inside, and shifts sideways only as far as it must.
   *  It is measured against its offset parent (the trigger's wrapper), again when the window or the popover's own size changes. */
  fit?: boolean | undefined;
}

/** The air a fitted popover keeps from the window's edge, in CSS px. */
export const FIT_MARGIN = 8;
/** The gap `.ui-pop-top` and `.ui-pop-bottom` leave between the trigger and the popover (controls.css), in CSS px. */
const FIT_GAP = 6;
/** Open popovers in the order they opened, so Escape closes only the newest when more than one is open. */
const openPopovers: symbol[] = [];

export function Popover({ open, onClose, children, align = "right", side: wantSide = "bottom", width = 248, className, label, role = "dialog", onKeyDown, id, testId, fit }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { drawn, leaving } = useLeaving(open);
  // the side a fitted popover opens on (the asked one unless the other has more room)
  const [fitSide, setFitSide] = useState<"top" | "bottom">(wantSide);
  const side = fit ? fitSide : wantSide;
  // what it showed while open, so a parent that draws nothing once closed does not empty a popover that is fading
  const shown = useRef(children);
  if (open) shown.current = children;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const mine = Symbol("popover");
    openPopovers.push(mine);
    const onDown = (e: MouseEvent) => {
      const el = ref.current;
      const anchor = el?.parentElement;
      if (el && anchor && !anchor.contains(e.target as Node)) onCloseRef.current("outside");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Only the newest open popover handles Escape so the topmost overlay closes first.
      if (openPopovers[openPopovers.length - 1] !== mine) return;
      // Consume Escape before it reaches window shortcuts (such as Stop for a running answer).
      e.preventDefault();
      onCloseRef.current("escape");
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      const at = openPopovers.lastIndexOf(mine);
      if (at >= 0) openPopovers.splice(at, 1);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!fit || !open || !drawn || !el) return;
    const place = () => {
      const anchor = (el.offsetParent ?? el.parentElement) as HTMLElement | null;
      if (!anchor) return;
      // measured as the popover would be unconstrained, so a window that has grown gives its height back
      el.style.maxHeight = "";
      el.style.overflowY = "";
      el.style.left = "";
      el.style.right = "";
      const a = anchor.getBoundingClientRect();
      const h = el.offsetHeight;
      const w = el.offsetWidth;
      const above = a.top - FIT_GAP - FIT_MARGIN;
      const below = window.innerHeight - a.bottom - FIT_GAP - FIT_MARGIN;
      const other = wantSide === "top" ? below : above;
      const room = wantSide === "top" ? above : below;
      const flip = h > room && other > room;
      const chosen: "top" | "bottom" = flip ? (wantSide === "top" ? "bottom" : "top") : wantSide;
      setFitSide((cur) => (cur === chosen ? cur : chosen));
      const roomChosen = flip ? other : room;
      if (h > roomChosen) {
        el.style.maxHeight = `${Math.max(0, Math.floor(roomChosen))}px`;
        el.style.overflowY = "auto";
      }
      // sideways: from the chip's own edge, moved only as far as the window needs
      const x0 = align === "left" ? a.left : a.right - w;
      const x = Math.max(FIT_MARGIN, Math.min(x0, window.innerWidth - FIT_MARGIN - w));
      const shift = Math.round(x - x0);
      if (shift !== 0) {
        if (align === "left") el.style.left = `${shift}px`;
        else el.style.right = `${-shift}px`;
      }
    };
    place();
    window.addEventListener("resize", place);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(el);
    return () => {
      window.removeEventListener("resize", place);
      ro?.disconnect();
    };
  }, [fit, open, drawn, wantSide, align]);
  if (!drawn) return null;
  return (
    <div
      ref={ref}
      id={id}
      role={role}
      aria-label={label}
      className={`ui-pop ui-pop-${side} ui-pop-${align}${className ? ` ${className}` : ""}`}
      style={fit ? { width, maxWidth: `calc(100vw - ${FIT_MARGIN * 2}px)` } : { width }}
      onKeyDown={onKeyDown}
      data-testid={testId}
      {...(leaving ? { "data-leaving": "", inert: true, "aria-hidden": true } : {})}
    >
      {leaving ? shown.current : children}
    </div>
  );
}
