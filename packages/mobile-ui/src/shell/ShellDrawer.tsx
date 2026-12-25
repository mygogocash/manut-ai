// A drawer of plain rows for a host whose drawer is not the phone's list of Mac chats (item 336): the web's `/app/` behind
// its switch, whose rows are its own views. It draws with the phone drawer's classes (frame.css) and keeps that drawer's
// rules (frame/Drawer.tsx): over the page on a phone, closed by its Close button, Escape, a tap outside or a swipe to the
// left, inert while shut, Tab kept inside while open; beside the page on a tablet, where the shell makes it inert under a
// sheet or modal.
import { BrandMark, Button } from "@manut/ui-kit";
import { useEffect, useRef, type ReactNode } from "react";
import { keepTab } from "../frame/AskSheet";
import { useSwipe } from "../frame/hooks";
import { CloseIcon } from "../frame/icons";

export interface DrawerRow {
  id: string;
  label: string;
  icon: ReactNode;
  current: boolean;
  /** A count beside the row (what waits), or nothing. */
  badge?: number;
  /** The row's name for a screen reader, where its words alone would not say enough (a count). */
  name?: string;
  onClick: () => void;
}

export function ShellDrawer({
  words,
  brand,
  rows,
  modal,
  open,
  close,
  id,
  onCollapse,
  collapseLabel,
  headerExtra,
  sectionExtra,
  footerExtra,
}: {
  words: { menu: string; closeMenu: string };
  brand: string;
  rows: readonly DrawerRow[];
  /** Over the page, on a phone; beside it on a tablet. */
  modal: boolean;
  open: boolean;
  close: () => void;
  id: string;
  onCollapse?: () => void;
  collapseLabel?: string;
  headerExtra?: ReactNode;
  sectionExtra?: ReactNode;
  footerExtra?: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const swipe = useSwipe((way) => {
    if (modal && open && way === "close") close();
  });
  useEffect(() => {
    if (modal && open) panel.current?.querySelector<HTMLElement>(".pf-row")?.focus();
  }, [modal, open]);
  const nav = (
    <nav aria-label={words.menu} className="pf-nav">
      <div className="pf-dhead">
        <BrandMark />
        <span className="pf-dname">{brand}</span>
        {modal ? (
          <Button kind="icon" label={words.closeMenu} onClick={close} testId="shell-drawer-close">
            <CloseIcon />
          </Button>
        ) : onCollapse ? (
          <Button kind="icon" label={collapseLabel ?? words.closeMenu} onClick={onCollapse} testId="shell-drawer-collapse">
            <CloseIcon />
          </Button>
        ) : null}
      </div>
      {headerExtra}
      <ul className="pf-rows">
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="pf-row"
              aria-current={row.current ? "page" : undefined}
              aria-label={row.name}
              data-waiting={row.badge ? "" : undefined}
              data-testid={`shell-row-${row.id}`}
              onClick={row.onClick}
            >
              <span className="pf-row-icon">{row.icon}</span>
              <span className="pf-row-main">
                <span className="pf-row-title">{row.label}</span>
              </span>
              {row.badge ? <span className="pf-badge">{row.badge}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {sectionExtra}
      {footerExtra && <div className="pf-rows-end">{footerExtra}</div>}
    </nav>
  );
  if (!modal) {
    return (
      <div id={id} className="pf-drawer side" data-testid="shell-drawer">
        {nav}
      </div>
    );
  }
  return (
    <>
      <div className="pf-scrim" data-open={open} aria-hidden="true" onClick={close} data-testid="shell-drawer-scrim" />
      <div
        id={id}
        ref={panel}
        className="pf-drawer modal"
        data-open={open}
        role="dialog"
        aria-modal={open || undefined}
        aria-label={words.menu}
        aria-hidden={!open || undefined}
        inert={!open || undefined}
        data-testid="shell-drawer"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          } else keepTab(e, panel.current);
        }}
        {...swipe}
      >
        {nav}
      </div>
    </>
  );
}
