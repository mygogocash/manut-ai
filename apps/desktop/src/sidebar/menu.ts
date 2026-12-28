// The side menu's rules, kept apart from its markup so they can be tested without a page. The menu is the chat-first
// redesign's sidebar (item 323, docs/design/redesign: the SidebarRow component and screens P3 and P13): the workspace's
// name, which opens the switcher; New chat, Search and Needs you; the team, each member a row under My team's heading
// (item 381a, docs/design/team-first: teamMenu.ts says what a row says); the chats, grouped by day; and at the foot
// Library, which is what the team made (item 381b), More (Customize, Activity, Automations, Machines), Code and the person's
// name, which opens the account menu. Library is the name people read; the code, its page and its store keep "artifacts".
// History is no longer a row: ⌘K's Search finds every chat and lists History among the pages, where it still opens.
//
// Which row is lit: Home marks New chat, the lead's own chat marks Manut (it is Manut's place: its first-week questions and
// its updates arrive there) or the character Manut talks as there, any other member's main chat and their page on My team
// mark that member, My team itself marks its heading, the Code page and its places mark Code, Library marks its own row, and
// More's pages mark More. A chat of its own marks its row among the chats (Sidebar.tsx) and none of these. A job, History and
// Settings mark none.
import type { Bot } from "../lib/protocol";
import type { MenuPage, Ui } from "../state/store";
import { isTeamWork, type ThreadRow } from "../threads/types";
import { arrange, threadRowKey, type RowMark, type RowMarks } from "./rows";

/** A page of the menu's world. New is the row whose page is Home, so Home itself is not a row's name. The command palette's
 *  Go to rows and the pages' empty states name these. */
export type MenuRow = "new" | Exclude<MenuPage, "home">;

/** Every page, in the order the palette's Go to lists them: History among them, though it is no longer a row of the sidebar. */
export const MENU_ROWS: readonly MenuRow[] = ["new", "needs", "team", "code", "artifacts", "customize", "history"];

/** The page a row opens: Home for New, as the New chat row opens Home; each other row its own. */
export function rowPage(row: MenuRow): MenuPage {
  return row === "new" ? "home" : row;
}

/** Someone's own row under My team's heading: Manut's, which opens the lead's chat; a member's; or a character's. */
export type TeamSideRow = "manut" | `member:${string}` | `character:${string}`;

/** A row the sidebar draws and can light. Search opens ⌘K, More opens its menu, "team" is My team's heading and "artifacts" is Library. */
export type SideRow = "new" | "search" | "needs" | "team" | "artifacts" | "more" | "code" | TeamSideRow;

/** The three links at the top. Manut and My team, which stood among them, are the first row and the heading of the team below. */
export const TOP_ROWS = ["new", "search", "needs"] as const satisfies readonly SideRow[];

/** Whether a row is someone's own, which may be folded away or not listed (teamMenu.ts `litRow`). */
export const isTeamRow = (row: SideRow): row is TeamSideRow => row === "manut" || row.startsWith("member:") || row.startsWith("character:");

/** What More's menu offers, in its order (flows/more.md, "Open More"). */
export type MoreEntry = "customize" | "activity" | "automations" | "machines";
export const MORE_ENTRIES: readonly MoreEntry[] = ["customize", "activity", "automations", "machines"];

/** More's entries for a person who owns the shop, or only helps at it (`helper`): a helper's menu leaves out the pages that
 *  are the owner's alone, the activity log and the routines (docs/pilot-api.md, "A helper's own routes"), rather than open
 *  a page that only says whose it is. */
export function moreEntries(helper: boolean): MoreEntry[] {
  return MORE_ENTRIES.filter((e) => !helper || (e !== "activity" && e !== "automations"));
}

/** Whose row a member's is: Manut's for the lead, else their own. */
const rowOf = (member: string, lead: string | null): TeamSideRow => (member === lead ? "manut" : `member:${member}`);

/** The row lit (`aria-current="page"`) for what the main column shows, or null when none of these is. `lead` is the member Manut's row
 *  opens (`homeBot`). `open` is what the view alone does not say: the member whose page My team has open (pages/memberShown.ts), and the
 *  character Manut talks as in the lead's chat. */
