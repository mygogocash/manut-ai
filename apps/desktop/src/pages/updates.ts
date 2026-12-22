// The Manut page's Updates (item 333a; docs/design/redesign/flows/chat.md, "The Manut page", step 4 and its states): what the page
// reads, the one sentence each post says, Kit's coding jobs from this Mac's own lanes, the newest twenty and then days with Show older,
// and where a click goes. The page (UpdatesPage.tsx) only draws this.
//
// Every sentence is the dictionaries' (`mfeed.kind.<kind>`), filled with a member's name and counts: a post holds nothing anyone typed,
// so no customer's words, no routine's name and no lane's title is ever said here. Kit's posts are made on this Mac from the lanes it
// already shows (code/Lanes.tsx) and go nowhere: a coding job is the desktop's own, never the cloud's.
import { dayText, hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import { BUDDY, memberName } from "../lib/lead";
import type { Bot } from "../lib/protocol";
import type { LaneRow } from "../code/Lanes";
import type { SummarySwitch, UpdatePost } from "../runtime/updates";
import { satangText } from "./job";

/** The newest this many are shown as one list; past it the list is told by day and the rest waits behind Show older. */
export const UPDATES_SHOWN = 20;

/** The member a post is from, as the team list names it: the cloud's `manut` is the lead, whose id is `buddy`. */
export const memberOf = (post: Pick<UpdatePost, "member">): string => (post.member === "manut" ? BUDDY : post.member);

/** A person's name for the member a post is from. */
export function whoOf(bots: readonly Pick<Bot, "name" | "display_name">[], post: Pick<UpdatePost, "member">): string {
  return memberName(bots, memberOf(post));
}

const num = (v: string | number | undefined): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** Main sentence and optional red-word error tail for a post (item 374: a failed night reply is shown in red words inside the
 *  same morning note button, so keyboard and screen-reader users still read one sentence per post). */
export function sentenceParts(post: UpdatePost, who: string): { main: string; error: string | null } {
  // A daily summary says Manut's own words (item 333b), which the API masked and capped; every other kind its fixed sentence.
  if (post.kind === "summary") return { main: post.text ?? "", error: null };
  const count = num(post.params.count);
  if (post.kind === "night.replied") {
    const waiting = num(post.params.waiting);
    const failed = num(post.params.failed);
    if (count === 0 && waiting === 0 && failed === 0) return { main: t("mfeed.night.quiet"), error: null };
    let main = "";
    if (count > 0 && waiting > 0) {
      main = waiting === 1 ? t("mfeed.night.answeredWaitingOne", { count }) : t("mfeed.night.answeredWaitingMany", { count, waiting });
    } else if (count > 0) {
      main = t("mfeed.kind.night.replied", { who, count });
    } else if (waiting > 0) {
      main = waiting === 1 ? t("mfeed.night.waitingOne") : t("mfeed.night.waitingMany", { waiting });
    }
    const error = failed > 0 ? (failed === 1 ? t("mfeed.night.failedOne") : t("mfeed.night.failedMany", { failed })) : null;
    return { main, error };
  }
  const key = `mfeed.kind.${post.kind}` as Key;
  return { main: t(key, { who, count, hours: num(post.params.hours), percent: num(post.params.percent) }), error: null };
}

/** The one sentence a post says, from the dictionaries, with the member's name and its counts. */
export function sentence(post: UpdatePost, who: string): string {
  const { main, error } = sentenceParts(post, who);
  return main && error ? `${main} ${error}` : main || error || "";
}

/** The daily summary's line on what it spends (item 333b): the most one day can cost, in baht to the satang, from the call's token
 *  caps as the API works it out. Without a figure it says only where the money comes from. */
export function costLine(maxDailySatang: number | null): string {
  if (maxDailySatang === null) return t("mfeed.summary.costUnknown");
  return t("mfeed.summary.cost", { cost: satangText(maxDailySatang) });
}

/** The hours a summary can post at, as the select offers them ("08:00"), with the switch's own time first kept when it is not on the
 *  hour (a time set elsewhere), so the select always shows what is set. */
export function hourOptions(sw: Pick<SummarySwitch, "hour" | "minute">): { hour: number; label: string }[] {
  const two = (n: number) => String(n).padStart(2, "0");
  return Array.from({ length: 24 }, (_, hour) => ({ hour, label: `${two(hour)}:${hour === sw.hour ? two(sw.minute) : "00"}` }));
}

/** What an article is named for a screen reader: who it is from, and when. */
export function articleName(who: string, at: number, now: number): string {
  return t("mfeed.article", { who, when: whenOf(at, now) });
}

/** When, as a person reads it: the time today, else the day and the time. */
export function whenOf(at: number, now: number): string {
  const d = new Date(at);
  return sameDay(at, now) ? hhmm(d) : `${dayLabel(at, now)} ${hhmm(d)}`;
}

/** A day's heading: Today, Yesterday, else its date ("3 December"). */
export function dayLabel(at: number, now: number): string {
  if (sameDay(at, now)) return t("time.todayDay");
  // The preceding calendar date, not 24 hours back: on a daylight-saving day a day is 23 or 25 hours long.
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  if (sameDay(at, before.getTime())) return t("time.yesterday");
  return dayText(at / 1000, now);
}

function sameDay(a: number, b: number): boolean {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

function latest(a: number | undefined, b: number | undefined): number | undefined {
  return a === undefined ? b : b === undefined ? a : Math.max(a, b);
}

/** Kit's coding jobs on this Mac, one post for each lane whose last turn ended: done, or stopped on an error. A lane at work, one
 *  that asks, and one taken back say nothing. A job is done only when the lane saw its turn end (`endedAt`): a session's start or
 *  a message's time is no proof that anything finished. A session that ended in an error is itself the proof it stopped, dated by
 *  the end the lane saw, else its last message. Its title is never said: it can hold what the person typed. */
export function kitPosts(rows: readonly (Pick<LaneRow, "id" | "status" | "endedAt" | "lastAt"> & Partial<Pick<LaneRow, "endedInError" | "endedInterrupted">>)[]):
  UpdatePost[] {
  return rows.flatMap((row) => {
    if (row.status === "working" || row.status === "needs_you" || row.status === "reverted") return [];
    // A turn the person stopped is not a finished job, and no error stopped it: nothing is said (a later turn says its own).
    if (row.endedInterrupted === true && row.status !== "failed" && row.endedInError !== true) return [];
    // A turn that ended in an error is a stop even when the session lives on, and so is a session that failed.
    const stopped = row.status === "failed" || row.endedInError === true;
    // A failed session keeps the end of an earlier turn, which the failure did not write over, so its stop is no earlier than its
    // last message; a turn that ended in an error wrote its own end.
    const at = row.endedInError === true ? row.endedAt : stopped ? latest(row.endedAt, row.lastAt) : row.endedAt;
    if (at === undefined) return [];
    return [{ id: `kit:${row.id}`, kind: stopped ? "kit.stopped" : "kit.done", member: "kit", at, opens: { lane: row.id },
      params: {} } satisfies UpdatePost];
  });
}

/** The cloud's posts and Kit's together, newest first, each once. */
export function merged(cloud: readonly UpdatePost[], kit: readonly UpdatePost[]): UpdatePost[] {
  const seen = new Set<string>();
  return [...cloud, ...kit]
    .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
    .sort((a, b) => b.at - a.at);
}

/** The posts the page may show now: the cloud's read so far, and Kit's only as far back as the oldest cloud post read while the
 *  API still has older ones. A Kit post older than that edge would otherwise be shown above cloud posts not read yet, which a
 *  later Show older would then put above it. */
export function readable(cloud: readonly UpdatePost[], olderInCloud: boolean, kit: readonly UpdatePost[]): UpdatePost[] {
  const edge = olderInCloud && cloud.length > 0 ? Math.min(...cloud.map((p) => p.at)) : Number.NEGATIVE_INFINITY;
  return merged(cloud, kit.filter((p) => p.at >= edge));
}

/** One day's posts, under its heading. */
export interface UpdateDay {
  key: string;
  label: string;
  posts: UpdatePost[];
}

/** The posts as the page shows them: the newest `shown`, as one list while the feed holds at most UPDATES_SHOWN, else by day, with
 *  whether there is more to show (`more`: posts already read and not shown, or an older page the API has). */
export function layout(posts: readonly UpdatePost[], shown: number, olderInCloud: boolean, now: number):
  { days: UpdateDay[] | null; flat: UpdatePost[]; more: boolean } {
  const visible = posts.slice(0, shown);
  const more = posts.length > shown || olderInCloud;
  if (posts.length <= UPDATES_SHOWN && !olderInCloud) return { days: null, flat: visible, more: false };
  const days: UpdateDay[] = [];
  for (const post of visible) {
    const d = new Date(post.at);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const last = days.at(-1);
    if (last?.key === key) last.posts.push(post);
    else days.push({ key, label: dayLabel(post.at, now), posts: [post] });
  }
  return { days, flat: visible, more };
}

/** Where a click on a post goes, as the store's actions open it. A budget's crossing is in the activity log, where the month's
 *  crossing is written down; a long pause is the team's; a helper's new device is Settings › People, where access is removed. */
export type Destination =
  | { kind: "job"; id: string }
  | { kind: "routine"; key: string }
  | { kind: "lane"; id: string }
  | { kind: "team" }
  | { kind: "people" }
  | { kind: "activity" };

export function destinationOf(post: UpdatePost): Destination {
  const o = post.opens;
  if ("task" in o) return { kind: "job", id: o.task };
  if ("routine" in o) return { kind: "routine", key: `${memberOf(post)}:${o.routine}` };
  if ("lane" in o) return { kind: "lane", id: o.lane };
  return o.page === "people" ? { kind: "people" } : o.page === "team" ? { kind: "team" } : { kind: "activity" };
}

/** What the page's states say, from the dictionaries. */
export const words = {
  title: () => t("mfeed.title"),
  empty: () => t("mfeed.empty"),
  failed: () => t("mfeed.failed"),
  retry: () => t("mfeed.retry"),
  older: () => t("mfeed.older"),
  loading: () => t("mfeed.loading"),
  itWasMe: () => t("mfeed.device.me"),
  signOut: () => t("mfeed.device.out"),
};

/** The sign-ins the person said were them, kept per shop on this Mac, so a quiet card says so once and then rests. */
const SEEN_KEY = "manut.updates.itWasMe";

export function itWasMe(shop: string): ReadonlySet<string> {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") as Record<string, unknown>;
    const ids = all[shop];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Keeps that the person said the sign-in `post` names was them. The newest 100 of a shop are kept. A storage that refuses is a
 *  card that asks again next time, never one that signs anything out. */
export function rememberItWasMe(shop: string, post: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") as Record<string, unknown>;
    const ids = Array.isArray(all[shop]) ? (all[shop] as unknown[]).filter((x): x is string => typeof x === "string") : [];
    all[shop] = [...ids.filter((x) => x !== post), post].slice(-100);
    localStorage.setItem(SEEN_KEY, JSON.stringify(all));
  } catch {
    // Not kept: the card asks again the next time the page is read.
  }
}
