// The runtime's jobs as the pages and the side menu read them (items 325 and 381a): the newest list of the workspace shown, and how
// the read of it stands. The two are kept apart because they are different things to say: a member whose jobs were read and are done is
// Free, and one whose jobs could not be read is not. A read that fails leaves the list it had, for the pages that list jobs, and says
// that it failed, for the places that would otherwise call a member free.
//
// The list is read when the connection opens, when the workspace changes, and whenever the runtime says a member changed (`s.bots`): a
// job that starts, ends or fails is such a change on both runtimes. Nothing is asked while the connection is down, nor while a switch of
// workspaces is on its way, when the runtime may already show the other one.
import { useCallback, useEffect, useState } from "react";
import type { JobRow, OlderState } from "../runtime/mission";
import { getStore, useStore } from "../state/store";
import { load, type Load } from "./load";
import { mendsByRetry } from "./teamTiles";

/** How the read of the jobs stands: the workspace's first is still on its way; they were read, or the runtime has none to give and would
 *  say so again; or the newest read failed in a way that asking again may mend. */
export type JobsRead = "loading" | "ready" | "failed";

export interface JobList {
  /** newest first; the last good list while a read is on its way, and after one failed */
  jobs: JobRow[];
  /** what the runtime says of older work than `jobs` holds: `more`, or `end` once Show older read the last page */
  older: OlderState | undefined;
  read: JobsRead;
}

/** Nothing read yet. One object, so a page that watches the list is not told of a change when there is none. */
export const UNREAD: JobList = { jobs: [], older: undefined, read: "loading" };
/** A runtime with no jobs to tell of: it has no such list (the bridge), or will not show this person its owner's. */
const NONE: JobList = { jobs: [], older: undefined, read: "ready" };

/** The list once a read of it has answered. A failure that may mend keeps what was read before it. */
export function jobsAfter(was: JobList, r: Load<{ jobs: JobRow[]; older?: OlderState }>): JobList {
  if (r.kind === "ready") return { jobs: r.value.jobs, older: r.value.older, read: "ready" };
  return r.kind === "unavailable" && !mendsByRetry(r.code) ? NONE : { ...was, read: "failed" };
}

/** The runtime's jobs for the workspace shown, how the read of them stands, and a way to read them again (after Show older read a
 *  page, or for Try again: the jobs on show stay meanwhile). `trying` is true from a press of that to the answer. With `on` false nothing
 *  is asked: a chat has no use for the list until one of its rows speaks of a job (chat/given/). */
export function useJobList(on = true): JobList & { trying: boolean; reload: () => void } {
  const s = useStore();
  const shop = s.shops.current;
  const [kept, setKept] = useState<{ shop: string | null; list: JobList }>({ shop, list: UNREAD });
  const [reads, setReads] = useState(0);
  // how many of those presses have had an answer
  const [answered, setAnswered] = useState(0);
  const reachable = on && s.conn === "open" && s.shops.switching === null;
  useEffect(() => {
    if (!reachable) return;
    let live = true;
    void load(() => getStore().actions.missionJobs()).then((r) => {
      // a later read, another workspace or an unmount has let this one go
      if (!live) return;
      setKept((was) => ({ shop, list: jobsAfter(was.shop === shop ? was.list : UNREAD, r) }));
      setAnswered(reads);
    });
    return () => {
      live = false;
    };
  }, [shop, reachable, s.bots, reads]);
  const list = kept.shop === shop ? kept.list : UNREAD;
  const reload = useCallback(() => setReads((n) => n + 1), []);
  // With the connection gone nothing is on its way, so a first read that never landed is one that could not be made.
  return { ...list, read: list.read === "loading" && s.conn === "closed" ? "failed" : list.read, trying: answered !== reads, reload };
}

/** The runtime's jobs, newest first, for a page that only lists them. */
export function useJobs(): JobRow[] {
  return useJobList().jobs;
}
