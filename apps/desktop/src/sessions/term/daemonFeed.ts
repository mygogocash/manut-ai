// What the page knows of the terminal helper (item 153f), kept once per host and shared by the sessions store, Settings, the
// quit card and What keeps running. It asks the shell (`daemonStatus`, read only) and keeps the last answer; nothing here starts
// a helper, ends a program or reads more than names and numbers. With the switch off, or on a shell older than the item, the
// answer is "off" or nothing, and the page behaves as it always did.
import { useSyncExternalStore } from "react";
import { getHost, type SessionHost } from "../host";
import type { DaemonQuit, DaemonStatus, DaemonStopAnswer } from "./daemon";

export interface DaemonFeedState {
  /** the last answer; null before the first one, or from a shell that says nothing of a helper */
  status: DaemonStatus | null;
  /** a look has been made */
  loaded: boolean;
}

export interface DaemonFeed {
  getState(): DaemonFeedState;
  subscribe(fn: () => void): () => void;
  /** Whether the helper is switched on. The shell is asked the first time, then only when `refresh` is. */
  on(): Promise<boolean>;
  /** Ask the shell again. Resolves with the answer (null when it says nothing). */
  refresh(): Promise<DaemonStatus | null>;
  /** Save the switch and/or the quit answer, then look again. Ends nothing. */
  set(patch: { on?: boolean; quit?: DaemonQuit }): Promise<void>;
  /** Stop everything, behind a card that named `expected`. Only when that is the number that runs (rule S9). */
  stopAll(expected: number): Promise<DaemonStopAnswer>;
}

export function createDaemonFeed(host: SessionHost): DaemonFeed {
  let state: DaemonFeedState = { status: null, loaded: false };
  let inflight: Promise<DaemonStatus | null> | null = null;
  const listeners = new Set<() => void>();
  const put = (next: DaemonFeedState) => {
    state = next;
    for (const fn of [...listeners]) fn();
  };
  const refresh = (): Promise<DaemonStatus | null> => {
    if (!host.daemonStatus) {
      put({ status: null, loaded: true });
      return Promise.resolve(null);
    }
    // one look at a time: a page that asks twice in the same moment shares the answer
    return (inflight ??= host
      .daemonStatus()
      .catch(() => null)
      .then((status) => {
        inflight = null;
        put({ status, loaded: true });
        return status;
      }));
  };
  return {
    getState: () => state,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    on: async () => (state.loaded ? !!state.status?.enabled : !!(await refresh())?.enabled),
    refresh,
    set: async (patch) => {
      await host.daemonSet?.(patch);
      await refresh();
    },
    stopAll: async (expected) => {
      const answer = await (host.daemonStopAll?.(expected) ?? Promise.resolve<DaemonStopAnswer>({ result: "unavailable" }));
      await refresh();
      return answer;
    },
  };
}

const feeds = new WeakMap<SessionHost, DaemonFeed>();
export const daemonFeedOf = (host: SessionHost): DaemonFeed => {
  let feed = feeds.get(host);
  if (!feed) feeds.set(host, (feed = createDaemonFeed(host)));
  return feed;
};

/** The helper's last known state, for a component; `refresh` is the caller's to ask when it needs a fresh one. */
export function useDaemon(host: SessionHost = getHost()): { feed: DaemonFeed; state: DaemonFeedState } {
  const feed = daemonFeedOf(host);
  const state = useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);
  return { feed, state };
}
