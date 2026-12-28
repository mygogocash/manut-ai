// With no query, code mode leads with lanes and the open lane's existing actions, followed by Recent, Go to and Actions.
// Typed results (UX U02 #1130, chat.md "Search everything") are grouped into five clear visible source groups in order:
// Chats, Files and drafts, Members, Actions, and Settings, retaining Paradev's scorer within each group so ties keep
// provider order. When nothing matches across the groups, the ways forward are Ask Manut instead and History's search.
import { t, type Key } from "../i18n";
import type { IconName } from "../ui/icons";
import { rankCommands } from "./rankCommands";
import { doRows, goRows, laneRows, memberRows, type PaletteCtx, type Row } from "./registry";
import type { SourceStatus, StatusSourceKey } from "./sources";

export type GroupKey =
  | "lanes"
  | "lane-actions"
  | "recent"
  | "results"
  | "go"
  | "do"
  | "chats"
  | "files-drafts"
  | "members"
  | "actions"
  | "settings"
  | "ask"
  | "history"
  | "files";

export interface Group {
  key: GroupKey;
  /** the heading's words; none for the lone Ask and History rows */
  heading?: Key;
  rows: Row[];
  /** the icon of a row that names none of its own: a chat is the clock of Recent, the History row the magnifier */
  icon: IconName;
  /** optional inline source state (loading, failed, offline with scoped retry) for remote-backed groups */
  source?: SourceStatus;
}

/** One selectable row paired with its unique composite key (`group:rowId`) so duplicate titles in different groups stay distinct. */
export interface SelectableEntry {
  key: string;
  group: GroupKey;
  row: Row;
}

/** Optional extra sources passed into `buildGroups` for Files and drafts and inline remote-source recovery states. */
export interface BuildGroupsOpts {
  filesDrafts?: readonly Row[];
  sources?: Partial<Record<StatusSourceKey, SourceStatus>>;
}

/** The most chats the list shows: the rest are one press away in History, by the last row. */
export const CHAT_LIMIT = 5;

/** How many of the newest chats the palette opens on, before anything is typed. */
export const RECENT_LIMIT = 5;

/** The most Files and drafts matches shown in one typed query, keeping the palette scannable (chat.md: 8 per group). */
export const FILES_DRAFTS_LIMIT = 8;

const TYPED_RESULT_GROUPS: ReadonlySet<GroupKey> = new Set([
  "results",
  "chats",
  "files-drafts",
  "members",
  "actions",
  "settings",
]);

const hasVisibleSourceState = (source?: SourceStatus): boolean =>
  source?.phase === "loading" || source?.phase === "failed" || source?.phase === "offline";

const toSearchable = (rows: readonly Row[], fallbackIcon: IconName) =>
  rows.map((r) => ({
    ...r,
    icon: r.icon ?? fallbackIcon,
    title: r.label,
    keywords: r.keywords ?? (r.hint ? [r.hint] : []),
  }));

/** The groups for `query`. With nothing typed the list is short: the newest chats, the menu's pages and what can be done here;
 *  typing groups ranked matches into Chats, Files and drafts, Members, Actions and Settings, keeping usable local rows visible
 *  even while a remote source is loading, failed, or offline. */
