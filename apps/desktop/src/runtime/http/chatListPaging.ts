// Cursor paging and bounded head-walk reconciliation for `GET /v1/chat/threads` (item 383f Phase 1,
// docs/design/team-first/more-than-500-chats.md).
//
// `chat-order:` cursor paging reflects live recency rather than a frozen snapshot: if another device updates older chats
// after page 1 loaded, they move ahead of the stored cursor and will not appear in `before=<cursor>`. Every page carries
// `orderRev` (incremented on every task-chat commit). When `before` returns the stored `orderRev`, appending is gap-free;
// when `orderRev` diverged, this module runs a bounded head walk from page 1 (`MAX_HEAD_RECONCILE_PAGES = 4`) verifying
// that every page in the walk shares one `orderRev`, retrying up to `MAX_HEAD_RECONCILE_RETRIES = 2` times on mid-walk
// changes and discarding mixed-revision pages on retry exhaustion in favor of a single freshly read page 1.

/** Default page size for incremental `GET /v1/chat/threads` paging. */
export const CHAT_THREADS_PAGE_SIZE = 50;
/** Maximum page size accepted by `GET /v1/chat/threads?limit=`. */
export const CHAT_THREADS_PAGE_MAX = 200;
/** Maximum pages fetched during a single head-walk reconciliation (capped at 200 rows total). */
export const MAX_HEAD_RECONCILE_PAGES = 4;
/** Maximum recency rows fetched during a single head-walk reconciliation attempt (4 * 50 = 200). */
export const MAX_HEAD_RECONCILE_ROWS = MAX_HEAD_RECONCILE_PAGES * CHAT_THREADS_PAGE_SIZE;
/** Maximum retries from page 1 when `orderRev` changes mid-walk before resetting to a single fresh page 1. */
export const MAX_HEAD_RECONCILE_RETRIES = 2;
/** Opaque recency cursor `<updatedAt15>:<threadId>` matching `chat-store.ts` `THREAD_LIST_CURSOR`. */
export const CHAT_LIST_CURSOR = /^\d{15}:cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;

export function isChatListCursor(value: unknown): value is string {
  return typeof value === "string" && CHAT_LIST_CURSOR.test(value);
}

/** Builds the `GET /v1/chat/threads` request path with optional `before`, `limit`, and `includeCompanion` parameters. */
export function chatThreadsPagePath(page?: { before?: string; limit?: number; includeCompanion?: boolean }): string {
  if (!page) return "/v1/chat/threads";
  const query = new URLSearchParams();
  if (page.before !== undefined) query.set("before", page.before);
  if (page.limit !== undefined) query.set("limit", String(page.limit));
  if (page.includeCompanion !== undefined) query.set("includeCompanion", page.includeCompanion ? "true" : "false");
  const suffix = query.toString();
  return suffix ? `/v1/chat/threads?${suffix}` : "/v1/chat/threads";
}

export interface PagedThreadItem {
  readonly id: string;
  readonly updatedAt: number;
  readonly pinned?: true;
}

export interface ThreadListPage<T extends PagedThreadItem> {
  readonly threads: readonly T[];
  readonly next: string | null;
  readonly orderRev: number | null;
}

export interface ThreadListState<T extends PagedThreadItem> {
  readonly threads: readonly T[];
  readonly next: string | null;
  readonly orderRev: number | null;
}

export type ThreadListPageFetch<T extends PagedThreadItem> = (page: {
  before?: string;
  limit: number;
  includeCompanion?: boolean;
}) => Promise<ThreadListPage<T> | null>;

export type ReconcilePageResult<T extends PagedThreadItem> =
  | {
      readonly ok: true;
      readonly state: ThreadListState<T>;
      readonly mode: "append" | "head_merged" | "head_replaced" | "reset_page1";
    }
  | { readonly ok: false };

function compareNewestFirst(a: PagedThreadItem, b: PagedThreadItem): number {
  if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** Merges two thread lists deduplicated by `id`, with `primary` winning on conflicts, sorted newest-first matching `chat-order:`. */
export function mergeThreadsById<T extends PagedThreadItem>(primary: readonly T[], secondary: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of secondary) byId.set(item.id, item);
  for (const item of primary) byId.set(item.id, item);
  return [...byId.values()].sort(compareNewestFirst);
}

