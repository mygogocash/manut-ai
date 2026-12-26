// The mobile shell (item 336, Gates G2 and G3 in docs/decisions/2026-12-05-mobile-redesign.md): what stays on screen around
// a page, in both hosts, the iPhone app's frame (src/frame/PhoneFrame.tsx) and the web's `/app/` behind its switch
// (apps/web/src/app/ShellApp.tsx).
//
// - No opaque top bar: round buttons that float over the page's ground, the drawer's on the top left (or Back, where the
//   page was opened from another), the page's title, and a slot on the top right the page fills (Voice on Home, Call on
//   Manut, Settings on More, each from the item that builds it).
// - At the foot, a slot for the page's own pill (the composer, the Search pill) above the tab bar: Home, Manut (its face,
//   in a rounded square) and More, then up to two tabs the host pinned. The tab the person is on is a soft pill, never
//   blue: blue means Working only (Gate G1).
// - With the keyboard up the bar tucks away and the pill docks just above the keyboard (`--pf-kb`, shell.css).
// - On a tablet the drawer is a sidebar beside the page and the menu button goes. Whatever the host draws there is out of
//   reach while a sheet or modal is up, as the drawer over the page is (item 330).
// - Practice mode is a compact "Practice · Exit" pill, not a bar across the page.
//
// The shell decides nothing about an ask. A sheet is drawn over it (`overlay`), never inside anything that moves, and while
// one is up the page, its chrome, its tabs and the sidebar are all inert: a tab, Back or a closed drawer can only change
// where the person is, and an ask is answered by its own buttons alone.
//
// A chat (item 338) asks for a floating top (`float`): the page then runs to the top of the screen and scrolls under the
// round buttons and the title, behind one blurred layer (`.ps-blur`), a single composited surface whatever the page holds,
// with an opaque ground where the person asked for less transparency. The top's height is measured as it changes (a larger
// text size, the Practice pill, a note) and handed to the page as `--ps-top-h`, so the page's first line starts below it.
import { Button } from "@manut/ui-kit";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { useMobileHost } from "../host";
import { MemberFace } from "../frame/Face";
import { BackIcon, HomeIcon, MenuIcon, MoreIcon } from "../frame/icons";
import { pinTab, pinnedOf, tucked, type PinnedTab, type RootTab, type TabId } from "./model";
import { AppliedLook } from "../settings/useLook";
import "./shell.css";

/** The shell's own words. Each host hands them from where its words live: the phone's from the desktop's `phone` area
 *  (apps/desktop/src/i18n/<lang>/phone.ts), the web's from its strings table. */
export interface ShellWords {
  home: string;
  manut: string;
  more: string;
  back: string;
  menu: string;
  /** The tab bar's name for a screen reader. */
  tabs: string;
  practice: string;
  exitPractice: string;
}

/** What the Practice pill says and does. `note` is the whole sentence, read by a screen reader where the pill shows one
 *  word; `exit` is the way out, where there is one (a build with no API has none). */
export interface PracticeNote {
  note: string;
  exit?: () => void;
  testId?: string;
}

/** The compact Practice pill: "Practice" and, where there is a way out, Exit. Shared by the shell and the bare frame. */
export function PracticePill({ words, practice }: { words: Pick<ShellWords, "practice" | "exitPractice">; practice: PracticeNote }) {
  return (
    <div className="ps-practice" role="note" data-shell-focus="practice" data-testid={practice.testId ?? "phone-practice-note"}>
      <span className="k-vh">{practice.note}</span>
      <span className="ps-practice-word" aria-hidden="true" data-testid="phone-practice-tag">
        {words.practice}
      </span>
      {practice.exit && (
        <button type="button" className="ps-practice-exit" onClick={practice.exit} data-testid="phone-leave-practice">
          {words.exitPractice}
        </button>
      )}
    </div>
  );
}

