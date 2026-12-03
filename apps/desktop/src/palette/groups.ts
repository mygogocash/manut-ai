// With no query, code mode leads with lanes and the open lane's existing actions.
// Typed results of every kind share Paradev's score, with ties in provider order.
import { t, type Key } from "../i18n";
import { rankCommands } from "./rankCommands";
import { doRows, goRows, laneRows, type PaletteCtx, type Row } from "./registry";
import type { IconName } from "../ui/icons";

export interface Group {
  key: "lanes" | "lane-actions" | "results" | "go" | "do" | "chats" | "history" | "files";
  /** the heading's words; none for the lone History row */
  heading?: Key;
  rows: Row[];
  /** the icon of a row that names none of its own: a chat is the clock of Recent, the History row the magnifier */
  icon: IconName;
}

/** The most chats the list shows: the rest are one press away in History, by the last row. */
export const CHAT_LIMIT = 5;

/** The groups for `query`. With nothing typed the list is short: the menu's pages and what can be done here; typing
 *  also finds the Settings pages and History's chat candidates, all on the same scorer. Empty groups are left out. */
export function buildGroups(c: PaletteCtx, query: string, chats: readonly Row[]): Group[] {
  const q = query.trim();
  const go = goRows(c).filter((r) => q || !r.id.startsWith("go:settings:"));
  const act = doRows(c);
  const found = q ? [...chats] : [];
  const lanes = q || c.lanes?.codeMode ? laneRows(c) : [];
  // the open lane's own: Open in <editor> and the pane's looks, Diff, Preview and Tests (item 249)
  const own = c.lanes?.rows.some((r) => r.id === c.lanes?.current) ? act.filter((r) => r.id === "do:open-editor:session" || r.id.startsWith("do:lane-pane:")) : [];
  const groups: Group[] = [
    { key: "lanes", heading: "pal.lanes", rows: lanes, icon: "code" },
    { key: "lane-actions", heading: "pal.laneActions", rows: own, icon: "code" },
    { key: "go", heading: "pal.go", rows: go, icon: "chevron-right" },
    { key: "do", heading: "pal.do", rows: act.filter((r) => !own.includes(r)), icon: "chevron-right" },
    { key: "chats", heading: "pal.chats", rows: found, icon: "clock" },
  ];
  if (q) {
    // Rank every kind together, preserving provider order on ties and each row's own icon.
    const all = groups.flatMap((g) => g.rows.map((r) => ({ ...r, icon: r.icon ?? g.icon, title: r.label, keywords: r.keywords ?? (r.hint ? [r.hint] : []) })));
    let chatCount = 0;
    const ranked = rankCommands(all, q).filter((r) => !r.id.startsWith("chat:") || ++chatCount <= CHAT_LIMIT);
    return [
      { key: "results", rows: ranked, icon: "search" },
      // This is the search-more affordance, not a hit whose generated title should outrank the results.
      { key: "history", rows: [{ id: "history:search", label: t("pal.history", { q }), run: () => c.openHistory(q) }], icon: "search" },
    ].filter((g) => g.rows.length > 0) as Group[];
  }
  return groups.filter((g) => g.rows.length > 0);
}

export const flat = (groups: readonly Group[]): Row[] => groups.flatMap((g) => g.rows);