/** Loads the next page after `state.next` and reconciles cross-page recency moves whenever `orderRev` changes. */
export async function fetchNextThreadListPage<T extends PagedThreadItem>(
  state: ThreadListState<T>,
  fetchPage: ThreadListPageFetch<T>,
  limit = CHAT_THREADS_PAGE_SIZE,
): Promise<ReconcilePageResult<T>> {
  if (state.next === null) {
    return { ok: true, state, mode: "append" };
  }
  const pageLimit = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, CHAT_THREADS_PAGE_MAX) : CHAT_THREADS_PAGE_SIZE;
  const maxWalkPages = Math.max(1, Math.min(MAX_HEAD_RECONCILE_PAGES, Math.floor(MAX_HEAD_RECONCILE_ROWS / pageLimit)));
  const boundary = state.next;
  const page = await fetchPage({ before: boundary, limit: pageLimit });
  if (!page) return { ok: false };
  // Fail closed on a non-advancing or reversed cursor so a misbehaving server/proxy cannot cause an infinite scroll loop.
  if (page.next !== null && page.next >= boundary) return { ok: false };

  // Gap-free append when `orderRev` matches (or against a legacy server that omits `orderRev`).
  if (state.orderRev === null || page.orderRev === null || page.orderRev === state.orderRev) {
    return {
      ok: true,
      mode: "append",
      state: {
        threads: mergeThreadsById(page.threads, state.threads),
        next: page.next,
        orderRev: page.orderRev ?? state.orderRev,
      },
    };
  }

  // `orderRev` diverged: run a bounded head walk from page 1 verifying every page shares one `orderRev`.
  for (let attempt = 0; attempt <= MAX_HEAD_RECONCILE_RETRIES; attempt += 1) {
    let walked: T[] = [];
    let walkOrderRev: number | null = null;
    let cursor: string | null = null;
    let mixed = false;
    let reached = false;

    for (let step = 0; step < maxWalkPages; step += 1) {
      const head = await fetchPage(cursor === null ? { limit: pageLimit, includeCompanion: false } : { before: cursor, limit: pageLimit });
      if (!head) return { ok: false };
      if (cursor !== null && head.next !== null && head.next >= cursor) return { ok: false };
      if (step === 0) {
        walkOrderRev = head.orderRev;
      } else if (head.orderRev !== walkOrderRev) {
        // Never combine pages from different revisions.
        mixed = true;
        break;
      }
      walked = mergeThreadsById(head.threads, walked);
      cursor = head.next;
      // Check the recency page's `next` cursor rather than `head.threads` so extra old pinned rows on page 1 never
      // falsely signal that the recency walk has reached boundary `B`.
      if (cursor === null || cursor <= boundary) {
        reached = true;
        break;
      }
    }

    if (mixed) continue;

    if (reached) {
      // If the original `before=B` page shares the exact same consistent `walkOrderRev` and reaches further than `cursor`,
      // include it too so the caller advances past `B` without combining mixed revisions. Return `consistent` directly
      // rather than merging stale `state.threads`, so remotely deleted chats and unpinned flags are never resurrected.
      const canUseOriginalPage =
        walkOrderRev !== null &&
        page.orderRev === walkOrderRev &&
        cursor !== null &&
        (cursor === boundary || page.next === null || page.next < cursor);
      const consistent = canUseOriginalPage ? mergeThreadsById(walked, page.threads) : walked;
      const nextCursor = canUseOriginalPage ? page.next : cursor;
      return {
        ok: true,
        mode: "head_merged",
        state: {
          threads: consistent,
          next: nextCursor,
          orderRev: walkOrderRev,
        },
      };
    }

    // Constant `orderRev` reached `maxWalkPages` before boundary `B`: replace recency list with consistent prefix.
    return {
      ok: true,
      mode: "head_replaced",
      state: {
        threads: walked,
        next: cursor,
        orderRev: walkOrderRev,
      },
    };
  }

  // Retry exhaustion after mid-walk `orderRev` churn: discard all mixed-revision pages and reset from a fresh page 1.
  const fresh = await fetchPage({ limit: pageLimit, includeCompanion: false });
  if (!fresh) return { ok: false };
  return {
    ok: true,
    mode: "reset_page1",
    state: {
      threads: mergeThreadsById(fresh.threads, []),
      next: fresh.next,
      orderRev: fresh.orderRev,
    },
  };
}
