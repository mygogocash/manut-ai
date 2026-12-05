// The kit's controls, which the shell's buttons and its screen-reader text (`k-vh`) are drawn with, as the iPhone app loads
// them (apps/phone/src/main.tsx). The app without the shell never loads this chunk, so its pages are as before; the sheet
// styles only the kit's own `k-` and `ui-` classes.
import "@manut/ui-kit/controls.css";
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, useMachines, type HostSettings, type MobileHost, type MobilePrefsStore, type PinnedTab, type YourMacProps } from "@manut/mobile-ui";
import {
  HomeIcon,
  MacIcon,
  MemberFace,
  MobileShell,
  MoreAction,
  MoreHub,
  MoreIcon,
  MorePill,
  NeedsIcon,
  SearchOverlay,
  SettingsSheet,
  ShellDrawer,
  WorkspaceIcon,
  pinTab,
  useKeyboardInset,
  usePrefs,
  useSettingsPrefs,
  useWide,
  type DrawerRow,
  type MoreTile,
  type SearchSources,
  type TabId,
} from "@manut/mobile-ui/shell";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { ApiMode } from "../api";
import { detailOf } from "./asks";
import { MacTab } from "./mac/MacTab";
import type { Ask } from "./needs";
import { createWebPrefsStore } from "./prefs";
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

/// The pinned tabs this app can open (item 339), by the store's names, each the view it opens. A pin the person made on another
/// device or build that is not here is left out of the bar.
const PINNABLE: Readonly<Record<string, ShellView>> = { needs: "needs", shops: "shops", machines: "mac" };
const PIN_OF: Partial<Record<ShellView, string>> = { needs: "needs", shops: "shops", mac: "machines" };

/// The tab a view belongs to: a view the person pinned is its own tab on the bar.
export function tabOfView(view: ShellView, pinned: ReadonlySet<string> = new Set()): TabId {
  const pin = PIN_OF[view];
  if (pin && pinned.has(pin)) return pinTab(pin);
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
  /// Practice mode keeps what a person pins in memory only and writes nothing; the real app keeps it on this device.
  mode?: ApiMode;
  /// A store to keep the pins in, for a test; else this app's own (src/app/prefs.ts).
  prefs?: MobilePrefsStore;
  /// The requests that wait, for Search to look through (Search reads what is loaded and asks for nothing).
  asks?: readonly Ask[];
  /// What Settings shows of the person: their name and workspace, and signing out. Nothing while signed out.
  account?: { name?: string; workspace?: string; signOut?: { run: () => void; busy: boolean; error: string | null } };
}

/// Settings (item 340), with the list of Macs made when it opens: the Macs' status and this browser's Web Push switch are the
/// Your Mac tab's own, read through the same client, so the sheet shows no second truth. It is its own component so the
/// sessions to the Macs are made only while the sheet is up.
function WebSettings({ s, host, mac, close }: { s: AppStrings; host: HostSettings; mac: OwnerShellProps["mac"]; close: () => void }) {
  const machines = useMachines(mac.backend);
  const prefs = useSettingsPrefs();
  return <SettingsSheet words={s.settings} m={s.mac} host={{ ...host, prefs }} machines={machines} close={close} />;
}

/// What Search looks through on the web: the requests that wait. The web has no chat list or project list of its own yet
/// (the Manut chat is item 338), so those groups are empty here, never faked.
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

/// The app's version, for Settings: the number the phone app's own settings show (apps/phone/src/version.ts).
const VERSION = "0.1.0";

/// The web's MobileHost: its Your Mac tab, with its own words, backend and Practice mode, and the store that keeps the pins
/// (item 335c), and the two ways into Settings and Search (item 340), which the shell draws. No starting place (the web's pushes
/// open the app on its address).
function webHost(s: AppStrings, backend: MacBackend, practice: PracticeBackend | null, prefs: MobilePrefsStore, ways: { onSearch: () => void; onSettings: () => void }): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} now={now} />;
  }
  return { YourMac, prefs, ...ways };
}

export function OwnerShell(props: OwnerShellProps) {
  // One store for as long as the mode stays the same, so the pins are read once and Practice's stay in memory.
  const { mac, mode, prefs: given } = props;
  const prefs = useMemo(() => given ?? createWebPrefsStore({ mode: mode ?? "live" }), [given, mode]);
  // Settings or Search, over the page: either is modal, and closing it only closes it.
  const [top, setTop] = useState<"settings" | "search" | null>(null);
  const host = useMemo(
    () => webHost(props.s, mac.backend, mac.practice, prefs, { onSearch: () => setTop("search"), onSettings: () => setTop("settings") }),
    [props.s, mac.backend, mac.practice, prefs],
  );
  return (
    <MobileHostProvider host={host}>
      <Shell {...props} top={top} setTop={setTop} />
    </MobileHostProvider>
  );
}

