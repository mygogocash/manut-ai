import { describe, expect, it } from "vitest";
import {
  CHAT_THREADS_PAGE_SIZE,
  chatThreadsPagePath,
  fetchNextThreadListPage,
  isChatListCursor,
  MAX_HEAD_RECONCILE_PAGES,
  MAX_HEAD_RECONCILE_RETRIES,
  mergeThreadsById,
  type PagedThreadItem,
  type ThreadListPage,
} from "./chatListPaging";
import { decodeChatThreadsPage } from "./chat";

interface TestThread extends PagedThreadItem {
  title: string;
}

const idOf = (n: number) => `cht-${n.toString(36).padStart(9, "0")}-000-${n.toString(16).padStart(8, "0")}`;
const cursorOf = (n: number, updatedAt = 10_000 + n) => `${String(updatedAt).padStart(15, "0")}:${idOf(n)}`;
const makeThread = (n: number, updatedAt = 10_000 + n, extra: Partial<TestThread> = {}): TestThread => ({
  id: idOf(n),
  updatedAt,
  title: `Chat ${n}`,
  ...extra,
});

function serveFromSnapshot(
  snapshot: () => { threads: TestThread[]; orderRev: number },
): (req: { before?: string; limit: number }) => Promise<ThreadListPage<TestThread>> {
  return async ({ before, limit }) => {
    const { threads, orderRev } = snapshot();
    const sorted = [...threads].sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    const eligible =
      before === undefined
        ? sorted
        : sorted.filter((t) => `${String(t.updatedAt).padStart(15, "0")}:${t.id}` < before);
    const hasMore = eligible.length > limit;
    const recency = eligible.slice(0, limit);
    const last = recency.at(-1);
    const next = hasMore && last ? `${String(last.updatedAt).padStart(15, "0")}:${last.id}` : null;
    if (before !== undefined) return { threads: recency, next, orderRev };
    const seen = new Set(recency.map((t) => t.id));
    const extraPinned = sorted.filter((t) => t.pinned === true && !seen.has(t.id));
    return { threads: mergeThreadsById([...recency, ...extraPinned], []), next, orderRev };
  };
}

