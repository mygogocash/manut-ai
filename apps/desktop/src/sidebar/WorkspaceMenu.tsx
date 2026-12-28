// The workspace's name at the top of the sidebar, which opens the switcher (account.md, "Switch workspace"; item 323). It
// replaces the switch button that sat at the end of the account row (ShopSwitcher.tsx, whose list rules it keeps): a person in
// several shops picks the one every page shows, with a tick on the current one and their role in each ("Helper"), then
// New workspace…, which opens Make your shop in Settings › Developer, where a shop is made today (docs/several-shops.md). A
// person in one shop sees it ticked and New workspace…, as the flow's "One workspace" drawing has it.
//
// What the flow draws that the app does not do yet, left to items of their own (docs/decisions/323-redesign-sidebar.md): a count
// of what waits in each workspace (asks are not kept per shop: Needs you lists every shop's), and switching offline only to a
// workspace opened before. A switch that fails says why through the app's error line, and the shop shown stays as it was.
import { t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { Icon } from "../ui/icons";
import { shopItems, twinRole } from "./ShopSwitcher";
import { SidePop } from "./SidePop";

export interface WorkspaceMenuProps {
  /** The workspace every page shows, by its name ("" when it has none yet). */
  name: string;
  /** The person only helps at it: "Helper" after its name, as the list says too. */
  helping?: boolean;
  /** Every shop of the person's, for the list; empty on a runtime that lists none. */
  list: readonly ShopRow[];
  current: string | null;
  onSwitch: (id: string) => void;
  /** New workspace…: Make your shop, where it is today. */
  onNew: () => void;
  /** For the unit tests: drawn open. */
  startOpen?: boolean;
}

/** The first letter of the workspace's name for its square, or the brand's first letter for one with no name yet. */
export function workspaceInitial(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toLocaleUpperCase() : "M";
}

export function WorkspaceMenu(p: WorkspaceMenuProps) {
  const shown = p.name.trim() || t("shops.yourShop");
  const items = shopItems(p.list, p.current);
  const activeIdx = Math.max(0, items.findIndex((i) => i.current));
  const activeTone = activeIdx % 5 === 0 ? "" : ` sb-ws-av-${activeIdx % 5}`;
  const twin = twinRole(items);
  const told = twin ? `${shown} · ${twin}` : shown;
  return (
    <SidePop
      className="sb-ws"
      // the switcher's own test ids (the button and list ShopSwitcher.tsx drew), so what pressed it there presses it here
      testId="shop-switch"
      label={t("menu.wsLabel", { name: told })}
      // the whole name, for one the top row cuts
      title={told}
      menuLabel={t("shops.menu")}
      menuTestId="shop-menu"
      side="down"
      startOpen={p.startOpen}
      footer={
        <p className="sb-ws-note" data-testid="ws-separate-note">
          {t("shops.separateNote")}
        </p>
      }
      button={
        <>
          <span className={`sb-ws-sq${activeTone}`} aria-hidden="true">
            {workspaceInitial(p.name)}
          </span>
          <span className="sb-ws-n">{shown}</span>
          {/* A shop the person only helps at is marked so where it is named, as the list marks it, and so is one that shares its name with
              another of theirs. */}
          {(twin || p.helping) && (
            <span className="acct-role" data-testid="acct-role">
              {twin ?? t("shops.helper")}
            </span>
          )}
          <Icon name="chevrons-up-down" />
        </>
      }
    >
      {(close) => (
        <>
          {items.map((i, idx) => (
            <button
              key={i.id}
              type="button"
              role="menuitemradio"
              aria-checked={i.current}
              className="sb-mi sb-ws-item"
              onClick={() => {
                close(true);
                if (!i.current) p.onSwitch(i.id);
              }}
              data-testid="shop-item"
            >
              <span className={`sb-ws-av${idx % 5 === 0 ? "" : ` sb-ws-av-${idx % 5}`}`} aria-hidden="true">
                {workspaceInitial(i.name)}
              </span>
              <span className="sb-ws-text">
                <span className="sb-mi-n">{i.name}</span>
                <span className="sb-mi-r">{i.role}</span>
              </span>
              <span className={`sb-ws-rd${i.current ? " on" : ""}`} aria-hidden="true" />
            </button>
          ))}
          {/* With no list from the runtime the workspace shown is still named, ticked, so the menu says where the person is. */}
          {items.length === 0 && (
            <div className="sb-mi sb-ws-item sb-mi-static" role="menuitemradio" aria-checked="true" aria-disabled="true" data-testid="shop-item">
              <span className="sb-ws-av" aria-hidden="true">
                {workspaceInitial(p.name)}
              </span>
              <span className="sb-ws-text">
                <span className="sb-mi-n">{shown}</span>
              </span>
              <span className="sb-ws-rd on" aria-hidden="true" />
            </div>
          )}
          <div className="sb-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="sb-mi"
            onClick={() => {
              close(false);
              p.onNew();
            }}
            data-testid="ws-new"
          >
            <span className="sb-mi-tick" aria-hidden="true">
              <Icon name="plus" />
            </span>
            <span className="sb-mi-n">{t("menu.wsNew")}</span>
          </button>
        </>
      )}
    </SidePop>
  );
}
