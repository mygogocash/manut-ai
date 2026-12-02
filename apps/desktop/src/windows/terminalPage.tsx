import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { termFontsReady } from "../sessions/term/fonts";
import { closeOwnWindow, onCloseRequest } from "./secondaryMenu";
import { createSecondaryModel, type SecondaryModel, type ViewSource } from "./secondaryModel";
import { savedLook } from "./secondaryPage";
import { WaitScreen } from "./SecondaryView";
import { createTerminalDisplay, type DisplayClient, type TerminalDisplay } from "./terminalDisplay";
import { createSurface, type Surface } from "./terminalSurface";
import { TerminalView } from "./TerminalView";

/** Until the first screen of the terminal has been taken in, the window says what any second window says (loading, disconnected,
 *  failed); after it, the terminal stays on the page whatever the client does, with the same words over it. */
function TerminalPage({ model, display, surface }: { model: SecondaryModel; display: TerminalDisplay; surface: Surface }) {
  const screen = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  const phase = useSyncExternalStore(display.subscribe, display.getSnapshot, display.getSnapshot);
  if (phase.kind === "waiting") return <WaitScreen model={model} />;
  return <TerminalView display={display} surface={surface} screen={screen} />;
}

/** Draws a terminal's window into `root`, over the view client, and returns what ends it. The minimal screens are drawn at once; the
 *  terminal's own parts (xterm, its fonts) load behind them, and the display reads what main has already published when it starts. */
export function mountTerminal(root: HTMLElement, client: DisplayClient & ViewSource): () => void {
  document.documentElement.dataset.theme = savedLook();
  const model = createSecondaryModel(client);
  const tree = createRoot(root);
  const fallback = <WaitScreen model={model} />;
  tree.render(fallback);
  let display: TerminalDisplay | null = null;
  let closing: (() => void) | null = null;
  let unregister: (() => void) | null = null;
  let gone = false;
  // The bundled font before the first terminal is made, so its cells are measured in it (the main window waits the same).
  void termFontsReady().then(() => {
    if (gone) return;
    const surface = createSurface(savedLook);
    const made = createTerminalDisplay(client, surface);
    display = made;
    surface.onFit((cols, rows) => made.fitted(cols, rows));
    tree.render(<TerminalPage model={model} display={made} surface={surface} />);
    // a window that is closing says so if it still can; the owner hears of one that could not from the shell and from silence
    closing = () => made.giveBack();
    window.addEventListener("pagehide", closing);
    // Close Window (⌘W) is Return while there is a terminal to give back, and closes the window when there is not: before its first
    // screen came, or after the display ended (the terminal went back, was closed or was lost), when the Return button is gone too
    // (item 163l). The program is never closed or signalled by either.
    unregister = onCloseRequest(() => {
      const phase = made.getSnapshot().kind;
      return phase === "end" || phase === "waiting" ? closeOwnWindow() : made.giveBack();
    });
  });
  return () => {
    gone = true;
    unregister?.();
    if (closing) window.removeEventListener("pagehide", closing);
    display?.stop();
    tree.unmount();
    model.stop();
  };
}
