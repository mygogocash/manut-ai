// History day and lane projection helpers. Split out of HistoryPage.tsx so startup callers (the command palette's chat
// switcher and the composer's Bring context picker) do not pull the HistoryPage UI into the initial bundle (Perf Plan #9).
import { hhmm } from "../app/time";
import { t, type Key } from "../i18n";
import type { JobRow } from "../runtime/mission";
import { selectSidebarBots, type Actions, type AppState } from "../state/store";
import { homeBot } from "../sidebar/menu";
import { rowStatus } from "../threads/ThreadTree";
import type { ThreadStatus } from "../threads/status";
import { chatgptRows } from "../chatgpt/history";
import { openChatgpt } from "../chatgpt/open";
import { chatgptHeadsNow } from "../chatgpt/store";
import { byDay, dayBand, historyEntries, jobLane, lanesPresent, matchWords, threadLane, type HistoryLane, type LaneWho } from "./history";
import { kitOf } from "./home";
import { stageTag } from "./job";
import { placeOf, threadRowKey, type RowMark, type RowMarks, type RowPlace } from "../sidebar/rows";
import type { ConversationRef } from "../threads/removeAsk";
import { canRemove, canRename, isTeamWork, threadKey } from "../threads/types";
import type { PastChat } from "../sessions/host";
import { folderName } from "../sessions/agents";
import { getSessions } from "../sessions/sessions";
import { PROVIDER_NAME } from "../sidebar/usageFormat";
import { jumpTo } from "../chat/parts/jump";
import type { MessageHit } from "./messageIndex";
import { indexKey, jobKey, pastKey } from "./historySearch";

/** One thread as its row shows it. */
export interface HistoryRowView {
  key: string;
  bot: string;
  /** its title, or the untitled name a new thread shows */
  title: string;
  /** Search input for the palette's shared ranker, kept even when History's own filter is empty. */
  preview?: string;
  /** the member it belongs to */
  who: string;
  status: ThreadStatus;
  /** when it last did something ("09:20"); the day is in the band above it */
  time: string;
  open: () => void;
  /** The line of a message that holds the searched words, when it is the words in a message that found this chat (item 302). */
  line?: string;
  /** which of History's kinds it is; a row with none draws no kind tag */
  lane?: HistoryLane;
  /** A chat's key for its menu and its marks (sidebar/rows.ts); a job has none. */
  rowKey?: string;
  /** What the person did to the chat (pinned, snoozed, done for now) and where it stands now: shown as a quiet tag. */
  mark?: RowMark;
  place?: RowPlace;
  /** A conversation with Buddy (item 102l-6): its menu ends with Remove, which asks first. None for any other row. */
  remove?: ConversationRef;
  /** Renames this chat in place (item 366); absent for jobs, past imports, ChatGPT exports or task rows. */
  rename?: (title: string) => Promise<string | void>;
  /** Why Rename is unavailable when `rename` is absent on a thread row. */
  renameWhy?: string;
  /** "job": a job of the team (its page opens), not a thread. Its tag is its stage's, not a thread's status. "past": a Claude
   *  Code or Codex conversation of a folder brought over (item 101e), which continues as a session when opened. "chatgpt": a chat
   *  brought over from a ChatGPT export (item 311), which opens read-only (src/chatgpt). */
  kind?: "job" | "past" | "chatgpt";
  /** The team's work and no chat: a job, or the thread the connected runtime gives of one while the jobs are not read yet. History lists
   *  it with the chats, and Search leaves it out of Recent (item 383c4c). */
  work?: true;
  /** An imported chat's Remove (item 311b): the chat it removes, after a question. None for any other row. */
  gptRemove?: { id: string; title: string };
  /** A past conversation's agent, drawn by its mark in place of a member's face. */
  agent?: PastChat["agent"];
  /** A past conversation's folder, by its name. */
  folder?: string;
  tag?: { word: Key; cls: string };
}

/** One day's band and its threads. */
export interface HistoryDayView {
  key: string;
  /** "Today", "Yesterday", or the date */
  label: string;
  /** the date written out beside Today and Yesterday; null when the label is the date */
  date: string | null;
  rows: HistoryRowView[];
}

