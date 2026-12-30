import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  cloudClient,
  fetchNextCloudThreadsPage,
  taskThreadsPageOf,
  useWorkspaceReads,
  type CloudAnswer,
  type CloudRequest,
  type CloudTransport,
  type CloudWorkspace,
} from "../src";

const OWNER: CloudWorkspace = { id: "pilot:shop-1", name: "Northlight", ownerName: "Mali", role: "owner", you: "acc-1", ready: true };
const idOf = (n: number) => `cht-${n.toString(36).padStart(9, "0")}-000-${n.toString(16).padStart(8, "0")}`;
const cursorOf = (n: number, ms = Date.UTC(2026, 11, 1, 0, 0, n)) => `${String(ms).padStart(15, "0")}:${idOf(n)}`;
const wireThread = (n: number, ms = Date.UTC(2026, 11, 1, 0, 0, n), extra: Record<string, unknown> = {}) => ({
  id: idOf(n),
  title: `Chat ${n}`,
  createdAt: new Date(ms).toISOString(),
  updatedAt: new Date(ms).toISOString(),
  messageCount: 2,
  ...extra,
});

describe("mobile-ui chat list paging and head reconciliation (383f Phase 1)", () => {
  it("sends optional before/limit query params on client.threads and decodes pages fail-closed", async () => {
    const sent: CloudRequest[] = [];
    const transport: CloudTransport = {
      async send(req) {
        sent.push(req);
        return { status: 200, body: { threads: [], next: null, orderRev: 0 } };
      },
      async forget() {
        return true;
      },
    };
    const client = cloudClient(transport);
    await client.threads("pilot:shop-1");
    await client.threads("pilot:shop-1", { before: cursorOf(5), limit: 50 });
    expect(sent.map((r) => ({ path: r.path, query: r.query }))).toEqual([
      { path: "/v1/web/chat/threads", query: { shop: "pilot:shop-1" } },
      { path: "/v1/web/chat/threads", query: { shop: "pilot:shop-1", before: cursorOf(5), limit: "50" } },
    ]);

    expect(
      taskThreadsPageOf({
        threads: [wireThread(2), wireThread(1, Date.UTC(2026, 11, 1, 0, 0, 1), { pinned: true })],
        next: cursorOf(2),
        orderRev: 3,
      }),
    ).toEqual({
      threads: [
        { id: idOf(2), title: "Chat 2", at: Date.UTC(2026, 11, 1, 0, 0, 2) },
        { id: idOf(1), title: "Chat 1", at: Date.UTC(2026, 11, 1, 0, 0, 1), pinned: true },
      ],
      next: cursorOf(2),
      orderRev: 3,
    });
    expect(taskThreadsPageOf({ threads: [], next: "invalid-cursor", orderRev: 1 })).toBeNull();
    expect(taskThreadsPageOf({ threads: [], next: null, orderRev: -2 })).toBeNull();
  });

  it("loads subsequent pages in useWorkspaceReads.moreThreads and reconciles orderRev divergence without mixed pages", async () => {
    const requests: CloudRequest[] = [];
    let orderRev = 1;
    let promoted = false;
    const allRows = () => {
      const base = Array.from({ length: 6 }, (_, i) => {
        const n = i + 1;
        const ms = promoted && n === 2 ? Date.UTC(2026, 11, 2, 0, 0, 0) : Date.UTC(2026, 11, 1, 0, 0, n);
        return wireThread(n, ms, n === 1 ? { pinned: true } : {});
      });
      return base.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    };

    const transport: CloudTransport = {
      async send(req): Promise<CloudAnswer> {
        requests.push(req);
        if (req.path === "/v1/web/chat/threads") {
          const limit = req.query?.limit ? Number(req.query.limit) : 2;
          const before = req.query?.before;
          const sorted = allRows();
          const eligible = before
            ? sorted.filter((t) => `${String(Date.parse(t.updatedAt)).padStart(15, "0")}:${t.id}` < before)
            : sorted;
          const hasMore = eligible.length > limit;
          const recency = eligible.slice(0, limit);
          const last = recency.at(-1);
          const next = hasMore && last ? `${String(Date.parse(last.updatedAt)).padStart(15, "0")}:${last.id}` : null;
          if (before) return { status: 200, body: { threads: recency, next, orderRev } };
          const seen = new Set(recency.map((t) => t.id));
          const extraPinned = sorted.filter((t) => (t as { pinned?: boolean }).pinned === true && !seen.has(t.id));
          return { status: 200, body: { threads: [...recency, ...extraPinned], next, orderRev } };
        }
        return { status: 200, body: { approvals: [] } };
      },
      async forget() {
        return true;
      },
    };
    const client = cloudClient(transport);

    const { result } = renderHook(() =>
      useWorkspaceReads({
        client,
        workspace: OWNER,
        ended: () => {},
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        feedWords: null,
        reason: "r",
        skipCompanion: true,
        skipAsks: true,
      }),
    );

    await waitFor(() => expect(result.current.threads.state).toBe("ok"));
    expect(result.current.threadsHasMore).toBe(true);
    if (result.current.threads.state !== "ok") return;
    // Page 1 loaded #6, #5 + pinned #1.
    expect(result.current.threads.value.map((t) => t.id)).toEqual([idOf(6), idOf(5), idOf(1)]);

    // Simulate another device updating chat #2 ahead of cursor #5 before loading page 2.
    promoted = true;
    orderRev = 2;

    await act(async () => {
      expect(await result.current.moreThreads(2)).toBe(true);
    });
    expect(result.current.threads.state).toBe("ok");
    if (result.current.threads.state !== "ok") return;
    // Promoted #2 was recovered via head walk, deduplicated with page 1 and page 2, and pinned #1 stays intact.
    expect(result.current.threads.value.map((t) => t.id)).toEqual([idOf(2), idOf(6), idOf(5), idOf(4), idOf(3), idOf(1)]);

    // Exhausted retry fallback directly via fetchNextCloudThreadsPage never combines mixed revisions.
    let n = 0;
    const newerMs = (k: number) => Date.UTC(2026, 11, 2, 0, 0, k);
    const reset = await fetchNextCloudThreadsPage(
      { threads: [{ id: idOf(6), title: "Old", at: Date.UTC(2026, 11, 1, 0, 0, 6) }], next: cursorOf(6), orderRev: 1 },
      async (p) => {
        n += 1;
        if (n === 1) return { ok: true, value: { threads: [], next: null, orderRev: 2 } };
        if (n <= 7) {
          return {
            ok: true,
            value: {
              threads: [{ id: idOf(50 + n), title: `Mixed ${n}`, at: newerMs(50 - n) }],
              next: cursorOf(50 + n, newerMs(50 - n)),
              orderRev: p.before ? n + 10 : n,
            },
          };
        }
        return {
          ok: true,
          value: { threads: [{ id: idOf(99), title: "Fresh 1", at: newerMs(99) }], next: cursorOf(99, newerMs(99)), orderRev: 40 },
        };
      },
      2,
    );
    expect(reset.ok).toBe(true);
    if (!reset.ok) return;
    expect(reset.value.mode).toBe("reset_page1");
    expect(reset.value.page.threads.map((t) => t.id)).toEqual([idOf(99)]);
    expect(reset.value.page.orderRev).toBe(40);
  });

  it("preserves descending id tie order across page boundaries and stops stale head walks on retryThreads", async () => {
    const tieMs = Date.UTC(2026, 11, 5, 0, 0, 0);
    // Page 1 has #4, #3 tied at tieMs; page 2 has #2, #1 tied at the SAME tieMs.
    const merged = await fetchNextCloudThreadsPage(
      {
        threads: [
          { id: idOf(4), title: "Chat 4", at: tieMs },
          { id: idOf(3), title: "Chat 3", at: tieMs },
        ],
        next: cursorOf(3, tieMs),
        orderRev: 5,
      },
      async () => ({
        ok: true,
        value: {
          threads: [
            { id: idOf(2), title: "Chat 2", at: tieMs },
            { id: idOf(1), title: "Chat 1", at: tieMs },
          ],
          next: null,
          orderRev: 5,
        },
      }),
      2,
    );
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.value.page.threads.map((t) => t.id)).toEqual([idOf(4), idOf(3), idOf(2), idOf(1)]);

    // Stale moreThreads() abandoned by retryThreads() must abort its head walk and never unlock a newer moreThreads().
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let morePageCalls = 0;
    const transport: CloudTransport = {
      async send(req): Promise<CloudAnswer> {
        if (req.path === "/v1/web/chat/threads" && req.query?.before) {
          morePageCalls += 1;
          if (morePageCalls === 1) {
            await gate;
            // Divergent orderRev would trigger a head walk if staleness were not checked.
            return { status: 200, body: { threads: [], next: null, orderRev: 99 } };
          }
          return { status: 200, body: { threads: [wireThread(1)], next: null, orderRev: 1 } };
        }
        if (req.path === "/v1/web/chat/threads") {
          return { status: 200, body: { threads: [wireThread(2)], next: cursorOf(2), orderRev: 1 } };
        }
        return { status: 200, body: { approvals: [] } };
      },
      async forget() {
        return true;
      },
    };
    const client = cloudClient(transport);
    const { result } = renderHook(() =>
      useWorkspaceReads({
        client,
        workspace: OWNER,
        ended: () => {},
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        feedWords: null,
        reason: "r",
        skipCompanion: true,
        skipAsks: true,
      }),
    );
    await waitFor(() => expect(result.current.threads.state).toBe("ok"));
    const staleMore = result.current.moreThreads(1);
    await act(async () => {
      await result.current.retryThreads();
    });
    releaseGate();
    expect(await staleMore).toBe(false);
    // Head walk was never fired for the abandoned staleMore, and a fresh moreThreads() works cleanly.
    await act(async () => {
      expect(await result.current.moreThreads(1)).toBe(true);
    });
    expect(morePageCalls).toBe(2);
  });

  it("drops deleted/unpinned chats on head_merged, rejects non-advancing cursors, caps walk rows at 200, and sends includeCompanion=false", async () => {
    const sent: CloudRequest[] = [];
    const transport: CloudTransport = {
      async send(req) {
        sent.push(req);
        return { status: 200, body: { threads: [], next: null, orderRev: 0 } };
      },
      async forget() {
        return true;
      },
    };
    await cloudClient(transport).threads("pilot:shop-1", { limit: 50, includeCompanion: false });
    expect(sent[0]?.query).toEqual({ shop: "pilot:shop-1", limit: "50", includeCompanion: "false" });

    // H1: head_merged does not resurrect deleted chat #9 or stale pinned: true on unpinned chat #1.
    const initial = {
      threads: [
        { id: idOf(10), title: "Chat 10", at: Date.UTC(2026, 11, 1, 0, 0, 10) },
        { id: idOf(9), title: "Deleted 9", at: Date.UTC(2026, 11, 1, 0, 0, 9) },
        { id: idOf(8), title: "Chat 8", at: Date.UTC(2026, 11, 1, 0, 0, 8) },
        { id: idOf(1), title: "Unpinned 1", at: Date.UTC(2026, 11, 1, 0, 0, 1), pinned: true as const },
      ],
      next: cursorOf(8),
      orderRev: 1,
    };
    let step = 0;
    const walkReqs: { before?: string; limit: number; includeCompanion?: boolean }[] = [];
    const merged = await fetchNextCloudThreadsPage(
      initial,
      async (req) => {
        walkReqs.push(req);
        step += 1;
        if (step === 1) {
          return {
            ok: true,
            value: { threads: [{ id: idOf(7), title: "Chat 7", at: Date.UTC(2026, 11, 1, 0, 0, 7) }], next: null, orderRev: 2 },
          };
        }
        return {
          ok: true,
          value: {
            threads: [
              { id: idOf(20), title: "Promoted 20", at: Date.UTC(2026, 11, 2, 0, 0, 0) },
              { id: idOf(10), title: "Chat 10", at: Date.UTC(2026, 11, 1, 0, 0, 10) },
              { id: idOf(8), title: "Chat 8", at: Date.UTC(2026, 11, 1, 0, 0, 8) },
            ],
            next: cursorOf(8),
            orderRev: 2,
          },
        };
      },
      3,
    );
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.value.mode).toBe("head_merged");
    expect(walkReqs[1]).toEqual({ limit: 3, includeCompanion: false });
    expect(merged.value.page.threads.map((t) => t.id)).toEqual([idOf(20), idOf(10), idOf(8), idOf(7)]);

    // M2: non-advancing cursor fails closed.
    const looped = await fetchNextCloudThreadsPage(
      initial,
      async () => ({ ok: true, value: { threads: [], next: cursorOf(8), orderRev: 1 } }),
      3,
    );
    expect(looped).toEqual({ ok: false, why: "failed" });

    // M5: limit > 200 clamps to 200 and caps walk to 1 page (<= 200 rows).
    const capReqs: { before?: string; limit: number; includeCompanion?: boolean }[] = [];
    let capStep = 0;
    const capped = await fetchNextCloudThreadsPage(
      initial,
      async (req) => {
        capReqs.push(req);
        capStep += 1;
        if (capStep === 1) return { ok: true, value: { threads: [], next: null, orderRev: 2 } };
        return {
          ok: true,
          value: {
            threads: [{ id: idOf(30), title: "Top", at: Date.UTC(2026, 11, 3, 0, 0, 0) }],
            next: cursorOf(30, Date.UTC(2026, 11, 3, 0, 0, 0)),
            orderRev: 2,
          },
        };
      },
      400,
    );
    expect(capped.ok).toBe(true);
    if (!capped.ok) return;
    expect(capped.value.mode).toBe("head_replaced");
    expect(capReqs).toEqual([
      { before: cursorOf(8), limit: 200 },
      { limit: 200, includeCompanion: false },
    ]);
  });

  it("resets spinner and exposes threadsMoreFailed when moreThreads throws, and persists only delta threads offline", async () => {
    const putBatches: string[][] = [];
    const offline = {
      status: async () => ({ ok: true as const, value: { on: true, bytes: 0 } }),
      turnOn: async () => ({ ok: true as const, value: { on: true, bytes: 0 } }),
      turnOff: async () => ({ ok: true as const, value: { on: false, bytes: 0 } }),
      clear: async () => ({ ok: true as const, value: { on: true, bytes: 0 } }),
      put: async (_scope: unknown, entries: readonly { kind: string; id: string }[]) => {
        putBatches.push(entries.filter((e) => e.kind === "thread").map((e) => e.id));
        return { ok: true as const, value: { on: true, bytes: 10 } };
      },
      read: async () => ({ ok: true as const, value: null }),
    };

    let page2Attempt = 0;
    const baseClient = cloudClient({
      async send(req): Promise<CloudAnswer> {
        if (req.path === "/v1/web/chat/threads" && req.query?.before) {
          return { status: 200, body: { threads: [wireThread(1)], next: null, orderRev: 1 } };
        }
        if (req.path === "/v1/web/chat/threads") {
          return { status: 200, body: { threads: [wireThread(3), wireThread(2)], next: cursorOf(2), orderRev: 1 } };
        }
        return { status: 200, body: { approvals: [] } };
      },
      async forget() {
        return true;
      },
    });
    const client = {
      ...baseClient,
      threads: async (shop: string, page?: { before?: string; limit?: number; includeCompanion?: boolean }) => {
        if (page?.before) {
          page2Attempt += 1;
          if (page2Attempt === 1) throw new Error("unexpected transport crash");
        }
        return baseClient.threads(shop, page);
      },
    };

    const { result } = renderHook(() =>
      useWorkspaceReads({
        client,
        workspace: OWNER,
        ended: () => {},
        offline,
        keepWords: { you: "You", manut: "Manut" },
        feedWords: null,
        reason: "r",
        skipCompanion: true,
        skipAsks: true,
      }),
    );

    await waitFor(() => expect(result.current.threads.state).toBe("ok"));
    await waitFor(() => expect(putBatches.length).toBe(1));
    expect(putBatches[0]).toEqual([idOf(3), idOf(2)]);

    // Throwing page 2 must NOT leave spinner stuck, keeps page 1 intact, and flags threadsMoreFailed.
    await act(async () => {
      expect(await result.current.moreThreads(1)).toBe(false);
    });
    expect(result.current.threadsLoadingMore).toBe(false);
    expect(result.current.threadsMoreFailed).toBe(true);
    expect(result.current.threads.state).toBe("ok");
    if (result.current.threads.state !== "ok") return;
    expect(result.current.threads.value.map((t) => t.id)).toEqual([idOf(3), idOf(2)]);

    // Retry succeeds, clears threadsMoreFailed, and writes ONLY the newly fetched delta (#1) to offline storage.
    await act(async () => {
      expect(await result.current.moreThreads(1)).toBe(true);
    });
    expect(result.current.threadsMoreFailed).toBe(false);
    expect(result.current.threadsLoadingMore).toBe(false);
    await waitFor(() => expect(putBatches.length).toBe(2));
    expect(putBatches[1]).toEqual([idOf(1)]);
  });
});
