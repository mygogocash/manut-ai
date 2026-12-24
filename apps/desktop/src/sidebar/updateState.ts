// How the app's own update is going, in one place (item 326). The side menu's Update button and Settings › Updates both read it, so
// what one shows the other agrees with: a download started from the page shows its progress on the button, and the button cannot
// start a second one beside it. The states and the steps between them are the button's own, moved here unchanged (UpdateButton.tsx
// said how they go); the page adds what it needs to be truthful: whether a check has come back (so "up to date" is something that
// was found, not assumed), whether the last one could not be made, the version running now and whether it is new today.
//
// One watcher serves every reader: the first to look starts it and the last to leave stops it (`watchForUpdates`, updater.ts).
import { useSyncExternalStore } from "react";
import { saveResumeNow } from "../app/resumeBoot";
import { percent, shortError, updateHost, watchForUpdates, type PendingUpdate } from "./updater";

export type UpdateState =
  | { kind: "none" }
  | { kind: "ready"; update: PendingUpdate }
  | { kind: "installing"; update: PendingUpdate; pct: number | null }
  | { kind: "restarting" }
  | { kind: "failed"; update: PendingUpdate; error: string };

export interface UpdateView {
  state: UpdateState;
  /** this build looks for updates at all: not the App Store edition (the store updates it), not a browser */
  watching: boolean;
  /** a check has come back since the app opened and since the channel was last changed: what a check found is about the feed it asked, so
   *  a new channel is not checked until its own check has come back (a page that says "up to date" before that says it of the old feed) */
  checked: boolean;
  /** the last check could not be made (no connection, or the feed is down) and none has come back since; a channel that changes forgets it */
  checkFailed: boolean;
  /** the version running now, when the shell says */
  version: string | null;
  /** when this version was first seen after an update, or null when it was not an update (a first install, no version) */
  updatedAt: number | null;
}

/** How long "You're on 1.8." is said after an update, before the page says just the version (the flow: "for a day"). */
export const UPDATED_FOR_MS = 24 * 60 * 60 * 1000;

const SEEN_KEY = "manut.update.seen";

/** The version seen last and when, kept on this computer: a different version now means an update happened. Pure over its storage so a
 *  test reads it without one. A first run has no version before it, so it was not an update. */
export function noteVersion(
  version: string,
  now: number,
  storage: Pick<Storage, "getItem" | "setItem"> | null,
): number | null {
  let seen: { version?: unknown; since?: unknown; updated?: unknown } = {};
  try {
    const raw = storage?.getItem(SEEN_KEY);
    if (raw) {
      // `null` is JSON too, so it parses where text that is not JSON throws, and it has no fields to read, which would throw below, outside
      // this `try`, and lose the version the shell just gave. A number or a string has none either: a value that is not an object is no note.
      const parsed: unknown = JSON.parse(raw);
      if (parsed !== null && typeof parsed === "object") seen = parsed;
    }
  } catch {
    // an unreadable note is the same as none
  }
  const same = seen.version === version && typeof seen.since === "number";
  const since = same ? (seen.since as number) : now;
  const updated = same ? seen.updated === true : typeof seen.version === "string";
  if (!same) {
    try {
      storage?.setItem(SEEN_KEY, JSON.stringify({ version, since, updated }));
    } catch {
      // not kept: the page then says just the version, as it does after a day
    }
  }
  return updated ? since : null;
}

const BLANK: UpdateView = { state: { kind: "none" }, watching: false, checked: false, checkFailed: false, version: null, updatedAt: null };

let view: UpdateView = BLANK;
const readers = new Set<() => void>();
let stopWatching: (() => void) | null = null;
/** An install is running, so periodic checks wait for it (watchForUpdates' `paused`). */
let busy = false;
/** The most recent release offered by the active channel, kept so dismissing a failed install returns to ready when the offer still stands or none when it has gone. */
let latestOffer: PendingUpdate | null = null;

function set(patch: Partial<UpdateView>) {
  view = { ...view, ...patch };
  for (const read of readers) read();
}

function start() {
  const host = updateHost();
  if (!host) return;
  set({ watching: true });
  host.version?.().then(
    (version) => {
      let storage: Storage | null = null;
      try {
        storage = localStorage;
      } catch {
        // no storage: the version is known and its newness is not
      }
      set({ version, updatedAt: noteVersion(version, Date.now(), storage) });
    },
    () => {
      // a shell that cannot say its version leaves it out; the page then says what it can
    },
  );
  stopWatching = watchForUpdates(
    host,
    (u) => {
      latestOffer = u;
      // Keep a failed install or relaunch error visible until the person retries, dismisses it, switches channels, or a
      // newer release arrives to supersede the failed version (item 326b). Still record that this check succeeded.
      if (view.state.kind === "failed" && (!u || u.version === view.state.update.version)) {
        set({ checked: true, checkFailed: false });
        return;
      }
      set({ state: u ? { kind: "ready", update: u } : { kind: "none" }, checked: true, checkFailed: false });
    },
    () => busy,
    () => set({ checkFailed: true }),
    // A new channel is a new feed: clear the prior channel's failure and check flags so the page shows checking until the
    // new feed answers, while leaving a ready offer untouched as a signed release the person may still install.
    () => {
      latestOffer = null;
      set({
        ...(view.state.kind === "failed" ? { state: { kind: "none" } } : {}),
        checked: false,
        checkFailed: false,
      });
    },
  );
}

function subscribe(read: () => void): () => void {
  readers.add(read);
  if (readers.size === 1) start();
  return () => {
    readers.delete(read);
    if (readers.size === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  };
}

/** How the update is going, and the version running; the first caller starts looking for updates. */
export function useUpdates(): UpdateView {
  return useSyncExternalStore(subscribe, () => view, () => BLANK);
}

/** Download, verify and install `update`, save what is open, and restart. One at a time; a failure says why in one line and leaves
 *  nothing half-installed (the plugin checks the signature before it installs). */
export async function installUpdate(update: PendingUpdate): Promise<void> {
  const host = updateHost();
  if (!host || busy) return;
  busy = true;
  set({ state: { kind: "installing", update, pct: null } });
  try {
    await update.install((p) => set({ state: { kind: "installing", update, pct: percent(p) } }));
    set({ state: { kind: "restarting" } });
    // what is open right now, so the new version opens it again
    saveResumeNow();
    await host.relaunch();
  } catch (e) {
    busy = false;
    set({ state: { kind: "failed", update, error: shortError(e) } });
  }
}

/** Clear a failed install or relaunch error once the person dismisses it, returning to the latest offered release or none. */
export function dismissFailedUpdate(): void {
  if (view.state.kind !== "failed") return;
  set({ state: latestOffer ? { kind: "ready", update: latestOffer } : { kind: "none" } });
}

/** Forget everything, as a test does between pages. */
export function resetUpdates(): void {
  stopWatching?.();
  stopWatching = null;
  readers.clear();
  busy = false;
  latestOffer = null;
  view = BLANK;
}
