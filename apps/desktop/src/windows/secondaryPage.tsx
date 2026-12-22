import "../theme/fonts.css";
import "../theme/tokens.css";
import "../theme/contrast.css";
import "../theme/base.css";
import "@manut/ui-kit/controls.css";
import "./secondary.css";
import { createRoot } from "react-dom/client";
import type { WindowBridge } from "./bridge";
import type { CoreFeed } from "./coreFeed";
import type { LaneClient } from "./LaneView";
import { createSecondaryModel } from "./secondaryModel";
import { SecondaryView } from "./SecondaryView";

/** Dark or light as the person chose it in the main window (`manut.theme`: dark, light or system), read once. This window reads the
 *  choice and never writes it: settings have one owner, and following a change made while this window is open is 163g's. */
export function savedLook(): "dark" | "light" {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem("manut.theme");
  } catch {
    // no storage: follow the system, as the app does with no choice saved
  }
  if (saved === "dark" || saved === "light") return saved;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Draws the window's screens into `root`, over what the view client holds, and returns what ends them. The lane view acts through the
 *  client and reads its receipts through the bridge: it holds no store, and calls nothing else. */
export function mountSecondary(root: HTMLElement, client: LaneClient, bridge: Pick<WindowBridge, "receipt">, feed: CoreFeed | null = null): () => void {
  document.documentElement.dataset.theme = savedLook();
  const model = createSecondaryModel(client);
  const tree = createRoot(root);
  tree.render(<SecondaryView model={model} client={client} bridge={bridge} feed={feed} />);
  return () => {
    tree.unmount();
    model.stop();
    // what the core still sends on the feed's channel changes nothing once the screens are gone
    feed?.stop();
  };
}
