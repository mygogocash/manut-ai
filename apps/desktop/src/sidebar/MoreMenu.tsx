// More, at the foot of the sidebar (more.md, "Open More"; item 323): five destinations in one small menu, so the sidebar stays
// as short as a chat app's. Artifacts and Customize were rows of the menu before; Activity was reached from History, and
// Automations from Customize, and both still are; Machines is Settings' page of the machines this desktop pairs with. Each item
// opens its page in the main column, and More stays lit while one of them is open. A helper's menu leaves out the pages that
// are the owner's alone (`moreEntries`).
import { t, type Key } from "../i18n";
import { Icon, type IconName } from "../ui/icons";
import { moreEntries, type MoreEntry } from "./menu";
import { SidePop } from "./SidePop";

const WORDS: Record<MoreEntry, Key> = {
  artifacts: "menu.artifacts",
  customize: "menu.customize",
  activity: "menu.activity",
  automations: "menu.automations",
  machines: "menu.machines",
};

/** Each entry's drawing: Artifacts and Customize keep the ones their pages' empty states use (menuIcons.tsx), Activity the clock
 *  History's activity log had, Automations the turning arrow, Machines the drive its entry in Settings' list has (settings/pages.ts),
 *  since both open the one page. */
export const MORE_ICON: Record<MoreEntry, IconName> = {
  artifacts: "panels",
  customize: "sliders",
  activity: "clock",
  automations: "rotate-cw",
  machines: "hard-drive",
};

export interface MoreMenuProps {
  /** The person only helps at the shop shown. */
  helper: boolean;
  /** One of More's pages fills the main column: More is lit (menu.ts `currentRow`). */
  lit: boolean;
  /** The entry whose page is open, for its `aria-current` in the menu; null when none is. */
  current: MoreEntry | null;
  onOpen: (entry: MoreEntry) => void;
  /** For the unit tests: drawn open. */
  startOpen?: boolean;
}

export function MoreMenu(p: MoreMenuProps) {
  return (
    <SidePop
      className="nav"
      testId="menu-more"
      label={t("menu.more")}
      current={p.lit}
      menuLabel={t("menu.more")}
      menuTestId="more-menu"
      side="up"
      startOpen={p.startOpen}
      button={
        <>
          <Icon name="grid" />
          <span className="nav-t">{t("menu.more")}</span>
        </>
      }
    >
      {(close) =>
        moreEntries(p.helper).map((e) => (
          <button
            key={e}
            type="button"
            role="menuitem"
            className="sb-mi"
            aria-current={p.current === e ? "page" : undefined}
            onClick={() => {
              close(false);
              p.onOpen(e);
            }}
            data-testid={`menu-${e}`}
          >
            <Icon name={MORE_ICON[e]} />
            <span className="sb-mi-n">{t(WORDS[e])}</span>
          </button>
        ))
      }
    </SidePop>
  );
}
