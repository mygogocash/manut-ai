import { createRoot } from "react-dom/client";
import { startMotionDriver } from "../lib/firstPaint";
import { startHiddenMark } from "../app/hidden";
import { App } from "../app/App";
import { getSessions } from "../sessions/sessions";
import { bootResume } from "../app/resumeBoot";
import { startSignOutClear } from "../app/signOutClear";
import { startTermLinks } from "../sessions/termLinkOpen";
import { startChatLinks } from "../chat/chatLinkOpen";
import { startTermShare } from "../sessions/termShare";
import { startSnapshots } from "../computer/snapshot";
import { resolveTheme } from "../app/theme";
import { bootTheme } from "../theme/apply";
import { readTheme } from "../state/store";
import { learnThisHost } from "../terminal/host";
import { watchPageErrors } from "../report/errors";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { LoadFailed } from "../pages/MenuPage";
import { maskSecrets } from "../lib/secrets";
import { watchFirstPaint } from "../measures/start";
import { codeView } from "../code/codeView";
import { inTauri } from "../lib/tauri";
import { resumeMachines } from "../machines/client";
import { adoptCarriedWindow } from "./display";

let started = false;

/** The owner window's start-up, which used to be the body of `src/main.tsx`: the same steps in the same order. Only a window the shell
 *  has named main reaches it (`bootstrap.ts`), and it does nothing the second time it is asked, so the reset below, which stops what an
 *  earlier load of the page left running, and every service run once for the page. */
export function startMain(): void {
  if (started) return;
  started = true;
  // The theme is set before <App> mounts, so the first paint is already in the person's theme: dark or light, and the
  // person's own colours when they picked a theme of their own (item 99b).
  document.documentElement.dataset.theme = resolveTheme(readTheme());
  bootTheme();

  // the page's own uncaught errors, kept in memory for Settings › Report a problem and nowhere else
  watchPageErrors();

  // What this Mac draws of Kit's work, owner's or developer's, is decided here and not at the first lane screen (item 251b). The default
  // reads what this Mac keeps of the person's earlier use of Code, and a lane started from the side menu before Code was ever opened
  // is one more such fact: decided any later, it would turn a person who has not used Code into a developer the moment their first
  // lane began. It reads this Mac's own storage only, so it waits on nothing.
  codeView();

  // A sign-out the person chooses clears what they left half done on this computer (item 377), from whichever screen they press it on, so
  // the cleanup is taken on before any screen exists.
  startSignOutClear();

  // A reload keeps the shell (and any agent the last page started) alive: stop those before any UI exists.
  void getSessions().reset();
  // This computer's name, once, before any terminal starts: OSC 7 from it counts as local in every terminal.
  void learnThisHost();
  // Then put back what was open before manut last closed (an update restart, a quit, a crash); the sessions that
  // continue by themselves start once that reset is done. In the desktop app the list is read from the app's process first
  // (item 218), and everything after waits for it, so nothing is drawn or opened before the list is back.
  const booting = bootResume();
  if (booting) void booting.then(afterResume, afterResume);
  else afterResume();
}

/** The rest of main's start-up, once the SESSIONS list is back. */
function afterResume(): void {
  // manut://terminal/<id> links opened from outside: the ones waiting, then each new one (after the list is back)
  startTermLinks();
  // manut://chat/<workspace>/<chat> links (item 331b): opened once the workspaces are read, or said to be not in this app
  startChatLinks();
  // the status files bots holding a terminal link read, and the requests they leave (shown as cards, typed only on Allow)
  startTermShare();
  // a snapshot of any app (item 104): what the key the person set took opens in a new chat's box, never sent from here
  startSnapshots();
  // "Reach this Mac from your phone" comes back on only for a person who turned it on after its consent sheet; for everyone
  // else this reads one saved choice and does nothing (src/remote/state.ts).
  void import("../remote/state").then((m) => m.resumeRemote());
  // the machines this desktop paired with (item 108e): the client is built, and dials, only when the keychain holds one
  // It is a static import now (the module is in the first load through the sidebar anyway), but it still runs after this function has
  // finished, as the dynamic import made it, so the first render is not held for the keychain read.
  queueMicrotask(() => void resumeMachines());
  // A lane window the page before this one left open when it loaded again (item 221) is shown from this page now, once the lane is back
  // in the list read above. Only the desktop app keeps such a window; elsewhere there is none to ask about.
  if (inTauri()) queueMicrotask(() => void adoptCarriedWindow());
  // Kit's words under a command, given to the core for a lane's own window to draw (item 221i); a host with no core to give them to
  // (the web app) starts nothing
  void import("./askSays").then((m) => m.startMainAskSays());
  // pages that name their moves (rows arriving once, rows sliding to a new place) are looked after in one place
  startMotionDriver();
  // a hidden window holds its loops still (item 136)
  startHiddenMark();
  // item 212: how long this start takes, told to the shell as numbers and kept on this computer only (src/measures/)
  watchFirstPaint();
  // No gate in front of the app: Oh My Hermes waited here for its bridge process (and offered to install Hermes).
  // Manut AI's runtime is reached through `src/runtime`, and the default one lives in this page, so there is nothing
  // to wait for. A runtime that can be away says so through the store's `conn` state, which the chat already shows.
  // A render that throws past every part's own boundary shows the page's "did not load" banner instead of a blank window; Try
  // again draws the app once more.
  createRoot(document.getElementById("root")!).render(
    <ErrorBoundary fallback={(e, retry) => <LoadFailed details={maskSecrets(e.message || e.name)} onRetry={retry} testId="app-failed" />}>
      <App />
    </ErrorBoundary>,
  );
}
