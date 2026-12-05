// The kit's controls, which the shell's buttons and its screen-reader text (`k-vh`) are drawn with, as the iPhone app loads
// them (apps/phone/src/main.tsx). The app without the shell never loads this chunk, so its pages are as before; the sheet
// styles only the kit's own `k-` and `ui-` classes.
import "@manut/ui-kit/controls.css";
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, useMachines, type HostSettings, type MobileHost, type MobilePrefsStore, type PinnedTab, type YourMacProps } from "@manut/mobile-ui";
import {
  CustomizeIcon,
  CustomizePage,
  DataPage,
  HomeIcon,
  LockIcon,
  MacIcon,
  MemberFace,
  MobileShell,
  MoreAction,
  MoreHub,
  MoreIcon,
  MorePill,
  NeedsIcon,
  ScheduledIcon,
  ScheduledPage,
  SearchOverlay,
  SettingsSheet,
  ShellDrawer,
  SitesPage,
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
import type { ApiMode, PilotApi, WebShop } from "../api";
import { detailOf } from "./asks";
import { customizeApi, readBudget, scheduledApi } from "./controls";
import { dataApi, sitesApi } from "./sites";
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
export type ShellView = "today" | "needs" | "chat" | "shops" | "mac" | "more" | "scheduled" | "customize" | "sites" | "data";

/// The page each view was opened from, for its Back button. A tab's root has none. Data controls is opened from Settings, which is
/// over the page rather than a page, so its Back goes to More, where Settings is.
const PARENT: Partial<Record<ShellView, ShellView>> = { needs: "today", shops: "more", mac: "more", scheduled: "more", customize: "more", sites: "more", data: "more" };

/// The pinned tabs this app can open (item 339, 344a), by the store's names, each the view it opens. A pin the person made on another
/// device or build that is not here is left out of the bar. Scheduled and Customize are the owner's: a pin of one is left out of the
/// bar while the workspace being worked on has none of them (`pinnedViews` below).
const PINNABLE: Readonly<Record<string, ShellView>> = { needs: "needs", shops: "shops", machines: "mac", scheduled: "scheduled", customize: "customize" };
const PIN_OF: Partial<Record<ShellView, string>> = { needs: "needs", shops: "shops", mac: "machines", scheduled: "scheduled", customize: "customize" };
const OWNER_VIEWS: ReadonlySet<string> = new Set(["scheduled", "customize", "sites", "data"]);
const NO_SHOPS: readonly WebShop[] = [];

/// The workspace the controls work on until the person chooses another: the first they own, else the first they are in (the one
/// Settings has always named).
export function defaultWorkspace(shops: readonly WebShop[]): WebShop | undefined {
  return shops.find((one) => one.role === "owner") ?? shops[0];
}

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
  /// The person's workspaces and the client that reads and changes them (item 344a), once signed in: Settings switches between them,
  /// and Scheduled, Customize and Budget work on the one chosen.
  workspaces?: { shops: readonly WebShop[]; api: PilotApi };
  /// Called once the account is deleted from Data controls (item 344b): the API has cleared every cookie, and the app signs out.
  onAccountDeleted?: () => void;
}

