import { assignment, shellBridge, type Registration, type WindowBridge } from "./bridge";
import { isTerminalTarget } from "./protocol";
import { mountSecondary } from "./secondaryPage";
import { createViewClient } from "./viewClient";

/** The page's one element to draw into. A page with no document, which only a unit test is, draws nothing and the client reads all the same. */
const pageRoot = () => (typeof document === "undefined" ? null : document.getElementById("root"));

/** A secondary window's whole start-up: a cache of what main published for the one target the shell gave this window, and its screens
 *  drawn over it (item 163f's, and the lane view of item 163g). The screens are drawn before the first read, so a window that has not been answered yet already
 *  says so. Its imports are the view client, the shell commands, the protocol, the screens and their words and nothing else, so it
 *  cannot build a store, a host, a runtime or a service; `secondary.test.ts` reads the import graph to keep it so. */
export async function startSecondary(role: Registration, bridge: WindowBridge = shellBridge, root: HTMLElement | null = pageRoot()) {
  if (role.role !== "secondary") throw new Error("secondary_required");
  const client = createViewClient(assignment(role), bridge);
  // The screens last as long as the page does, so nothing keeps the unmount this returns.
  if (root) {
    if (role.target && isTerminalTarget(role.target)) {
      // A terminal's window loads xterm and the display's parts only when it is one (item 163j), a session's or a panel pane's (item
      // 163k: the window shows a screen and cannot tell which); the minimal screens are drawn first.
      const { mountTerminal } = await import("./terminalPage");
      mountTerminal(root, client);
    } else mountSecondary(root, client, bridge);
  }
  await client.connect();
  return client;
}
