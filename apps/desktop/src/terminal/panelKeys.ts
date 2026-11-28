// Session splits retain their fixed keys. Only the bottom panel reads these two settable split actions.
import { currentKeys, matches, takenBy, type Keys } from "../app/keys";
import { paneKey, type PaneKey } from "./layout";

export function panelPaneKey(e: Parameters<typeof paneKey>[0], mac: boolean, keys: Keys = currentKeys(mac)): PaneKey | null {
  // A newly added default cannot take a chord the person had already given an existing app action.
  if (keys["terminal-split-right"].some((c) => matches(c, e) && !takenBy(keys, "terminal-split-right", c))) return { kind: "split", dir: "right" };
  if (keys["terminal-split-down"].some((c) => matches(c, e) && !takenBy(keys, "terminal-split-down", c))) return { kind: "split", dir: "down" };
  const other = paneKey(e, mac);
  return other?.kind === "split" ? null : other;
}
