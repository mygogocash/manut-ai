// The lane's folder as the Diff beside the lane reads it (laneFolder.ts): read when the lane opens, so the pane is not empty after a
// restart, when the chat's events say something may have changed (a change, a subagent's step, the turn's end), at most once a
// second, and never on a timer. null while nothing was read, and always for a host that cannot read one, or a folder with nothing to
// read (no repository): the pane then shows what the chat's events say.
//
// A session in the developer's own folder (item 249) has no lane, so it is read the same way by `since`, when the session began
// (seconds), through the shell's own-folder commands: what changed there since, as a lane's folder says what changed since it started.
// Nothing to read there, even after a list was read, takes the pane back to the chat's events; a read that fails keeps what was shown.
//
// The review (item 146) is the same folder read as sections, by the same rule, and only while `on` says the pane shows one: a
// read that goes through every commit of a lane costs more than the one list, so it is not made for a person who looks at the list.
import { useEffect, useRef, useState } from "react";
import { getHost } from "../sessions/host";
import { folderReader, type LaneFolder, type LaneReview, type ReadsLaneFolder, type ReadsLaneReview } from "./laneFolder";

/** What a read of the folder gave: the newest answer, and whether the newest try failed (so a person is told it could not be read
 *  rather than left waiting). A failed try keeps the answer before it. */
export interface FolderRead<T> {
  got: T | null;
  failed: boolean;
  busy: boolean;
  retry: () => void;
}

function useFolderRead<T>(dir: string | null, mark: string, read: (dir: string) => Promise<T | null>, on: boolean, dependsOn: unknown, since?: number): FolderRead<T> {
  const [state, setState] = useState<{ dir: string; got: T | null; failed: boolean; busy: boolean } | null>(null);
  const reader = useRef<ReturnType<typeof folderReader> | null>(null);
  const busy = useRef(false);
  const lastMark = useRef(mark);
  useEffect(() => {
    setState(null);
    reader.current = null;
    busy.current = false;
    lastMark.current = mark;
    if (!dir || !on) return;
    const r = folderReader(
      () => read(dir),
      (got) => setState({ dir, got, failed: false, busy: true }),
      {
        // The developer's own folder that has nothing to read now (it is no repository any more, or git cannot be found) is no longer the
        // list that was read, so the pane goes back to the chat's events. A lane's folder is always there: a read that says nothing, or
        // fails, keeps what was shown.
        nothing: since === undefined ? undefined : () => setState({ dir, got: null, failed: false, busy: true }),
        fail: () => setState((was) => ({ dir, got: was && was.dir === dir ? was.got : null, failed: true, busy: true })),
        busy: (reading) => {
          busy.current = reading;
          setState((was) => ({ dir, got: was && was.dir === dir ? was.got : null, failed: was?.dir === dir && was.failed, busy: reading }));
        },
      },
    );
    reader.current = r;
    r.poke();
    return () => {
      r.stop();
      reader.current = null;
    };
    // `read` is made from `dependsOn` (the host) on each render; it is the host's change that reads again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir, on, dependsOn, since]);
  // the events moved: read again (the first run of this effect is the open, which the one above already poked)
  useEffect(() => {
    if (lastMark.current === mark) return;
    lastMark.current = mark;
    reader.current?.poke();
  }, [mark]);
  const here = state && state.dir === dir;
  return {
    got: here ? state.got : null,
    failed: here ? state.failed : false,
    busy: here ? state.busy : false,
    retry: () => {
      if (busy.current || !reader.current) return;
      busy.current = true;
      setState((was) => was ? { ...was, busy: true } : was);
      reader.current.poke();
    },
  };
}

/** `since` set: `dir` is the developer's own folder and the session began then (seconds since 1970), so the shell reads it as no lane's
 *  (item 249); unset: `dir` is a lane's own folder. A host with no own-folder read says nothing, and the pane keeps the chat's events. */
export function useLaneFolderRead(dir: string | null, mark: string, host: ReadsLaneFolder = getHost(), since?: number): FolderRead<LaneFolder> {
  return useFolderRead(dir, mark, async (d) => (since === undefined ? host.laneDiff(d) : ((await host.folderDiff?.(d, since)) ?? null)), true, host, since);
}

/** The file-list-only interface used by the gathered changes outside the lane pane. */
export function useLaneFolder(dir: string | null, mark: string, host: ReadsLaneFolder = getHost()): LaneFolder | null {
  return useLaneFolderRead(dir, mark, host).got;
}

/** The review of the lane's folder (the work not committed yet, and each commit), read while `on`. */
export function useLaneReview(dir: string | null, mark: string, on: boolean, host: Partial<ReadsLaneReview> = getHost(), since?: number): FolderRead<LaneReview> {
  const read = async (d: string): Promise<LaneReview | null> => {
    if (since === undefined) return (await host.laneReview?.(d)) ?? null;
    const got = await host.folderReview?.(d, since);
    // The review is asked for only while the folder's list was read, so a folder that now has nothing to read is a review that could not be
    // made: a failed read, which the view says and offers Try again for, and not one that is still being made (which says Reading for ever).
    if (!got) throw new Error("nothing_to_read");
    return got;
  };
  return useFolderRead(dir, mark, read, on, host, since);
}
