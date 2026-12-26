// The menu (the design system's Menu; the board's "Menu item" row): the "···" on a row and the account menu. It is the
// kit's Popover with `role="menu"`, so it arrives with the short Rise and leaves with the fade as every overlay does.
//
// Its items are verbs, and one that leaves the app or needs a choice ends in "…". Delete is last, red, after a line,
// wherever the caller put it, and it says it opens a dialog (aria-haspopup): it always asks before it deletes, so its
// `onSelect` opens the ask and never deletes by itself. Shortcuts sit at the right in the mono face.
//
// The keys are the menu button's (WAI-ARIA): Enter, Space or Down on the trigger open it on the first item and Up on the
// last; in it the arrows move and wrap, Home and End go to the ends, a letter goes to the next item that starts with
// it, Enter or Space picks, Escape closes it and gives the trigger its focus back, and Tab closes it and moves on. An
// unavailable item can still be reached, so its reason is read, but it cannot be picked.
//
// A menu may also pick one of several (item 382b: who gets what is typed on Home). Its items then say whether they are the one
// (`checked`): they are read as a choice of one, the picked one has a tick, and the menu opens on it. An item may have a quiet line
// under its label, which is read as its description, so its name stays the word it is found by. Such a list can change while it is open (the
// people of a team): an item with a `key` of its own stays the same control through a new name or place, and the focus of one that goes is
// given to the one that took its place.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CheckIcon } from "./marks";
import { Popover } from "./Popover";

export interface MenuItem {
  /** What tells it from the others while the list changes under an open menu. Left out where the list is fixed. */
  key?: string | undefined;
  /** A verb: "Rename", "Move to…"; or, in a menu that picks one of several, the name of one of them. */
  label: string;
  /** A quiet line under the label: what picking it means, or why it cannot be picked now. */
  line?: string | undefined;
  /** In a menu that picks one of several: whether this is the one picked now. */
  checked?: boolean | undefined;
  onSelect: () => void;
  /** Shown at the right in the mono face: "⌘R". */
  shortcut?: string | undefined;
  /** Deleting: last, red, after a line. Its onSelect opens the ask. */
  danger?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Why it can't be picked now, read with it and shown as its tooltip. */
  why?: string | undefined;
  icon?: ReactNode;
  testId?: string | undefined;
  /** Its own data attributes, for a host that finds the control by one wherever it is drawn (`data-choice` on an approval). */
  data?: Readonly<Record<`data-${string}`, string>> | undefined;
}

export interface MenuProps {
  /** What the menu is for, read as its name and the trigger's: "Chat actions". */
  label: string;
  items: MenuItem[];
  /** The trigger's face: the "···" icon, or words with `words`. */
  children: ReactNode;
  /** The trigger shows words (a quiet button) rather than an icon (a square named by `label`). */
  words?: boolean | undefined;
  /** The host's own class for a trigger with words, in place of the kit's quiet button: a chip in a bar of chips. */
  triggerClass?: string | undefined;
  /** The tip of a trigger with words, whose name is those words. */
  hint?: string | undefined;
  side?: "top" | "bottom" | undefined;
  align?: "left" | "right" | undefined;
  /** px, or any CSS width; as wide as its items when not given */
  width?: number | string | undefined;
  /** Keeps the menu inside the window (Popover.tsx `fit`). */
  fit?: boolean | undefined;
  testId?: string | undefined;
}

const KEYS_THAT_OPEN = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

const itemsIn = (list: HTMLElement | null) => [...(list?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? [])];

