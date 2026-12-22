// On-demand older-page loading for in-chat Find (UX U03, #1131).
//
// Long conversations in the connected runtime load only the newest page at first (`Chat.older` holds the cursor for
// prior pages). This controller drives bounded older-page fetches when the person asks Find to search older messages:
//
// - Bounded batching (CodeRabbit rule 6): one press loads at most `FIND_OLDER_PAGE_BATCH` pages and stops as soon as a
//   newly loaded page reveals a match for the active query, or when all pages are loaded, or on error.
// - Stale-response guard (CodeRabbit rules 1, 4, 5): every run captures a generation counter, an `AbortController`, and
//   the active scope `{ chat, shop, signOutGen, query, caseSensitive }`. Switching chats, switching workspaces, signing
//   out, changing the query or Match case, or closing Find aborts the signal and invalidates the run so a late page
//   resolution or error never changes Find's active result, focus, or bar state (while the underlying `threadOlder` store
//   request drops stale cursors on its own when the chat changed).
// - Failure recovery (CodeRabbit rule 2): a failed or offline page read leaves already-found matches untouched, clears
//   the busy flag in `finally`, and surfaces an honest error so the person can retry.
// - Single-flight and repeated-cursor guard (CodeRabbit rule 3): a second trigger while loading does nothing, and a
//   runtime that returns the same cursor twice stops the batch cleanly instead of looping.

/** Maximum older pages loaded per on-demand Find step so a search never starts an unbounded fetch loop. */
export const FIND_OLDER_PAGE_BATCH = 5;

export type OlderSearchStatus = "idle" | "loading" | "error" | "complete";

export interface OlderSearchState {
  status: OlderSearchStatus;
  /** Number of older pages loaded in the most recent batch step. */
  loadedPages: number;
  /** True when the last batch stopped at `FIND_OLDER_PAGE_BATCH` while more older history still remains. */
  batchCapped: boolean;
  /** Honest inline error message when `status === "error"`; null otherwise. */
  error: string | null;
  /** True once at least one older page was loaded in this Find session, so reaching the end announces completion. */
  searchedAny: boolean;
}

export const OLDER_SEARCH_IDLE: OlderSearchState = Object.freeze({
  status: "idle",
  loadedPages: 0,
  batchCapped: false,
  error: null,
  searchedAny: false,
});

/** Scope that binds an in-flight older-page search to one chat, workspace, session and query. */
export interface OlderSearchScope {
  chat: string;
  shop: string;
  signOutGen: number;
  query: string;
  caseSensitive: boolean;
}

export interface OlderSearchDeps {
  /** Current chat, workspace, sign-out generation, query and options. */
  scope(): OlderSearchScope;
  /** Current pagination cursor for older messages, or undefined once all history is loaded. */
  cursor(): string | undefined;
  /** True when the app currently has no connection. */
  isOffline(): boolean;
  /** Loads one page before the current cursor. Receives an AbortSignal that aborts on invalidation. */
  loadPage(signal: AbortSignal): Promise<void>;
  /** Waits for the newly loaded page to commit to the DOM without mutating Find state. */
  afterPage(): Promise<void>;
  /** Synchronously refreshes Find and focuses a newly prepended older match; called ONLY after `isCurrent()` passes. */
  focusNewMatch(): boolean;
  /** Receives every state transition while the controller is live. */
  onState(state: OlderSearchState): void;
  /** Localised message shown when offline. */
  offlineMessage(): string;
  /** Localised fallback message when a page load fails without a message. */
  fallbackError(): string;
}

export interface OlderSearchController {
  /** Load up to `FIND_OLDER_PAGE_BATCH` older pages until a new match is found, history ends, or an error occurs. */
  searchOlder(): Promise<boolean>;
  /** Invalidate any in-flight load (chat/workspace/query/case/sign-out change or close) and reset transient state. */
  invalidate(resetSearched?: boolean): void;
  /** Permanently stop the controller on unmount. */
  dispose(): void;
}

