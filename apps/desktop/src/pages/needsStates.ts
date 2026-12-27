// Needs you's states, groups and keys as plain functions, so each one is tested without drawing the page (items 362 and 380d; the flow is
// docs/design/redesign/flows/approvals.md, "Needs you"). NeedsPage.tsx draws them and needsHooks.ts wires them to the store.
import { matches, type Chord } from "../app/keys";
import { composing } from "../lib/ime";
import { selectAsks, selectSidebarBots, type AppState, type Ask } from "../state/store";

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

// ---- what the page shows, and where (item 380d) ----------------------------------------------------------------------------

/** An ask's place on the page: its chat and its item there, since one chat can hold several asks and two chats an item of one id. */
export const askRowKey = (a: { readonly bot: string; readonly item: { readonly id: string } }): string => `${a.bot}:${a.item.id}`;

/** Everything an ask's card asks the person to answer, as one text to compare: which asking it is, its words, what a yes does, for how much and to
 *  whom, and what may be chosen. An open card takes each of these in place, some with no new stamp (state/reducer.ts), and a press meant for what
 *  it said before is not for what it says now (needsHooks.ts `useStillCards`). The same ask told again gives the same text. It holds what
 *  people wrote, so it is kept in memory only. */
export function askTurn(item: Ask["item"]): string {
  if (item.kind === "clarify") return JSON.stringify([item.ask_gen, item.question, item.choices, item.questions]);
  const { ask_gen, revision, approvalKind, title, command, words, copyText, how, recipient, amountSatang, member, shop, choices, passOn, passedOn, outdated, batchId } = item;
  return JSON.stringify([ask_gen, revision, approvalKind, title, command, words, copyText, how, recipient, amountSatang, member, shop?.id, choices, passOn, passedOn, outdated, batchId]);
}

/** How many asks that ended while the page was open it keeps showing. Past it the one that ended first goes. */
export const ENDED_KEPT = 20;

/** An ask that waits, as the page remembers it to know it again once it no longer does. */
export interface OpenAsk {
  readonly key: string;
  readonly bot: string;
  readonly request: string;
}

/** The asks that ended while the page was open, for one workspace. */
export interface Held {
  readonly workspace: string;
  /** what waited when the page last looked */
  readonly open: readonly OpenAsk[];
  /** the `askRowKey` of each that has ended since, in the order they ended */
  readonly ended: readonly string[];
}

/** What the page holds now that `open` waits: an ask that waited and no longer does has ended, and stays on the page as its one line, so a
 *  person sees what became of it and can still press what that line offers (Ask again, Check status, Copy the text). One that waits again is
 *  not over. Another workspace starts again. `byItself` says that the app's own setting answered an ask (Kit's level): it never waited on the
 *  person, so nothing is kept of it. The same object while nothing changed. */
export function holdEnded(was: Held | null, workspace: string, open: readonly OpenAsk[], byItself: (ask: OpenAsk) => boolean = () => false): Held {
  if (!was || was.workspace !== workspace) return { workspace, open, ended: [] };
  if (was.open.length === open.length && was.open.every((a, i) => a.key === open[i].key)) return was;
  const waits = new Set(open.map((a) => a.key));
  const over = was.open.filter((a) => !waits.has(a.key) && !byItself(a)).map((a) => a.key);
  return { workspace, open, ended: [...was.ended.filter((key) => !waits.has(key)), ...over].slice(-ENDED_KEPT) };
}

/** An ask on the page: one that waits, or one that ended while the page was open. */
export interface ShownAsk {
  readonly ask: Ask;
  readonly ended: boolean;
}

/** The asks the page shows, the oldest first: those that wait and, of `ended`, those still in their chat. Asks of the same second keep the
 *  order of the chats and of the items in them, as `selectAsks` does, so an ask never changes its place when it ends. */
