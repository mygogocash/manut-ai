// The Artifacts page's list of what the team made (item 237q), kept apart from the page so its states can be tested without one:
// reading, the read failed, the list (empty or not), and the next page on its way or failed. What is listed is the runtime's
// (src/runtime/made.ts); this only holds it for the workspace it was read for.
//
// Every read takes the loader's generation before it waits, and its answer is dropped unless that generation is still the latest:
// a workspace switch, a reload and the page going away each start a new one (`reload`, `drop`), so a late answer from the
// workspace shown before never reaches the list. A failed read is a state of its own, never an empty list; a failed next page
// keeps the list as it was. The page holds at most `MADE_HELD_MAX` items and then stops asking for more, saying so.
import { t, type Key } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import { MADE_HELD_MAX, type MadeItem, type MadeKind, type MadeOps } from "../runtime/made";

type Answer = MadeOps["made.list"]["result"];

export type MadeState =
  | { kind: "reading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      shop: string | null;
      items: MadeItem[];
      /** the id to read after for the next page, or null at the end (or once the page holds `MADE_HELD_MAX`) */
      next: string | null;
      missing: MadeKind[];
      older: boolean;
      /** the next page: not asked, on its way, or failed with the list kept as it was */
      more: "idle" | "reading" | "failed";
      /** the page holds `MADE_HELD_MAX` items and asks for no more */
      capped: boolean;
      /** the collection the first page was cut from (`stamp`, runtime/made.ts); a later page from another one restarts the list */
      stamp?: string;
    };

export const errText = (e: unknown, fallback: Key): string => {
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === "string" && m !== "" ? m : t(fallback);
};

/** Holds what the team made for one workspace at a time, read a page at a time. */
export class MadeLoader {
  private gen = 0;
  state: MadeState = { kind: "reading" };

  constructor(
    private readonly read: (after: string | null) => Promise<Answer>,
    private readonly onState: (s: MadeState) => void,
    /** Called each time the list starts again from nothing, whoever asked (the page, or a Show more that met another collection), so
     *  what the page holds about the list as it was (a Copy under way, its feedback) can be dropped with it. */
    private readonly onRestart: () => void = () => {},
  ) {}

  private set(s: MadeState): void {
    this.state = s;
    this.onState(s);
  }

  /** Reads the newest page again from nothing, dropping any read still on its way. */
  async reload(): Promise<void> {
    const gen = ++this.gen;
    this.onRestart();
    this.set({ kind: "reading" });
    try {
      const r = await this.read(null);
      if (gen !== this.gen) return;
      this.set({ kind: "ready", shop: r.shop, missing: [...r.missing], older: r.older === "more", more: "idle", ...(r.stamp !== undefined ? { stamp: r.stamp } : {}), ...held([], r) });
    } catch (e) {
      if (gen !== this.gen) return;
      this.set({ kind: "failed", message: errText(e, "made.err.read") });
    }
  }

  /** Reads the next page onto the list, once at a time. A failure keeps the list as it was and offers the next page again. */
  async more(): Promise<void> {
    const s = this.state;
    if (s.kind !== "ready" || s.next === null || s.more === "reading") return;
    const gen = this.gen;
    this.set({ ...s, more: "reading" });
    try {
      const r = await this.read(s.next);
      const now = this.state;
      if (gen !== this.gen || now.kind !== "ready") return;
      // A page read for another workspace than the list's is not this list's: the switch that moved it starts a reload anyway.
      // The list gives its next page back to the person, or Show more would stay off until a reload that may never come.
      if (r.shop !== now.shop) {
        this.set({ ...now, more: "idle" });
        return;
      }
      // A page cut from another collection than the first (an item gained a newer draft, was added or went) may have moved an item before
      // the cursor, which this page would then skip for good: the list starts again from the newest instead of going on from a stale one.
      if (r.stamp !== undefined && now.stamp !== undefined && r.stamp !== now.stamp) {
        void this.reload();
        return;
      }
      this.set({ ...now, more: "idle", older: r.older === "more", ...held(now.items, r) });
    } catch {
      const now = this.state;
      if (gen !== this.gen || now.kind !== "ready") return;
      this.set({ ...now, more: "failed" });
    }
  }

