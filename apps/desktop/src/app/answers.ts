// The person's own answers to asks, kept on this computer so Needs you can say "You answered 5 today" when nothing waits
// (docs/design/redesign/flows/approvals.md, "Needs you", step 3, All clear; item 362). Each answer a person gave (the card, Home, a
// notification, the paired phone: every surface settles through chat/cards/respond.ts and passes `from`; Kit's own dial never does) is
// recorded once, under the workspace it was for, with the moment it was taken.
//
// What it counts, and what it does not: the answers this app took. An answer given in a web link or by someone else on the team never
// passed through here, so the line says "You answered N today" of what this computer knows, and never claims a total.
//
// Nothing here decides, answers or sends anything: it is bookkeeping after an answer was already taken, and a storage that cannot be
// written (full, or none) only means the count is held for this run.
//
// A day is the workspace's own (lib/zone.ts `workspaceZone`), so "today" is the same day for everyone in a shop and does not move when a
// laptop travels. Deliberate sign-out clears every answer immediately (`clearHalfDone` in app/signOutClear.ts, before signOut awaits
// storage/API), and every other end of a session forgets them too (`onForgetShop`, as the queue of stops does).
import { onForgetShop } from "../runtime/http";
import { changes } from "../lib/changes";
import { isObj } from "../lib/guards";
import { readStored, removeStored, writeStored } from "../state/prefs";

export const ANSWERS_KEY = "manut.answers";
/** An answer is kept this long. A day in any zone began less than 26 hours ago (a zone is at most 14 hours from UTC, and a clock change
 *  moves a day by an hour), so two days always hold today whichever zone tells it. */
export const ANSWERS_KEEP_MS = 48 * 3_600_000;
/** Answers kept for one workspace: the oldest go past it. A busy day for a small team is dozens, so this is generous. */
export const ANSWERS_KEPT_PER_WORKSPACE = 500;
/** Workspaces kept: the one answered in longest ago goes past it. */
export const ANSWERS_KEPT_WORKSPACES = 20;
/** The most the stored text may be (in UTF-16 units, as a string's length is) before it is read at all: a file edited by hand or grown by
 *  another version is dropped, not parsed. At this many it is read; one more and it is not. */
export const ANSWERS_MAX_STORED_CHARS = 512 * 1024;

const HOUR = 3_600_000;

/** workspace -> (ask -> when it was answered, in ms). A Map, so no id or workspace name can ever collide with an object's own keys. */
type Book = Map<string, Map<string, number>>;

let book: Book | null = null;
const listeners = changes();
let version = 0;
/** How many times everything was forgotten (a sign-out, a sign-in over another session). An answer that began before one is not recorded
 *  after it: a late completion from an older session changes nothing. */
let wipes = 0;

function parse(text: string | null): Book {
  const out: Book = new Map();
  if (text === null || text.length > ANSWERS_MAX_STORED_CHARS) return out;
  try {
    const raw: unknown = JSON.parse(text);
    if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.w)) return out;
    for (const entry of raw.w) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !Array.isArray(entry[1])) continue;
      const mine = new Map<string, number>();
      for (const pair of entry[1]) {
        if (Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "number" && Number.isFinite(pair[1])) mine.set(pair[0], pair[1]);
      }
      if (mine.size) out.set(entry[0], mine);
    }
  } catch {
    /* not what this wrote: nothing is known, so nothing is counted */
  }
  return out;
}

const load = (): Book => (book ??= parse(readStored(ANSWERS_KEY)));

function save(b: Book): void {
  const encode = () => JSON.stringify({ v: 1, w: [...b].map(([workspace, mine]) => [workspace, [...mine]]) });
  let text = encode();
  if (text.length > ANSWERS_MAX_STORED_CHARS) {
    // Long or escaped ids can fill the read budget before either count cap. Measure each removal in JSON units so we
    // only encode the whole book once more, even if many entries have to go.
    const oldest = [...b].flatMap(([workspace, mine]) => [...mine].map(([id, at]) => ({ workspace, mine, id, at })));
    let size = text.length;
    for (const { workspace, mine, id, at } of oldest.sort((a, b) => a.at - b.at)) {
      mine.delete(id);
      if (mine.size) size -= JSON.stringify([id, at]).length + 1;
      else {
        b.delete(workspace);
        size -= JSON.stringify([workspace, [[id, at]]]).length + (b.size ? 1 : 0);
      }
      if (size <= ANSWERS_MAX_STORED_CHARS) break;
    }
    text = encode();
  }
  writeStored(ANSWERS_KEY, text);
}