function sameScope(a: OlderSearchScope, b: OlderSearchScope): boolean {
  return (
    a.chat === b.chat &&
    a.shop === b.shop &&
    a.signOutGen === b.signOutGen &&
    a.query === b.query &&
    a.caseSensitive === b.caseSensitive
  );
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}

export function makeOlderSearchController(deps: OlderSearchDeps): OlderSearchController {
  let gen = 0;
  let busy = false;
  let disposed = false;
  let controller: AbortController | null = null;
  let state: OlderSearchState = OLDER_SEARCH_IDLE;

  const emit = (next: OlderSearchState) => {
    if (disposed) return;
    state = next;
    deps.onState(next);
  };

  const invalidate = (resetSearched = false) => {
    gen += 1;
    busy = false;
    controller?.abort();
    controller = null;
    if (disposed) return;
    const searchedAny = resetSearched ? false : state.searchedAny;
    if (state.status !== "idle" || state.batchCapped || state.error !== null || state.searchedAny !== searchedAny || state.loadedPages !== 0) {
      emit({ status: "idle", loadedPages: 0, batchCapped: false, error: null, searchedAny });
    }
  };

  return {
    async searchOlder() {
      if (disposed || busy) return false;
      const startCursor = deps.cursor();
      if (!startCursor) return false;

      if (deps.isOffline()) {
        emit({
          status: "error",
          loadedPages: 0,
          batchCapped: false,
          error: deps.offlineMessage(),
          searchedAny: state.searchedAny,
        });
        return false;
      }

      const runGen = ++gen;
      const startScope = deps.scope();
      const abort = new AbortController();
      controller = abort;
      busy = true;

      const isCurrent = () => !disposed && runGen === gen && !abort.signal.aborted && sameScope(startScope, deps.scope());
      const seenCursors = new Set<string>();
      let loadedPages = 0;
      let searchedAny = state.searchedAny;

      emit({ status: "loading", loadedPages: 0, batchCapped: false, error: null, searchedAny });

      try {
        while (loadedPages < FIND_OLDER_PAGE_BATCH) {
          const before = deps.cursor();
          if (!before || seenCursors.has(before)) break;
          seenCursors.add(before);

          await deps.loadPage(abort.signal);
          if (!isCurrent()) return false;

          loadedPages += 1;
          searchedAny = true;

          await deps.afterPage();
          if (!isCurrent()) return false;

          const foundNewMatch = deps.focusNewMatch();
          const remaining = deps.cursor();
          if (!remaining) {
            emit({ status: "complete", loadedPages, batchCapped: false, error: null, searchedAny: true });
            return foundNewMatch;
          }

          if (foundNewMatch) {
            emit({ status: "idle", loadedPages, batchCapped: false, error: null, searchedAny: true });
            return true;
          }
        }

        if (!isCurrent()) return false;
        const remainingCursor = deps.cursor();
        const stillMore = Boolean(remainingCursor);
        const repeated = Boolean(remainingCursor && seenCursors.has(remainingCursor));
        emit({
          status: stillMore ? "idle" : "complete",
          loadedPages,
          batchCapped: stillMore && !repeated && loadedPages >= FIND_OLDER_PAGE_BATCH,
          error: null,
          searchedAny,
        });
        return false;
      } catch (err) {
        if (!isCurrent()) return false;
        emit({
          status: "error",
          loadedPages,
          batchCapped: false,
          error: deps.isOffline() ? deps.offlineMessage() : errorText(err, deps.fallbackError()),
          searchedAny,
        });
        return false;
      } finally {
        if (controller === abort) controller = null;
        if (runGen === gen) busy = false;
      }
    },
    invalidate,
    dispose() {
      disposed = true;
      gen += 1;
      busy = false;
      controller?.abort();
      controller = null;
    },
  };
}
