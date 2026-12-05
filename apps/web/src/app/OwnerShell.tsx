// The kit's controls, which the shell's buttons and its screen-reader text (`k-vh`) are drawn with, as the iPhone app loads
// them (apps/phone/src/main.tsx). The app without the shell never loads this chunk, so its pages are as before; the sheet
// styles only the kit's own `k-` and `ui-` classes.
import "@manut/ui-kit/controls.css";
import type { MacBackend } from "@manut/machine-client";
import { Button } from "@manut/ui-kit";
import { MobileHostProvider, useMachines, type HostSettings, type MobileHost, type YourMacProps } from "@manut/mobile-ui";
import {
  HomeIcon,
  MemberFace,
  MobileShell,
  MoreIcon,
  NeedsIcon,
  SearchIcon,
  SearchOverlay,
  SettingsIcon,
  SettingsSheet,
  ShellDrawer,
  useKeyboardInset,
  useWide,
  type DrawerRow,
  type SearchSources,
  type TabId,
} from "@manut/mobile-ui/shell";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { detailOf } from "./asks";
import type { Ask } from "./needs";
import { MacTab } from "./mac/MacTab";
import type { PracticeBackend } from "./mac/practice";
import { isUnknown } from "@manut/approval-core";
import type { AppStrings } from "./strings";

/// The owner's web app in the mobile shell (item 336, Gate G3), loaded only with its switch on (src/app/shellSwitch.ts).
/// It moves the app's five views into the shell's places and changes none of them: Today and Needs you live under Home,
/// Chat under Manut, and Workspaces (the Shops view) and Your machines under More. Items 337 to 340 draw each anew.
///
/// The views stay where the address names them (`#needs`, `#shops`), as without the shell, so a link and the browser's own
/// Back keep working. A view opened from another (Needs you from Home, Workspaces or Your machines from More) has a Back
/// button to the page it came from; the three tabs are roots. Nothing here answers an ask: the request cards answer by
/// their own buttons, through the shop's session and approval-core, exactly as before.

/// Where the shell is: a view of the app, or More, which only the shell has.
export type ShellView = "today" | "needs" | "chat" | "shops" | "mac" | "more";

/// The page each view was opened from, for its Back button. A tab's root has none.
const PARENT: Partial<Record<ShellView, ShellView>> = { needs: "today", shops: "more", mac: "more" };

/// The tab a view belongs to.
export function tabOfView(view: ShellView): TabId {
  return view === "today" || view === "needs" ? "home" : view === "chat" ? "manut" : "more";
}

const go = (view: ShellView) => {
  window.location.hash = view;
};

export interface OwnerShellProps {
  s: AppStrings;
  view: ShellView;
  signedIn: boolean;
  /// How many requests wait, for Home's drawer row.
  waiting: number;
  /// Practice mode's sentence, or null for the real app.
  practice: string | null;
  /// The offline note the app shows over its pages, or nothing.
  notes?: ReactNode;
  /// The view's own content, as the app draws it without the shell. More is the shell's own.
  body: ReactNode;
  mac: { backend: MacBackend; practice: PracticeBackend | null };
  /// The requests that wait, for Search to look through (Search reads what is loaded and asks for nothing).
  asks?: readonly Ask[];
  /// What Settings shows of the person: who is signed in and their workspace, and signing out. Nothing while signed out.
  account?: { name?: string; workspace?: string; signOut?: { run: () => void; busy: boolean; error: string | null } };
}

/// The web's MobileHost: its Your Mac tab, with its own words, backend and Practice mode. No pinned tabs yet (item 335c's
/// store keeps them) and no starting place (the web's pushes open the app on its address).
function webHost(s: AppStrings, backend: MacBackend, practice: PracticeBackend | null): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} now={now} />;
  }
  return { YourMac };
}

/// Settings, with the list of Macs made when it opens: the Macs' status and this browser's Web Push switch are the Your Mac
/// tab's own, read through the same client, so the sheet shows no second truth. It is its own component so the sessions to
/// the Macs are made only while the sheet is up.
function WebSettings({ s, host, mac, close }: { s: AppStrings; host: HostSettings; mac: OwnerShellProps["mac"]; close: () => void }) {
  const machines = useMachines(mac.backend);
  return <SettingsSheet words={s.settings} m={s.mac} host={host} machines={machines} close={close} />;
}

/// What Search looks through on the web: the requests that wait. The web has no chat list or project list of its own yet
/// (the Manut chat is item 338, and the Macs' chats are the phone's), so those groups are empty here, never faked.
function webSources(s: AppStrings, asks: readonly Ask[], open: () => void): SearchSources {
  return {
    waiting: asks.map((ask) => {
      const request = ask.approval.record.request;
      const kind = isUnknown(request.kind) ? request.kind.raw : request.kind;
      const detail = detailOf(request);
      return { id: `${ask.shop.id}\n${request.id}`, title: s.kindTag(kind, detail.operationType), ...(detail.text === undefined ? {} : { text: detail.text }), meta: ask.shop.name, open };
    }),
    chats: [],
    projects: [],
  };
}

/// The app's version, for Settings. The same number the phone app's own settings show (apps/phone/src/version.ts).
const VERSION = "0.1.0";

