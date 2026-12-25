// The side menu as the chat-first redesign draws it (item 323; docs/design/redesign: the SidebarRow component, screens P3 and
// P13, and the flows chat.md, more.md and account.md): at the top the workspace's name, which opens the switcher
// (WorkspaceMenu.tsx), and the button that hides the menu; then New chat, Manut, Search, Needs you (with the count of open asks)
// and My team; then every chat, grouped by day (ChatList.tsx; while the code mode is open, the lanes in their place,
// MenuLanes.tsx, item 167a); and at the foot what the runtime and this computer add, More (MoreMenu.tsx: Artifacts, Customize,
// Activity, Automations, Machines), Code and the person's name, which opens the account menu (AccountMenu.tsx: Settings,
// Language, Help, Sign out).
//
// Nothing that was here leaves the app: Artifacts and Customize moved into More; History, which listed every chat, is the chat
// list itself now, and its page, with its Archive, kinds and search, opens from ⌘K's Search; the account row's one press to
// Settings is the account menu's first item, and ⌘, still opens Settings anywhere; the shop switcher at the end of the account
// row is the workspace's name at the top. The budget pill, the notice that a shop's place ended, the disk chip, an update and
// the mode line stay at the foot.
//
// menu.ts decides which row is lit. `SideMenu` draws whatever it is given, so tests can draw any state, and `Sidebar` feeds it
// from the app's store.
import { LaterWatcher } from "../chat/box/LaterRows";
import { useMemo, type ReactNode } from "react";
// sidebar.css still styles what the menu's foot carries (the disk chip, the update control), the usage meters the Code
// page shows, and .vh, and sessions.css styles the terminal view and the Code page's list.
import "./sidebar.css";
import "../sessions/sessions.css";
import "./menu.css";
import { t, type Key, type Lang } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { helpedShop, leftWords } from "../lib/shops";
import { can } from "../runtime";
import { startedOrigin, useShowingCache, useSignIn } from "../runtime/link";
import { chatLinkUrl } from "../chat/chatLink";
import { selectAsks, selectSidebarBots, shopName, useStore, viewedShopName, type ShopsState } from "../state/store";
import { useSessions } from "../sessions/sessions";
import { terminalMark } from "../sessions/terminalState";
import { AccountsWatcher } from "../settings/accounts/useAccounts";
import { isDesktop } from "../settings/accounts/native";
import { accountLabel, EMPTY_SHOP } from "../onboarding/shop";
import { currentMore, currentRow, homeBot, recentParts, rowPage, TOP_ROWS, type MoreEntry, type RecentThread, type SideRow } from "./menu";
import { rowStatus } from "../threads/ThreadTree";
import { settledWhy } from "./RowMenu";
import { threadRowKey, useRowMarks } from "./rows";
import { RowsWatcher } from "./RowsWatcher";
import { useInbox } from "./inbox";
import { canRemove, canRename } from "../threads/types";
import { togglePalette } from "../palette/state";
import { useWorkspaceSwitchPlace } from "../palette/workspaceSwitch";
import { openKeySheet } from "../keysheet/state";
import { BrandMark, MenuIcon, SearchGlyph } from "./menuIcons";
import { Icon } from "../ui/icons";
import { DiskChip } from "./DiskChip";
import { ModeLine } from "./ModeLine";
import { UpdateButton } from "./UpdateButton";
import { satangText } from "../pages/job";
import { setSideHidden, useSide } from "./sideState";
import { keyedProps, keyShown, useKeys } from "../app/keyHints";
import { isMacHere, type KeyAction } from "../app/keys";
import { MenuLanesView, useMenuLanes, type MenuLanesProps } from "./MenuLanes";
import { openLane } from "../code/Lanes";
import { MachineRows } from "../machines/MachineRows";
import { ChatList, type RecentItem } from "./ChatList";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { MoreMenu } from "./MoreMenu";
import { AccountMenu } from "./AccountMenu";
import { lookOf } from "@manut/faces";
import { DrawnFace } from "../ui";
import { requestOpenStudio, setActiveCharacterId, useActiveCharacter, useCharacters } from "../runtime/characters";
import { spentKey, useBudget } from "./budget";

export type { RecentItem } from "./ChatList";

/** A row that opens a place (Search opens ⌘K and More its menu, so they are not among these). */
export type PlaceRow = Exclude<SideRow, "search" | "more">;

