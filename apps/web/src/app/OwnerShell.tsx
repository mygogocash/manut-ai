// The kit's controls, which the shell's buttons and its screen-reader text (`k-vh`) are drawn with, as the iPhone app loads
// them (apps/phone/src/main.tsx). The app without the shell never loads this chunk, so its pages are as before; the sheet
// styles only the kit's own `k-` and `ui-` classes.
import "@manut/ui-kit/controls.css";
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, type MobileHost, type YourMacProps } from "@manut/mobile-ui";
import {
  ChatTitle,
  HomeIcon,
  HomeComposer,
  HomeScreen,
  MemberFace,
  MobileShell,
  MoreIcon,
  NeedsIcon,
  ShellDrawer,
  composerState,
  greetName,
  partOfDay,
  useKeyboardInset,
  useWide,
  type DrawerRow,
  type HomeCard,
  type TabId,
} from "@manut/mobile-ui/shell";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ManutThread, type ManutThreadProps } from "./ManutThread";
import { MacTab } from "./mac/MacTab";
import type { PracticeBackend } from "./mac/practice";
import type { AppStrings } from "./strings";

/// The owner's web app in the mobile shell (item 336, Gate G3), loaded only with its switch on (src/app/shellSwitch.ts).
/// It moves the app's five views into the shell's places and changes none of them: Today and Needs you live under Home,
/// Chat under Manut, and Workspaces (the Shops view) and Your machines under More. Items 337 to 340 draw each anew.
///
/// The views stay where the address names them (`#needs`, `#shops`), as without the shell, so a link and the browser's own
/// Back keep working. A view opened from another (Needs you from Home, Workspaces or Your machines from More) has a Back
/// button to that view's fixed parent (Needs you to Home, Workspaces and Your machines to More), wherever it was opened from, so
/// Back is the same from the drawer, from More and from a link; the three tabs are roots. Nothing here answers an ask: the request cards answer by
/// their own buttons, through the shop's session and approval-core, exactly as before.

/// Where the shell is: a view of the app, or More, which only the shell has.
export type ShellView = "today" | "needs" | "chat" | "shops" | "mac" | "more";

/// What Home shows of the signed-in person's workspaces (item 337): their name where a workspace holds it, how many requests
/// wait with the oldest one's line, and whether the first read of them has come back.
export interface ShellHome {
  name: string | null;
  waiting: number;
  oldest: string | null;
  read: boolean;
}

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
  /// The view's own content, as the app draws it without the shell. More and, signed in, Home are the shell's own.
  body: ReactNode;
  /// What Home draws from (signed in only); the other views read none of it.
  home?: ShellHome | null;
  mac: { backend: MacBackend; practice: PracticeBackend | null };
  /// The Manut tab's conversation and the requests in it (item 342), for a signed-in person; null otherwise, when the
  /// Chat view shows the app's Chat view as before.
  thread?: Omit<ManutThreadProps, "s"> | null;
}

/// The web's MobileHost: its Your Mac tab, with its own words, backend and Practice mode. No pinned tabs yet (item 335c's
/// store keeps them) and no starting place (the web's pushes open the app on its address).
function webHost(s: AppStrings, backend: MacBackend, practice: PracticeBackend | null): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} now={now} />;
  }
  return { YourMac };
}