export interface MobileShellProps {
  words: ShellWords;
  /** The tab the page on screen belongs to, or none while the shell has no page yet. */
  tab: TabId | null;
  onTab: (tab: TabId) => void;
  /** Which pinned tabs this host can open. A pinned tab it cannot is left out of the bar. */
  pinnable?: (id: string) => boolean;
  /** The tabs pinned beside the three, where the page knows them (from the preferences store, item 339), instead of the host's
   *  `pinnedTabs`. */
  pinned?: readonly PinnedTab[];
  title: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
  /** The page has its own level-one heading, so a screen reader is told the page's and never this one as well. The title stays
   *  visible. */
  titleHidden?: boolean;
  /** Back to the page this one was opened from; none at a tab's root. */
  back?: (() => void) | null;
  /** The drawer's button, on a phone. A tablet has the sidebar instead, and no button. */
  menu?: { open: boolean; controls: string; onOpen: () => void } | null;
  /** The top right's round button, which the page gives (Voice, Call, Settings), or nothing. */
  action?: ReactNode;
  practice?: PracticeNote | null;
  /** What the app says under the chrome on every page (a note that it is offline). */
  notes?: ReactNode;
  /** The page's own pill above the tab bar (the composer, the Search pill). */
  pill?: ReactNode;
  /** The keyboard's height in CSS pixels (frame/hooks.ts `useKeyboardInset`). */
  keyboard: number;
  wide: boolean;
  /** The sidebar beside the page, on a tablet. */
  sidebar?: ReactNode;
  /** The drawer over the page with its scrim, on a phone. */
  drawer?: ReactNode;
  /** Something modal is over the page (the drawer, a sheet): the page and the sidebar are out of reach. */
  modal: boolean;
  /** Drawn over everything and outside the page: the ask's sheet and the toasts. */
  overlay?: ReactNode;
  /** The root element's own handlers (the frame's swipe from the edge). */
  rootProps?: HTMLAttributes<HTMLDivElement>;
  rootRef?: Ref<HTMLDivElement>;
  testId?: string;
  /** The page scrolls under a floating top, behind the one blur (a chat, item 338). */
  float?: boolean;
  /** Optional in-memory sidebar collapse control for desktop-width web layouts (never persisted to browser storage). */
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  toggleSidebarLabel?: string;
  children: ReactNode;
}

/** Keeps `--ps-top-h` on `main` at the floating top's height, as it changes. A browser with no ResizeObserver (a test's
 *  jsdom) keeps the stylesheet's fallback. */
function useTopHeight(on: boolean) {
  const main = useRef<HTMLElement>(null);
  const top = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const box = top.current, page = main.current;
    if (!on || !box || !page) return;
    const set = () => page.style.setProperty("--ps-top-h", `${Math.ceil(box.getBoundingClientRect().height)}px`);
    set();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(set);
    watch?.observe(box);
    return () => {
      watch?.disconnect();
      page.style.removeProperty("--ps-top-h");
    };
  }, [on]);
  return { main, top };
}

function Tab({ id, label, current, badge, onTab, children }: { id: TabId; label: string; current: boolean; badge?: number | undefined; onTab: (tab: TabId) => void; children: ReactNode }) {
  return (
    <li className="ps-tab-item">
      <button
        type="button"
        className="ps-tab"
        aria-label={badge ? `${label}, ${badge}` : label}
        aria-current={current ? "page" : undefined}
        data-tab={id}
        data-testid={`shell-tab-${id}`}
        onClick={() => onTab(id)}
      >
        {children}
        {badge ? (
          <span className="ps-tab-badge" aria-hidden="true">
            {badge}
          </span>
        ) : null}
      </button>
    </li>
  );
}

const ROOT_ICON: Record<RootTab, () => ReactNode> = {
  home: () => <HomeIcon />,
  manut: () => (
    <span className="ps-tab-face">
      <MemberFace member="manut" size={26} />
    </span>
  ),
  more: () => <MoreIcon />,
};