/// Settings (item 340), with the list of Macs made when it opens: the Macs' status and this browser's Web Push switch are the
/// Your Mac tab's own, read through the same client, so the sheet shows no second truth. It is its own component so the
/// sessions to the Macs are made only while the sheet is up.
function WebSettings({ s, host, mac, close, budget }: { s: AppStrings; host: HostSettings; mac: OwnerShellProps["mac"]; close: () => void; budget?: (() => Promise<{ spentSatang: number; capSatang: number } | null>) | undefined }) {
  const machines = useMachines(mac.backend);
  const prefs = useSettingsPrefs();
  // The Budget group (item 344a) is read when Settings opens and drawn only if the API gave it to this person: an owner, or a helper
  // the owner let see sales. A refusal, no answer or a figure that is not whole satang leaves the group out, never shows it empty.
  const [spend, setSpend] = useState<{ spentSatang: number; capSatang: number } | null>(null);
  useEffect(() => {
    let live = true;
    setSpend(null);
    if (budget) {
      void budget().then((got) => {
        if (live) setSpend(got);
      });
    }
    return () => {
      live = false;
    };
  }, [budget]);
  return <SettingsSheet words={s.settings} m={s.mac} host={{ ...host, prefs, ...(spend ? { budget: spend } : {}) }} machines={machines} close={close} />;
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

function Shell({ s, view, signedIn, waiting, practice, notes, body, mac, asks = [], account, workspaces, onAccountDeleted, top, setTop }: OwnerShellProps & { top: "settings" | "search" | null; setTop: (top: "settings" | "search" | null) => void }) {
  const w = s.shell;
  // The workspace Scheduled, Customize and Budget work on (item 344a): the one the person chose in Settings, else the first they own.
  // It is this page's own state and sends nothing; a workspace the person is no longer in falls back to the default.
  const [chosen, setChosen] = useState<string | null>(null);
  // One empty list for a page with no workspaces, so what follows the list does not change at every drawing.
  const shops = workspaces?.shops ?? NO_SHOPS;
  const active = shops.find((one) => one.id === chosen) ?? defaultWorkspace(shops);
  // Scheduled and Customize are the owner's: the API refuses a helper every one of their routes, so a helper's workspace has no tile,
  // no pin and no page for them, and is never shown them greyed.
  const owns = signedIn && workspaces !== undefined && active?.role === "owner";
  const api = workspaces?.api;
  const activeId = active?.id;
  const scheduled = useMemo(() => (owns && api && activeId ? scheduledApi(api, activeId) : null), [owns, api, activeId]);
  const customize = useMemo(() => (owns && api && activeId ? customizeApi(api, activeId, s.controls) : null), [owns, api, activeId, s.controls]);
  const budget = useMemo(() => (api && activeId && signedIn ? () => readBudget(api, activeId) : undefined), [api, activeId, signedIn]);
  // Sites and Data controls (item 344b), the owner's too, and only in a workspace they own. The account's deletion names every
  // workspace the person owns, so it is given the whole list.
  const sites = useMemo(() => (owns && api && activeId ? sitesApi(api, activeId) : null), [owns, api, activeId]);
  const deleted = useRef(onAccountDeleted);
  deleted.current = onAccountDeleted;
  const data = useMemo(
    () => (owns && api && activeId ? dataApi(api, activeId, shops, { onDeleted: () => deleted.current?.() }) : null),
    [owns, api, activeId, shops],
  );
  // An address that names an owner's page, in a workspace that has none, goes to More instead of showing another page's body.
  useEffect(() => {
    if (signedIn && workspaces !== undefined && OWNER_VIEWS.has(view) && !owns) go("more");
  }, [signedIn, workspaces, view, owns]);
  const wide = useWide();
  const keyboard = useKeyboardInset();
  const drawerId = useId();
  const [menu, setMenu] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const { prefs } = usePrefs();
  // Where a view was opened from, where that is not its usual parent: Needs you from More's tile goes Back to More.
  const [via, setVia] = useState<{ view: ShellView; from: ShellView } | null>(null);
  const pinnedViews = new Set(prefs.pinnedTabs.filter((id) => Object.hasOwn(PINNABLE, id) && (signedIn || id === "machines") && (owns || !OWNER_VIEWS.has(PINNABLE[id] ?? ""))));
  const drawerOpen = !wide && menu;
  const hostSettings: HostSettings = {
    version: VERSION,
    language: "English",
    ...(account ? { person: { ...(account.name === undefined ? {} : { name: account.name }), ...((active?.name ?? account.workspace) === undefined ? {} : { workspace: (active?.name ?? account.workspace) as string }) } } : {}),
    ...(signedIn && active && shops.length > 1
      ? { workspaces: { current: active.id, options: shops.map((one) => ({ id: one.id, name: one.name })), choose: setChosen } }
      : {}),
    ...(account && signedIn ? { switchWorkspace: () => { setTop(null); go("shops"); } } : {}),
    ...(account?.signOut ? { signOut: account.signOut } : {}),
    ...(data
      ? {
          data: {
            label: s.data.data,
            open: () => {
              setTop(null);
              go("data");
            },
          },
        }
      : {}),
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
    scheduled: s.controls.scheduled,
    customize: s.controls.customize,
    sites: s.sites.sites,
    data: s.data.data,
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
      : { id, label: id === "shops" ? w.workspaces : id === "scheduled" ? s.controls.scheduled : id === "customize" ? s.controls.customize : s.tabs.mac },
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
    // The owner's controls (item 344a), in the workspace being worked on: left out, never greyed, where the person is a helper.
    ...(owns
      ? ([
          { id: "scheduled", title: s.controls.scheduled, hue: "mali", icon: <ScheduledIcon />, open: openFromMore("scheduled") },
          { id: "customize", title: s.controls.customize, hue: "ploy", icon: <CustomizeIcon />, open: openFromMore("customize") },
          { id: "sites", title: s.sites.sites, hue: "t1", icon: <LockIcon />, open: openFromMore("sites") },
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
            {top === "settings" && <WebSettings s={s} host={hostSettings} mac={mac} close={() => setTop(null)} budget={budget} />}
            {top === "search" && <SearchOverlay words={s.settings} sources={webSources(s, asks, () => go("needs"))} close={() => setTop(null)} />}
          </>
        }
      >
        {view === "more" ? (
          <MoreHub words={moreWords} tiles={tiles} />
        ) : view === "scheduled" && scheduled ? (
          <div className="pf-scroll">
            <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
              <ScheduledPage key={activeId} words={s.controls} api={scheduled} />
            </div>
          </div>
        ) : view === "customize" && customize ? (
          <div className="pf-scroll">
            <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
              <CustomizePage key={activeId} words={s.controls} api={customize} />
            </div>
          </div>
        ) : view === "sites" && sites ? (
          <div className="pf-scroll">
            <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
              <SitesPage key={activeId} words={s.sites} api={sites} />
            </div>
          </div>
        ) : view === "data" && data ? (
          <div className="pf-scroll">
            <div className="pf-page" style={{ overflowWrap: "anywhere" }}>
              <DataPage key={activeId} words={s.data} api={data} />
            </div>
          </div>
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
