// Needs you's states, groups and keys as plain functions, so each one is tested without drawing the page (item 362; the flow is
// docs/design/redesign/flows/approvals.md, "Needs you"). NeedsPage.tsx draws them and needsHooks.ts wires them to the store.
import { matches, type Chord } from "../app/keys";
import { composing } from "../lib/ime";
import { selectSidebarBots, type AppState } from "../state/store";

/** More than this many asks waiting and the page groups them by member, as the flow draws "Many waiting" ("Over 20: grouped by member
 *  with counts"). Exactly this many is still the flat list, so a person with twenty sees every card without opening a group. */
export const NEEDS_GROUP_OVER = 20;

/** Whether `count` waiting asks are shown grouped by member. */
export const isGrouped = (count: number): boolean => count > NEEDS_GROUP_OVER;

/** Where the read of what is waiting stands. Asks reach the page through the team's chats, so "loading" is the start's reads not being
 *  over, "failed" is a read that could not be made, and "ready" is the only state in which an empty list means nothing waits. */
export type AsksRead = "loading" | "ready" | "failed";

/** Where the read stands, from the store and from whether the start's reads are over (`started`, the store's `resumed`):
 *  - failed: the team list was never read, so who might be asking is not known; or an online listed member's chat could not be read, so
 *    what that member asks is not known. A member that is offline is not read at the start and is not a failure.
 *  - loading: the team list has not answered, or it has and the start is still reading the members' chats (and, after a switch of
 *    workspace, until the new workspace's list has answered).
 *  - ready: otherwise. An empty list is then "Nothing needs you", and only then. */
export function asksRead(s: AppState, started: boolean): AsksRead {
  if (s.botsRead === "failed") return "failed";
  if (s.botsRead === "pending" || !started) return "loading";
  // A failed read leaves its error as a string, which may be empty (an error that carried no words), and a read that worked leaves null:
  // so it is the kind that says it failed, never whether it has words.
  const unread = selectSidebarBots(s).some((b) => b.status !== "offline" && typeof s.chats[b.name]?.openError === "string");
  return unread ? "failed" : "ready";
}

/** A group of cards under one member, in the page's own order. */
export interface NeedGroup<R> {
  /** which group it is: the member and, with several shops, the shop, so two members of one name in two shops are two groups */
  key: string;
  who: string;
  rows: R[];
}

export const memberKey = (row: { who: string; shop?: string }): string => JSON.stringify([row.shop ?? "", row.who]);

/** The rows grouped by member, the member with the most waiting first and members with the same count in the order their first card
 *  comes in the page's list (a stable sort). A row keeps its place inside its group. */
export function groupByMember<R extends { who: string; shop?: string }>(rows: readonly R[]): NeedGroup<R>[] {
  const groups = new Map<string, NeedGroup<R>>();
  for (const r of rows) {
    const key = memberKey(r);
    const g = groups.get(key);
    if (g) g.rows.push(r);
    else groups.set(key, { key, who: r.who, rows: [r] });
  }
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
}

/** One step through the cards: forward (J) or back (K). */
export type Step = 1 | -1;

/** J and K as bare chords (no modifier at all), for the matcher every shortcut here uses. */
const J: Chord = { meta: false, ctrl: false, alt: false, shift: false, code: "KeyJ" };
const K: Chord = { meta: false, ctrl: false, alt: false, shift: false, code: "KeyK" };

type Press = { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean; keyCode?: number };

/** J is forward and K is back, as the flow says, and only the bare key: with ⌘, Ctrl, Alt or Shift held it is another shortcut's (⌘J is
 *  the next ask in the chats), and while an input method is composing it is a letter being written. The letter is matched as every
 *  shortcut here is (app/keys.ts `matches`): by what the key prints, and by its place on a keyboard whose layout prints no Latin letter
 *  (Thai, Russian), so J and K are where a hand expects them. */
export function stepOf(e: Press): Step | null {
  if (composing(e)) return null;
  if (matches(J, e)) return 1;
  if (matches(K, e)) return -1;
  return null;
}

/** What takes a letter as text: a field, a text area, a select, anything editable, and the roles that stand in for one. A press there is
 *  the person writing. */
const TYPING = "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='combobox'], [role='searchbox'], [role='spinbutton']";
/** What holds the keyboard for itself while it is open: a press inside it is that dialog's or menu's. */
const HELD = "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'], [aria-modal='true'], dialog";

/** Whether a key pressed at `target` is the person typing or working in something that owns the keys (a field, a dialog, a menu), where
 *  J and K must stay what they type. */
export function keysAreTheirs(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  // `isContentEditable` is the platform's own answer for an element that is editable by inheritance; an environment that has none says nothing
  return target.closest(TYPING) !== null || target.closest(HELD) !== null || (target instanceof HTMLElement && target.isContentEditable === true);
}

/** Where a step lands among `count` stops from the one at `at` (-1: none has the focus). From no stop, J goes to the first and K to the
 *  last; at the first or last it stays there: the list does not wrap, so the end of the list is felt. -1 when there is nothing to land on. */
export function movedTo(count: number, at: number, step: Step): number {
  if (count <= 0) return -1;
  if (at < 0) return step === 1 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, at + step));
}
