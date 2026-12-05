// The kit's controls, which the shell's buttons and its screen-reader text (`k-vh`) are drawn with, as the iPhone app loads
// them (apps/phone/src/main.tsx). The app without the shell never loads this chunk, so its pages are as before; the sheet
// styles only the kit's own `k-` and `ui-` classes.
import "@manut/ui-kit/controls.css";
import type { MacBackend } from "@manut/machine-client";
import { MobileHostProvider, type MobileHost, type YourMacProps } from "@manut/mobile-ui";
import {
  ChatTitle,
  HomeIcon,
  MemberFace,
  MobileShell,
  MoreIcon,
  NeedsIcon,
  ShellDrawer,
  useKeyboardInset,
  useWide,
  type DrawerRow,
  type TabId,
} from "@manut/mobile-ui/shell";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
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
}

/// The web's MobileHost: its Your Mac tab, with its own words, backend and Practice mode. No pinned tabs yet (item 335c's
/// store keeps them) and no starting place (the web's pushes open the app on its address).
function webHost(s: AppStrings, backend: MacBackend, practice: PracticeBackend | null): MobileHost {
  function YourMac({ machines, chats, now }: YourMacProps) {
    return <MacTab s={s} backend={backend} machines={machines} {...(chats === undefined ? {} : { chats })} practice={practice} now={now} />;
  }
  return { YourMac };
}

export function OwnerShell({ s, view, signedIn, waiting, practice, notes, body, mac }: OwnerShellProps) {
  const w = s.shell;
  const wide = useWide();
  const keyboard = useKeyboardInset();
  const drawerId = useId();
  const [menu, setMenu] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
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
    title.current?.focus();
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
        // centre over the one blur, with no bar. What it holds is the app's Chat view as before; the lifelong thread that
        // fills it is item 342's.
        title={view === "chat" ? <ChatTitle companion name={w.manut} title={w.manut} /> : titleOf[view]}
        float={view === "chat"}
        titleRef={title}
        back={parent ? () => go(parent) : null}
        menu={wide ? null : { open: menu, controls: drawerId, onOpen: () => setMenu(true) }}
        practice={practice ? { note: practice } : null}
        notes={notes}
        keyboard={keyboard}
        wide={wide}
        modal={drawerOpen}
        testId="app-shell"
        sidebar={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal={false} open close={() => setMenu(false)} id={drawerId} />}
        drawer={<ShellDrawer words={drawerWords} brand={s.brand} rows={rows} modal open={menu} close={closeMenu} id={drawerId} />}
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
