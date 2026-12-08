// With no query, code mode leads with lanes and the open lane's existing actions.
// Typed results of every kind share Paradev's score, with ties in provider order.
//
// ⌘K is the sidebar's Search in the chat-first redesign (item 323, chat.md "Search everything"): before anything is typed it
// opens on the newest chats (Recent), then the pages and what can be done; typed, it finds chats, members, pages, Settings and
// actions on the one score; and when nothing matches, its way forward is Ask Manut instead, which puts the words in Home's box,
// unsent, with History's own search after it.
import { t, type Key } from "../i18n";
import { rankCommands } from "./rankCommands";
import { doRows, goRows, laneRows, memberRows, type PaletteCtx, type Row } from "./registry";
import type { IconName } from "../ui/icons";

export interface Group {
  key: "lanes" | "lane-actions" | "recent" | "results" | "go" | "do" | "chats" | "ask" | "history" | "files";
  /** the heading's words; none for the lone History row */
  heading?: Key;
  rows: Row[];
  /** the icon of a row that names none of its own: a chat is the clock of Recent, the History row the magnifier */
  icon: IconName;
}

/** The most chats the list shows: the rest are one press away in History, by the last row. */
export const CHAT_LIMIT = 5;

/** How many of the newest chats the palette opens on, before anything is typed. */
export const RECENT_LIMIT = 5;

/** The groups for `query`. With nothing typed the list is short: the newest chats, the menu's pages and what can be done here;
 *  typing also finds the Settings pages, the members and History's chat candidates, all on the same scorer. `chats` are History's
 *  candidates, newest first. Empty groups are left out. */
export function buildGroups(c: PaletteCtx, query: string, chats: readonly Row[]): Group[] {
  const q = query.trim();
  const go = goRows(c).filter((r) => q || !r.id.startsWith("go:settings:"));
  const act = doRows(c);
  const found = q ? [...chats] : [];
  const lanes = q || c.lanes?.codeMode ? laneRows(c) : [];
  // the open lane's own: Open in <editor>, Put up for review (item 354) and the pane's looks, Diff, Preview and Tests (item 249)
  const own = c.lanes?.rows.some((r) => r.id === c.lanes?.current) ? act.filter((r) => r.id === "do:open-editor:session" || r.id === "do:lane-review" || r.id.startsWith("do:lane-pane:")) : [];
  const groups: Group[] = [
    { key: "lanes", heading: "pal.lanes", rows: lanes, icon: "code" },
    { key: "lane-actions", heading: "pal.laneActions", rows: own, icon: "code" },
    { key: "recent", heading: "pal.recent", rows: q ? [] : chats.slice(0, RECENT_LIMIT), icon: "clock" },
    { key: "go", heading: "pal.go", rows: go, icon: "chevron-right" },
    { key: "do", heading: "pal.do", rows: act.filter((r) => !own.includes(r)), icon: "chevron-right" },
    { key: "chats", heading: "pal.chats", rows: found, icon: "clock" },
  ];
  if (q) {
    // Rank every kind together, preserving provider order on ties and each row's own icon. The members are found by name, after
    // the pages, so a page and a member of the same name keep the page first.
    const all = [...groups.flatMap((g) => g.rows.map((r) => ({ ...r, icon: r.icon ?? g.icon }))), ...memberRows(c)].map((r) => ({ ...r, title: r.label, keywords: r.keywords ?? (r.hint ? [r.hint] : []) }));
    let chatCount = 0;
    const ranked = rankCommands(all, q).filter((r) => !r.id.startsWith("chat:") || ++chatCount <= CHAT_LIMIT);
    // nothing matched: the way forward, the words put in Home's box for the lead (the person sends them), before History's search
    const ask: Row[] = ranked.length === 0 && c.askManut ? [{ id: "ask:manut", label: t("pal.askManut"), hint: q, icon: "message-plus", run: () => c.askManut!(q) }] : [];
    return [
      { key: "results", rows: ranked, icon: "search" },
      { key: "ask", rows: ask, icon: "message-plus" },
      // This is the search-more affordance, not a hit whose generated title should outrank the results.
      { key: "history", rows: [{ id: "history:search", label: t("pal.history", { q }), run: () => c.openHistory(q) }], icon: "search" },
    ].filter((g) => g.rows.length > 0) as Group[];
  }
  return groups.filter((g) => g.rows.length > 0);
}

export const flat = (groups: readonly Group[]): Row[] => groups.flatMap((g) => g.rows);

/** How many rows the typed search found, for the words a screen reader hears ("12 results"): its ranked results, not the ways
 *  forward after them. */
export const resultCount = (groups: readonly Group[]): number => groups.filter((g) => g.key === "results").reduce((n, g) => n + g.rows.length, 0);

/** The status line's words when the typed `q` found nothing: what was searched and in how many chats, over the ways forward
 *  (chat.md "Search everything"). With no chat at all there is nothing to count, so it only says nothing was found. */
export function noneWords(q: string, chats: number): string {
  if (chats === 0) return t("pal.none");
  return chats === 1 ? t("pal.noneIn1", { q }) : t("pal.noneIn", { q, n: chats });
}
