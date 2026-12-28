// The sidebar's three small menus (item 323): the workspace switcher under the workspace's name, More's five pages and the
// account menu over the person's name. Each is a menu button and a menu (the design system's Menu: it arrives with a 4px Arrive
// and leaves with a short fade, items are verbs, and anything that needs a choice ends in "…"). They share this one piece so
// the three behave alike:
//
//  - Opening puts the focus on the first item, or on the ticked one in a list of choices (the workspace shown, the language in
//    use): a menu remembers nothing else (more.md, "Open More").
//  - Up and Down move round the items, Home and End jump, Enter and Space press the focused one (they are buttons).
//  - Escape closes it and gives the focus back to its button; Tab closes it and lets the focus go on; a press outside closes it.
//  - It opens towards the room there is: down from the top of the sidebar, up from its foot, and never past the window.
//
// The shop switcher's keys (ShopSwitcher.tsx `moveIn`) are the same rules this menu follows; RowMenu.tsx keeps its own, since a row
// menu opens at a pointer.
import { useEffect, useId, useRef, useState, type ReactNode, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useLeaving } from "../ui/leave";
import { moveIn } from "./ShopSwitcher";

/** What a menu item is in the markup: a menu's own buttons, enabled or not (a disabled item is skipped by the keys). */
const ITEMS = '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]:not([aria-disabled="true"])';

/** The item the focus starts on when a menu opens: the ticked choice when there is one, else the first. */
export function startAt(items: readonly { checked?: boolean }[]): number {
  const at = items.findIndex((i) => i.checked);
  return at === -1 ? 0 : at;
}

export interface SidePopProps {
  /** The button's own contents (an icon and a word, a name and its initial). */
  button: ReactNode;
  /** The button's class, test id and accessible name. */
  className: string;
  testId: string;
  label: string;
  /** A tooltip for the button, when its words do not say all it does. */
  title?: string;
  /** `aria-current="page"` on the button: one of the menu's pages is open (More), or Settings is (the account). */
  current?: boolean;
  /** The menu's accessible name and test id. */
  menuLabel: string;
  menuTestId: string;
  /** Down from the top of the sidebar, or up from its foot. */
  side: "down" | "up";
  /** The menu's items, given a function that closes the menu (and gives the focus back to the button when `back`). */
  children: (close: (back?: boolean) => void) => ReactNode;
  /** Optional non-menu explanatory note rendered inside the popover after `role="menu"` and linked via `aria-describedby`. */
  footer?: ReactNode;
  /** Told when the menu opens or closes, for a parent that draws the button differently while it is open. */
  onOpenChange?: (open: boolean) => void;
  /** Drawn open at first: for the unit tests, which draw with react-dom/server and so cannot press the button. */
  startOpen?: boolean;
}

export function SidePop(p: SidePopProps) {
  const [open, setOpen] = useState(p.startOpen ?? false);
  const { drawn, leaving } = useLeaving(open);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const footerId = useId();
  const tell = useRef(p.onOpenChange);
  tell.current = p.onOpenChange;

  const close = (back = false) => {
    setOpen(false);
    tell.current?.(false);
    if (back) button.current?.focus();
  };

  // A press anywhere outside the menu and its button closes it, as a menu does; the focus stays where the press put it.
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) {
        setOpen(false);
        tell.current?.(false);
      }
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  // Opening focuses the ticked item or the first, so the keys start from it.
  useEffect(() => {
    if (!open) return;
    const items = [...(menu.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    items[startAt(items.map((el) => ({ checked: el.getAttribute("aria-checked") === "true" })))]?.focus();
  }, [open]);

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      // the app's own Escape (closing a page, a selection) must not also run
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === "Tab") {
      close(false);
      return;
    }
    const items = [...(menu.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    if (!items.length) return;
    const to = moveIn(e.key, Math.max(0, items.indexOf(document.activeElement as HTMLElement)), items.length);
    if (to === null) return;
    e.preventDefault();
    items[to]?.focus();
  };

  return (
    <div className={`sb-popwrap sb-popwrap-${p.side}`}>
      <button
        ref={button}
        type="button"
        className={p.className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={p.label}
        aria-current={p.current ? "page" : undefined}
        title={p.title}
        onClick={() => {
          setOpen((o) => !o);
          tell.current?.(!open);
        }}
        onKeyDown={(e) => {
          // Down (from the top) or Up (from the foot) opens the menu too, as a menu button's arrow does
          if ((e.key === "ArrowDown" && p.side === "down") || (e.key === "ArrowUp" && p.side === "up")) {
            e.preventDefault();
            setOpen(true);
            tell.current?.(true);
          }
        }}
        data-testid={p.testId}
      >
        {p.button}
      </button>
      {drawn &&
        (p.footer ? (
          <div
            ref={menu}
            className={`sb-pop sb-pop-${p.side}`}
            onKeyDown={onKey}
            data-testid={p.menuTestId}
            {...(leaving ? { "data-leaving": "", inert: true, "aria-hidden": true } : {})}
          >
            <div id={id} className="sb-pop-menu" role="menu" aria-label={p.menuLabel} aria-describedby={footerId}>
              {p.children(close)}
            </div>
            <div id={footerId} className="sb-pop-foot">
              {p.footer}
            </div>
          </div>
        ) : (
          <div
            ref={menu}
            id={id}
            className={`sb-pop sb-pop-${p.side}`}
            role="menu"
            aria-label={p.menuLabel}
            onKeyDown={onKey}
            data-testid={p.menuTestId}
            {...(leaving ? { "data-leaving": "", inert: true, "aria-hidden": true } : {})}
          >
            {p.children(close)}
          </div>
        ))}
    </div>
  );
}