export function OwnerShell({ s, view, signedIn, waiting, practice, notes, body, home, mac, thread = null }: OwnerShellProps) {
  const w = s.shell;
  const wide = useWide();
  const keyboard = useKeyboardInset();
  const drawerId = useId();
  const [menu, setMenu] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLDivElement>(null);
  // Whether the page on screen draws its own level-one heading (Needs you, Workspaces, Your machines). If so that is the
  // heading a screen reader hears, and the shell's title, still visible, is hidden from it so the name is not said twice.
  const [ownHeading, setOwnHeading] = useState(false);
  // Run after every render on purpose: what the page draws can change with no prop of this component changing (Your machines
  // draws its heading only once it has loaded). The setState is guarded, so it settles after one more pass.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const own = page.current?.querySelector<HTMLElement>("h1") ?? null;
    const has = own != null;
    // The page's heading can arrive after the view took the focus on the shell's title (a page still loading). Hiding a
    // focused element drops the focus, so hand it to the heading first, but only if the title still holds it.
    if (own && !ownHeading && title.current && document.activeElement === title.current) {
      own.tabIndex = -1;
      own.focus();
    }
    if (has !== ownHeading) setOwnHeading(has);
  });
  const host = useMemo(() => webHost(s, mac.backend, mac.practice), [s, mac.backend, mac.practice]);
  const drawerOpen = !wide && menu;

  // A view opened takes the focus on its title, so a screen reader says where it is, and the drawer closes behind it.
  const first = useRef(true);
  useEffect(() => {
    setMenu(false);
    if (first.current) {
      first.current = false;
      return;
    }
    // The page's own heading takes it when there is one (it is only focusable by script once given a tabindex).
    const own = page.current?.querySelector<HTMLElement>("h1");
    if (own) own.tabIndex = -1;
    (own ?? title.current)?.focus();
  }, [view]);
  useEffect(() => {
    if (wide) setMenu(false);
  }, [wide]);
  // A drawer closed without going anywhere (Escape, its Close button, a tap outside, a swipe) hands the focus back to the menu
  // button: shut, it is inert, and the row that had the focus would otherwise drop it to the top of the document.
  const backToMenu = useRef(false);
  const closeMenu = () => {
    backToMenu.current = true;
    setMenu(false);
  };
  useEffect(() => {
    if (menu || !backToMenu.current) return;
    backToMenu.current = false;
    document.querySelector<HTMLElement>("[data-menu]")?.focus();
  }, [menu]);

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
  ];
  const drawerWords = { menu: w.menu, closeMenu: w.closeMenu };

  // Home: the greeting, the one Needs you card (which opens the Needs you view, where each request has its own buttons) and the
  // deck. The morning brief is item 333's, so its card says it is not on yet, as Today did. The cloud has no pill yet: a chat
  // is started from the Manut tab (item 338).
  const deck: HomeCard[] = [{ id: "brief", source: "brief", title: s.briefTitle, line: s.briefWaits, go: null }];
  const homeWords = { "phone.greetNamed": w.greetNamed, "phone.homeAsk": w.homeAsk, "phone.deck": w.deck, "phone.allClear": w.allClear, "phone.needsYouCount": w.needsYouCount };
  const homeView =
    view === "today" && signedIn && home ? (
      <HomeScreen
        words={homeWords}
        greeting={s.greeting(partOfDay(Date.now()), null)}
        name={greetName(home.name)}
        needs={home.waiting > 0 && home.oldest !== null ? { count: home.waiting, title: home.oldest } : null}
        clear={home.read && home.waiting === 0}
        deck={deck}
        open={() => undefined}
        openNeeds={() => go("needs")}
      />
    ) : null;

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
        // The Chat view is the web's own chat with Manut, the companion (item 338): Manut's face and name float at the top
        // centre over the one blur, with no bar. For a signed-in person it holds the lifelong conversation with the requests
        // inline (item 342, ManutThread.tsx); before signing in, the app's Chat view as before.
        title={view === "chat" ? <ChatTitle companion name={w.manut} title={w.manut} /> : titleOf[view]}
        float={view === "chat"}
        titleRef={title}
        titleHidden={ownHeading}
        back={parent ? () => go(parent) : null}
        menu={wide ? null : { open: menu, controls: drawerId, onOpen: () => setMenu(true) }}
        practice={practice ? { note: practice } : null}
        // The cloud cannot start a chat from Home until item 338, so the pill slot says so in the phone's one line, by the same
        // rule the phone uses, rather than showing nothing.
        pill={homeView ? <HomeComposer words={{ "phone.askAnything": "", "phone.cannotStart": w.cannotStart }} state={composerState(false)} onStart={() => go("chat")} /> : null}
        notes={notes}
        keyboard={keyboard}
        wide={wide}
        modal={drawerOpen}
        testId="app-shell"
        sidebar={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal={false} open close={() => setMenu(false)} id={drawerId} />}
        drawer={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal open={menu} close={closeMenu} id={drawerId} />}
      >
        {thread && (
          // The conversation scrolls in its own scroller, read upwards a page at a time, with the composer at its foot. It stays
          // mounted when the person opens another tab, only hidden: a message still on its way, or waiting to be sent again,
          // would otherwise be lost with the thread, and its failure would land on an instance nobody sees. Sign-out and a
          // changed workspace still clear it (`thread` goes null; ManutThread is keyed by workspace).
          <div style={{ display: view === "chat" ? "contents" : "none" }} data-testid="companion-slot">
            <ManutThread s={s} {...thread} visible={view === "chat"} />
          </div>
        )}
        {homeView ?? (view === "chat" && thread ? null : (
          <div className="pf-scroll">
            {/* As the owner's other pages (OWNER_MAIN): a word with nowhere to break breaks at its card's edge. */}
            <div ref={page} className="pf-page" aria-live="polite" style={{ overflowWrap: "anywhere" }}>
              {content}
            </div>
          </div>
        ))}
      </MobileShell>
    </MobileHostProvider>
  );
}