  /** Item `id` of workspace `shop` renamed to `name` (item 237q2), changed in the list as it is, only while the list is still
   *  that workspace's. */
  renamed(shop: string, id: string, name: string): void {
    const s = this.state;
    if (s.kind !== "ready" || s.shop !== shop) return;
    this.set({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, title: name } : i)) });
  }

  /** Updates the private promotional draft text of item `id` in workspace `shop` without altering its publish status. */
  updatedDraftText(shop: string, id: string, text: string): void {
    const s = this.state;
    if (s.kind !== "ready" || s.shop !== shop) return;
    this.set({
      ...s,
      items: s.items.map((i) =>
        i.id === id && i.body && i.body.format !== "rows" ? { ...i, body: { ...i.body, text } } : i,
      ),
    });
  }

  /** Item `id` of workspace `shop` deleted (item 237q2), taken off the list as it is, only while the list is that workspace's. */
  removed(shop: string, id: string): void {
    const s = this.state;
    if (s.kind !== "ready" || s.shop !== shop) return;
    const items = s.items.filter((i) => i.id !== id);
    this.set({ ...s, items });
    // The deleted item was the last one loaded and older ones are still to read: an empty list with a next page has no button
    // to reach it, so the list is read again from the newest, which is what the next page's items now are.
    if (items.length === 0 && s.next !== null) void this.reload();
  }

  /** Drops every read on its way: the page went away, or the workspace it was for is no longer shown. */
  drop(): void {
    this.gen += 1;
  }
}

/** `items` with page `r` after them, an item already held kept once, cut at `MADE_HELD_MAX`, and where to read next. */
function held(items: readonly MadeItem[], r: Answer): { items: MadeItem[]; next: string | null; capped: boolean } {
  const ids = new Set(items.map((i) => i.id));
  const all = [...items, ...r.items.filter((i) => !ids.has(i.id))];
  if (all.length >= MADE_HELD_MAX) return { items: all.slice(0, MADE_HELD_MAX), next: null, capped: all.length > MADE_HELD_MAX || r.next !== null };
  return { items: all, next: r.next, capped: false };
}

/** The filter chips: all, or one kind. */
export type MadeChip = "all" | MadeKind;

/** Extract plain searchable text from a made item's body without ever interpreting markup. */
function bodySearchText(body: MadeItem["body"]): string {
  if (!body) return "";
  if (body.format === "rows") return body.rows.map((r) => r.join(" ")).join(" ");
  return body.text;
}

/** True when `item` matches a non-empty case-insensitive query across title, maker, kind, and body text. */
export function matchesMadeQuery(item: MadeItem, query: string, nameOf?: (bot: string) => string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (item.title.toLowerCase().includes(q)) return true;
  if (item.who.toLowerCase().includes(q)) return true;
  if (item.kind.toLowerCase().includes(q)) return true;
  if (nameOf && nameOf(item.who).toLowerCase().includes(q)) return true;
  return bodySearchText(item.body).toLowerCase().includes(q);
}

/** Structured inert preview content for a Library picture card (item 381c). Never parses or executes HTML. */
export interface MadeCardPreview {
  readonly kind: MadeKind;
  readonly headline: string;
  readonly lines: readonly string[];
  readonly tableRows: readonly (readonly string[])[];
  readonly metric: string | null;
}

const MAX_PREVIEW_LINES = 4;
const MAX_LINE_CHARS = 72;
const BAHT_FIGURE_RE = /฿\s?\d[\d,]*(?:\.\d{2})?/;

function clipLine(raw: string, max = MAX_LINE_CHARS): string {
  const clean = maskSecrets(raw).replace(/\s+/g, " ").trim();
  const cps = Array.from(clean);
  if (cps.length <= max) return clean;
  let end = Math.max(1, max - 1);
  // Avoid separating Thai combining vowels/tone marks from their base character.
  while (end > 1 && /\p{M}/u.test(cps[end])) end -= 1;
  return `${cps.slice(0, end).join("")}…`;
}