export function Menu(p: MenuProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // which item takes the focus once the menu is drawn: the picked one, or the first where none is, and with Up on the trigger the last
  const land = useRef<"first" | "last">("first");
  const menuId = useId();
  const ordered = [...p.items.filter((i) => !i.danger), ...p.items.filter((i) => i.danger)];
  const lineAt = ordered.findIndex((i) => i.danger);

  const items = () => itemsIn(list.current);
  // where in the list the focus is, for when the item that has it goes; -1 when it is elsewhere
  const at = useRef(-1);
  useLayoutEffect(() => {
    if (!open) at.current = -1;
    if (at.current < 0) return;
    const all = itemsIn(list.current);
    const on = all.indexOf(document.activeElement as HTMLElement);
    if (on >= 0) at.current = on;
    else if (document.activeElement === document.body) all[Math.min(at.current, all.length - 1)]?.focus();
  });

  useEffect(() => {
    if (!open) return;
    const all = itemsIn(list.current);
    (land.current === "last" ? all[all.length - 1] : (all.find((i) => i.getAttribute("aria-checked") === "true") ?? all[0]))?.focus();
  }, [open]);

  const close = (back: boolean) => {
    setOpen(false);
    if (back) trigger.current?.focus();
  };

  const pick = (i: MenuItem) => {
    if (i.disabled || i.why !== undefined) return;
    close(true);
    i.onSelect();
  };

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open || !KEYS_THAT_OPEN.has(e.key)) return;
    e.preventDefault();
    land.current = e.key === "ArrowUp" ? "last" : "first";
    setOpen(true);
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      all[(n + all.length) % all.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? -1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
    else if (e.key === "Tab") setOpen(false);
    else if (e.key.length === 1 && e.key.trim() && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const k = e.key.toLocaleLowerCase();
      for (let s = 1; s <= all.length; s++) {
        const label = ordered[(at + s) % all.length]?.label;
        if (label?.trim().toLocaleLowerCase().startsWith(k)) {
          go(at + s);
          break;
        }
      }
    }
  };

  return (
    <span className="k-menu-wrap">
      <button
        ref={trigger}
        type="button"
        className={p.words ? (p.triggerClass ?? "k-btn k-quiet") : "ui-ib k-icon"}
        aria-label={p.words ? undefined : p.label}
        title={p.words ? p.hint : p.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          land.current = "first";
          setOpen((o) => !o);
        }}
        onKeyDown={onTriggerKey}
        data-testid={p.testId}
      >
        {p.children}
      </button>
      <Popover
        open={open}
        onClose={(why) => close(why === "escape")}
        role="menu"
        label={p.label}
        id={menuId}
        side={p.side ?? "bottom"}
        align={p.align ?? "right"}
        width={p.width ?? "max-content"}
        fit={p.fit}
        className="k-menu"
        onKeyDown={onMenuKey}
        testId={p.testId ? `${p.testId}-menu` : undefined}
      >
        <div ref={list} className="k-menu-list" onFocus={(e) => (at.current = items().indexOf(e.target))}>
          {/* one flat list: a list within it would be told apart by its place, and an item would not keep itself through a new one */}
          {ordered.flatMap((i, n) => {
            const off = Boolean(i.disabled) || i.why !== undefined;
            const id = `${menuId}-${n}`;
            return [
              n === lineAt && n > 0 ? <hr key="line" className="k-menu-line" /> : null,
              <button
                key={i.key ?? `${n}:${i.label}`}
                {...i.data}
                type="button"
                role={i.checked === undefined ? "menuitem" : "menuitemradio"}
                aria-checked={i.checked}
                {...(i.line === undefined ? {} : { "aria-labelledby": id, "aria-describedby": `${id}-line` })}
                tabIndex={-1}
                className="k-mi"
                data-danger={i.danger ? "" : undefined}
                aria-disabled={off || undefined}
                aria-haspopup={i.danger ? "dialog" : undefined}
                title={i.why}
                onClick={() => pick(i)}
                data-testid={i.testId}
              >
                {i.icon}
                {i.line === undefined ? (
                  <span>{i.label}</span>
                ) : (
                  <span className="k-mi-two">
                    <span id={id}>{i.label}</span>
                    <span id={`${id}-line`} className="k-mi-line">
                      {i.line}
                    </span>
                  </span>
                )}
                {i.shortcut ? <kbd>{i.shortcut}</kbd> : null}
                {/* the tick keeps its place on every item of a choice, so no name moves as the pick does */}
                {i.checked === undefined ? null : (
                  <span className="k-mi-tick" aria-hidden="true">
                    {i.checked ? <CheckIcon /> : null}
                  </span>
                )}
              </button>,
            ];
          })}
        </div>
      </Popover>
    </span>
  );
}
