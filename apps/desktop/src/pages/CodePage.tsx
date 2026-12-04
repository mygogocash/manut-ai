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
// form (the box that asks what Kit should build, the lanes as rows of work, Kit's dial), and the first visit's choices while they last:
// New project, the terminals and their helper's card, Tasks, the phone simulators and the coding plans are not drawn. The view
// changes what is drawn and never what may be done or who decides, so a switch of it in Settings redraws this page at once.
import { useCallback, useState } from "react";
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
import { openNewSessionMenu } from "../sessions/newMenu";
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

/** A press on the section itself, not on a row, a control or a menu: what opens the section's own menu. */
const sessionBackground = (target: EventTarget) =>
  target instanceof Element && !target.closest(".ss-row, .tg-h, button, input, textarea, select, a, [contenteditable], [role=menu], [role=menuitem]");

export function CodePage() {
  const firstVisit = useCodePreferences().stage !== "done";
  // read before the early return below, so a switch of the view never changes the order of this page's hooks
  const owner = useCodeView() === "owner";
  const [menu, setMenu] = useState<{ x: number; y: number; focus: HTMLElement } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const { list, home } = useSessions();
  const [making, setMaking] = useState(false);
  const host = getHost();
  // New project makes a folder and a repository: the developer's, so neither its button nor its panel is drawn for the owner
  const offerNew = !owner && SESSIONS_ENTRY && !!host.projectNew;
  // the job whose lanes are watched side by side (item 102b): it fills the page body, since three columns need more than the reading column
  const [several, setSeveral] = useState<string | null>(null);
  // Ask them again: the panel opens with the same rows and message, unsent. The view closes first, so the + menu is on the page to open.
  const again = (a: Again) => {
    setSeveral(null);
    setDraft(BOX_KEY, a.text);
    openNewSessionMenu({ chat: true, folder: a.cwd, again: a.picks });
  };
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
        offerNew && !firstVisit ? (
          <button type="button" className="btn" aria-expanded={making} onClick={() => setMaking((v) => !v)} title={t("proj.newTip")} data-testid="np-open">
            {t("proj.new")}
          </button>
        ) : undefined
      }
    >
      <div className="col" data-view={owner ? "owner" : "developer"}>
        {/* a terminal helper whose terminals cannot reach Apple's certificate service (item 153i): only while its switch is on */}
        {!owner && <HelperCard />}
        {offerNew && <NewProject host={host} home={home} open={making} onClose={() => setMaking(false)} onMade={listFolder} />}
        {SESSIONS_ENTRY && (firstVisit ? <CodePreferences visit /> : <KitPanel onJobView={setSeveral} />)}
        {!owner && SESSIONS_ENTRY && (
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
        )}
        {!owner && <TasksBar />}
        {/* This Mac's phone simulators (item 110): closed until opened, and absent where there is no shell to ask. */}
        {!owner && <SimulatorsBand />}
        {/* The coding CLIs' subscription usage, which only a runtime that reads their logins has. */}
        {!owner && can("accounts") && (
          <section className="code-plans" aria-labelledby="code-plans-h" data-testid="code-plans">
            <div className="band" id="code-plans-h">
              {t("menu.plans")}
            </div>
            <Usage named />
            <OutsideUse list={list} />
          </section>
        )}
      </div>
    </MenuPageFrame>
  );
}
