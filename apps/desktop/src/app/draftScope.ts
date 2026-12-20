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
import { isCodingKey } from "../state/chatKeys";
import { sessionMemo } from "../windows/scopeMemo";
import { isShopId, SHOP_SEP as SEP } from "./draftCut";

// Whether an id can name a workspace is draftCut.ts's to say, as the restart snapshot asks it too without taking this module along, and
// whether a key is a coding chat's (which belongs to no workspace) is state/chatKeys.ts's, as the reducer asks that too.
export { isCodingKey, isShopId };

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
 *  it was opened in (flows/account.md "Signed out while away": "Your draft is saved"). A sign-out the person chose has cleared them before
 *  that (item 377, `raiseDraftGen` below), so its box shows nothing. */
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

// A deliberate sign-out clears what was half done on this computer (item 377, app/signOutClear.ts). Something that began before it and
// ends after it (a send, a Set aside, a read of a draft's files, a thread's removal that failed) would otherwise put its words or files
// back once the cleanup has run. Each such writer takes this number when it begins and writes nothing when it has moved since.

/** Where the number is kept for a reload of the page: the page's session storage, which lasts as long as the window and no longer. A lane's
 *  own window is bound to the number it was opened under (windows/owner.ts, its scope), and main's page loaded again must read the same
 *  number to take that window back (windows/display.ts `takeUp`), or it would give back a window opened after the sign-out. */
const CLEARED_KEY = "manut.signOutClears";

function readCleared(): number {
  try {
    const n = Number(sessionStorage.getItem(CLEARED_KEY));
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  } catch {
    // no session storage here (a test without a page, or storage refused): the count starts with this page
    return 0;
  }
}

/** How many times a deliberate sign-out has cleared what was half done. Never goes back, so a number taken before one never matches after. */
let cleared = readCleared();
const clears = changes();

/** How many times a deliberate sign-out has cleared what was half done: a write that took another number when it began is the ended session's. */
export const draftGen = (): number => cleared;

/** The cleanup's first step: what is under way writes nothing from here on. The pages are told only by `announceDraftGen`, once the
 *  stores are empty, so a box that is made again reads none of what is being cleared. */
export function raiseDraftGen(): void {
  cleared += 1;
  try {
    sessionStorage.setItem(CLEARED_KEY, String(cleared));
  } catch {
    // Kept for this page only, which everything it guards here still reads. Main's page loaded again would read the number before it, the
    // one a lane window opened before this sign-out was bound to, and take that window up with the words it holds (windows/display.ts
    // `takeUp`). So the memo of the kept window's scope goes: with none, that page gives any kept window back. A removal frees room rather
    // than taking it, so it holds where this write was refused for lack of it. A window opened since is given back by that page too.
    sessionMemo.set(null);
  }
}

/** The cleanup's last step: every page that holds words from before it is told (a box is made again, empty, `useDraftGen`). */
export function announceDraftGen(): void {
  clears.emitSnapshot();
}

/** The shell's number of deliberate sign-outs, as it answers main's page listening for snapshots (computer/snapshot.ts, snap.rs
 *  `Snap::listen`). The shell lasts as long as the app, and the page's session storage can refuse a write, so a page loaded again after a
 *  sign-out whose number was not kept reads the number before it while the shell holds the one after (CodeRabbit on #1180). The page takes
 *  that number up, so nothing begun under the one before is taken for this page's, and keeps it for its next load where storage lets it.
 *  It never lowers the number: anything but a whole number above it changes nothing. */
export function adoptDraftGen(n: unknown): void {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n <= cleared) return;
  cleared = n;
  try {
    sessionStorage.setItem(CLEARED_KEY, String(cleared));
  } catch {
    // refused again: the memo of the kept window's scope goes, as in `raiseDraftGen`, and the shell answers the next load the same way
    sessionMemo.set(null);
  }
  clears.emitSnapshot();
}

/** A number that changes when a deliberate sign-out has cleared what was half done: every box is made again with it. */
export function useDraftGen(): number {
  return useSyncExternalStore(clears.subscribe, draftGen, () => 0);
}

/** Tests only: no workspace known, and nothing adopted. */
export function resetDraftShop(): void {
  open = "";
  adoptedBy = null;
  epoch = 0;
}