export function MobileShell(props: MobileShellProps) {
  const { words, tab, onTab, wide, keyboard, modal } = props;
  const { pinnedTabs } = useMobileHost();
  const pinned: PinnedTab[] = pinnedOf(props.pinned ?? pinnedTabs, props.pinnable);
  const kb = tucked(keyboard);
  const float = props.float === true;
  // Where the sidebar is drawn beside the page it already holds the places the tabs open, so a second way round is not drawn
  // at all (left out, not hidden: nothing to focus or read). Narrow, where the sidebar goes, the tab bar comes back with it.
  // `false` is a ReactNode that draws nothing, so it is no sidebar here and the tab bar stays.
  // Nothing a ReactNode draws is no sidebar either: `true`, an empty string and an empty array all render no content, and with the
  // tab bar left out for them a wide screen would have no way round.
  const [desktopWeb, setDesktopWeb] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 960px)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 960px)");
    const onChange = () => setDesktopWeb(mq.matches);
    setDesktopWeb(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const side = props.sidebar;
  const hasSidebar = side != null && side !== false && side !== true && side !== "" && !(Array.isArray(side) && side.length === 0);
  const sideShown = wide && hasSidebar && !props.sidebarCollapsed;
  const practice = props.practice ? <PracticePill words={words} practice={props.practice} /> : null;
  const measured = useTopHeight(float);
  // The Practice pill and the tab bar change parent (or are taken away) when the viewport crosses the tablet width, and React
  // replaces a focused control inside either, which drops the focus to the top of the page. Where the focus was is read while the old
  // tree is still on the page (in the draw that changes the layout) and handed on once the new one is there: the pill's Exit to the
  // new Exit, and a tab, whose bar is gone, to the page's title (the sidebar's own controls are the host's to focus).
  // The title is a div where the page draws its own heading and an h1 elsewhere, so a change of that replaces the element. When it
  // held focus (the shell's own handoff puts it there on Back), the new one takes it (CodeRabbit on #889). Read in the draw, while
  // the old element is still the active one, as above.
  const titleRow = useRef<HTMLDivElement>(null);
  const lastHidden = useRef(props.titleHidden === true);
  const titleHeld = useRef(false);
  if ((props.titleHidden === true) !== lastHidden.current) {
    titleHeld.current = typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement.classList.contains("ps-title") && titleRow.current?.contains(document.activeElement) === true;
  }
  useLayoutEffect(() => {
    if ((props.titleHidden === true) === lastHidden.current) return;
    lastHidden.current = props.titleHidden === true;
    if (!titleHeld.current) return;
    titleHeld.current = false;
    titleRow.current?.querySelector<HTMLElement>(".ps-title")?.focus({ preventScroll: true });
  });
  const lastSide = useRef(sideShown);
  const lostFocus = useRef<string | null>(null);
  if (sideShown !== lastSide.current) {
    const at = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lostFocus.current = at?.closest("[data-shell-focus]")?.getAttribute("data-shell-focus") ?? null;
  }
  useLayoutEffect(() => {
    if (sideShown === lastSide.current) return;
    lastSide.current = sideShown;
    const was = lostFocus.current;
    lostFocus.current = null;
    const page = measured.main.current;
    if (was === "practice") page?.querySelector<HTMLElement>(".ps-practice-exit")?.focus({ preventScroll: true });
    else if (was === "tabs") {
      // Where the page draws its own heading the shell's title is hidden from a screen reader, so the focus goes to the
      // exposed one (given a tabindex, as the host's own handoff does) and falls back to the title when the page has none.
      const own = props.titleHidden ? page?.querySelector<HTMLElement>("h1:not(.ps-title)") : null;
      if (own) own.tabIndex = -1;
      (own ?? page?.querySelector<HTMLElement>(".ps-title"))?.focus({ preventScroll: true });
    }
  }, [sideShown, measured.main, props.titleHidden]);
  const lead = props.back ? (
    <Button kind="icon" label={words.back} className="ps-round" onClick={props.back} testId="shell-back">
      <BackIcon />
    </Button>
  ) : wide && hasSidebar && props.sidebarCollapsed && props.onToggleSidebar ? (
    <Button
      kind="icon"
      label={props.toggleSidebarLabel ?? words.menu}
      className="ps-round"
      aria-expanded={false}
      onClick={props.onToggleSidebar}
      testId="shell-sidebar-toggle"
    >
      <MenuIcon />
    </Button>
  ) : props.menu && !wide ? (
    <Button
      kind="icon"
      label={words.menu}
      className="ps-round"
      aria-expanded={props.menu.open}
      aria-controls={props.menu.controls}
      data-menu=""
      onClick={props.menu.onOpen}
      testId="phone-menu"
    >
      <MenuIcon />
    </Button>
  ) : null;
  return (
    <div
      ref={props.rootRef}
      className="pf pf-shell"
      data-wide={wide || undefined}
      data-desktop-web={(wide && desktopWeb) || undefined}
      data-kb={kb || undefined}
      data-float={float || undefined}
      style={{ "--pf-kb": `${keyboard}px` } as CSSProperties}
      data-testid={props.testId ?? "phone-frame"}
      {...props.rootProps}
    >
      {sideShown && (
        <div className="ps-side" inert={modal || undefined}>
          {props.sidebar}
        </div>
      )}
      <main ref={measured.main} className="pf-main ps-main" inert={modal || undefined}>
        {/* The one blur the page scrolls under: a picture of a surface, for nobody to read or press. */}
        {float && <div className="ps-blur" aria-hidden="true" data-testid="shell-blur" />}
        <header ref={measured.top} className="ps-top">
          <div ref={titleRow} className="ps-row">
            <div className="ps-slot">{lead}</div>
            {/* One level-one heading a page: where the page draws its own, the title stays in the bar for the eye and the focus
                handoff but is no heading at all (a div), so the document's heading list has the page's alone. */}
            {props.titleHidden ? (
              <div ref={props.titleRef} tabIndex={-1} className="pf-title ps-title" data-testid="phone-title" aria-hidden="true">
                {props.title}
              </div>
            ) : (
              <h1 ref={props.titleRef} tabIndex={-1} className="pf-title ps-title" data-testid="phone-title">
                {props.title}
              </h1>
            )}
            {practice ? <div className="ps-slot ps-slot-practice">{practice}</div> : null}
            {/* With Practice in the row and no page button, the empty end slot gives its width to the title (qaios2). */}
            <div className="ps-slot ps-slot-end" data-empty={(!props.action && !!practice) || undefined}>
              {props.action}
            </div>
          </div>
          {/* Over a page that runs under the top, the notes float with it, so the page never starts under them. */}
          {float && props.notes ? <div className="ps-notes">{props.notes}</div> : null}
        </header>
        {!float && props.notes}
        <div className="ps-body">{props.children}</div>
        {props.pill && <div className="ps-pill">{props.pill}</div>}
        {!sideShown && (
        <nav className="ps-tabs" data-shell-focus="tabs" aria-label={words.tabs} hidden={kb || undefined} data-testid="shell-tabs">
          <ul className="ps-tab-list">
            {(["home", "manut", "more"] as const).map((id) => (
              <Tab key={id} id={id} label={words[id]} current={tab === id} onTab={onTab}>
                {ROOT_ICON[id]()}
              </Tab>
            ))}
            {pinned.map((pin) => {
              const id = pinTab(pin.id);
              return (
                <Tab key={id} id={id} label={pin.label} current={tab === id} badge={pin.badge} onTab={onTab}>
                  <span className="ps-tab-word">{pin.label}</span>
                </Tab>
              );
            })}
          </ul>
        </nav>
        )}
      </main>
      {!wide && props.drawer}
      {props.overlay}
      <AppliedLook />
    </div>
  );
}
