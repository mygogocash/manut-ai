// Code: Kit's settings for one project (src/code/KitPanel.tsx: how much Kit does alone, what was stopped outside the
// project, what is always allowed), then the coding sessions the sidebar's TERMINALS section listed, reused whole from
// src/sessions/SessionsSection.tsx (its header with the + menu, its folder groups and rows, and the menu a right press
// on the empty part opens), then the Tasks row (src/tasks/TasksBar.tsx) that opens the Tasks page, and last how much of
// each coding tool's plan is used (src/sidebar/Usage.tsx), which sat in the side menu's foot until item 85i and is one
// click from it here. A session opened from here fills the main column, and the menu keeps marking Code while it does.
// New project (item 100b) sits in the page's top bar: it opens its panel at the top of the column (src/code/NewProject.tsx).
// Under the Tasks row, Phone simulators (item 110, src/simulators/SimulatorsBand.tsx) shows this Mac's iPhone simulators and
// Android virtual devices when Xcode's or Android's tools are here.
//
// That is the developer's page. In the owner's view (item 251e, `src/code/codeView.ts`) the page is Kit's panel alone, in its owner's
// form (the lanes as cards, the box that asks what Kit should build, Kit's dial), and the first visit's choices while they last:
// New project, the terminals and their helper's card, Tasks, the phone simulators and the coding plans are not drawn. The view
// changes what is drawn and never what may be done or who decides, so a switch of it in Settings redraws this page at once.
//
// Since item 351 (docs/design/351-dev-workspace.md) the Developer view no longer stacks those bands down a reading column: it is one
// workspace the full height of the window, whose tabs (Lanes, Terminals, Phone simulators, Plans) show one at a time, each scrolling
// on its own, with the Tasks row at the tab strip's end and the shell's terminals in the bottom panel (terminal/Panel.tsx). The
// lanes' own list is the side menu's.
//
// Since item 328 the page is the Code room of the redesign (docs/design/redesign/flows/code.md): the owner's view is its Simple view,
// the developer's its Developer view, and the switch between the two sits at the right of the top bar once the first visit is over
// (its fourth card asks the same). The room has its own states around Kit's panel: a line while the window is offline, and the
// flow's words with Try again in place of the panel if drawing it threw, so the rest of the page and the lanes go on.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@manut/ui-kit";
import { t } from "../i18n";
import "../sessions/sessions.css";
import { SESSIONS_ENTRY } from "../sessions/entry";
import { SessionBackgroundMenu } from "../sessions/SessionBackgroundMenu";
import { listFolder, SessionList, SessionsHeader } from "../sessions/SessionsSection";
import { TasksBar } from "../tasks/TasksBar";
import { KitPanel } from "../code/KitPanel";
import { SideBySide, type Again } from "../jobs/SideBySide";
import { BOX_KEY } from "../jobs/AskSeveralPanel";
import { setDraft } from "../app/drafts";
import { onNewMenuClosed, openNewSessionMenu, useNewMenuWaiting } from "../sessions/newMenu";
import { NewProject } from "../code/NewProject";
import { getHost } from "../sessions/host";
import { MenuPageFrame } from "./MenuPage";
import { can } from "../runtime";
import { Usage } from "../sidebar/Usage";
import { OutsideUse } from "../usage/OutsideUse";
import { useSessions } from "../sessions/sessions";
import { CodePreferences } from "../code/FirstVisit";
import { useCodePreferences } from "../code/codeVisitState";
import { useCodeView } from "../code/codeView";
import { HelperCard } from "../terminal/HelperCard";
import { SimulatorsBand } from "../simulators/SimulatorsBand";
import { CodeViewSwitch } from "../code/CodeViewSwitch";
import { RoomGuard, RoomOffline } from "../code/roomStates";
import { useOnline } from "../lib/online";
import { DevTabs } from "../code/DevTabs";
import { useWorkspaceScope } from "../code/workspaceScope";
import { simulatorShell } from "../simulators/shell";

/** A press on the section itself, not on a row, a control or a menu: what opens the section's own menu. */
const sessionBackground = (target: EventTarget) =>
  target instanceof Element && !target.closest(".ss-row, .tg-h, button, input, textarea, select, a, [contenteditable], [role=menu], [role=menuitem]");