describe("chatListPaging (383f Phase 1)", () => {
  it("validates cursors, formats paths, and decodes paged responses fail-closed", () => {
    const validCursor = cursorOf(42, 1_760_000_000_000);
    expect(isChatListCursor(validCursor)).toBe(true);
    expect(isChatListCursor("bad")).toBe(false);
    expect(isChatListCursor("123:cht-000000001-000-00000001")).toBe(false);

    expect(chatThreadsPagePath()).toBe("/v1/chat/threads");
    expect(chatThreadsPagePath({ before: validCursor, limit: 50 })).toBe(
      `/v1/chat/threads?before=${encodeURIComponent(validCursor)}&limit=50`,
    );
    expect(chatThreadsPagePath({ limit: 50, includeCompanion: false })).toBe(
      "/v1/chat/threads?limit=50&includeCompanion=false",
    );

    const sampleRow = {
      id: idOf(1),
      title: "Hello",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:01:00.000Z",
      messageCount: 2,
      pinned: true,
    };
    expect(decodeChatThreadsPage({ threads: [sampleRow], next: validCursor, orderRev: 7 })).toEqual({
      threads: [expect.objectContaining({ id: idOf(1), pinned: true })],
      next: validCursor,
      orderRev: 7,
    });
    // Legacy server omitting next and orderRev remains accepted.
    expect(decodeChatThreadsPage({ threads: [sampleRow] })).toEqual({
      threads: [expect.objectContaining({ id: idOf(1), pinned: true })],
      next: null,
      orderRev: null,
    });
    // Invalid cursor or negative/float orderRev fails closed.
    expect(decodeChatThreadsPage({ threads: [sampleRow], next: "not-a-cursor", orderRev: 1 })).toBeNull();
    expect(decodeChatThreadsPage({ threads: [sampleRow], next: null, orderRev: -1 })).toBeNull();
    expect(decodeChatThreadsPage({ threads: [sampleRow], next: null, orderRev: 1.5 })).toBeNull();
  });

  it("appends gap-free when orderRev matches and deduplicates pinned chats revisited on later pages", async () => {
    const all = Array.from({ length: 12 }, (_, i) => makeThread(i + 1, 10_000 + i + 1, i === 0 ? { pinned: true } : {}));
    const fetcher = serveFromSnapshot(() => ({ threads: all, orderRev: 4 }));
    const p1 = await fetcher({ limit: 5 });
    expect(p1.threads.map((t) => t.id)).toContain(idOf(1)); // oldest pinned included on page 1
    expect(p1.next).toBe(cursorOf(8, 10_008));

    const r2 = await fetchNextThreadListPage(p1, fetcher, 5);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.mode).toBe("append");
    expect(r2.state.orderRev).toBe(4);
    expect(r2.state.next).toBe(cursorOf(3, 10_003));

    const r3 = await fetchNextThreadListPage(r2.state, fetcher, 5);
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;
    expect(r3.mode).toBe("append");
    expect(r3.state.next).toBeNull();
    expect(r3.state.threads).toHaveLength(12);
    expect(new Set(r3.state.threads.map((t) => t.id)).size).toBe(12);
  });

  it("runs a bounded head walk when orderRev changes, covering > limit promoted chats without false-stopping on an old pinned row", async () => {
    // 20 chats (#20 newest .. #1 oldest), #1 is pinned!
    let threads = Array.from({ length: 20 }, (_, i) => makeThread(i + 1, 10_000 + i + 1, i === 0 ? { pinned: true } : {}));
    let orderRev = 1;
    const calls: (string | undefined)[] = [];
    const baseFetcher = serveFromSnapshot(() => ({ threads, orderRev }));
    const fetcher = async (req: { before?: string; limit: number }) => {
      calls.push(req.before);
      return baseFetcher(req);
    };

    // Page 1 (limit=5): recency #20..#16 + pinned #1; boundary B = #16.
    const p1 = await fetcher({ limit: 5 });
    expect(p1.next).toBe(cursorOf(16, 10_016));
    calls.length = 0;

    // Another device updates 7 older chats (#2..#8 -> > limit=5!) ahead of boundary #16.
    threads = threads.map((t) => {
      const n = Number.parseInt(t.id.slice(-8), 16);
      return n >= 2 && n <= 8 ? { ...t, updatedAt: 20_000 + n, title: `Promoted ${n}` } : t;
    });
    orderRev = 8;

    const reconciled = await fetchNextThreadListPage(p1, fetcher, 5);
    expect(reconciled.ok).toBe(true);
    if (!reconciled.ok) return;
    expect(reconciled.mode).toBe("head_merged");
    expect(reconciled.state.orderRev).toBe(8);
    // Walk started from page 1 (before=undefined) and chained pages until passing B=#16 — NOT falsely stopped on page 1 by pinned #1!
    expect(calls[0]).toBe(cursorOf(16, 10_016));
    expect(calls[1]).toBeUndefined();
    expect(calls.length).toBeGreaterThanOrEqual(4); // initial before=B + 3 head-walk pages to reach #16 after 7 promotions
    // Every single one of the 7 promoted chats (#2..#8) is present with its updated title, plus #20..#16, plus pinned #1, plus page after B!
    for (let n = 2; n <= 8; n += 1) {
      expect(reconciled.state.threads.find((t) => t.id === idOf(n))?.title).toBe(`Promoted ${n}`);
    }
    expect(reconciled.state.threads.find((t) => t.id === idOf(1))?.pinned).toBe(true);
  });

  it("replaces the recency list with consistent prefix pages when MAX_HEAD_RECONCILE_PAGES is reached before boundary B", async () => {
    // 50 chats (#50..#1), page limit = 5.
    let threads = Array.from({ length: 50 }, (_, i) => makeThread(i + 1, 10_000 + i + 1, i === 0 ? { pinned: true } : {}));
    let orderRev = 1;
    const fetcher = serveFromSnapshot(() => ({ threads, orderRev }));
    const p1 = await fetcher({ limit: 5 }); // boundary = #46

    // Promote 25 older chats (#2..#26) ahead of #46: 4 pages * 5 = 20 rows cannot reach #46.
    threads = threads.map((t) => {
      const n = Number.parseInt(t.id.slice(-8), 16);
      return n >= 2 && n <= 26 ? { ...t, updatedAt: 30_000 + n } : t;
    });
    orderRev = 26;

    const result = await fetchNextThreadListPage(p1, fetcher, 5);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mode).toBe("head_replaced");
    expect(result.state.orderRev).toBe(26);
    // 4 consistent pages of 5 = top 20 promoted chats (#26..#7) + pinned #1 = 21 unique rows; old #50..#46 replaced cleanly.
    expect(result.state.threads).toHaveLength(MAX_HEAD_RECONCILE_PAGES * 5 + 1);
    expect(result.state.threads.some((t) => t.id === idOf(50))).toBe(false);
    expect(result.state.threads.some((t) => t.id === idOf(1))).toBe(true);
    expect(result.state.next).toBe(cursorOf(7, 30_007));
  });

  it("retries up to 2 times on mid-walk orderRev changes, and on exhaustion discards mixed pages and resets to a single fresh page 1", async () => {
    const initial: ThreadListPage<TestThread> = {
      threads: [makeThread(20), makeThread(19)],
      next: cursorOf(19),
      orderRev: 1,
    };

    // Case 1: Mid-walk change on attempt 0, consistent on retry attempt 1 -> succeeds without combining mixed pages.
    let call = 0;
    const retrySucceeds = await fetchNextThreadListPage(
      initial,
      async (req) => {
        call += 1;
        if (call === 1) return { threads: [makeThread(18), makeThread(17)], next: cursorOf(17), orderRev: 2 };
        // Attempt 0: page 1 rev 2, page 2 rev 3 (mixed!)
        if (call === 2) return { threads: [makeThread(25, 20_025), makeThread(24, 20_024)], next: cursorOf(24, 20_024), orderRev: 2 };
        if (call === 3) return { threads: [makeThread(99, 19_999)], next: cursorOf(19), orderRev: 3 };
        // Attempt 1: page 1 rev 3, page 2 rev 3 (consistent and reaches boundary 19!)
        if (call === 4) {
          expect(req.before).toBeUndefined();
          return { threads: [makeThread(26, 20_026), makeThread(25, 20_025)], next: cursorOf(25, 20_025), orderRev: 3 };
        }
        return { threads: [makeThread(20), makeThread(19)], next: cursorOf(19), orderRev: 3 };
      },
      2,
    );
    expect(retrySucceeds.ok).toBe(true);
    if (!retrySucceeds.ok) return;
    expect(retrySucceeds.mode).toBe("head_merged");
    expect(retrySucceeds.state.orderRev).toBe(3);
    // Mixed-revision thread 99 from attempt 0 must have been discarded!
    expect(retrySucceeds.state.threads.some((t) => t.id === idOf(99))).toBe(false);
    expect(retrySucceeds.state.threads.some((t) => t.id === idOf(26))).toBe(true);

    // Case 2: Mid-walk orderRev changes on ALL 1 + MAX_HEAD_RECONCILE_RETRIES = 3 attempts -> discard all mixed pages,
    // reset to a single freshly read page 1, and enforce its orderRev on the next fetch.
    let stepCalls = 0;
    let rev = 10;
    const seenReqs: (string | undefined)[] = [];
    const exhausted = await fetchNextThreadListPage(
      initial,
      async (req) => {
        stepCalls += 1;
        seenReqs.push(req.before);
        if (stepCalls === 1) return { threads: [makeThread(18)], next: cursorOf(18), orderRev: 10 };
        // 3 attempts * 2 pages each = calls 2..7, every second page bumps rev so every walk is mixed!
        if (stepCalls <= 1 + (MAX_HEAD_RECONCILE_RETRIES + 1) * 2) {
          if (req.before === undefined) {
            return { threads: [makeThread(100 + stepCalls, 30_000 + stepCalls)], next: cursorOf(100 + stepCalls, 30_000 + stepCalls), orderRev: rev };
          }
          rev += 1;
          return { threads: [makeThread(200 + stepCalls, 29_000 + stepCalls)], next: cursorOf(19), orderRev: rev };
        }
        // Final fresh page 1 after retry exhaustion!
        expect(req.before).toBeUndefined();
        return { threads: [makeThread(300, 40_000), makeThread(299, 39_999)], next: cursorOf(299, 39_999), orderRev: 99 };
      },
      2,
    );
    expect(exhausted.ok).toBe(true);
    if (!exhausted.ok) return;
    expect(exhausted.mode).toBe("reset_page1");
    expect(exhausted.state.orderRev).toBe(99);
    expect(exhausted.state.next).toBe(cursorOf(299, 39_999));
    // Only the single fresh page 1 remains — ZERO mixed-revision rows and ZERO stale pre-reset rows!
    expect(exhausted.state.threads.map((t) => t.id)).toEqual([idOf(300), idOf(299)]);
    expect(CHAT_THREADS_PAGE_SIZE).toBe(50);

    // Subsequent `before` fetch compares returned orderRev against stored 99 before appending.
    const nextOk = await fetchNextThreadListPage(
      exhausted.state,
      async (req) => {
        expect(req.before).toBe(cursorOf(299, 39_999));
        return { threads: [makeThread(298, 39_998)], next: null, orderRev: 99 };
      },
      2,
    );
    expect(nextOk.ok).toBe(true);
    if (!nextOk.ok) return;
    expect(nextOk.mode).toBe("append");
    expect(nextOk.state.threads.map((t) => t.id)).toEqual([idOf(300), idOf(299), idOf(298)]);
  });

  it("prefers fresher walked metadata over earlier page metadata when head_merged overlaps", async () => {
    const initial: ThreadListPage<TestThread> = {
      threads: [makeThread(10, 10_010), makeThread(9, 10_009)],
      next: cursorOf(9, 10_009),
      orderRev: 1,
    };
    let step = 0;
    const result = await fetchNextThreadListPage(
      initial,
      async (req) => {
        step += 1;
        if (step === 1) {
          expect(req.before).toBe(cursorOf(9, 10_009));
          return { threads: [makeThread(8, 10_008, { title: "Stale title 8" }), makeThread(7, 10_007)], next: null, orderRev: 2 };
        }
        if (step === 2) {
          expect(req.before).toBeUndefined();
          return { threads: [makeThread(11, 20_000), makeThread(10, 10_010)], next: cursorOf(10, 10_010), orderRev: 2 };
        }
        // Page 2 of walk passes boundary #9 down to #8, now renamed on the server without bumping orderRev.
        return {
          threads: [makeThread(9, 10_009), makeThread(8, 10_008, { title: "Fresh renamed 8" })],
          next: cursorOf(8, 10_008),
          orderRev: 2,
        };
      },
      2,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mode).toBe("head_merged");
    expect(result.state.threads.find((t) => t.id === idOf(8))?.title).toBe("Fresh renamed 8");
    expect(result.state.threads.some((t) => t.id === idOf(7))).toBe(true);
  });

  it("does not resurrect remotely deleted or unpinned chats during head_merged", async () => {
    let threads = [
      makeThread(10, 10_010),
      makeThread(9, 10_009),
      makeThread(8, 10_008),
      makeThread(7, 10_007),
      makeThread(6, 10_006),
      makeThread(5, 10_005),
      makeThread(2, 10_002),
      makeThread(1, 10_001, { pinned: true }),
    ];
    let orderRev = 1;
    const fetcher = serveFromSnapshot(() => ({ threads, orderRev }));

    // Page 1 (limit=3): recency #10, #9, #8 + old pinned #1; boundary = #8.
    const p1 = await fetcher({ limit: 3 });
    expect(p1.threads.map((t) => t.id)).toEqual([idOf(10), idOf(9), idOf(8), idOf(1)]);

    // Remotely: delete #9, unpin #1, and promote #2 ahead of #10 (bumping orderRev).
    threads = threads
      .filter((t) => t.id !== idOf(9))
      .map((t) => {
        if (t.id === idOf(1)) return makeThread(1, 10_001);
        if (t.id === idOf(2)) return makeThread(2, 20_000, { title: "Promoted 2" });
        return t;
      });
    orderRev = 2;

    const merged = await fetchNextThreadListPage(p1, fetcher, 3);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.mode).toBe("head_merged");
    // Deleted #9 must NOT be resurrected, and unpinned #1 (strictly older than page 2 #5) must NOT linger with stale pinned: true!
    expect(merged.state.threads.some((t) => t.id === idOf(9))).toBe(false);
    expect(merged.state.threads.some((t) => t.id === idOf(1))).toBe(false);
    expect(merged.state.threads.map((t) => t.id)).toEqual([idOf(2), idOf(10), idOf(8), idOf(7), idOf(6), idOf(5)]);
  });

  it("fails closed on non-advancing or reversed server cursors in append and head walk", async () => {
    const initial: ThreadListPage<TestThread> = {
      threads: [makeThread(10, 10_010)],
      next: cursorOf(10, 10_010),
      orderRev: 1,
    };

    // Append mode: returning next === boundary fails closed.
    const sameCursor = await fetchNextThreadListPage(
      initial,
      async () => ({ threads: [makeThread(10, 10_010)], next: cursorOf(10, 10_010), orderRev: 1 }),
      5,
    );
    expect(sameCursor).toEqual({ ok: false });

    // Append mode: returning next > boundary fails closed.
    const reversedCursor = await fetchNextThreadListPage(
      initial,
      async () => ({ threads: [makeThread(11, 10_011)], next: cursorOf(11, 10_011), orderRev: 1 }),
      5,
    );
    expect(reversedCursor).toEqual({ ok: false });

    // Head walk: returning head.next >= cursor on page 2 fails closed.
    let call = 0;
    const loopingWalk = await fetchNextThreadListPage(
      initial,
      async () => {
        call += 1;
        if (call === 1) return { threads: [makeThread(9, 10_009)], next: cursorOf(9, 10_009), orderRev: 2 };
        if (call === 2) return { threads: [makeThread(20, 20_020)], next: cursorOf(20, 20_020), orderRev: 2 };
        return { threads: [makeThread(20, 20_020)], next: cursorOf(20, 20_020), orderRev: 2 };
      },
      5,
    );
    expect(loopingWalk).toEqual({ ok: false });
  });

  it("clamps limit to 200, caps walked rows at 200, and passes includeCompanion: false on head walks", async () => {
    const reqs: { before?: string; limit: number; includeCompanion?: boolean }[] = [];
    const initial: ThreadListPage<TestThread> = {
      threads: [makeThread(10, 10_010)],
      next: cursorOf(10, 10_010),
      orderRev: 1,
    };
    let call = 0;
    const res = await fetchNextThreadListPage(
      initial,
      async (req) => {
        reqs.push(req);
        call += 1;
        if (call === 1) return { threads: [makeThread(9, 10_009)], next: cursorOf(9, 10_009), orderRev: 2 };
        return { threads: [makeThread(500, 50_000)], next: cursorOf(500, 50_000), orderRev: 2 };
      },
      500, // exceeds 200 -> clamped to 200, so maxWalkPages = floor(200 / 200) = 1
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.mode).toBe("head_replaced");
    expect(reqs).toEqual([
      { before: cursorOf(10, 10_010), limit: 200 },
      { limit: 200, includeCompanion: false },
    ]);
  });
});
