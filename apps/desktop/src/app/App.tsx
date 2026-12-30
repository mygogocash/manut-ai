import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { KitWordsProvider } from "@manut/ui-kit";
import { unlistedName } from "../lib/lead";
import "../theme/fonts.css";
import "../theme/tokens.css";
// after the tokens: more contrast for the people who ask the system for it (item 136)
import "../theme/contrast.css";
import "../theme/base.css";
import "../theme/motion.css";
import "./app.css";
import { getStore, isMenuPage, useStore, type MenuPage } from "../state/store";
import { MentionContext, type Mentions } from "../chat/parts/Mention";
import { botResolver } from "../chat/parts/mentions";
import { slots } from "../features";
import { Sidebar } from "../sidebar/Sidebar";
import { SideResizer, SideShow, useSideDrag, useSideOnWindow } from "../sidebar/SideEdge";
import { Chat } from "../chat/Chat";
import { DetailsFallback } from "./DetailsFallback";
import { PanelResizer } from "./PanelResizer";
import { PauseBanner } from "./PauseBanner";
import { useSharedPause } from "../pages/pauseShared";
import { kitWords } from "../ui/kitWords";
import { AppToasts } from "../ui/toasts";
import { TermMenu } from "../sessions/term/TermMenu";
import { CloseToasts } from "../sessions/CloseToasts";
import { StopSender } from "../canvas/stopSender";
import { WindowNote } from "../windows/WindowNote";
import { DaemonQuitCard } from "../sessions/term/DaemonCards";
import { SnapshotNotice } from "../computer/SnapshotNotice";
import { ComputerRunBar } from "../computer/ComputerRunBar";
import { Palette } from "../palette/Palette";
import { KeySheet } from "../keysheet/KeySheet";
import { LaneSwitcher } from "../code/LaneSwitcher";
import { SettingsView } from "./SettingsView";
import { LazyBoundary, PageFallback, retryableLazy, type RetryableLazy } from "./PageFallback";
import { HomePage } from "../pages/HomePage";
import { Onboarding } from "../onboarding/Onboarding";
import { isFirstRunOpen } from "../onboarding/flow";
import { ImportPast, useImportOffer } from "../importPast/ImportPast";
import { Chatgpt } from "../chatgpt/Chatgpt";
import { TeamReportCard } from "../report/TeamReportCard";
import { RemoveConversation } from "../threads/RemoveConversation";
import { ShareChat } from "../sidebar/ShareChat";
import { McpCards } from "../threadsMcp/Cards";
import { LaneScriptCards } from "../code/LaneScriptCards";
import { MachineChatSheet } from "../machines/MachineChat";
import { NewMachineThreadSheet } from "../machines/NewMachineThread";
import { MoveProjectSheet } from "../machines/MoveProject";
import { startMcp } from "../threadsMcp/start";
import { useLookAttributes, useThemeAttribute } from "./theme";
import { useThemeSheet } from "../theme/apply";
import { useShortcuts } from "./shortcuts";
import { useAsksBadge } from "./badge";
import { startPower } from "../lib/power";
import { startWorkflows } from "../workflows/runner";
import { startDisputeReminders } from "../disputes/reminders";
import { setTerminalCwd, useTermPanel } from "../terminal/state";

// The terminal view (and xterm with it) loads when a session is first opened.
const SessionView = lazy(() => import("../sessions/SessionView").then((m) => ({ default: m.SessionView })));
const SessionPanel = lazy(() => import("../sessions/SessionPlans").then((m) => ({ default: m.SessionPanel })));
// The bottom terminal panel (Ctrl+`) loads the first time it opens, then stays mounted so hidden shells keep running.
const TerminalPanel = lazy(() => import("../terminal/Panel").then((m) => ({ default: m.TerminalPanel })));
// Secondary desktop pages and the job canvas load lazily on first open so they stay out of the first-render bundle (Perf Plan #9).
// Each uses retryableLazy + LazyBoundary so a failed chunk load stays isolated to that route and Retry starts a fresh import.
const LAZY_SECONDARY_PAGES: Record<Exclude<MenuPage, "home"> | "automations" | "plugins" | "tasks" | "updates" | "activity", RetryableLazy> = {
  needs: retryableLazy(() => import("../pages/NeedsPage").then((m) => ({ default: m.NeedsPage }))),
  team: retryableLazy(() => import("../pages/TeamPage").then((m) => ({ default: m.TeamPage }))),
  code: retryableLazy(() => import("../pages/CodePage").then((m) => ({ default: m.CodePage }))),
  artifacts: retryableLazy(() => import("../pages/ArtifactsPage").then((m) => ({ default: m.ArtifactsPage }))),
  customize: retryableLazy(() => import("../pages/CustomizePage").then((m) => ({ default: m.CustomizePage }))),
  history: retryableLazy(() => import("../pages/HistoryPage").then((m) => ({ default: m.HistoryPage }))),
  automations: retryableLazy(() => import("../pages/Automations").then((m) => ({ default: m.AutomationsPage }))),
  plugins: retryableLazy(() => import("../pages/Plugins").then((m) => ({ default: m.PluginsPage }))),
  tasks: retryableLazy(() => import("../tasks/TasksPage").then((m) => ({ default: m.TasksPage }))),
  updates: retryableLazy(() => import("../pages/UpdatesPage").then((m) => ({ default: m.UpdatesPage }))),
  activity: retryableLazy(() => import("../pages/ActivityPage").then((m) => ({ default: m.ActivityPage }))),
};
type CanvasHostProps = { inert?: boolean; onOver?: (over: boolean) => void };
const CanvasHost = retryableLazy<CanvasHostProps>(() => import("../canvas/CanvasHost").then((m) => ({ default: m.CanvasHost })));
const EMPTY_PROPS: Record<string, never> = {};