export function buildGroups(c: PaletteCtx, query: string, chats: readonly Row[], opts: BuildGroupsOpts = {}): Group[] {
  const q = query.trim();
  const allGo = goRows(c);
  const act = doRows(c);
  // the open lane's own: Open in <editor>, Put up for review (item 354) and the pane's looks, Diff, Preview and Tests (item 249)
  const own = c.lanes?.rows.some((r) => r.id === c.lanes?.current)
    ? act.filter((r) => r.id === "do:open-editor:session" || r.id === "do:lane-review" || r.id.startsWith("do:lane-pane:"))
    : [];

  if (q) {
    const nonSettingsGo = allGo.filter((r) => !r.id.startsWith("go:settings:"));
    const settingsGo = allGo.filter((r) => r.id.startsWith("go:settings:"));
    const otherAct = act.filter((r) => !own.includes(r));

    // 1. Chats (lanes + chats), ranked within the group; CHAT_LIMIT applies after ranking so exact matches survive.
    let chatCount = 0;
    const chatMatches = rankCommands(
      [...toSearchable(laneRows(c), "code"), ...toSearchable(chats, "clock")],
      q,
    ).filter((r) => !r.id.startsWith("chat:") || ++chatCount <= CHAT_LIMIT);

    // 2. Files and drafts (local lane files, local workspace drafts, remote team-made items), ranked within the group.
    const fileDraftMatches = rankCommands(toSearchable(opts.filesDrafts ?? [], "file-text"), q).slice(0, FILES_DRAFTS_LIMIT);

    // 3. Members, ranked within the group.
    const memberMatches = rankCommands(toSearchable(memberRows(c), "user"), q);

    // 4. Actions (open-lane actions, non-settings navigation pages, and registry actions), ranked within the group.
    const actionMatches = rankCommands(
      [...toSearchable(own, "code"), ...toSearchable(nonSettingsGo, "chevron-right"), ...toSearchable(otherAct, "chevron-right")],
      q,
    );

    // 5. Settings pages, ranked within the group.
    const settingsMatches = rankCommands(toSearchable(settingsGo, "gear"), q);

    const candidates: Group[] = [
      { key: "chats", heading: "pal.chats", rows: chatMatches, icon: "clock", ...(opts.sources?.chats ? { source: opts.sources.chats } : {}) },
      { key: "files-drafts", heading: "pal.filesDrafts", rows: fileDraftMatches, icon: "file-text", ...(opts.sources?.["files-drafts"] ? { source: opts.sources["files-drafts"] } : {}) },
      { key: "members", heading: "pal.members", rows: memberMatches, icon: "user", ...(opts.sources?.members ? { source: opts.sources.members } : {}) },
      { key: "actions", heading: "pal.do", rows: actionMatches, icon: "chevron-right" },
      { key: "settings", heading: "pal.settings", rows: settingsMatches, icon: "gear" },
    ];
    const typedGroups = candidates.filter((g) => g.rows.length > 0 || hasVisibleSourceState(g.source));

    const matchedTotal = typedGroups.reduce((n, g) => n + g.rows.length, 0);
    // nothing matched: the way forward, the words put in Home's box for the lead (the person sends them), before History's search
    const ask: Row[] =
      matchedTotal === 0 && c.askManut
        ? [{ id: "ask:manut", label: t("pal.askManut"), hint: q, icon: "message-plus", run: () => c.askManut!(q) }]
        : [];

    return [
      ...typedGroups,
      ...(ask.length > 0 ? [{ key: "ask" as const, rows: ask, icon: "message-plus" as const }] : []),
      // This is the search-more affordance, not a hit whose generated title should outrank the results.
      { key: "history" as const, rows: [{ id: "history:search", label: t("pal.history", { q }), run: () => c.openHistory(q) }], icon: "search" as const },
    ];
  }

  const go = allGo.filter((r) => !r.id.startsWith("go:settings:"));
  const lanes = c.lanes?.codeMode ? laneRows(c) : [];
  const chatSource = opts.sources?.chats;
  const groups: Group[] = [
    { key: "lanes", heading: "pal.lanes", rows: lanes, icon: "code" },
    { key: "lane-actions", heading: "pal.laneActions", rows: own, icon: "code" },
    { key: "recent", heading: "pal.recent", rows: chats.filter((r) => !r.work).slice(0, RECENT_LIMIT), icon: "clock", ...(chatSource ? { source: chatSource } : {}) },
    { key: "go", heading: "pal.go", rows: go, icon: "chevron-right" },
    { key: "do", heading: "pal.do", rows: act.filter((r) => !own.includes(r)), icon: "chevron-right" },
  ];
  return groups.filter((g) => g.rows.length > 0 || (g.key === "recent" && hasVisibleSourceState(g.source)));
}

export const flat = (groups: readonly Group[]): Row[] => groups.flatMap((g) => g.rows);

/** Flattens visible groups into selectable entries with a composite key (`group:rowId`) that stays unique across duplicate titles. */
export function selectableEntries(groups: readonly Group[]): SelectableEntry[] {
  return groups.flatMap((g) => g.rows.map((row) => ({ key: `${g.key}:${row.id}`, group: g.key, row })));
}

/** Keeps the highlighted row stable by composite identity as remote groups load or update around it; falls back safely when removed. */
export function resolveSelection(
  entries: readonly SelectableEntry[],
  selectedKey: string | null,
  fallbackIndex: number,
): { index: number; key: string | null } {
  if (entries.length === 0) return { index: 0, key: null };
  if (selectedKey !== null) {
    const found = entries.findIndex((e) => e.key === selectedKey);
    if (found >= 0) return { index: found, key: selectedKey };
  }
  const index = Math.min(Math.max(0, fallbackIndex), entries.length - 1);
  return { index, key: entries[index].key };
}

/** How many rows the typed search found, for the words a screen reader hears ("12 results"): its ranked results across source groups,
 *  not the ways forward after them. */
export const resultCount = (groups: readonly Group[]): number =>
  groups.filter((g) => TYPED_RESULT_GROUPS.has(g.key)).reduce((n, g) => n + g.rows.length, 0);

/** Whether any visible group is still loading, failed, or offline, so the palette avoids falsely claiming nothing exists. */
export const hasUnsettledSource = (groups: readonly Group[]): boolean => groups.some((g) => hasVisibleSourceState(g.source));

/** The status line's words when the typed `q` found nothing: what was searched and in how many chats, over the ways forward
 *  (chat.md "Search everything"). With no chat at all there is nothing to count, so it only says nothing was found. */
export function noneWords(q: string, chats: number): string {
  if (chats === 0) return t("pal.none");
  return chats === 1 ? t("pal.noneIn1", { q }) : t("pal.noneIn", { q, n: chats });
}
