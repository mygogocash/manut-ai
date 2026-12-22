// Command palette "switch" workspace actions (item 371, #1088; flows/account.md "Switch workspace").
//
// Kept in a small dedicated helper imported by registry.ts. Reuses ShopSwitcher's `shopItems` so
// duplicate workspace names are told apart identically in both the sidebar menu and ⌘K.
import { useLayoutEffect } from "react";
import { onDraftGen } from "../app/draftScope";
import { t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { shopItems } from "../sidebar/ShopSwitcher";
import type { ActionDef, PaletteCtx, Row } from "./registry";

export interface WorkspaceSwitchPlace {
  readonly list: readonly ShopRow[];
  readonly current: string | null;
  switchTo(id: string): void;
}

type Entry = { readonly token: object; readonly place: WorkspaceSwitchPlace };
const registered: Entry[] = [];

/** Register the live workspace switcher place for ⌘K until the returned cleanup runs. */
export function registerWorkspaceSwitch(place: WorkspaceSwitchPlace): () => void {
  const token = {};
  registered.push({ token, place });
  return () => {
    const at = registered.findIndex((entry) => entry.token === token);
    if (at >= 0) registered.splice(at, 1);
  };
}

/** Read the newest registered workspace switch place, or null when none is mounted. */
export function activeWorkspaceSwitch(): WorkspaceSwitchPlace | null {
  return registered.length ? registered[registered.length - 1]!.place : null;
}

/** Clear all registered places on deliberate sign-out so no prior account's workspace list lingers. */
export function clearWorkspaceSwitchPlaces(): void {
  registered.length = 0;
}

onDraftGen(() => {
  clearWorkspaceSwitchPlaces();
});

/** React hook used by Sidebar to expose the current workspace list and switch handler to ⌘K. */
export function useWorkspaceSwitchPlace(place: WorkspaceSwitchPlace | null): void {
  useLayoutEffect(() => {
    if (!place) return;
    return registerWorkspaceSwitch(place);
  }, [place]);
}

/** Build ⌘K switch rows for every workspace other than the active one, matching "switch" in any locale. */
export function workspaceSwitchRows(place: WorkspaceSwitchPlace | null | undefined): Row[] {
  if (!place || place.list.length < 2) return [];
  const items = shopItems(place.list, place.current);
  const switchWord = t("shops.switch");
  return items
    .filter((item) => !item.current)
    .map((item) => ({
      id: `do:workspace-switch:${item.id}`,
      label: t("pal.switchWorkspace", { name: item.name }),
      hint: item.role,
      keywords: ["switch", switchWord, item.name, item.role],
      icon: "circle-arrows",
      run: () => place.switchTo(item.id),
    }));
}

export const WORKSPACE_SWITCH_ACTION: ActionDef = {
  id: "workspace-switch",
  elsewhere: "shop-switch",
  offer: (c: PaletteCtx) => workspaceSwitchRows(c.workspaces ?? activeWorkspaceSwitch()),
};