export function currentRow(
  ui: Pick<Ui, "view" | "thread">,
  selectedBot: string | null,
  lead: string | null = null,
  open: { member?: string | null; character?: string | null } = {},
): SideRow | null {
  switch (ui.view) {
    case "home":
      return "new";
    case "chat":
      // A chat of its own is lit among the chats, as a conversation and not a place in the menu. Before any member is open the app
      // is still starting, and it starts on Home.
      if (ui.thread) return null;
      if (selectedBot === null) return "new";
      return selectedBot === lead && open.character ? `character:${open.character}` : rowOf(selectedBot, lead);
    case "team":
      return open.member ? rowOf(open.member, lead) : "team";
    case "needs":
    case "code":
    case "artifacts":
      return ui.view;
    // Manut's update feed is part of the Manut page (item 333a), so it lights Manut's row.
    case "updates":
      return "manut";
    // More's pages light More, the row their menu opens from; Plugins is an entry of Customize.
    case "customize":
    case "activity":
    case "automations":
    case "plugins":
      return "more";
    // History is found through Search now, and is not a row of the menu.
    case "history":
      return null;
    // A terminal session and the Tasks page are the Code page's own places.
    case "session":
    case "tasks":
      return "code";
    case "settings":
      return null;
  }
}

/** The entry of More's menu that is open, for its `aria-current`, or null: Plugins is Customize's, and Machines is a page of
 *  Settings. */
export function currentMore(ui: Pick<Ui, "view" | "settingsPage">): MoreEntry | null {
  switch (ui.view) {
    case "customize":
    case "activity":
    case "automations":
      return ui.view;
    case "plugins":
      return "customize";
    case "settings":
      return ui.settingsPage === "machines" ? "machines" : null;
    default:
      return null;
  }
}

/** The member Home's box sends to unless changed: the one the runtime marks as its default (Manut in Practice), else
 *  the first listed member, so the ask box always reaches someone while there is a team. */
export function homeBot(bots: readonly Pick<Bot, "name" | "is_default">[], listed: readonly string[]): string | null {
  return bots.find((b) => b.is_default)?.name ?? listed[0] ?? null;
}

/** A thread and the member it belongs to, with the time it is sorted by. */
export interface MemberThread {
  bot: string;
  row: ThreadRow;
  /** seconds since epoch of the thread's last activity, or of its start when nothing has happened in it */
  ts: number;
}

/** Every thread of the listed members, newest activity first: what History lists, and what Recent picks from (`recentParts`). A
 *  thread counts from its start until something happens in it; members outside the list are left out, as the menu lists the team. */
export function threadsNewestFirst(threads: Readonly<Record<string, readonly ThreadRow[]>>, members: readonly string[]): MemberThread[] {
  const all: MemberThread[] = [];
  for (const bot of members) for (const row of threads[bot] ?? []) all.push({ bot, row, ts: Math.max(row.last ?? 0, row.started_at ?? 0) });
  // The sort is stable, so equal times keep the members' order.
  return all.sort((a, b) => b.ts - a.ts);
}

/** One thread as the Recent list names it. `title` is "" until the thread's first message names it. */
export interface RecentThread {
  bot: string;
  thread: string;
  title: string;
  ts: number;
  /** Its turn runs now (item 94). */
  working?: boolean;
  /** It waits for the person: an ask in it is open (item 323's amber dot). */
  needs?: boolean;
  /** What the runtime says it is (a conversation with Buddy, or the team's work, item 102l-2); a row's menu offers Remove for a conversation. */
  kind?: ThreadRow["kind"];
  /** What a link to it names, for a conversation the workspace keeps (item 331b). */
  link?: ThreadRow["link"];
}

/** The `n` threads of the listed members with the newest activity, newest first. */
export function recentThreads(threads: Readonly<Record<string, readonly ThreadRow[]>>, members: readonly string[], n = 3): RecentThread[] {
  return threadsNewestFirst(threads, members)
    .slice(0, n)
    .map(({ bot, row, ts }) => ({ bot, thread: row.thread, title: row.title, ts }));
}

/** Whether Recent lists a row: it holds the chats alone (item 383c4c). Beside them the connected runtime gives the team's newest jobs, so
 *  a request would stand there twice, as the chat it was asked in and as the job, and the jobs of a busy team would bury the chats. A job
 *  is found where its member is: in the team above the chats, on their page, on Home, in Needs you while it waits, and through Search. One
 *  that the person pinned stays where they put it. */
const inRecent = (row: ThreadRow, mark: RowMark | undefined): boolean => !isTeamWork(row) || mark?.pinned !== undefined;