export function App() {
  const s = useStore();
  useThemeAttribute(s.ui.theme);
  useLookAttributes(s.ui.look);
  // the person's own theme, or the brand's look (item 99b): a stylesheet after tokens.css and contrast.css
  useThemeSheet(s.ui.look.palette);
  useShortcuts();
  useAsksBadge();
  const term = useTermPanel();
  // Bring over (item 101e): once the first-run setup is out of the way, the first launch looks once for Claude Code and Codex
  // work to offer
  const firstRun = isFirstRunOpen(s.ui);
  useImportOffer(firstRun);
  useEffect(() => {
    void s.init();
    // close = hide to the tray, keep awake while agents work (Settings › General)
    void startPower();
    // Settings › Workflows' clock: it runs while the app is open, and starts nothing while Workflows is off
    startWorkflows();
    // Seller dispute deadline reminders (item 390, S4): runs only while the app is open, owner-only
    startDisputeReminders();
    // other programs' calls (item 103): the shell hands the page nothing until it listens, and nothing while it is off
    void startMcp();
    // init is idempotent in the store; run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bot = s.bots.find((b) => b.name === s.selectedBot) ?? null;
  // Settings is a window over the app (item 326), not a page in the main column: the place it was opened from stays drawn behind
  // it, which is where closing it lands (the store's `back`, with a session only while it is still open). Everything below that
  // reads which place is showing reads this, so the chat's panel and the terminal stay as they were under the window.
  const settingsOpen = s.ui.view === "settings";
  // A canvas in a room too narrow for both is drawn over the page (item 325), so the page under it takes no focus, as under
  // Settings: Shift+Tab out of the canvas would otherwise reach a chat control nobody can see. Beside it, both take the keys.
  const [covered, setCovered] = useState(false);
  // Mount CanvasHost lazily only while a job canvas is open so CanvasHost and JobCanvas stay out of the initial bundle
  // and closing the canvas tears down any failed-load boundary cleanly (once loaded, React.lazy resolves synchronously).
  const canvasOpen = s.ui.canvas !== null;
  // Capture the opener element synchronously when the canvas transitions closed -> open before CanvasHost suspends, so
  // if focus slips to document.body while the lazy chunk loads we still restore focus to the original opener on close.
  const prevCanvasOpen = useRef(canvasOpen);
  const canvasOpener = useRef<HTMLElement | null>(null);
  if (canvasOpen && !prevCanvasOpen.current) {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    canvasOpener.current = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  prevCanvasOpen.current = canvasOpen;
  useEffect(() => {
    if (canvasOpen) return;
    const opener = canvasOpener.current;
    canvasOpener.current = null;
    if (!opener || !opener.isConnected || opener.closest("[inert]")) return;
    const at = document.activeElement;
    // Restore only if CanvasPane's unmount fallback landed on body or composer instead of the captured opener.
    if (!at || at === document.body || (at !== opener && at.getAttribute("data-testid") === "composer")) {
      opener.focus();
    }
  }, [canvasOpen]);
  const shown = settingsOpen ? (s.ui.under ?? (s.ui.back === "session" && !s.ui.session ? "chat" : s.ui.back)) : s.ui.view;
  // the terminal panel's next tab starts in the open thread's folder (the bot's main chat: home)
  const threadCwd = shown === "chat" && bot && s.ui.thread ? ((s.threads[bot.name] ?? []).find((r) => r.thread === s.ui.thread)?.cwd ?? null) : null;
  useEffect(() => setTerminalCwd(threadCwd), [threadCwd]);
  // `@name` in any chat text opens that bot's chat; the open chat's own bot is not a link
  const current = shown === "chat" ? s.selectedBot : null;
  const mentions = useMemo<Mentions>(() => {
    const names = new Map(s.bots.map((b) => [b.name, b.display_name || b.name]));
    return {
      resolve: botResolver(s.bots),
      nameOf: (b) => names.get(b) ?? unlistedName(b),
      current,
      open: (b) => {
        const st = getStore();
        if (st.getState().ui.panelMax) st.actions.setPanelMax(false);
        void st.actions.selectBot(b);
      },
    };
  }, [s.bots, current]);
  // the kit's controls say a few words of their own (a field's count, a toast's Undo): in the person's language, made once per language
  const kitSays = useMemo(() => kitWords(s.ui.lang), [s.ui.lang]);
  // a bot's chat shows its Details and Plans; a SESSIONS chat shows Plans for that session alone
  const onSession = shown === "session" && !!s.ui.session;
  const panelOpen = s.ui.panelOpen && ((shown === "chat" && !!bot) || onSession);
  // maximised in place: the panel takes the chat column's room; the chat stays mounted (draft, scroll, stream)
  const panelMax = panelOpen && !onSession && s.ui.panelMax;
  const Details = slots.detailsPanel;
  const close = () => s.togglePanel(false);
  const lazyPageEntry =
    shown !== "home" && (isMenuPage(shown) || shown === "automations" || shown === "plugins" || shown === "tasks" || shown === "updates" || shown === "activity")
      ? LAZY_SECONDARY_PAGES[shown]
      : null;

  // the side menu's width and whether it shows, on the window (sidebar/SideEdge.tsx)
  const [sideDrag, setSideDrag] = useSideDrag();
  useSideOnWindow(sideDrag);

  // While everyone is paused the banner is the page's first stop (PauseBanner.tsx), but it stands in the chat column, which a maximised
  // panel folds away and makes inert, so a pause that arrives gives the column back (the panel stays open) and the person is told, with
  // Resume in reach. Only the arrival does it: the panel's own button is the person's, and pressing it while paused is theirs to choose
  // (CodeRabbit, 5 Dec 2026).
  const team = useSharedPause(s.shops.current);
  const teamPaused = team?.paused === true;
  // What the app knows of the shown shop's team, on the window: paused, working, or nothing while nobody has read it. The banner draws nothing
  // both for a team that works and for one not read yet, so this is how a spec can tell that the banner has read the shop shown before it
  // says there is no banner (e2e/team-page.spec.ts, CodeRabbit, 5 Dec 2026).
  const teamKnown = team ? (team.paused ? "paused" : "working") : undefined;
  useEffect(() => {
    if (teamPaused && getStore().getState().ui.panelMax) getStore().actions.setPanelMax(false);
  }, [teamPaused]);

  // The first-run setup fills the window, as the canvas's Welcome and Onboarding boards have no side menu. The store
  // still starts behind it (the effect above), so Home and the team are ready when it ends.
  if (firstRun) return <Onboarding />;

  return (
    <MentionContext.Provider value={mentions}>
    <KitWordsProvider words={kitSays}>
    <div className={`window${panelOpen ? " panel-open" : ""}${panelMax ? " panel-max" : ""}`} data-testid="window" data-team={teamKnown} lang={s.ui.lang}>
      <Sidebar />
      <SideResizer drag={sideDrag} onDrag={setSideDrag} />
      <SideShow />
      <main className="main" tabIndex={-1} inert={panelMax} aria-hidden={panelMax || undefined}>
        {/* while everyone is paused, on every page, first in the page: Resume is the first thing the keyboard reaches in the page, after the
            side menu, which comes before every page (item 327; docs/design/redesign/flows/team.md, "Keyboard and screen reader") */}
        <PauseBanner />
        {/* The page is inert under the Settings window: it stays mounted behind it, and a field of it that takes the focus late (a new session's
            composer, once its folder is read) would otherwise get the keys the window's own Tab handler cannot bring back. The terminal below
            is left out of it, as before: Settings' GitHub sign-in opens a tab there and the page that asked for it stays open to hear it end.
            `display: contents` keeps the page's own boxes where they were in the column.
            The stage holds the page and, while one is open, the canvas beside it (item 325). With no canvas both boxes are
            `display: contents`, so the page lays out exactly as before; with one they become a row, and the page stays the same
            element either way, so opening a canvas never redraws the chat (its draft, its scroll, a turn streaming in). */}
        <div className={`stage${s.ui.canvas ? " on" : ""}`} data-testid="stage">
        <div className="stage-page" inert={settingsOpen || (covered && !!s.ui.canvas)}>
        {shown === "home" ? (
          <HomePage />
        ) : lazyPageEntry ? (
          <LazyBoundary entry={lazyPageEntry} props={EMPTY_PROPS} routeKey={shown} fallback={<PageFallback />} />
        ) : shown === "session" ? (
          <Suspense fallback={null}>
            <SessionView />
          </Suspense>
        ) : <Chat />}
        </div>
        {canvasOpen && (
          <div className="stage-canvas-slot" style={{ display: "contents" }} inert={settingsOpen} data-testid="canvas-slot">
            <LazyBoundary
              entry={CanvasHost}
              props={{ inert: settingsOpen, onOver: setCovered }}
              routeKey="canvas"
              fallback={null}
              errorTestId="canvas-failed"
            />
          </div>
        )}
        </div>
        {term.mounted && (
          <Suspense fallback={null}>
            <TerminalPanel />
          </Suspense>
        )}
        <TermMenu />
      </main>
      {/* inert while closed: the off-screen panel takes no focus and no clicks */}
      <aside className="details" aria-hidden={!panelOpen} inert={!panelOpen} data-testid="details">
        <PanelResizer open={panelOpen} tab={onSession ? "runs" : s.ui.panelTab} max={panelMax} />
        {onSession ? (
          // mounted only while open: a closed panel reads nothing, and reopening it reads the session's run afresh
          panelOpen && (
            <Suspense fallback={null}>
              <SessionPanel onClose={close} />
            </Suspense>
          )
        ) : bot &&
          (Details ? (
            <Details bot={bot} open={panelOpen} onClose={close} />
          ) : (
            <DetailsFallback bot={bot} onClose={close} />
          ))}
      </aside>
      {/* Settings: one window over the app, with the place it was opened from still drawn behind it (item 326). It is under the
          palette, the key sheet and the confirm cards, which open over it. */}
      {settingsOpen && <SettingsView />}
      {/* The undo toasts of a closed terminal belong to the app, not to the Code page's list: ⌘W closes the terminal in
          view, and the list is not drawn then. */}
      <CloseToasts />
      {/* A Stop kept while the app was offline goes out when the connection is back, wherever the person is by then (item 383c3a) */}
      <StopSender />
      {/* why a terminal stayed here when asked for in its own window (item 163n): nothing while the switch is off */}
      <WindowNote />
      {/* a quit that finds terminals kept in the helper asks here: keep them running, stop them, or stay (item 153f) */}
      <DaemonQuitCard />
      {/* a press of the snapshot's key that read nothing says why, over whatever is showing (item 104) */}
      <SnapshotNotice />
      {/* small bar shown while a computer use job runs: what it is doing and Stop (item 407) */}
      <ComputerRunBar />
      {/* ⌘K and the menu's Search open it over whatever is showing */}
      <Palette />
      <LaneSwitcher />
      {/* ⌘/, the palette's Show every shortcut and Settings' button open the key sheet, over whatever is showing (item 167d) */}
      <KeySheet />
      {/* Bring over's offer, over whatever is showing: once on a first launch, then from History */}
      <ImportPast />
      {/* bringing over from ChatGPT: the import of an export, what it remembers, and an imported chat read (item 311) */}
      <Chatgpt />
      {/* private scrubbed problem report card sent to the Manut team only after Send (item 402) */}
      <TeamReportCard />
      {/* the question before a conversation with Buddy is removed for good, over whatever is showing (item 102l-6) */}
      <RemoveConversation />
      <ShareChat />
      {/* a program outside Manut AI asking to be let in, to read a chat or to send one a message, over whatever is showing (item 103) */}
      <McpCards />
      <LaneScriptCards />
      {/* a machine's chat, and New thread on a machine, over whatever is showing (item 108e): nothing is drawn until one is opened */}
      <MachineChatSheet />
      <NewMachineThreadSheet />
      {/* Move to another machine (item 108i), opened from a project's menu: nothing is drawn until it is */}
      <MoveProjectSheet />
      {/* the app's one shelf of toasts: what a page did, with Undo or a next step, outliving the page that said it (item 327) */}
      <AppToasts />
    </div>
    </KitWordsProvider>
    </MentionContext.Provider>
  );
}
