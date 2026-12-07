// What fills History's message index (item 302): the threads of the team, newest first, each read into the index once and again
// only when its row's stamp changed. A chat already open in the store is indexed from the store with no request; the rest are read
// with `readThread`, which opens no chat and changes nothing in the store. At most READ_AT_ONCE reads run together, so a few
// thousand chats are read in a steady stream and never a burst; the page searches what is read so far as it grows.
import type { JobRow } from "../runtime/mission";
import type { PastChat } from "../sessions/host";
import type { MemberThread } from "../sidebar/menu";
import type { Chat } from "../state/types";
import { threadKey } from "../threads/types";
import { stampOf, type MessageIndex } from "./messageIndex";

/** How many threads are read at the same moment. */
export const READ_AT_ONCE = 4;

/** The key a thread has in the index: the same `bot:thread` History's rows are keyed by. */
export const indexKey = (bot: string, thread: string): string => `${bot}:${thread}`;

/** The key a past Claude Code or Codex conversation has in the index (item 302b): the same as its History row's. */
export const pastKey = (c: Pick<PastChat, "agent" | "id">): string => `past:${c.agent}:${c.id}`;

/** The key a job has in the index. A leading "~" cannot start a member's name, so it never meets a `bot:thread` key. */
export const jobKey = (id: string): string => `~job:${id}`;

/** How many jobs are read for the search, newest first; beyond them a job is found by title only, and only if the job list holds it. */
export const JOBS_READ_MAX = 500;

/** One more thing the index holds beside the threads: a past conversation or a job, read with its own reader. */
export interface IndexSource {
  key: string;
  /** what it looked like when listed: a change means it is read again */
  stamp: string;
  read: () => Promise<{ id?: string; text: string }[]>;
}

/** The past conversations as sources: read through `readPast` (the host's `pastMessages`), stamped by their last change. */
export function pastSources(past: readonly PastChat[], readPast: (c: PastChat) => Promise<{ text: string }[]>): IndexSource[] {
  return past.map((c) => ({ key: pastKey(c), stamp: String(c.at), read: () => readPast(c) }));
}

/** What a job looked like when listed: its last move, its stage and its document's revision, so an edit of its words that moved
 *  neither of the first two is still read again. Unchanged, it is read no more. */
export const jobStamp = (j: Pick<JobRow, "at" | "stage" | "rev">): string => `${j.at}:${j.stage}:${j.rev ?? ""}`;

/** The jobs as sources, newest first and at most JOBS_READ_MAX: what the owner asked for, what happened and any draft, each one
 *  message so a hit names the part. The stamp is the job's last move and stage, so a job that moved is read again. */
export function jobSources(jobs: readonly JobRow[], readJob: (id: string) => Promise<{ goal: string; summary: string; draft?: string }>): IndexSource[] {
  return [...jobs]
    .sort((a, b) => b.at - a.at)
    .slice(0, JOBS_READ_MAX)
    .map((j) => ({
      key: jobKey(j.id),
      stamp: jobStamp(j),
      read: async () => {
        const job = await readJob(j.id);
        return [
          { id: "goal", text: job.goal },
          { id: "summary", text: job.summary },
          { id: "draft", text: job.draft ?? "" },
        ];
      },
    }));
}

export type ReadThread = (bot: string, thread: string) => Promise<{ id?: string; text: string }[]>;

/** Brings `index` up to date with `entries` (newest first) and forgets every thread not among them. Resolves when every thread is
 *  held; `onRead` is told after each one so the page can search what is there. `stop()` true ends it early (the page left, or the
 *  words changed to nothing). A thread, past conversation or job that cannot be read is skipped and tried again the next time. */
export async function fillIndex(
  index: MessageIndex,
  entries: readonly MemberThread[],
  chats: Readonly<Record<string, Chat>>,
  read: ReadThread,
  onRead: () => void,
  stop: () => boolean = () => false,
  extra: readonly IndexSource[] = [],
): Promise<void> {
  index.retain(new Set([...entries.map((e) => indexKey(e.bot, e.row.thread)), ...extra.map((x) => x.key)]));
  // threads come first, then the past conversations and jobs, each in its own order; a read is a closure so one pool serves all
  const todo: { key: string; stamp: string; read: () => Promise<{ id?: string; text: string }[]> }[] = [];
  for (const e of entries) {
    const key = indexKey(e.bot, e.row.thread);
    const stamp = stampOf(e.row);
    if (index.fresh(key, stamp)) continue;
    const open = chats[threadKey(e.bot, e.row.thread)];
    // a chat that still has older pages holds only part of the thread: it is read whole instead
    // and one that holds fewer messages than its row counts is behind it (a reconnect re-reads the rows, not the thread chats, so another
    // client's messages sent meanwhile are missing): it is read again, or they would stay unsearchable under the new stamp
    if (open?.loaded && !open.older && open.messages.length >= e.row.message_count) {
      index.set(key, stamp, open.messages);
      continue;
    }
    todo.push({ key, stamp, read: () => read(e.bot, e.row.thread) });
  }
  for (const x of extra) if (!index.fresh(x.key, x.stamp)) todo.push(x);
  onRead();
  let next = 0;
  const worker = async () => {
    while (next < todo.length && !stop()) {
      const e = todo[next++];
      try {
        const messages = await e.read();
        // a fill that was replaced while this read ran must not overwrite what the newer fill stored for the thread
        if (stop()) break;
        index.set(e.key, e.stamp, messages);
        onRead();
      } catch {
        /* an offline bot or a thread removed meanwhile: left out of the search until the next time */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, todo.length) }, worker));
}