export function OwnerShell({ s, view, signedIn, waiting, practice, notes, body, mac, asks = [], account }: OwnerShellProps) {
  const w = s.shell;
  const wide = useWide();
  const keyboard = useKeyboardInset();
  const drawerId = useId();
  const [menu, setMenu] = useState(false);
  // Settings or Search, over the page: either is modal, and closing it only closes it.
  const [top, setTop] = useState<"settings" | "search" | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const host = useMemo(() => webHost(s, mac.backend, mac.practice), [s, mac.backend, mac.practice]);
  const drawerOpen = !wide && menu;
  const hostSettings: HostSettings = {
    version: VERSION,
    language: "English",
    ...(account ? { person: { ...(account.name === undefined ? {} : { name: account.name }), ...(account.workspace === undefined ? {} : { workspace: account.workspace }) } } : {}),
    ...(account && signedIn ? { switchWorkspace: () => { setTop(null); go("shops"); } } : {}),
    ...(account?.signOut ? { signOut: account.signOut } : {}),
  };

  // A view opened takes the focus on its title, so a screen reader says where it is, and the drawer closes behind it.
  const first = useRef(true);
  useEffect(() => {
    setMenu(false);
    if (first.current) {
      first.current = false;
      return;
    }
    title.current?.focus();
  }, [view]);
  useEffect(() => {
    if (wide) setMenu(false);
  }, [wide]);

  const titleOf: Record<ShellView, string> = {
    today: w.home,
    needs: s.tabs.needs,
    chat: w.manut,
    shops: w.workspaces,
    mac: s.tabs.mac,
    more: w.more,
  };
  const parent = PARENT[view];
  const onTab = (tab: TabId) => go(tab === "home" ? "today" : tab === "manut" ? "chat" : "more");
  const open = (to: ShellView) => () => {
    setMenu(false);
    go(to);
  };
  const rows: DrawerRow[] = [
    { id: "today", label: w.home, icon: <HomeIcon />, current: view === "today", onClick: open("today") },
    ...(signedIn
      ? [
          {
            id: "needs",
            label: s.tabs.needs,
            icon: <NeedsIcon />,
            current: view === "needs",
            ...(waiting > 0 ? { badge: waiting, name: `${s.tabs.needs}, ${s.needYou(waiting)}` } : {}),
            onClick: open("needs"),
          },
        ]
      : []),
    { id: "chat", label: w.manut, icon: <MemberFace member="manut" size={24} />, current: view === "chat", onClick: open("chat") },
    ...(signedIn ? [{ id: "shops", label: w.workspaces, icon: <MoreIcon />, current: view === "shops", onClick: open("shops") }] : []),
    { id: "mac", label: s.tabs.mac, icon: <MoreIcon />, current: view === "mac", onClick: open("mac") },
    { id: "search", label: s.settings["phone.find.search"], icon: <SearchIcon />, current: false, onClick: () => { setMenu(false); setTop("search"); } },
  ];
  const drawerWords = { menu: w.menu, closeMenu: w.closeMenu };

  const content =
    view === "more" ? (
      <ul className="pf-cards" data-testid="shell-more">
        {signedIn && (
          <li>
            <button type="button" className="pf-card" onClick={open("shops")} data-testid="shell-more-shops">
              <span className="pf-card-title">{w.workspaces}</span>
            </button>
          </li>
        )}
        <li>
          <button type="button" className="pf-card" onClick={open("mac")} data-testid="shell-more-mac">
            <span className="pf-card-title">{s.tabs.mac}</span>
          </button>
        </li>
      </ul>
    ) : (
      body
    );

  return (
    <MobileHostProvider host={host}>
      <MobileShell
        words={w}
        tab={tabOfView(view)}
        onTab={onTab}
        title={titleOf[view]}
        titleRef={title}
        back={parent ? () => go(parent) : null}
        menu={wide ? null : { open: menu, controls: drawerId, onOpen: () => setMenu(true) }}
        action={
          view === "more" ? (
            <Button kind="icon" label={s.settings["phone.set.title"]} className="ps-round" onClick={() => setTop("settings")} testId="shell-settings">
              <SettingsIcon />
            </Button>
          ) : null
        }
        pill={
          view === "more" ? (
            <button type="button" className="pm-launch" onClick={() => setTop("search")} data-testid="shell-search-pill">
              <SearchIcon />
              <span>{s.settings["phone.find.search"]}</span>
            </button>
          ) : null
        }
        practice={practice ? { note: practice } : null}
        notes={notes}
        keyboard={keyboard}
        wide={wide}
        modal={drawerOpen || top !== null}
        testId="app-shell"
        sidebar={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal={false} open close={() => setMenu(false)} id={drawerId} />}
        drawer={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal open={menu} close={() => setMenu(false)} id={drawerId} />}
        overlay={
          <>
            {top === "settings" && <WebSettings s={s} host={hostSettings} mac={mac} close={() => setTop(null)} />}
            {top === "search" && (
              <SearchOverlay
                words={s.settings}
                sources={webSources(s, asks, () => go("needs"))}
                close={() => setTop(null)}
              />
            )}
          </>
        }
      >
        <div className="pf-scroll">
          {/* As the owner's other pages (OWNER_MAIN): a word with nowhere to break breaks at its card's edge. */}
          <div className="pf-page" aria-live="polite" style={{ overflowWrap: "anywhere" }}>
            {content}
          </div>
        </div>
      </MobileShell>
    </MobileHostProvider>
  );
}