/** Highest visible number drawn in the Needs you pill (matches the Dock badge cap); higher counts show "99+" while the
 *  button's accessible name keeps the exact count (item 237v). */
const NEEDS_CAP = 99;

/** Visible text of the Needs you count pill: exact up to 99, then "99+". */
const needsCountText = (n: number): string => (n > NEEDS_CAP ? `${NEEDS_CAP}+` : String(n));

const WORDS: Record<Exclude<SideRow, "more">, Key> = {
  new: "menu.newChat",
  manut: "menu.manut",
  search: "nav.search",
  needs: "menu.needs",
  team: "menu.myTeam",
  code: "menu.code",
};

/** The key of a row's action, shown in its tooltip (item 167d). */
const ROW_KEY: Partial<Record<SideRow, KeyAction>> = { search: "search" };

export interface SideMenuProps {
  /** the row lit, or none (a thread, a job, History, Settings) */
  current: SideRow | null;
  /** the entry of More whose page is open, or none */
  more?: MoreEntry | null;
  /** how many asks wait on the person; no count shows at 0 */
  needs: number;
  /** Every chat: pinned ones (`place` "pinned"), the ones in their days, and the ones put away (`place` "settled"). */
  recent: RecentItem[];
  /** The Working group (item 94): chats whose turn runs, when the person turned the group on; nothing is drawn while it is empty. */
  working?: RecentItem[];
  /** The team's chats are still being read. */
  loading?: boolean;
  /** The API cannot be reached: Delete… waits for the connection. */
  offline?: boolean;
  /** Settings is open: the account row is lit */
  settings: boolean;
  /** who the account row names and the initial in its circle (onboarding/shop.ts `accountLabel`); "You" by default */
  account?: { name: string; initial: string };
  /** the workspace the pages show, by name, for the top of the menu */
  workspace?: string;
  /** the shop shown is one the person only helps at: "Helper" beside its name, and More leaves out the owner's pages */
  helping?: boolean;
  /** the person's shops, for the switcher under the workspace's name */
  shops?: { list: readonly ShopRow[]; current: string | null; onSwitch: (id: string) => void };
  /** that the person's place in a shop ended, said above the account row until dismissed */
  notice?: { text: string; dismiss: () => void } | null;
  /** optional compact custom characters roster rendered above chats */
  characters?: ReactNode;
  onRow: (row: PlaceRow) => void;
  onMore?: (entry: MoreEntry) => void;
  onSearch: () => void;
  /** Settings, the account menu's first item */
  onAccount: () => void;
  /** the rest of the account menu: the language in use and its change, the key sheet, Report a problem, and Sign out… while a
   *  sign-in is held */
  lang?: Lang;
  signedIn?: boolean;
  onLanguage?: (lang: Lang) => void;
  onKeySheet?: () => void;
  onReport?: () => void;
  onSignOut?: () => void;
  /** New workspace…, the switcher's last item */
  onNewWorkspace?: () => void;
  /** Hide the whole menu (the owner, 27 Nov 2026); SideShow at the top left brings it back */
  onHide?: () => void;
  /** the menu is hidden: off screen, it takes no focus and no clicks */
  hidden?: boolean;
  /** what the runtime and this computer add above the account row: the disk chip, an update, which data this is */
  foot?: ReactNode;
  /** the shop's AI spend this month against its cap, in integer satang, when the runtime gives them; none draws no pill */
  budget?: Budget | null;
  /** Every project's lanes (item 167a). While Code is lit and a lane is listed they take the place of the chats, which are Manut's;
   *  anywhere else, or with no lane listed, the chats are drawn. */
  lanes?: MenuLanesProps;
  /** The chats of the machines this desktop is connected to, each row marked with its machine (item 108e): a group under the
   *  lanes or the chats, drawn only when there is one. */
  machines?: ReactNode;
}

const noop = () => {};