/** The lead and the engineer the kinds are told apart by, as the store's team has them (Home's own rules). */
export function laneWho(s: AppState): LaneWho {
  const members = selectSidebarBots(s).map((b) => b.name);
  return { home: homeBot(s.bots, members), kit: kitOf(members) };
}

/** The threads that are not also one of the runtime's jobs. The connected runtime lists each of a shop's tasks both as
 *  Buddy's thread and as a job, by the same id; it is one piece of work, so History lists it once, as the job, which says
 *  whose work it is and where it stands. Practice's threads and jobs never share an id. */
export const threadsNotJobs = (s: AppState, members: string[], jobs: readonly JobRow[]) => {
  const ids = new Set(jobs.map((j) => j.id));
  return historyEntries(s.threads, members).filter((e) => !ids.has(e.row.thread));
};

/** The kinds that have an entry, threads and jobs together: what the chips offer, however the list is filtered or searched. */
export function historyLanes(s: AppState & Actions, jobs: readonly JobRow[] = [], past: readonly PastChat[] = []): HistoryLane[] {
  const who = laneWho(s);
  const members = selectSidebarBots(s).map((b) => b.name);
  return lanesPresent([
    ...threadsNotJobs(s, members, jobs).map((e) => threadLane(e.bot, who)),
    ...jobs.map((j) => jobLane(j.bot, who)),
    ...past.map(() => "code" as const),
    // the chats brought over from ChatGPT are conversations (item 311)
    ...(chatgptHeadsNow().length ? (["chat"] as const) : []),
  ]);
}

export const NO_HITS: ReadonlyMap<string, MessageHit> = new Map();

/** A past conversation's agent by its product name (kept in English, as everywhere). */
const agentName = (a: PastChat["agent"]) => PROVIDER_NAME[a] ?? a;

/** The days and rows for the threads in the store and the runtime's jobs that `query` finds (history.ts `matchWords`) and
 *  that are of the kind pressed (`lane`; all of them for "all"), each opening its thread or its page; threads and jobs are
 *  one list, newest first, as the canvas's History lists them. */