export function CodePage() {
  const firstVisit = useCodePreferences().stage !== "done";
  // read before the early return below, so a switch of the view never changes the order of this page's hooks
  const owner = useCodeView() === "owner";
  // A switch of the view draws the other view in the same scrolling body, so the room starts again at its top. Kept, the place a
  // person had reached down the developer's longer page opened the Simple view part way down, past its cards (item 328: what its
  // pictures showed). Only a change scrolls: the page's first drawing is at its top already.
  const col = useRef<HTMLDivElement>(null);
  const drawnView = useRef(owner);
  useLayoutEffect(() => {
    if (drawnView.current === owner) return;
    drawnView.current = owner;
    col.current?.closest(".mpage-body")?.scrollTo({ top: 0 });
  }, [owner]);
  const online = useOnline();
  const [menu, setMenu] = useState<{ x: number; y: number; focus: HTMLElement } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const { list, home } = useSessions();
  const [making, setMaking] = useState(false);
  // New project's GitHub step cannot safely go while its ask is opening or an answer to it is settling (NewProject.tsx `cannotStop`), and
  // the Simple view draws no New project, so the switch of views waits for it and says why (CodeRabbit on #476). So does the top bar's own
  // New project button, whose press would close the panel and end the hold while the shell is still working; the panel's Cancel waits too.
  const [holding, setHolding] = useState(false);
  const host = getHost();
  // New project makes a folder and a repository: the developer's, so neither its button nor its panel is drawn for the owner
  const offerNew = !owner && SESSIONS_ENTRY && !!host.projectNew;
  // the switch between the room's two views, once the first visit, whose fourth card asks the same, is over (item 328)
  const offerSwitch = SESSIONS_ENTRY && !firstVisit;
  // the job whose lanes are watched side by side (item 102b): it fills the page body, since three columns need more than the reading column
  const [several, setSeveral] = useState<string | null>(null);
  // Ask them again: the panel opens with the same rows and message, unsent. The view closes first, so the + menu is on the page to open.
  const again = (a: Again) => {
    setSeveral(null);
    setDraft(BOX_KEY, a.text);
    openNewSessionMenu({ chat: true, folder: a.cwd, again: a.picks });
  };
  // whose tab the Developer view shows: this workspace's, for the project the page shows (item 351)
  const scope = useWorkspaceScope();
  // A + menu asked for while no header of one is drawn (the Lanes tab's New lane, ⇧⌘N on another tab, Tasks' Start a lane): the
  // menu's header is the Terminals tab's, so the Developer view shows that tab for as long as the menu is wanted, and the header that
  // mounts there opens the menu at once, as it does when a press elsewhere opens this page. The kept tab is not written: when the menu
  // closes the page is on the tab it was on, so a lane or a job started from the Lanes tab is shown there, and a project shown only
  // after the page has loaded cannot take the menu's tab away from under it. A press on a tab meanwhile is the person's own.
  // The Simple view draws no header and is left as it was.
  const menuWaits = useNewMenuWaiting();
  const [forMenu, setForMenu] = useState(false);
  if (menuWaits && !forMenu && !owner && SESSIONS_ENTRY) setForMenu(true);
  useEffect(() => {
    let frame = 0;
    const off = onNewMenuClosed(() => {
      setForMenu((was) => {
        if (!was) return was;
        // The menu gave the focus back to its + button, which goes with the Terminals tab: it moves to the tab the page goes back
        // to, unless something else has it (a lane the menu started, whose box takes the keys).
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const at = document.activeElement;
          if (at && at !== document.body && at.isConnected) return;
          document.querySelector<HTMLElement>('.dev-ws-tab[aria-selected="true"]')?.focus();
        });
        return false;
      });
    });
    return () => {
      off();
      cancelAnimationFrame(frame);
    };
  }, []);
  // the phone simulators' shell, made once for the page's life: a new one at each render would start its listing over (SimulatorsBand)
  const [sims] = useState(simulatorShell);
  // the first visit's choices while they last, then Kit's panel: the Simple view's whole body and the Developer view's Lanes tab
  const lanes =
    SESSIONS_ENTRY &&
    (firstVisit ? (
      <CodePreferences visit />
    ) : (
      // the lanes run in the shell whatever this panel does, so a panel that threw says so and is drawn again on Try again
      <RoomGuard>
        <KitPanel onJobView={setSeveral} />
      </RoomGuard>
    ));
  if (several)
    return (
      <MenuPageFrame page="code" title={t("menu.code")}>
        <SideBySide job={several} onBack={() => setSeveral(null)} onAgain={again} />
      </MenuPageFrame>
    );
  return (
    <MenuPageFrame
      page="code"
      title={t("menu.code")}
      acts={
        offerSwitch ? (
          <>
            <CodeViewSwitch why={holding ? t("room.view.hold") : undefined} />
            {offerNew && (
              <Button aria-expanded={making} onClick={() => setMaking((v) => !v)} title={t("proj.newTip")} why={holding ? t("proj.hold") : undefined} testId="np-open">
                {t("proj.new")}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {owner ? (
        <div className="col" ref={col} data-view="owner">
          {/* Kit's coding agents need the internet; the lanes stay as they are on this Mac, and nothing is held back by the line */}
          {SESSIONS_ENTRY && !online && <RoomOffline />}
          {lanes}
        </div>
      ) : (
        // The Developer view is one workspace (item 351): the tabs below the top bar, the full height of the window, and the
        // terminals in the bottom panel under it, which the terminal key shows and hides.
        <DevTabs
          scope={scope}
          force={forMenu ? "terminals" : undefined}
          onPick={() => setForMenu(false)}
          col={col}
          end={<TasksBar />}
          top={
            <>
              {SESSIONS_ENTRY && !online && <RoomOffline />}
              {/* a terminal helper whose terminals cannot reach Apple's certificate service (item 153i): only while its switch is on */}
              <HelperCard />
              {offerNew && <NewProject host={host} home={home} open={making} onClose={() => setMaking(false)} onMade={listFolder} onHold={setHolding} />}
            </>
          }
          tabs={[
            ...(SESSIONS_ENTRY ? [{ id: "lanes" as const, label: t("lane.title"), body: lanes }] : []),
            ...(SESSIONS_ENTRY
              ? [
                  {
                    id: "terminals" as const,
                    label: t("nav.terminals"),
                    body: (
                      // It keeps the sidebar section's test id, so what found TERMINALS there finds it here.
                      <section
                        className="terms"
                        data-testid="side-sessions"
                        tabIndex={-1}
                        onPointerDown={(e) => {
                          // Keep the previous focus for Escape, before the right press can blur it.
                          if (e.button === 2 && sessionBackground(e.target)) e.preventDefault();
                        }}
                        onContextMenu={(e) => {
                          // Rows own their menu, and controls and text fields keep their native one.
                          if (!sessionBackground(e.target)) return;
                          e.preventDefault();
                          const focus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : e.currentTarget;
                          const box = e.currentTarget.getBoundingClientRect();
                          setMenu({ x: e.clientX || box.left + 8, y: e.clientY || box.top + 8, focus });
                        }}
                      >
                        <SessionsHeader />
                        <SessionList />
                        {menu && <SessionBackgroundMenu at={menu} onClose={closeMenu} />}
                      </section>
                    ),
                  },
                ]
              : []),
            // This Mac's phone simulators (item 110): closed until opened, and no tab where there is no shell to ask.
            ...(sims ? [{ id: "phones" as const, label: t("sims.title"), body: <SimulatorsBand shell={sims} /> }] : []),
            // The coding CLIs' subscription usage, which only a runtime that reads their logins has.
            ...(can("accounts")
              ? [
                  {
                    id: "plans" as const,
                    label: t("room.tab.plans"),
                    body: (
                      <section className="code-plans" aria-labelledby="code-plans-h" data-testid="code-plans">
                        <div className="band" id="code-plans-h">
                          {t("menu.plans")}
                        </div>
                        <Usage named />
                        <OutsideUse list={list} />
                      </section>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
    </MenuPageFrame>
  );
}