export function SideMenu({
  current,
  more = null,
  needs,
  recent,
  working = [],
  loading = false,
  offline = false,
  settings,
  account = accountLabel(EMPTY_SHOP),
  workspace = "",
  helping = false,
  shops,
  notice,
  onRow,
  onMore = noop,
  onSearch,
  onAccount,
  lang = "en",
  signedIn = false,
  onLanguage = noop,
  onKeySheet = noop,
  onReport = noop,
  onSignOut = noop,
  onNewWorkspace = noop,
  onHide,
  hidden = false,
  foot,
  budget = null,
  lanes,
  machines,
  characters,
}: SideMenuProps) {
  const showLanes = current === "code" && !!lanes && lanes.groups.length > 0;
  // the person's keys for the buttons that have one, in their tooltips (item 167d)
  const keys = useKeys();
  const keyed = (label: string, a: KeyAction) => keyedProps(label, keyShown(keys, a, isMacHere()));
  const row = (r: Exclude<SideRow, "more">) => {
    const words = t(WORDS[r]);
    const key = ROW_KEY[r];
    const needsLabel = r === "needs" && needs > 0 ? t(needs === 1 ? "menu.needsAriaOne" : "menu.needsAria", { label: words, n: needs }) : undefined;
    return (
      <button
        key={r}
        type="button"
        className="nav"
        aria-current={current === r ? "page" : undefined}
        aria-label={needsLabel}
        {...(key ? keyed(words, key) : {})}
        onClick={() => (r === "search" ? onSearch() : onRow(r))}
        data-testid={`menu-${r}`}
      >
        {/* each row's drawing (menuIcons.tsx); Manut's row has Manut's own mark */}
        {r === "manut" ? <BrandMark size={16} /> : r === "search" ? <SearchGlyph /> : <MenuIcon row={r} />}
        <span className="nav-t">{words}</span>
        {r === "needs" && needs > 0 && (
          <span className="cnt" data-testid="menu-needs-count">
            {needsCountText(needs)}
          </span>
        )}
      </button>
    );
  };
  return (
    <nav className="sb" aria-label={t("menu.label")} data-testid="sidebar" data-select-scope="recent" inert={hidden} aria-hidden={hidden || undefined}>
      <div className="sb-top">
        <WorkspaceMenu name={workspace} helping={helping} list={shops?.list ?? []} current={shops?.current ?? null} onSwitch={shops?.onSwitch ?? noop} onNew={onNewWorkspace} />
        {onHide && (
          <button type="button" className="ib" aria-label={t("side.hide")} {...keyed(t("side.hide"), "sidebar")} onClick={onHide} data-testid="menu-hide">
            <Icon name="panel-left" />
          </button>
        )}
      </div>
      <div className="sb-links">{TOP_ROWS.map((r) => row(r as Exclude<SideRow, "more">))}</div>
      {characters}
      <div className="sb-chats" data-testid="menu-chats">
        {!showLanes && !loading && recent.length === 0 && working.length === 0 && (
          <div className="sb-h" id="menu-recents-h">
            {t("menu.recents")}
          </div>
        )}
        {showLanes && lanes ? <MenuLanesView {...lanes} /> : <ChatList recent={recent} working={working} loading={loading} offline={offline} workspace={shops?.current ?? null} />}
        {machines}
      </div>
      <div className="sb-foot">
        {foot}
        {/* That the person's place in a shop ended, until they dismiss it. */}
        {notice && (
          <div className="sb-shop-note" role="status" data-testid="shop-notice">
            <span className="sb-shop-note-t">{notice.text}</span>
            <button type="button" className="ib" aria-label={t("shops.dismiss")} title={t("shops.dismiss")} onClick={notice.dismiss} data-testid="shop-notice-dismiss">
              <span aria-hidden="true">×</span>
            </button>
          </div>
        )}
        {/* The canvas's plan pill: the AI budget this month, read and never guessed, so it shows only with the runtime's
            numbers. */}
        {budget && <BudgetPill budget={budget} />}
        <MoreMenu helper={helping} lit={current === "more"} current={more} onOpen={onMore} />
        {row("code")}
        <AccountMenu account={account} settings={settings} lang={lang} signedIn={signedIn} onSettings={onAccount} onLanguage={onLanguage} onKeySheet={onKeySheet} onReport={onReport} onSignOut={onSignOut} />
      </div>
    </nav>
  );
}

/** The shop's AI spend this month and its cap, both integer satang (money is never a float). */
export interface Budget {
  spentSatang: number;
  capSatang: number;
}

/** "฿186 of ฿300", the canvas's `.planp` in the menu's foot. Anything that is not two whole, non-negative amounts draws
 *  nothing rather than a guess. */
