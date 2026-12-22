// History's rules, kept apart from the page so they can be tested without one. The page lists every thread of the
// team, newest first, grouped by the day of its last activity: Today, Yesterday, then dates, as the design canvas's
// History board does. Its search box filters by title, the one thing every thread has that the store already holds.
import { threadsNewestFirst, type MemberThread } from "../sidebar/menu";
import { LANG_TAG, lang as currentLang, t, type Lang } from "../i18n";
import type { ThreadRow } from "../threads/types";
import type { JobRow } from "../runtime/mission";
import { resolveResultLink, resultLinkFromJob, type ResolvedResultLink, type ResultLinkRecord } from "../chat/resultLink";

export type HistoryEntry = MemberThread;

/** A day's entries, newest first. Any entry that carries its time as `ts` (seconds) can be grouped: History groups its
 *  threads and its jobs, and the activity log its events. */
export interface HistoryDay<T extends { ts: number } = HistoryEntry> {
  /** this computer's midnight that starts the day, in ms */
  day: number;
  /** how the day is named: the word for today or yesterday, else its date */
  when: "today" | "yesterday" | "earlier";
  entries: T[];
}

/** Every thread of the listed members, newest activity first. */
export function historyEntries(threads: Readonly<Record<string, readonly ThreadRow[]>>, members: readonly string[]): HistoryEntry[] {
  return threadsNewestFirst(threads, members);
}

/** The entries whose title holds `query`, in any case and with the spaces around it ignored. A thread with no title
 *  yet is matched by the name the page shows for it (`untitled`), so what the person reads is what they can find. */
export function matchTitle(entries: readonly HistoryEntry[], query: string, untitled: string): HistoryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter((e) => (e.row.title || untitled).toLowerCase().includes(q));
}

/** The words an entry is found by: its title (or the name the page shows for a thread with none yet), the last thing said in
 *  it when the runtime lists that (`preview`) and who it is with, in any case, with the spaces around the search ignored.
 *  No search finds everything. */
export function matchWords(e: { title: string; preview?: string; who: string }, query: string, untitled: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [e.title || untitled, e.preview ?? "", e.who].some((v) => v.toLowerCase().includes(q));
}

/** History's three kinds, as the design canvas's filter chips name them: a conversation (Chat), work the team did (Team) and
 *  code (Code). */
export type HistoryLane = "chat" | "team" | "code";

/** The kinds in the order the chips show them. */
const LANES: readonly HistoryLane[] = ["chat", "team", "code"];

/** The two members the kinds are told apart by: the lead that conversations go through (the runtime's default, Buddy) and the
 *  engineer (Kit), each null while the team has none. */
export interface LaneWho {
  home: string | null;
  kit: string | null;
}

/** The kind of a thread: one with the engineer is Code, one with the lead is Chat, and every other member's is Team. */
export function threadLane(bot: string, who: LaneWho): HistoryLane {
  if (bot === who.kit) return "code";
  return bot === who.home ? "chat" : "team";
}

/** The kind of a job: the engineer's are Code and everyone else's are Team, the lead's too (the canvas lists Buddy's morning
 *  brief under Team): a job is work the team did, not a conversation. */
export function jobLane(bot: string, who: LaneWho): HistoryLane {
  return bot === who.kit ? "code" : "team";
}

/** The kinds that have an entry among `lanes`, in the chips' order, each once. */
export function lanesPresent(lanes: readonly HistoryLane[]): HistoryLane[] {
  return LANES.filter((l) => lanes.includes(l));
}

const midnight = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** Newest-first entries grouped by the day of their last activity, on this computer's clock, newest day first. */
export function byDay<T extends { ts: number }>(entries: readonly T[], nowMs: number): HistoryDay<T>[] {
  const today = midnight(nowMs);
  const n = new Date(today);
  // Yesterday's midnight comes from the calendar, not 24 hours back, so a change of clocks cannot move it.
  const yesterday = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).getTime();
  const days: HistoryDay<T>[] = [];
  for (const e of entries) {
    const day = midnight(e.ts * 1000);
    let group = days[days.length - 1];
    if (!group || group.day !== day) {
      group = { day, when: day === today ? "today" : day === yesterday ? "yesterday" : "earlier", entries: [] };
      days.push(group);
    }
    group.entries.push(e);
  }
  return days;
}

