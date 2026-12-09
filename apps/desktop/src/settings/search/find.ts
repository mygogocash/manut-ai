// Search in Settings (item 167i): which pages and which rows a query finds. Pure over the index (`entries.ts`) and the dictionary,
// so a test reads every rule without a page. Written again after Paradev's `searchSettings`, `getVisibleMatchCountBySection` and
// `isItemVisible` (`settings-search.ts`, MIT, `paradevai/paradev`), over this app's rows.
//
// A row is found when its text holds every word of the query. The text is the page's name, the heading of the row's group, the row's
// name and its note, all in the language shown now: typing a page's name finds all of its rows, and typing a heading finds the rows
// under it. A page is also found as a whole when the words it says outside its rows (its lead, its notes, the names of its lists)
// hold the query with its name, so a word only a note says still finds the page, which then shows everything it has.
import { lang, t, type Key, type Lang } from "../../i18n";
import { SEARCH_PAGE_IDS, SEARCH_PAGES, type Entry } from "./entries";
import { holds, searching, withoutSlots } from "./words";

interface Line {
  /** the row's name as the page draws it: how `Row` finds its line */
  readonly id: string;
  /** the row's note as the dictionary has it, so two rows of a page with one name (a note that is said twice) keep to their own */
  readonly hint: string | undefined;
  readonly text: string;
}

interface PageIndex {
  readonly name: string;
  /** the page's name and the words it says outside its rows */
  readonly words: string;
  readonly lines: readonly Line[];
  readonly byId: ReadonlyMap<string, readonly Line[]>;
}

interface Built {
  readonly lang: Lang;
  /** Which rows with a `when` were shown when it was built (`shownNow`): a switch to a workspace the person owns, or away from
   *  one, changes it, and the index is built again. */
  readonly shown: string;
  readonly pages: ReadonlyMap<string, PageIndex>;
}

const words = (k: Key | undefined): string => (k ? withoutSlots(t(k)) : "");

function lineOf(page: string, e: Entry): Line {
  const name = t(SEARCH_PAGES[page]!.label);
  return {
    id: t((e.as ?? e.title ?? e.hint)!),
    hint: e.hint ? t(e.hint) : undefined,
    text: [name, words(e.group), words(e.title), words(e.hint)].filter(Boolean).join(" "),
  };
}

let built: Built | null = null;

/** What each row with a `when` says now, in the index's order: the part of the index that is not the words. */
function shownNow(): string {
  return SEARCH_PAGE_IDS.map((id) => SEARCH_PAGES[id]!.rows().map((e) => (e.when ? (e.when() ? "1" : "0") : "")).join("")).join("|");
}

/** The index read in the language shown now and for the rows shown now: built once for each language and each set of shown
 *  rows, since the words are looked up from keys and a row such as the owner's workspace is shown only at some workspaces. */
function index(): Built {
  const l = lang();
  const shown = shownNow();
  if (built && built.lang === l && built.shown === shown) return built;
  const pages = new Map<string, PageIndex>();
  for (const id of SEARCH_PAGE_IDS) {
    const p = SEARCH_PAGES[id]!;
    const lines = p.rows().filter((e) => !e.when || e.when()).map((e) => lineOf(id, e));
    const byId = new Map<string, Line[]>();
    for (const line of lines) byId.set(line.id, [...(byId.get(line.id) ?? []), line]);
    pages.set(id, { name: t(p.label), words: [t(p.label), ...(p.words ?? []).map(words)].join(" "), lines, byId });
  }
  built = { lang: l, shown, pages };
  return built;
}

/** Whether the words of `query` are all in what the page says outside its rows, with its name: the page is then shown whole. */
export function pageWhole(page: string, query: string): boolean {
  const p = index().pages.get(page);
  return !!p && searching(query) && holds(p.words, query);
}

/** Whether the row of `page` named `id` (its name as drawn) is shown for `query`: always when nothing is typed, always on a page
 *  found as a whole, else when its line holds every word. A row with no line is not a setting to search: it is not shown. Two rows
 *  of a page can have one name and each its own note (General's "Works with" says two things); the note as drawn, when given,
 *  picks the line a row answers to. */
export function rowShown(page: string, id: string, query: string, hint?: string): boolean {
  if (!searching(query)) return true;
  if (pageWhole(page, query)) return true;
  let lines = index().pages.get(page)?.byId.get(id);
  if (lines && lines.length > 1 && hint !== undefined) {
    const own = lines.filter((line) => line.hint === hint);
    if (own.length) lines = own;
  }
  return !!lines?.some((line) => holds(line.text, query));
}

/** Whether the index has a line for the row of `page` named `id`. */
export function hasLine(page: string, id: string): boolean {
  return !!index().pages.get(page)?.byId.has(id);
}

/** What a query finds across Settings. */
export interface Found {
  readonly active: boolean;
  /** the results on each page that has any: its rows that hold the query, or 1 for a page found only by its notes */
  readonly counts: Readonly<Record<string, number>>;
  /** every result, as the banner counts them */
  readonly total: number;
  /** the pages with a result, in the order of Settings' list */
  readonly pages: readonly string[];
  /** the pages shown whole */
  readonly whole: ReadonlySet<string>;
}

/** The results of `query` on every page of Settings. */
export function searchSettings(query: string): Found {
  if (!searching(query)) return { active: false, counts: {}, total: 0, pages: [], whole: new Set() };
  const counts: Record<string, number> = {};
  const whole = new Set<string>();
  let total = 0;
  for (const [id, p] of index().pages) {
    const hit = p.lines.filter((line) => holds(line.text, query)).length;
    const all = pageWhole(id, query);
    if (all) whole.add(id);
    const n = all ? Math.max(1, hit) : hit;
    if (n > 0) {
      counts[id] = n;
      total += n;
    }
  }
  return { active: true, counts, total, pages: SEARCH_PAGE_IDS.filter((id) => counts[id]), whole };
}

/** Tests: the index is read again, as it is when the language changes. */
export function forgetIndex(): void {
  built = null;
}