function BudgetPill({ budget }: { budget: Budget }) {
  const ok = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!ok(budget.spentSatang) || !ok(budget.capSatang)) return null;
  const words = { spent: satangText(budget.spentSatang), cap: satangText(budget.capSatang) };
  return (
    <span className="planp" role="img" aria-label={t("menu.budgetAria", words)} data-testid="menu-budget">
      {t("menu.budget", words)}
    </span>
  );
}

/** The newest shop the person's place in ended and that they have not dismissed, in words, or null. */
export function shopNotice(shops: Pick<ShopsState, "left" | "dismissed">, dismiss: (id: string) => void): { text: string; dismiss: () => void } | null {
  const left = shops.left.find((l) => !shops.dismissed.includes(l.id));
  return left ? { text: leftWords(left), dismiss: () => dismiss(left.id) } : null;
}

/** What each of More's entries opens: its page in the main column, or Settings' page of the machines. */
function openMore(s: ReturnType<typeof useStore>, entry: MoreEntry): void {
  if (entry === "artifacts" || entry === "customize") s.openPage(entry);
  else if (entry === "activity") s.openActivity();
  else if (entry === "automations") s.openAutomations();
  else s.openSettings("machines");
}

export function Sidebar() {
  const side = useSide();
  const s = useStore();
  const sessions = useSessions();
  const members = selectSidebarBots(s).map((b) => b.name);
  const lead = homeBot(s.bots, members);
  const untitled = t("thread.untitled");
  const marks = useRowMarks();
  const inbox = useInbox();
  const offline = useShowingCache();
  const signIn = useSignIn(startedOrigin());
  // every chat, not the newest three: the list is the team's whole history now, drawn fifty at a time (ChatList.tsx)
  const parts = recentParts(s.threads, members, marks, (bot, row) => rowStatus(s, bot, row) === "needs_you", Date.now(), Number.POSITIVE_INFINITY, { working: (bot, row) => rowStatus(s, bot, row) === "running", group: inbox.working });
  const item = (place: RecentItem["place"]) => (r: RecentThread): RecentItem => ({
    key: `${r.bot}:${r.thread}`,
    title: r.title || untitled,
    open: () => void s.openThread(r.bot, r.thread),
    place,
    ts: r.ts,
    rowKey: threadRowKey(r.bot, r.thread),
    working: r.working,
    needs: r.needs,
    why: place === "settled" ? settledWhy(marks[threadRowKey(r.bot, r.thread)]) : null,
    drag: { kind: "thread", bot: r.bot, thread: r.thread },
    ...(canRemove(r) ? { remove: { bot: r.bot, thread: r.thread, title: r.title || untitled } } : {}),
    ...(canRename(r) ? { rename: (title: string) => s.renameThread(r.bot, r.thread, title) } : { renameWhy: t("row.renameTask") }),
    ...linkOf(r),
  });
  // A chat the workspace keeps has a link to copy (item 331b): the web app's hand-off page at the API's own origin, which serves
  // the web app. Practice and a chat of this Mac have none.
  const origin = startedOrigin();
  const linkOf = (r: RecentThread): Pick<RecentItem, "copyLink"> => {
    const url = origin && r.link ? chatLinkUrl(origin, r.link) : null;
    return url ? { copyLink: url } : {};
  };
  const recent = [...parts.pinned.map(item("pinned")), ...parts.recent.map(item(undefined)), ...parts.settled.map(item("settled"))];
  // Manut's row opens the lead's own chat, where its first-week questions and updates arrive; with no team yet (the list read, and no lead in it), New chat's Home
  const go = (row: PlaceRow) => {
    if (row === "manut") {
      // the store decides: a press before the members list has arrived waits for it (state/createStore.ts `openManut`)
      s.openManut();
      return;
    }
    s.openPage(rowPage(row));
  };
  const current = currentRow(s.ui, s.selectedBot, lead);
  // the lanes are read only while the code mode is open, where they are drawn
  const lanes = useMenuLanes(current === "code", !side.hidden);
  // the month's AI spend and cap of the workspace shown, on Connected only, read again after a turn reports a cost (item 247b)
  const budget = useBudget(s.shops.current, spentKey(s.chats));
  const namedShops = useMemo(
    () => s.shops.list.map((r) => ({ ...r, name: shopName(s, r) })),
    // shopName depends on s.ui.shop.shop and each shop row
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [s.shops.list, s.ui.shop.shop],
  );
  const workspaceSwitchPlace = useMemo(
    () => ({ list: namedShops, current: s.shops.current, switchTo: (id: string) => void s.switchShop(id) }),
    // s.switchShop is a stable store action
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [namedShops, s.shops.current],
  );
  useWorkspaceSwitchPlace(workspaceSwitchPlace);
  const currentShopId = s.shops.current ?? "";
  const customChars = useCharacters(currentShopId);
  const activeChar = useActiveCharacter(currentShopId);
  const isHelper = !!helpedShop(s.shops);
  const charactersSection =
    customChars.length > 0 || !isHelper ? (
      <section className="sb-chars" aria-label={t("char.section")} data-testid="sidebar-characters">
        <div className="sb-chars-head">
          <span className="sb-chars-h">{t("char.section")}</span>
          {!isHelper && (
            <button
              type="button"
              className="ib"
              aria-label={t("char.new")}
              title={t("char.new")}
              onClick={() => {
                requestOpenStudio(null);
                s.openPage("team");
              }}
              data-testid="sidebar-char-add"
            >
              <Icon name="plus" />
            </button>
          )}
        </div>
        {customChars.length > 0 && (
          <ul className="sb-chars-list">
            {customChars.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="sb-char-row"
                  aria-current={activeChar?.id === c.id ? "true" : undefined}
                  onClick={() => {
                    setActiveCharacterId(currentShopId, c.id);
                    s.openManut();
                  }}
                  data-testid={`sidebar-char-${c.id}`}
                >
                  <DrawnFace look={lookOf(c.look)} size={18} label="" />
                  <span className="sb-char-name">{c.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    ) : null;
  return (
    <>
      <RowsWatcher />
      <SideMenu
        current={current}
        more={currentMore(s.ui)}
        needs={selectAsks(s).length + sessions.list.filter((r) => terminalMark(r)?.status === "needs_you").length}
        recent={recent}
        working={parts.working.map(item(undefined))}
        // while the start or a switch of shop reads the lists: a member's list that is absent says nothing of it (an offline member's is never
        // asked for, a read that failed does not come back), so it is the store's own state and not read from `threads`
        loading={s.threadsLoading}
        offline={offline}
        settings={s.ui.view === "settings"}
        account={accountLabel({ person: s.ui.shop.person, shop: "" })}
        workspace={viewedShopName(s)}
        helping={isHelper}
        shops={{ list: namedShops, current: s.shops.current, onSwitch: (id) => void s.switchShop(id) }}
        notice={shopNotice(s.shops, s.dismissShopNotice)}
        characters={charactersSection}
        onRow={go}
        onMore={(entry) => openMore(s, entry)}
        onSearch={() => togglePalette()}
        onHide={() => setSideHidden(true)}
        hidden={side.hidden}
        onAccount={() => s.openSettings()}
        lang={s.ui.lang}
        signedIn={signIn?.kind === "signed_in"}
        onLanguage={(l) => s.setLanguage(l)}
        onKeySheet={() => openKeySheet()}
        onReport={() => s.openSettings("report")}
        // the sign-out is Settings › Developer's, the one place it is done today
        onSignOut={() => s.openSettings("developer")}
        // Make your shop, in Settings › Developer (docs/several-shops.md, "A shop its owner makes")
        onNewWorkspace={() => s.openSettings("developer")}
        lanes={{ groups: lanes.groups, marks: lanes.marks, open: s.ui.view === "session" ? s.ui.session : null, onOpen: openLane }}
        machines={<MachineRows variant="menu" />}
        budget={budget}
        foot={
          <>
            {/* A chip when the home folder's volume is low on space (src/lib/disk.ts), and nothing while it is fine. */}
            <DiskChip />
            {/* the desktop app's shell keeps the accounts in every mode (item 74); a runtime may keep them too */}
            {(can("accounts") || isDesktop()) && <AccountsWatcher />}
            {/* sends a message kept for when its account's limit resets (item 95) */}
            <LaterWatcher />
            {/* A newer signed release, which shows nothing until in-app updates are turned on (updater.ts). */}
            <UpdateButton />
            {/* Practice mode, or the API host it is connected to: never a guess about which data this is. */}
            <ModeLine onOpen={() => s.openSettings("developer")} />
          </>
        }
      />
    </>
  );
}