function Shell({ s, view, signedIn, waiting, practice, notes, body, mac, asks = [], account, top, setTop }: OwnerShellProps & { top: "settings" | "search" | null; setTop: (top: "settings" | "search" | null) => void }) {
  const w = s.shell;
  const wide = useWide();
  const keyboard = useKeyboardInset();
  const drawerId = useId();
  const [menu, setMenu] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const { prefs } = usePrefs();
  // Where a view was opened from, where that is not its usual parent: Needs you from More's tile goes Back to More.
  const [via, setVia] = useState<{ view: ShellView; from: ShellView } | null>(null);
  const pinnedViews = new Set(prefs.pinnedTabs.filter((id) => Object.hasOwn(PINNABLE, id) && (signedIn || id === "machines")));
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
  const tab = tabOfView(view, pinnedViews);
  // A pinned view is a root of its own: no Back.
  const parent = tab.startsWith("pin:") ? undefined : via?.view === view ? via.from : PARENT[view];
  const onTab = (to: TabId) => {
    setVia(null);
    go(to === "home" ? "today" : to === "manut" ? "chat" : to === "more" ? "more" : (PINNABLE[to.slice(4)] ?? "more"));
  };
  const pinnedTabs: PinnedTab[] = [...pinnedViews].map((id) =>
    id === "needs"
      ? { id, label: s.tabs.needs, ...(waiting > 0 ? { badge: waiting } : {}) }
      : { id, label: id === "shops" ? w.workspaces : s.tabs.mac },
  );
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
    { id: "more", label: w.more, icon: <MoreIcon />, current: view === "more", onClick: open("more") },
  ];
  const drawerWords = { menu: w.menu, closeMenu: w.closeMenu };

  // What exists now, and nothing that does not: Needs you and Workspaces once signed in, and Your machines always.
  const openFromMore = (to: ShellView) => () => {
    setVia({ view: to, from: "more" });
    open(to)();
  };
  const tiles: MoreTile[] = [
    ...(signedIn
      ? ([
          {
            id: "needs",
            title: s.tabs.needs,
            hue: "arm",
            icon: <NeedsIcon />,
            ...(waiting > 0 ? { badge: waiting, name: `${s.tabs.needs}, ${s.needYou(waiting)}` } : {}),
            open: openFromMore("needs"),
          },
          { id: "shops", title: w.workspaces, hue: "nok", icon: <WorkspaceIcon />, open: openFromMore("shops") },
        ] satisfies MoreTile[])
      : []),
    { id: "machines", title: s.tabs.mac, hue: "kit", icon: <MacIcon />, open: openFromMore("mac") },
  ];
  const moreWords = {
    more: w.more,
    hint: w.moreHint,
    pin: w.pin,
    unpin: w.unpin,
    options: w.options,
    replaceTitle: w.replaceTitle,
    replaceWith: w.replaceWith,
    cancel: w.cancel,
    pinned: w.pinned,
    unpinned: w.unpinned,
    search: w.search,
    settings: w.settings,
  };

  return (
    <>
      <MobileShell
        words={w}
        tab={tab}
        pinned={pinnedTabs}
        pinnable={(id) => Object.hasOwn(PINNABLE, id)}
        onTab={onTab}
        action={view === "more" ? <MoreAction words={moreWords} /> : undefined}
        title={titleOf[view]}
        titleRef={title}
        back={parent ? () => go(parent) : null}
        menu={wide ? null : { open: menu, controls: drawerId, onOpen: () => setMenu(true) }}
        practice={practice ? { note: practice } : null}
        notes={notes}
        keyboard={keyboard}
        wide={wide}
        modal={drawerOpen || top !== null}
        pill={view === "more" ? <MorePill words={moreWords} /> : undefined}
        testId="app-shell"
        sidebar={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal={false} open close={() => setMenu(false)} id={drawerId} />}
        drawer={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal open={menu} close={() => setMenu(false)} id={drawerId} />}
        overlay={
          <>
            {top === "settings" && <WebSettings s={s} host={hostSettings} mac={mac} close={() => setTop(null)} />}
            {top === "search" && <SearchOverlay words={s.settings} sources={webSources(s, asks, () => go("needs"))} close={() => setTop(null)} />}
          </>
        }
      >
        {view === "more" ? (
          <MoreHub words={moreWords} tiles={tiles} />
        ) : (
          <div className="pf-scroll">
            {/* As the owner's other pages (OWNER_MAIN): a word with nowhere to break breaks at its card's edge. */}
            <div className="pf-page" aria-live="polite" style={{ overflowWrap: "anywhere" }}>
              {body}
            </div>
          </div>
        )}
      </MobileShell>
    </>
  );
}