/** What Recent lists, in its three parts (item 76): the pinned chats on top, in the order they were pinned, then the `n` newest
 *  that are not snoozed, settled or archived, then the settled ones, which sit below, small and quiet. A snoozed chat is left out
 *  until its time, and every archived one for good (History's Archive lists it). A chat that needs the person is in the middle part
 *  whatever else it is marked (`needs`, rows.ts `placeOf`). */
export interface RecentParts {
  pinned: RecentThread[];
  recent: RecentThread[];
  settled: RecentThread[];
  /** With the Working group on (item 94, sidebar/inbox.ts): the chats whose turn runs, newest first, out of `recent`. A chat that
   *  needs the person, a pinned one and a settled or snoozed one are never here. Empty with it off. */
  working: RecentThread[];
}

export function recentParts(
  threads: Readonly<Record<string, readonly ThreadRow[]>>,
  members: readonly string[],
  marks: RowMarks,
  needs: (bot: string, row: ThreadRow) => boolean,
  now: number,
  n = 3,
  /** `working`: the thread's turn runs (a snooze until it finishes waits for that, item 94). `group`: the Working group is on. */
  opts: { working?: (bot: string, row: ThreadRow) => boolean; group?: boolean } = {},
): RecentParts {
  const working = opts.working ?? (() => false);
  const all = threadsNewestFirst(threads, members)
    .filter((e) => inRecent(e.row, marks[threadRowKey(e.bot, e.row.thread)]))
    .map((e) => ({ key: threadRowKey(e.bot, e.row.thread), needs: needs(e.bot, e.row), working: working(e.bot, e.row), e }));
  const places = arrange(all, marks, now);
  const of = (x: (typeof all)[number]): RecentThread => ({ bot: x.e.bot, thread: x.e.row.thread, title: x.e.row.title, ts: x.e.ts, working: x.working, ...(x.needs ? { needs: true } : {}), ...(x.e.row.kind ? { kind: x.e.row.kind } : {}), ...(x.e.row.link ? { link: x.e.row.link } : {}) });
  // a chat that needs the person stays in Recent whatever else it is doing
  const away = (x: (typeof all)[number]) => !!opts.group && x.working && !x.needs;
  return {
    pinned: places.pinned.map(of),
    recent: places.normal.filter((x) => !away(x)).slice(0, n).map(of),
    settled: places.settled.slice(0, n).map(of),
    working: places.normal.filter(away).map(of),
  };
}

/** The groups the sidebar's chats sit in (chat.md, "Rename, pin, share or delete a chat": Today, Yesterday, This week, Earlier). */
export type ChatDay = "today" | "yesterday" | "week" | "earlier";
const CHAT_DAYS: readonly ChatDay[] = ["today", "yesterday", "week", "earlier"];

/** How many chats the list draws at first, and how many more each time the person scrolls to its end (chat.md: "the list loads
 *  50 at a time as you scroll"). */
export const CHAT_PAGE = 50;

/** The group of a chat whose last activity was at `ts` (seconds) on `nowMs`, by this computer's calendar: today and yesterday
 *  from their midnights (from the calendar, not 24 hours back, so a change of clocks cannot move them, as History's bands do),
 *  This week for the five days before yesterday, so the three groups together are the last seven days, and Earlier before
 *  that. A time ahead of the clock (another computer's) counts as today. */
export function chatDay(ts: number, nowMs: number): ChatDay {
  const n = new Date(nowMs);
  const day = (back: number) => new Date(n.getFullYear(), n.getMonth(), n.getDate() - back).getTime();
  const at = ts * 1000;
  if (at >= day(0)) return "today";
  if (at >= day(1)) return "yesterday";
  if (at >= day(6)) return "week";
  return "earlier";
}

/** `rows` (newest first) in their day groups, in CHAT_DAYS order and each still newest first; a group with no chat is left out. */
export function byChatDay<T extends { ts: number }>(rows: readonly T[], nowMs: number): { day: ChatDay; rows: T[] }[] {
  const groups = new Map<ChatDay, T[]>();
  for (const r of rows) {
    const day = chatDay(r.ts, nowMs);
    const list = groups.get(day);
    if (list) list.push(r);
    else groups.set(day, [r]);
  }
  return CHAT_DAYS.flatMap((day) => {
    const list = groups.get(day);
    return list ? [{ day, rows: list }] : [];
  });
}