export function shownAsks(s: AppState, ended: readonly string[]): ShownAsk[] {
  const open = selectAsks(s);
  if (!ended.length) return open.map((ask) => ({ ask, ended: false }));
  const waits = new Set(open.map(askRowKey));
  const over = new Set(ended);
  const out: ShownAsk[] = [];
  for (const [bot, chat] of Object.entries(s.chats)) {
    for (const item of chat.items) {
      if (item.kind !== "approval" && item.kind !== "clarify") continue;
      const ask: Ask = { bot, item, ts: item.ts };
      const key = askRowKey(ask);
      if (waits.has(key) || over.has(key)) out.push({ ask, ended: !waits.has(key) });
    }
  }
  return out.sort((a, b) => a.ask.ts - b.ask.ts);
}

/** Whose card a row is: the member's name, who they are when the name alone does not say (`by`), and with several shops the shop. */
export interface Asker {
  readonly who: string;
  readonly by?: string;
  readonly shop?: string;
}

/** A group of cards under one member, in the page's own order. */
export interface NeedGroup<R> {
  /** which group it is: the member and, with several shops, the shop, so two members of one name are two groups */
  key: string;
  who: string;
  rows: R[];
}

export const memberKey = (row: Asker): string => JSON.stringify([row.shop ?? "", row.by ?? row.who]);

/** The rows grouped by member: in `order` where it is given, a member it does not name after the ones it does, else the member with the most
 *  first. Members the order does not tell apart come as their first card does in the page's list (a stable sort). A row keeps its place
 *  inside its group. */
export function groupByMember<R extends Asker>(rows: readonly R[], order?: readonly string[]): NeedGroup<R>[] {
  const groups = new Map<string, NeedGroup<R>>();
  for (const r of rows) {
    const key = memberKey(r);
    const g = groups.get(key);
    if (g) g.rows.push(r);
    else groups.set(key, { key, who: r.who, rows: [r] });
  }
  if (!order) return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
  const place = new Map(order.map((key, i) => [key, i] as const));
  const at = (g: NeedGroup<R>) => place.get(g.key) ?? order.length;
  return [...groups.values()].sort((a, b) => at(a) - at(b));
}

/** How the page has its asks: one flat list (`groups` null), or under their members in this order. */
export interface Arrangement {
  readonly workspace: string;
  /** set once the first list after the start's reads was shown, or the person stepped into a card before that (needsHooks.ts) */
  readonly fixed: boolean;
  readonly groups: readonly string[] | null;
}

const sameList = (a: readonly string[] | null, b: readonly string[] | null): boolean => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));

/** How the page arranges `rows`. While the start's reads are on their way (`reading`) it follows how many wait; the first list after them
 *  settles it, or the person's first step into a card if that comes sooner, and it stays until the page is left, holds nothing, or shows
 *  another workspace. A regroup would take every card away and draw it again, with the words a person was writing on one, so a twenty-first ask
 *  joins the flat list, and answering down to twenty leaves the groups, each in its place. A member who had nothing here comes last. The same
 *  object while nothing changed. */
export function arrange(was: Arrangement | null, workspace: string, rows: readonly (Asker & { readonly ended?: boolean })[], reading: boolean): Arrangement {
  const waiting = rows.filter((r) => !r.ended);
  const kept = was !== null && was.workspace === workspace && was.fixed;
  const settled = rows.length > 0 && (!reading || kept);
  if (kept && settled) {
    if (!was.groups) return was;
    const known = new Set(was.groups);
    const more = groupByMember(waiting).map((g) => g.key).filter((key) => !known.has(key));
    return more.length ? { ...was, groups: [...was.groups, ...more] } : was;
  }
  const groups = isGrouped(waiting.length) ? groupByMember(waiting).map((g) => g.key) : null;
  if (was && was.workspace === workspace && was.fixed === settled && sameList(was.groups, groups)) return was;
  return { workspace, fixed: settled, groups };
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

/** Where a step lands from an ask that is over, which is no stop itself, with `before` stops above it: the next one below or above. -1 past
 *  the first and the last, so nothing moves there. */
export function movedFrom(count: number, before: number, step: Step): number {
  const to = step === 1 ? before : before - 1;
  return to >= 0 && to < count ? to : -1;
}
