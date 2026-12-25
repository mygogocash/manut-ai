// What a member's tile on My team says and how the keyboard moves between tiles (item 327; the redesign's team flow, "See
// the team"), kept apart from the page so each rule is tested without drawing one. A tile is a face, a name, a role and a
// status: one word and a dot (the kit's Tag), then one quieter line for what the member is doing or what waits on the person.
// The words are decided from what the page already holds (team.ts `memberStatus`, teamLine.ts), never a number or a sentence
// of this file's own, so a runtime that cannot say gives less to say and the tile then says less.
import type { TagTone } from "@manut/ui-kit";
import { hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import type { RuntimeStatus } from "../runtime/adapter";
import type { MemberMenuItem, MemberStatus } from "./team";
import { lineWords, type TeamLine } from "./teamLine";

/** The kit's tag tone for each status: blue works, amber waits on the person, red could not finish, the rest are still. */
export const TILE_TONE: Record<MemberStatus, TagTone> = {
  working: "work",
  needs: "wait",
  stuck: "bad",
  paused: "idle",
  offline: "idle",
  checking: "idle",
  idle: "idle",
  unread: "idle",
};

/** Each status in the flow's word. Status is always a word, never only a colour. */
const TILE_WORD: Record<MemberStatus, Key> = {
  working: "team.s.working",
  needs: "team.s.waiting",
  stuck: "team.s.look",
  paused: "team.s.paused",
  offline: "team.s.offline",
  checking: "team.s.checking",
  idle: "team.s.free",
  unread: "team.s.unread",
};

export const tileWord = (status: MemberStatus): string => t(TILE_WORD[status]);

/** The tile's quieter line: what the member is doing, the ask that waits, why it stopped, since when it is paused or when its
 *  last job was. `words` can be empty when only the time is known (a turn that says nothing of its work). */
export interface TileDetail {
  kind: TeamLine["kind"];
  words: string;
  meta: string | null;
}

/** The detail a line gives a tile, or null when the status says all there is: a member the runtime cannot reach has no line,
 *  and an idle member with no finished job has nothing more to say than Free. */
export function tileDetail(line: TeamLine | null | undefined, nowMs: number): TileDetail | null {
  if (!line) return null;
  if (line.kind === "idle" && line.last === null) return null;
  const said = lineWords(line, nowMs);
  // A turn that says nothing of its work is Working already: only how long it has run is left to say.
  if (line.kind === "doing" && !line.text) return said.meta === null ? null : { kind: line.kind, words: "", meta: said.meta };
  return { kind: line.kind, words: said.words, meta: said.meta };
}

/** Each tile reads as one sentence: "Mali, Customer replies, Working, Replying to Khun Fon". The ask's command is read as
 *  words, without the marks the page sets it in as code. Optional status lines (such as "Needs LINE" or "As of 14:02") follow. */
export function tileSentence(i: {
  name: string;
  role: string;
  status: MemberStatus;
  detail: TileDetail | null;
  word?: string;
  extra?: readonly (string | null | undefined)[];
}): string {
  const detail = i.detail ? [i.detail.words.replace(/`/g, ""), i.detail.meta ?? ""].filter(Boolean).join(" ") : "";
  const extra = (i.extra ?? []).filter((s): s is string => !!s);
  return [i.name, i.role, i.word ?? tileWord(i.status), detail, ...extra].filter(Boolean).join(t("team.join"));
}

/** Per-member offline timestamp ("As of 14:02") when a tile was last seen live, or null when unknown. */
export const memberAsOfLine = (asOfMs: number | null | undefined): string | null =>
  asOfMs == null ? null : t("team.tile.asOf", { time: hhmm(new Date(asOfMs)) });

/** A shop with more members than this scrolls its grid, and the members at work come first (the flow's "Many members"). */
export const MANY_MEMBERS = 8;

/** The members in the order the grid draws them. Up to eight, the order the team is listed in (pinned first, then as they
 *  joined). Over eight the lead and the pinned members stay at the top, then the members who wait on the person, then those at
 *  work, then the rest, each group in the order it had: what needs a look is never below the fold. */
export function orderTiles<T extends { status: MemberStatus; pinned?: boolean; lead?: boolean }>(rows: readonly T[]): T[] {
  if (rows.length <= MANY_MEMBERS) return [...rows];
  const rank = (r: T) => (r.lead || r.pinned ? 0 : r.status === "needs" ? 1 : r.status === "working" ? 2 : 3);
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map(({ r }) => r);
}

/** Where an arrow key moves the focus among `count` tiles laid out `columns` to a row: the index it lands on, which is `at`
 *  when there is nowhere further to go, or null for a key that is not an arrow, Home or End. Down from a short last row's
 *  neighbour lands on the last tile rather than staying put. */
export function nextTile(at: number, key: string, count: number, columns: number): number | null {
  if (count <= 0) return null;
  const cols = Math.max(1, columns);
  const last = count - 1;
  switch (key) {
    case "ArrowRight":
      return Math.min(last, at + 1);
    case "ArrowLeft":
      return Math.max(0, at - 1);
    case "ArrowDown":
      if (at + cols <= last) return at + cols;
      return Math.floor(at / cols) < Math.floor(last / cols) ? last : at;
    case "ArrowUp":
      return at - cols >= 0 ? at - cols : at;
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/** How many tiles are in a grid's first row, from each tile's distance from the top (a tile that has wrapped is lower). */
export function columnsOf(tops: readonly number[]): number {
  if (tops.length === 0) return 1;
  const n = tops.findIndex((top) => top !== tops[0]);
  return n === -1 ? tops.length : Math.max(1, n);
}

/** The offline banner's words: when the team was last read from the runtime ("as of 14:02"), or only that this is the last known. */
export const offlineLine = (readAtMs: number | null): string =>
  readAtMs === null ? t("team.offline.last") : t("team.offline.asOf", { time: hhmm(new Date(readAtMs)) });

/** How reading the team stands, for what the page draws (the flow's Loading, Error, Offline and Success). The team is the store's:
 *  it is read when the app starts, and kept by the bridge's events after that. So: loading until the first read has come
 *  (never a skeleton once there is a team to show), an error when the app could not reach the runtime and never read it, and
 *  offline when it did read the team and has lost the connection since, which shows the team as it last was. A fourth state is the
 *  one between: the members are known and the connection is open, but the runtime refused its own read of the team in a way that
 *  asking again may mend, so the tiles stay and the page says it did not load, with Try again (CodeRabbit, 5 Dec 2026). */
export type TeamLoad = "loading" | "error" | "offline" | "ready" | "unread";

export function teamLoad(i: {
  conn: RuntimeStatus;
  /** the runtime's hello was read: the team's first read has been made */
  read: boolean;
  members: number;
  /** the team's own state was refused on an open connection, and asking again may mend it (`mendsByRetry`) */
  retry?: boolean;
}): TeamLoad {
  if (i.conn !== "open") {
    if (i.read || i.members > 0) return "offline";
    return i.conn === "connecting" ? "loading" : "error";
  }
  if (!i.read && i.members === 0) return "loading";
  return i.retry ? "unread" : "ready";
}

/** Whether a refused read of the team is one that asking again may mend: the connection or the runtime failed for the moment
 *  (`disconnected`, `offline`, `unavailable`, or an internal failure). A runtime that has no team ops (`unknown_op`) or will not show
 *  its team to this person (`not_yet`, `owner_only`) says the same again, so the tiles stay as they are and Pause and Add say why in
 *  its own words, with no button that cannot help. */
export const mendsByRetry = (code: string): boolean => code === "disconnected" || code === "offline" || code === "unavailable" || code === "internal";

/** Whether a member's menu offers Remove…: the runtime lets the owner choose the team (its state lists templates), the tile is not the
 *  lead's, and the member is one the team's state lists. A tile can be a profile that is not on the team (a standalone one), which
 *  `team.state` leaves out and `team.removal` refuses before it opens an approval, so it has no Remove (CodeRabbit, 5 Dec 2026). */
export function removable(i: { templates: readonly string[] | undefined; lead: boolean; name: string; members: readonly string[] }): boolean {
  return i.templates !== undefined && !i.lead && i.members.includes(i.name);
}

/** What the skeleton keeps from last time: how many tiles the grid had, so the shape does not jump when the team arrives. */
const TILES_KEY = "manut.team.tiles";
const TILES_DEFAULT = 3;
const TILES_MOST = MANY_MEMBERS;

type Keep = Pick<Storage, "getItem" | "setItem">;

function keep(): Keep | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // a window that may not use storage (a private one, a sandbox) shows the default count
    return null;
  }
}

/** The tiles last time, or three when there was no last time. One more than a screenful is never drawn, so a big team does not
 *  fill the page with grey. */
export function lastTileCount(store: Keep | null = keep()): number {
  try {
    const n = Number(store?.getItem(TILES_KEY));
    return Number.isInteger(n) && n >= 1 ? Math.min(n, TILES_MOST) : TILES_DEFAULT;
  } catch {
    return TILES_DEFAULT;
  }
}

/** Keeps how many tiles the grid has, for the next skeleton. Only a real team is kept: an empty one says nothing about the shape. */
export function keepTileCount(n: number, store: Keep | null = keep()): void {
  if (n < 1) return;
  try {
    store?.setItem(TILES_KEY, String(n));
  } catch {
    // storage full or refused: the next skeleton has the default count, which is all that is lost
  }
}

/** The two ways the page's own entries join what the runtime offers a member (team.ts `memberActions`): in the flow's order,
 *  Message, Edit look, Pause, then Pin and Restart, which the flow does not draw but the members have, and Remove… last, after
 *  a line. `look` is null for Manut, whose face is the logo; `pause` is null for Manut, which only Pause everyone stops; `remove`
 *  is null where the runtime does not let the owner choose the team, and for Manut. Pause is Resume for a member the owner paused
 *  alone; `run` is null where the runtime cannot pause one member, and the entry is drawn with that reason rather than hidden.
 *  Pause and Remove wait for a connection, as both have to reach the runtime and a press offline is never kept to send later. */
export function memberMenu(i: {
  own: readonly MemberMenuItem[];
  look: (() => void) | null;
  pause: { paused: boolean; run: (() => void) | null } | null;
  remove: (() => void) | null;
  offline: boolean;
}): MemberMenuItem[] {
  const first = i.own[0]?.action === "new" ? 1 : 0;
  const pause = i.pause;
  const pauseWhy = pause && !pause.run ? t("team.menu.pauseWhy") : i.offline ? t("team.why.offline") : null;
  return [
    ...i.own.slice(0, first),
    ...(i.look ? [{ action: "look" as const, run: i.look }] : []),
    ...(pause ? [{ action: pause.paused ? ("resume" as const) : ("pause" as const), run: pause.run ?? (() => {}), ...(pauseWhy ? { why: pauseWhy } : {}) }] : []),
    ...i.own.slice(first),
    ...(i.remove ? [{ action: "remove" as const, run: i.remove, ...(i.offline ? { why: t("team.why.offline") } : {}) }] : []),
  ];
}

/** A member's name as two names are compared: the spaces around it trimmed, without regard to case, and in one normal form (NFC). Case goes
 *  by upper-casing and then lower-casing, which comes closer to Unicode's case folding than lower-casing alone: "ΟΣ" lower-cased is "ος", with
 *  the final sigma, where "οσ" stays as it is, and both are "ος" this way. The form is made last, since a case mapping can leave a letter and
 *  its accent apart. Only comparisons use it: a name is drawn as the runtime has it (CodeRabbit, 5 Dec 2026). */
export const nameKey = (name: string): string => name.trim().toUpperCase().toLowerCase().normalize("NFC");

/** The names two or more members go by, as `nameKey` has them, so a tile can say which is which. */
export function sameNames(rows: readonly { displayName: string }[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const r of rows) {
    const key = nameKey(r.displayName);
    (seen.has(key) ? twice : seen).add(key);
  }
  return twice;
}

/** Which members' change of status is said aloud, and what is then remembered of the team. Nothing is said of a member not seen before.
 *  Couldn't check is about the read and not about the member, so it is neither said nor remembered: what a member was before a read
 *  failed is what the next good read is compared with, and only a real change across it is said. */
export function statusChanges<T extends { name: string; status: MemberStatus }>(seen: ReadonlyMap<string, MemberStatus> | null, rows: readonly T[]): { seen: Map<string, MemberStatus>; changed: T[] } {
  const now = new Map<string, MemberStatus>();
  const changed: T[] = [];
  for (const r of rows) {
    const was = seen?.get(r.name);
    const is = r.status === "unread" ? was : r.status;
    if (is !== undefined) now.set(r.name, is);
    if (was !== undefined && is !== was) changed.push(r);
  }
  return { seen: now, changed };
}

/** The sentence a screen reader hears when members' statuses change, in the names the tiles use: two members called Nok are told apart
 *  by their roles here as on the tiles, so "Nok · Sales: Working" and "Nok · Content: Working" are two announcements and not one
 *  repeated (CodeRabbit, 5 Dec 2026). `status` is the word for each member's new status (`tileWord`). */
export function saidChanges(changed: readonly { displayName: string; description: string; status: string }[], twice: ReadonlySet<string>): string {
  return changed.map((r) => t("team.say.changed", { name: tileName(r, twice), status: r.status })).join(". ");
}

/** What a tile calls a member: the name, and after it the role when another member has the same name (the flow's edge case:
 *  "Two members with the same name get their role after the name everywhere"). A member without a role is the name alone. */
export function tileName(row: { displayName: string; description: string }, twice: ReadonlySet<string>): string {
  const same = twice.has(nameKey(row.displayName)) && row.description;
  return same ? t("team.same", { name: row.displayName, role: row.description }) : row.displayName;
}