/** Build a pure, inert card picture preview for a made item: headline, snippet lines, mini table rows, or key figure.
 *  Always masks secrets across the full title/body BEFORE splitting or clipping so partial tokens never leak. */
export function cardPreviewOf(item: MadeItem): MadeCardPreview {
  const maskedTitle = maskSecrets(item.title);
  const body = item.body;
  if (!body) {
    return { kind: item.kind, headline: clipLine(maskedTitle, 44), lines: [], tableRows: [], metric: null };
  }
  if (body.format === "rows") {
    const maskedRows = body.rows.map((r) => r.map((c) => maskSecrets(c)));
    const tableRows = maskedRows.slice(0, 4).map((r) => r.slice(0, 3).map((c) => clipLine(c, 22)));
    const flat = maskedRows.flat().join(" ");
    const figure = BAHT_FIGURE_RE.exec(flat)?.[0] ?? null;
    return { kind: item.kind, headline: clipLine(maskedTitle, 44), lines: [], tableRows, metric: figure };
  }
  const maskedText = maskSecrets(body.text);
  const rawLines = maskedText
    .split(/\r?\n/)
    .map((l) => clipLine(l))
    .filter((l) => l.length > 0);
  const figure = item.kind === "sheet" || item.kind === "file" ? (BAHT_FIGURE_RE.exec(maskedText)?.[0] ?? null) : null;
  const headline = rawLines[0] ? clipLine(rawLines[0], 44) : clipLine(maskedTitle, 44);
  return {
    kind: item.kind,
    headline,
    lines: rawLines.slice(0, MAX_PREVIEW_LINES),
    tableRows: [],
    metric: figure,
  };
}

/** The items of one kind, or of every kind, that one person made, or everyone (`who` null, item 381b),
 *  optionally narrowed by the Library "Find something" search query (item 381c). */
export const filterMade = (
  items: readonly MadeItem[],
  chip: MadeChip,
  who: string | null = null,
  query = "",
  nameOf?: (bot: string) => string,
): MadeItem[] =>
  items.filter(
    (i) => (chip === "all" || i.kind === chip) && (who === null || i.who === who) && matchesMadeQuery(i, query, nameOf),
  );

/** The people the filter offers (item 381b): whoever made something in the list as far as it is read, each once, in My team's order, then
 *  those who are no longer on the team, newest work first, since what they made is still listed. Nobody while one person made all of it:
 *  there is nothing to choose between. Whoever is chosen is always among them, or the choice would be out of view, with no way back, once
 *  their last item is gone. */
export function makersOf(items: readonly MadeItem[], team: readonly string[], chosen: string | null): string[] {
  const made = new Set(items.map((i) => i.who));
  if (chosen !== null) made.add(chosen);
  if (made.size < 2 && chosen === null) return [];
  return [...new Set([...team.filter((bot) => made.has(bot)), ...made])];
}

/** What the list's one live region says: each event is a line of text or null, listed in the order that settles a tie (a failed read
 *  before a copy's outcome). The event that changed most recently is said, so a Copy that fails or works after a Show more that failed
 *  is said too, and a persistent failure does not keep the region's words from changing (CodeRabbit on #953). `prev` is the events of
 *  the last render and `latest` the key said then. With no change since, the first line there is wins, as before any event. */
export function latestEvent(prev: Record<string, string | null>, now: Record<string, string | null>, latest: string | null, order: readonly string[]): { key: string | null; text: string | null } {
  let key = latest;
  for (const k of order) if (now[k] != null && now[k] !== prev[k]) key = k;
  // Only before anything has been said does the first line win. Once a key has been said and its line goes away (a Copy's "Copied"
  // after 2 seconds), the region goes quiet: falling back to a failure that was already said would announce it a second time with no
  // new failed request (CodeRabbit on #983).
  if (key === null) key = order.find((k) => now[k] != null) ?? null;
  return { key, text: key === null ? null : (now[key] ?? null) };
}
