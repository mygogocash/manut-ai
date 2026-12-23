// CodeRabbit on #575 (item 350a): the phone's feed read follows `next`, so a summary a busy day pushed past the first page is
// still read, and the feed card shows the summary the brief card opens to even when five newer posts precede it.
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { offlineFeedPosts } from "../src/cloud/useWorkspaceReads";
import type { OfflineStore } from "../src/offline/model";
import { cloudClient, FEED_MAX_PAGES, keepRead, offlineErasing, useWorkspaceReads, type CloudReply, type CloudRequest, type CloudWorkspace, type FeedPost, type FeedWords } from "../src";
import { FeedCard } from "../src/cloud/CloudPages";
import { cloudReadsEn } from "../src/strings/cloudReads";
import { phoneStrings } from "./words";

const OWNER: CloudWorkspace = { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const WORDS = {
  "mfeed.title": "Updates",
  "mfeed.empty": "All caught up.",
  "mfeed.failed": "Couldn't load updates",
  "mfeed.retry": "Try again",
  "mfeed.loading": "Loading updates",
  "mfeed.kind.job.done": "{who} finished a job.",
} as unknown as FeedWords;
const iso = (n: number) => new Date(Date.UTC(2026, 11, 5, 3, 0, 0) - n * 1000).toISOString();
const job = (n: number) => ({ id: `p${n}`, kind: "job.done", member: "manut", at: iso(n), params: {} });
const summary = { id: "sum1", kind: "summary", member: "manut", at: iso(500), text: "Yesterday went well.", params: {} };

/** A feed of `pages` pages: page 0 and on hold jobs, the summary on the last, `next` leading to the following page. */
function feedRoutes(pages: number, failFrom = Infinity) {
  const asked: (string | undefined)[] = [];
  const client = cloudClient({
    send: async (r: CloudRequest): Promise<CloudReply> => {
      if (r.path !== "/v1/web/feed") return { status: 200, body: { approvals: [], threads: [], posts: [], next: null } };
      asked.push(r.query?.before);
      const page = r.query?.before ? Number(r.query.before.slice(1)) : 0;
      if (page >= failFrom) return { status: 500, body: {} };
      const last = page === pages - 1;
      const posts = last ? [job(page * 10), summary] : [job(page * 10)];
      return { status: 200, body: { posts, next: last ? null : `n${page + 1}` } };
    },
    forget: async () => true,
  });
  return { client, asked };
}

const readsOf = (client: ReturnType<typeof cloudClient>) =>
  renderHook(() => useWorkspaceReads({ client, workspace: OWNER, ended: () => undefined, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: WORDS, reason: "r" }));

describe("the phone's feed read follows next", () => {
  it("drops the last workspace's feed when the next one reads none (CodeRabbit on #766)", async () => {
    const { client } = feedRoutes(1);
    const initialProps: { ws: typeof OWNER; words: typeof WORDS | null } = { ws: OWNER, words: WORDS };
    const hook = renderHook(
      ({ ws, words }: { ws: typeof OWNER; words: typeof WORDS | null }) =>
        useWorkspaceReads({ client, workspace: ws, ended: () => undefined, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: words, reason: "r" }),
      { initialProps },
    );
    await waitFor(() => expect(hook.result.current.feed.state).toBe("ok"));
    hook.rerender({ ws: { ...OWNER, id: "t_other" }, words: null });
    await waitFor(() => expect(hook.result.current.feed.state).toBe("none"));
    expect(hook.result.current.feedPartial).toBe(false);
  });

  it("reads past the first page to a summary five pages down", async () => {
    const { client, asked } = feedRoutes(5);
    const hook = readsOf(client);
    await waitFor(() => expect(hook.result.current.feed.state).toBe("ok"));
    const feed = hook.result.current.feed;
    expect(feed.state === "ok" && feed.value.some((p) => p.id === "sum1")).toBe(true);
    expect(asked).toEqual([undefined, "n1", "n2", "n3", "n4"]);
  });

  it("stops at the page bound on a feed that never ends", async () => {
    const asked: number[] = [];
    const client = cloudClient({
      send: async (r) => {
        if (r.path !== "/v1/web/feed") return { status: 200, body: { approvals: [], threads: [], posts: [], next: null } };
        asked.push(asked.length);
        return { status: 200, body: { posts: [job(asked.length)], next: `n${asked.length}` } };
      },
      forget: async () => true,
    });
    const hook = readsOf(client);
    await waitFor(() => expect(hook.result.current.feed.state).toBe("ok"));
    expect(asked.length).toBe(FEED_MAX_PAGES);
  });

  it("keeps the posts already read when a later page fails, and fails when the first does", async () => {
    const later = readsOf(feedRoutes(5, 2).client);
    await waitFor(() => expect(later.result.current.feed.state).toBe("ok"));
    const kept = later.result.current.feed;
    expect(kept.state === "ok" && kept.value.map((p) => p.id)).toEqual(["p0", "p10"]);
    expect(later.result.current.feedPartial).toBe(true);
    const whole = readsOf(feedRoutes(2).client);
    await waitFor(() => expect(whole.result.current.feed.state).toBe("ok"));
    expect(whole.result.current.feedPartial).toBe(false);
    const first = readsOf(feedRoutes(5, 0).client);
    await waitFor(() => expect(first.result.current.feed.state).toBe("failed"));
  });
});

describe("the feed card shows the post the brief opens to", () => {
  const s = phoneStrings();
  const posts = [1, 2, 3, 4, 5].map((n): FeedPost => ({ id: `p${n}`, kind: "job.done", member: "manut", at: 1_000 - n, count: null, hours: null, percent: null, opens: null, text: null })).concat([
    { id: "sum1", kind: "summary", member: "manut", at: 1, count: null, hours: null, percent: null, opens: null, text: "Yesterday went well." },
  ]);
  const draw = (pinned?: string) =>
    render(<FeedCard feed={{ state: "ok", value: posts }} words={WORDS} w={cloudReadsEn} s={s} now={2_000} retry={() => undefined} pinned={pinned} />);

  it("adds the pinned summary after the five newest", () => {
    draw("sum1");
    expect(screen.getByText("Yesterday went well.")).toBeTruthy();
    expect(screen.getByTestId("feed-list").children.length).toBe(6);
  });

  it("shows five lines when nothing is pinned", () => {
    draw();
    expect(screen.queryByText("Yesterday went well.")).toBeNull();
    expect(screen.getByTestId("feed-list").children.length).toBe(5);
  });
});

describe("a later page failing leaves Retry on the card", () => {
  const s = phoneStrings();
  const posts = [{ id: "p1", kind: "job.done", member: "manut", at: 1, count: null, hours: null, percent: null, opens: null, text: null } as FeedPost];
  it("draws the posts and Try again when the read is partial, and no Try again when it is whole", () => {
    const retry = vi.fn();
    const { rerender } = render(<FeedCard feed={{ state: "ok", value: posts }} words={WORDS} w={cloudReadsEn} s={s} now={2_000} retry={retry} partial />);
    expect(screen.getByTestId("feed-list").children.length).toBe(1);
    screen.getByTestId("cloud-read-retry").click();
    expect(retry).toHaveBeenCalledTimes(1);
    rerender(<FeedCard feed={{ state: "ok", value: posts }} words={WORDS} w={cloudReadsEn} s={s} now={2_000} retry={retry} />);
    expect(screen.queryByTestId("feed-partial")).toBeNull();
  });
});

describe("the offline copy keeps a summary found beyond the first page", () => {
  const post = (id: string, kind = "job.done") => ({ id, kind, member: "manut", at: 1, count: null, hours: null, percent: null, opens: null, text: null }) as FeedPost;
  it("keeps the newest 50 and the later summaries, each id once", () => {
    const all = [...Array.from({ length: 60 }, (_, n) => post(`p${n}`)), post("sum1", "summary"), post("p3", "summary")];
    const kept = offlineFeedPosts(all).map((p) => p.id);
    expect(kept.length).toBe(51);
    expect(kept.slice(0, 50)).toEqual(all.slice(0, 50).map((p) => p.id));
    expect(kept.at(-1)).toBe("sum1");
    expect(new Set(kept).size).toBe(kept.length);
  });
});

describe("an erase that came while the feed walked stops the write", () => {
  const storeOf = () => {
    const put = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const store = { status: async () => ({ ok: true as const, value: { on: true, bytes: 0 } }), put } as unknown as OfflineStore;
    return { store, put };
  };
  const read = { threads: [{ id: "t", title: "T", at: 1 }], messages: [], feed: [] };
  it("keepRead given the count from before the walk writes nothing once an erase has come", async () => {
    const { store, put } = storeOf();
    const since = (await import("../src/offline/model")).offlineErasures(store);
    offlineErasing(store);
    const scope = { person: "o-1", workspace: "t_1" };
    expect(await keepRead(store, scope, read, 1, "r", since)).toBe(false);
    expect(put).not.toHaveBeenCalled();
    expect(await keepRead(store, scope, read, 1, "r")).toBe(true);
  });

  it("the hook writes nothing for a feed whose walk was overtaken by a sign-out erase", async () => {
    const { store, put } = storeOf();
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/feed") {
          offlineErasing(store);
          return { status: 200, body: { posts: [job(1)], next: null } };
        }
        return { status: 200, body: { approvals: [], threads: [], posts: [], next: null } };
      },
      forget: async () => true,
    });
    const hook = renderHook(() => useWorkspaceReads({ client, workspace: { ...OWNER, role: "helper" }, ended: () => undefined, offline: store, keepWords: { you: "You", manut: "Manut" }, feedWords: WORDS, reason: "r" }));
    await waitFor(() => expect(hook.result.current.feed.state).toBe("ok"));
    await new Promise((r) => setTimeout(r, 20));
    expect(put).not.toHaveBeenCalled();
  });
});