/** Drops what is too old, then what is over the limits, oldest first. */
function prune(b: Book, nowMs: number): void {
  for (const [workspace, mine] of b) {
    for (const [id, at] of mine) if (nowMs - at > ANSWERS_KEEP_MS) mine.delete(id);
    if (mine.size > ANSWERS_KEPT_PER_WORKSPACE) {
      const oldestFirst = [...mine].sort((x, y) => x[1] - y[1]);
      for (const [id] of oldestFirst.slice(0, mine.size - ANSWERS_KEPT_PER_WORKSPACE)) mine.delete(id);
    }
    if (!mine.size) b.delete(workspace);
  }
  if (b.size > ANSWERS_KEPT_WORKSPACES) {
    const newest = (mine: Map<string, number>) => Math.max(...mine.values());
    const quietestFirst = [...b].sort((x, y) => newest(x[1]) - newest(y[1]));
    for (const [workspace] of quietestFirst.slice(0, b.size - ANSWERS_KEPT_WORKSPACES)) b.delete(workspace);
  }
}

/** What to take before an answer is sent and give back when it was taken (`recordAnswer`'s `ticket`): which session of the app it began in. */
export const answerTicket = (): number => wipes;

/** The person's answer to ask `id` was taken, for `workspace` (a shop's id, or "" for a workspace with none), at `atMs`. Once for each ask:
 *  a second delivery of the same answer (a replay, a retry, a reload) changes nothing and tells no one. With the `ticket` taken before the
 *  answer was sent, an answer that was on its way when everything was forgotten is dropped, never written after the wipe. */
export function recordAnswer(workspace: string, id: string, atMs: number, ticket: number = wipes): void {
  if (ticket !== wipes || !Number.isFinite(atMs)) return;
  const b = load();
  const had = b.get(workspace)?.has(id) === true;
  if (had) return;
  const mine = b.get(workspace) ?? new Map<string, number>();
  mine.set(id, atMs);
  b.set(workspace, mine);
  prune(b, atMs);
  save(b);
  version += 1;
  listeners.emit();
}

/** The first moment of the calendar day that `nowMs` falls in, in `zone`. The first moment whose local date is that day, so a zone whose
 *  clock change skips local midnight (Santiago on 6 September 2026) still starts the day it names and never reaches into the one before.
 *  Found as the API finds the start of a summary's day (apps/api/src/schedule-object.ts, `summaryDay`): local midnight is within 15 hours
 *  of the date's own UTC midnight, and the local date never goes back as the instant goes forward, so halving finds it. A zone this
 *  platform does not know falls back to this computer's own midnight rather than throwing in a render. */
export function dayStartIn(zone: string, nowMs: number): number {
  try {
    const format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const dateOf = (ms: number): string => {
      const parts = format.formatToParts(new Date(ms));
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      return `${get("year")}-${get("month")}-${get("day")}`;
    };
    const today = dateOf(nowMs);
    let low = Date.parse(`${today}T00:00:00Z`) - 15 * HOUR;
    let high = low + 30 * HOUR;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (dateOf(middle) >= today) high = middle;
      else low = middle + 1;
    }
    return low;
  } catch {
    const d = new Date(nowMs);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }
}

/** The first moment of the day after the one `nowMs` is in, in `zone`. A day is 23 to 25 hours long, so 30 hours after its start is
 *  always inside the next day. */
export const nextDayStartIn = (zone: string, nowMs: number): number => dayStartIn(zone, dayStartIn(zone, nowMs) + 30 * HOUR);

/** How many answers the person gave for `workspace` since midnight in `zone`, at `nowMs`. */
export function answeredToday(workspace: string, nowMs: number, zone: string): number {
  const mine = load().get(workspace);
  if (!mine) return 0;
  const from = dayStartIn(zone, nowMs);
  let n = 0;
  for (const at of mine.values()) if (at >= from && at <= nowMs) n += 1;
  return n;
}

/** For a view: tells when an answer was recorded or everything was forgotten, and says how many times that happened. */
export const subscribeAnswers = listeners.subscribe;
export const answersVersion = (): number => version;

/** Forgets every answer, in memory and on disk. Signing out, and a sign-in over another session, call this through `onForgetShop`. */
export function clearAnswers(): void {
  wipes += 1;
  book = new Map();
  removeStored(ANSWERS_KEY);
  version += 1;
  listeners.emit();
}

/** Tests only: reads the stored text again as a new run would. */
export function reloadAnswers(): void {
  book = null;
  version += 1;
  listeners.emit();
}

onForgetShop(clearAnswers);
