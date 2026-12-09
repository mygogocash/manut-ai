import { assignment, shellBridge, type Registration, type WindowBridge } from "./bridge";
import { shellMenu, type MenuSource } from "./menuRequest";
import { watchMenu } from "./secondaryMenu";
import { isTerminalTarget } from "./protocol";
import { mountSecondary } from "./secondaryPage";
import { createViewClient } from "./viewClient";
import { createCoreFeed, shellCore, type CoreReader } from "./coreFeed";

/** A SESSIONS id, the only name the core reads a journal under (`valid_session` in `session_core/journal.rs`). */
const SESSION_ID = /^s\d{1,63}$/;

/** The page's one element to draw into. A page with no document, which only a unit test is, draws nothing and the client reads all the same. */
const pageRoot = () => (typeof document === "undefined" ? null : document.getElementById("root"));

/** A secondary window's whole start-up: a cache of what main published for the one target the shell gave this window, and its screens
 *  drawn over it (item 163f's, and the lane view of item 163g). The screens are drawn before the first read, so a window that has not been answered yet already
 *  says so. Its imports are the view client, the shell commands, the protocol, the screens and their words and nothing else, so it
 *  cannot build a store, a host, a runtime or a service; `secondary.test.ts` reads the import graph to keep it so. */
export async function startSecondary(role: Registration, bridge: WindowBridge = shellBridge, root: HTMLElement | null = pageRoot(), menu: MenuSource = shellMenu, core: CoreReader = shellCore) {
  if (role.role !== "secondary") throw new Error("secondary_required");
  const client = createViewClient(assignment(role), bridge);
  // The screens last as long as the page does, so nothing keeps the unmount this returns.
  if (root) {
    if (role.target && isTerminalTarget(role.target)) {
      // A terminal's window loads xterm and the display's parts only when it is one (item 163j), a session's or a panel pane's (item
      // 163k: the window shows a screen and cannot tell which); the minimal screens are drawn first.
      const { mountTerminal } = await import("./terminalPage");
      mountTerminal(root, client);
    } else {
      // A lane's window reads its session from the core itself (item 221b), so the conversation goes on while main's page reloads. The
      // feed lasts as long as the page: the core ends its subscription when the page goes, or when the window stops showing the lane.
      const laneId = role.target?.kind === "lane" ? role.target.laneId : null;
      // Its answers (item 221c) name the display the shell showed it the lane under, which the shell checks before and right before each.
      mountSecondary(root, client, bridge, laneId && SESSION_ID.test(laneId) ? createCoreFeed(laneId, core, { display: role.displayGeneration }) : null);
    }
  }
  await client.connect();
  // Close Window (⌘W) reaches this window only when it has the keyboard, as a request of the shell's that is taken once (item 163l): the
  // target goes back to main and the window closes. The listener adds the one event this page hears besides the shell's hint of a change.
  await watchMenu(menu);
  return client;
}