export function historyDays(
  s: AppState & Actions,
  query: string,
  nowMs: number,
  jobs: readonly JobRow[] = [],
  lane: HistoryLane | "all" = "all",
  marks: RowMarks = {},
  past: readonly PastChat[] = [],
  openPast: (c: PastChat) => void = (c) => void getSessions().continuePast(c),
  hits: ReadonlyMap<string, MessageHit> = NO_HITS,
  /** where a search found an imported chat in one of its messages (item 311b), by `gptKey` */
  gptHits: ReadonlyMap<string, MessageHit> = NO_HITS,
): HistoryDayView[] {
  const members = selectSidebarBots(s).map((b) => b.name);
  const names = new Map(s.bots.map((b) => [b.name, b.display_name]));
  const untitled = t("thread.untitled");
  const who = laneWho(s);
  const nameOf = (bot: string) => names.get(bot) ?? bot;
  const threads = threadsNotJobs(s, members, jobs)
    // a chat is found by its title, its latest message and who it is with, or by any message kept in it (the index, item 302)
    .filter((e) => hits.has(indexKey(e.bot, e.row.thread)) || matchWords({ title: e.row.title, preview: e.row.preview, who: nameOf(e.bot) }, query, untitled))
    .map((e) => ({ e, status: rowStatus(s, e.bot, e.row) }))
    // an archived chat leaves the list and is found in the Archive under it (historyArchive)
    .filter((x) => placeOf(marks[threadRowKey(x.e.bot, x.e.row.thread)], x.status === "needs_you", nowMs, x.status === "running") !== "archived")
    .map(({ e, status }) => ({
      ts: e.ts,
      row: {
        key: `${e.bot}:${e.row.thread}`,
        rowKey: threadRowKey(e.bot, e.row.thread),
        mark: marks[threadRowKey(e.bot, e.row.thread)],
        place: placeOf(marks[threadRowKey(e.bot, e.row.thread)], status === "needs_you", nowMs, status === "running"),
        bot: e.bot,
        title: e.row.title || untitled,
        preview: e.row.preview,
        who: nameOf(e.bot),
        status,
        time: hhmm(new Date(e.ts * 1000)),
        // found by a message: the chat opens at that message (chat/parts/jump.ts)
        open: () => {
          const hit = hits.get(indexKey(e.bot, e.row.thread));
          if (hit) jumpTo(threadKey(e.bot, e.row.thread), hit.id);
          void s.openThread(e.bot, e.row.thread);
        },
        ...(hits.has(indexKey(e.bot, e.row.thread)) ? { line: hits.get(indexKey(e.bot, e.row.thread))?.line } : {}),
        lane: threadLane(e.bot, who),
        ...(isTeamWork(e.row) ? { work: true as const } : {}),
        ...(canRemove(e.row) ? { remove: { bot: e.bot, thread: e.row.thread, title: e.row.title || untitled } } : {}),
        ...(canRename(e.row) ? { rename: (title: string) => s.renameThread(e.bot, e.row.thread, title) } : { renameWhy: t("row.renameTask") }),
      } satisfies HistoryRowView,
    }))
    .filter((x) => lane === "all" || x.row.lane === lane);
  // A job's thread has the job's id (`threadsNotJobs` keeps the one row), so a message found in that thread finds the job. The thread
  // is listed under Buddy while the job's own bot is the member that ran it, so the hit is looked up by the bot that lists the thread.
  const jobHits = new Map<string, MessageHit>();
  for (const e of historyEntries(s.threads, members)) {
    const hit = hits.get(indexKey(e.bot, e.row.thread));
    if (hit && !jobHits.has(e.row.thread)) jobHits.set(e.row.thread, hit);
  }
  const work = jobs
    .filter((j) => jobHits.has(j.id) || hits.has(jobKey(j.id)) || matchWords({ title: j.title, who: nameOf(j.bot) }, query, untitled))
    .map((j) => ({
      ts: j.at,
      row: {
        key: `job:${j.id}`,
        bot: j.bot,
        title: j.title,
        who: nameOf(j.bot),
        status: "idle" as const,
        time: hhmm(new Date(j.at * 1000)),
        open: () => s.openJob(j.id),
        lane: jobLane(j.bot, who),
        kind: "job" as const,
        work: true as const,
        tag: stageTag(j.stage),
        ...(jobHits.has(j.id) || hits.has(jobKey(j.id)) ? { line: (jobHits.get(j.id) ?? hits.get(jobKey(j.id)))?.line } : {}),
      } satisfies HistoryRowView,
    }))
    .filter((x) => lane === "all" || x.row.lane === lane);
  // a past conversation is code work; it is found by its title, its agent and its folder's name
  const brought = past
    .filter((c) => hits.has(pastKey(c)) || matchWords({ title: c.title, who: `${agentName(c.agent)} ${folderName(c.cwd)}` }, query, untitled))
    .map((c) => ({
      ts: c.at,
      row: {
        key: `past:${c.agent}:${c.id}`,
        bot: "",
        title: c.title || untitled,
        who: agentName(c.agent),
        status: "idle" as const,
        time: hhmm(new Date(c.at * 1000)),
        open: () => openPast(c),
        lane: "code" as const,
        kind: "past" as const,
        agent: c.agent,
        folder: folderName(c.cwd),
        ...(hits.has(pastKey(c)) ? { line: hits.get(pastKey(c))?.line } : {}),
      } satisfies HistoryRowView,
    }))
    .filter((x) => lane === "all" || x.row.lane === lane);
  // the chats brought over from ChatGPT (item 311), kept on this Mac and read from there (chatgpt/store.ts)
  const gpt = chatgptRows(chatgptHeadsNow(), query, lane, untitled, (id, found) => openChatgpt({ kind: "chat", id, ...(found ? { found } : {}) }), gptHits).rows;
  // The sort is stable, so a thread and a job of the same moment keep the threads first.
  return byDay([...threads, ...work, ...brought, ...gpt].sort((a, b) => b.ts - a.ts), nowMs).map((d) => {
    const band = dayBand(d, nowMs);
    return { key: String(d.day), label: band.label, date: band.date, rows: d.entries.map((x) => x.row) };
  });
}
