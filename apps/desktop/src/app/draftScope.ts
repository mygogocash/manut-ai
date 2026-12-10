// Which workspace's words the app shows (item 361, docs/design/redesign/flows/account.md "Switch workspace": "A draft in the box
// stays with its workspace"). Drafts were kept by chat key alone, and a member's key ("buddy", Manut's own chat) is the same in every
// workspace, so words typed in one showed in the other's box after a switch. The code calls a workspace a shop (`state.shops`).
//
// The store says which workspace every page shows (`setDraftShop`, on each `shops` change), and the places that keep words
// (drafts.ts, stash.ts) file them under it. A box that writes after a switch could have happened (the cleanup of a box that was left, a
// send that ends late) names the workspace it was opened in (`draftShop()` at that time) and passes it on, so what it writes never
// lands in the workspace that is open by then (CodeRabbit standard, rules 1 and 5).
//
// None known. A runtime that lists no workspaces never knows one, and the app does not know one until the list is read, a moment after
// the first box is drawn. Words kept then, and words kept before drafts knew their workspace, are filed under none (their plain chat
// key). The first workspace shown takes them, once (`adopt`), so nothing typed is lost and none is shown in two workspaces.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { MAX_SHOP_ID } from "./draftCut";

/** Between a workspace's id and a chat's key in a kept item's slot. No id or key holds it: an id that does is taken for none. */
const SEP = "\u0000";

/** Whether `key` is a coding chat's (`agent:<id>`, and the panels that borrow the prefix, such as `agent:next-step`). The editor runs it on
 *  this computer, so it belongs to no workspace, as chat/box/scope.ts says of its chips: its words are the same whichever workspace is open. */
export const isCodingKey = (key: string): boolean => key.startsWith("agent:");

/** Whether `id` can name a workspace: an id from outside that is empty, longer than the runtime lets an id be, or holds the separator, names none. */
export const isShopId = (id: string): boolean => id !== "" && id.length <= MAX_SHOP_ID && !id.includes(SEP);

/** The workspace whose words the app shows now; "" while none is known. */
let open = "";
/** The first workspace shown while words were filed under none, which a box opened then (and so names none) still means. */
let adoptedBy: string | null = null;
/** How many times a workspace was shown in place of another one. A box is made again when it changes (`useDraftEpoch`), and not when the
 *  first workspace is learnt, as that box was open already and the person may be typing in it. */
let epoch = 0;
const moved = changes();
const adopters = new Set<(shop: string) => void>();

/** The workspace whose words the app shows now; "" while none is known (a runtime that lists none, or the list not read yet). */
export const draftShop = (): string => open;

/** The workspace a kept item is filed under: `shop` when its owner names one (a box names the one it was opened in), else the open one. */
export function shopOf(shop: string = open): string {
  const id = shop === "" && adoptedBy !== null ? adoptedBy : shop;
  return isShopId(id) ? id : "";
}

/** Where a chat's kept words are filed: under its plain key for a coding chat and when no workspace is known, else under the workspace
 *  (`shop`, or the open one) and the key. */
export function slotOf(key: string, shop?: string): string {
  const at = shopOf(shop);
  return at === "" || isCodingKey(key) ? key : `${at}${SEP}${key}`;
}

/** The workspace ("" for none) and the chat key a slot was made from (`slotOf`). */
export function splitSlot(slot: string): { shop: string; key: string } {
  const at = slot.indexOf(SEP);
  return at < 0 ? { shop: "", key: slot } : { shop: slot.slice(0, at), key: slot.slice(at + 1) };
}

/** Whether `slot` is a plain chat key that belongs to some workspace once one is known: not a coding chat's, and not yet filed under one. */
export const isUnfiled = (slot: string): boolean => !isCodingKey(slot) && !slot.includes(SEP);

/** Tells `fn` whenever a workspace is shown: a switch, or the first one learnt. Returns the way to stop. */
export const onShopMoved = (fn: () => void): (() => void) => moved.subscribe(fn);

/** Takes `fn` as one of the places that file words under a workspace: it is told, once, which workspace takes the words filed under
 *  none, and moves them. Returns the way to stop. */
export function onAdopt(fn: (shop: string) => void): () => void {
  adopters.add(fn);
  return () => void adopters.delete(fn);
}

/** The store says which workspace every page shows (`shops.current`). Nothing says none: a runtime that lists none, a list not read or
 *  that failed, and a sign-out all tell null, and the box on screen keeps showing the words it holds, which are saved under the workspace
 *  it was opened in (flows/account.md "Signed out while away": "Your draft is saved"). */
export function setDraftShop(next: string | null): void {
  const id = next ?? "";
  if (!isShopId(id) || id === open) return;
  if (open === "") {
    // the first workspace learnt takes what was filed under none
    open = id;
    adoptedBy = id;
    for (const adopt of [...adopters]) adopt(id);
  } else {
    open = id;
    epoch += 1;
  }
  moved.emitSnapshot();
}

/** The restart snapshot's workspace, taken as the open one until the list says which it is (a boot reads its drafts before the list, so a
 *  box drawn first must already read the workspace the person left open). Only while none is known, and as the first workspace learnt is
 *  (words already filed under none go to it, and no box is made again): the list that follows usually says the same, and when it says
 *  another, that is a switch (`setDraftShop`). */
export function restoreDraftShop(id: string): void {
  if (open === "") setDraftShop(id);
}

/** How many times a workspace has been shown in place of another (`epoch`). */
export const draftEpoch = (): number => epoch;

/** A number that changes when a workspace is shown in place of another: a box that holds one workspace's words is made again with it. */
export function useDraftEpoch(): number {
  return useSyncExternalStore(moved.subscribe, draftEpoch, () => 0);
}

/** Tests only: no workspace known, and nothing adopted. */
export function resetDraftShop(): void {
  open = "";
  adoptedBy = null;
  epoch = 0;
}