/** A day written out ("Sunday 22 November"), with the year only when it is not this year. English follows the British
 *  order the canvas writes and listText uses; the other languages follow their own. */
export function fullDate(dayMs: number, nowMs: number, l: Lang = currentLang()): string {
  const d = new Date(dayMs);
  const otherYear = d.getFullYear() !== new Date(nowMs).getFullYear();
  return d.toLocaleDateString(l === "en" ? "en-GB" : LANG_TAG[l], { weekday: "long", day: "numeric", month: "long", ...(otherYear ? { year: "numeric" } : {}) });
}

/** How a day's band names it: Today or Yesterday with its date beside, or the date alone. */
export function dayBand(d: Pick<HistoryDay<never>, "day" | "when">, nowMs: number): { label: string; date: string | null } {
  return {
    label: d.when === "today" ? t("time.todayDay") : d.when === "yesterday" ? t("time.yesterday") : fullDate(d.day, nowMs),
    date: d.when === "earlier" ? null : fullDate(d.day, nowMs),
  };
}

/** Derive read-only inline result links from existing runtime jobs + remembered reload metadata (UX X01, #1125). */
export function historyResultLinks(opts: {
  shopId: string;
  authorized: boolean;
  jobs: readonly JobRow[];
  remembered?: readonly ResultLinkRecord[];
  existingChatKeys?: ReadonlySet<string>;
  nameOf: (bot: string) => string;
}): ResolvedResultLink[] {
  const { shopId, authorized, jobs, remembered = [], existingChatKeys, nameOf } = opts;
  const liveById = new Map<string, JobRow>();
  for (const job of jobs) {
    if (job.stage === "drafted" || job.stage === "sent" || job.stage === "checked" || job.stage === "partly" || job.bot === "kit") {
      liveById.set(job.id, job);
    }
  }
  const rememberedById = new Map<string, ResultLinkRecord>();
  for (const r of remembered) {
    if (r.shopId === shopId) rememberedById.set(r.id, r);
  }
  const allIds = new Set<string>([...liveById.keys(), ...rememberedById.keys()]);
  const out: ResolvedResultLink[] = [];
  for (const id of allIds) {
    const live = liveById.get(id);
    const saved = rememberedById.get(id);
    if (live) {
      const liveRev = `rev-${live.rev ?? 1}`;
      const savedVer = saved?.savedVersionId ?? liveRev;
      const versions =
        saved && savedVer !== liveRev
          ? [
              { versionId: savedVer, label: savedVer, at: saved.at, summary: saved.title, saved: true, current: false },
              { versionId: liveRev, label: liveRev, at: live.at, summary: live.title, saved: false, current: true },
            ]
          : [{ versionId: liveRev, label: liveRev, at: live.at, summary: live.title, saved: true, current: true }];
      const record = resultLinkFromJob(live, shopId, nameOf(live.bot), {
        savedVersionId: savedVer,
        latestVersionId: liveRev,
        versions,
      });
      const historyPresent = !existingChatKeys || existingChatKeys.has(record.source.chatKey);
      out.push(
        resolveResultLink(record, {
          shopId,
          authorized,
          resultExists: true,
          historyPresent,
          latestVersionId: liveRev,
          versions,
        }),
      );
    } else if (saved) {
      const historyPresent = !existingChatKeys || existingChatKeys.has(saved.source.chatKey);
      out.push(
        resolveResultLink(saved, {
          shopId,
          authorized,
          resultExists: false,
          historyPresent,
        }),
      );
    }
  }
  return out.sort((a, b) => b.record.at - a.record.at || a.record.id.localeCompare(b.record.id));
}
