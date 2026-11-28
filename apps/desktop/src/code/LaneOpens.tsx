// What opens in a lane, each with its key (item 167g, as Paradev's empty workspace lists what it can open, `WorkspaceEmptyState`, read
// at b0b0cdc6, MIT): a new lane's draft, the chat before its first message, lists the terminal under the chat, Details, the command
// palette and the key sheet, each with the key the person set (167d's caps) and a press that does what that key does. An action the
// person gave no key shows none, as everywhere keys are taught. `LaneOpensView` takes its rows as props, so a test draws it.
import "./nextstep.css";
import type { ReactNode } from "react";
import { t, type Key } from "../i18n";
import { Icon, type IconName } from "../ui/icons";
import { KeyCaps } from "../ui/KeyCaps";
import { keyShown, useKeys, type KeyShown } from "../app/keyHints";
import { isMacHere, type KeyAction, type Keys } from "../app/keys";
import { getStore } from "../state/store";
import { getTermPanel, toggleTerminal } from "../terminal/state";
import { togglePalette } from "../palette/state";
import { toggleKeySheet } from "../keysheet/state";

export interface LaneOpen {
  action: KeyAction;
  icon: IconName;
  label: Key;
}

/** In the order a person reaches for them in a lane: a terminal in its folder, the chat's own panel, then going elsewhere. */
export const LANE_OPENS: readonly LaneOpen[] = [
  { action: "terminal", icon: "terminal", label: "nextstep.open.terminal" },
  { action: "details", icon: "panel-right", label: "nextstep.open.details" },
  { action: "search", icon: "search", label: "nextstep.open.search" },
  { action: "key-sheet", icon: "keyboard", label: "key.sheet" },
];

/** What each row's press does: the same as its key in app/shortcuts.ts (the terminal panel restores a maximised side panel first). */
export function openLaneThing(action: KeyAction): void {
  const store = getStore();
  if (action === "terminal") {
    if (!getTermPanel().open && store.getState().ui.panelMax) store.actions.setPanelMax(false);
    toggleTerminal();
  } else if (action === "details") store.actions.togglePanel();
  else if (action === "search") togglePalette();
  else if (action === "key-sheet") toggleKeySheet();
}

/** The rows with the keys shown now. */
export const laneOpenRows = (keys: Keys, mac: boolean): { open: LaneOpen; key: KeyShown | null }[] => LANE_OPENS.map((open) => ({ open, key: keyShown(keys, open.action, mac) }));

export function LaneOpensView({ rows, onOpen }: { rows: { open: LaneOpen; key: KeyShown | null }[]; onOpen: (action: KeyAction) => void }): ReactNode {
  return (
    <div className="lane-opens" role="group" aria-label={t("nextstep.opens")} data-testid="lane-opens">
      {rows.map(({ open, key }) => (
        <button
          key={open.action}
          type="button"
          className="lane-open"
          onClick={() => onOpen(open.action)}
          {...(key ? { "aria-keyshortcuts": key.aria } : {})}
          data-testid={`lane-open-${open.action}`}
        >
          <Icon name={open.icon} />
          <span className="lane-open-n">{t(open.label)}</span>
          {key && <KeyCaps shown={key} />}
        </button>
      ))}
    </div>
  );
}

export function LaneOpens() {
  const keys = useKeys();
  return <LaneOpensView rows={laneOpenRows(keys, isMacHere())} onOpen={openLaneThing} />;
}
