// The two settable split actions (Settings › Shortcuts) apply to every terminal: the bottom panel's and a session's split panes
// (sessions/SplitView.tsx). Item 167f made them the panel's alone; item 99 made them one pair, since a person who changes how a
// terminal splits means every terminal. The other pane keys (close, move between, move, step, zoom, even out) stay fixed (keyList.ts).
import { currentKeys, matches, takenBy, type Keys } from "../app/keys";
import { paneKey, type PaneKey } from "./layout";

export function panelPaneKey(e: Parameters<typeof paneKey>[0], mac: boolean, keys: Keys = currentKeys(mac)): PaneKey | null {
  // A newly added default cannot take a chord the person had already given an existing app action.
  if (keys["terminal-split-right"].some((c) => matches(c, e) && !takenBy(keys, "terminal-split-right", c))) return { kind: "split", dir: "right" };
  if (keys["terminal-split-down"].some((c) => matches(c, e) && !takenBy(keys, "terminal-split-down", c))) return { kind: "split", dir: "down" };
  const other = paneKey(e, mac);
  return other?.kind === "split" ? null : other;
}
