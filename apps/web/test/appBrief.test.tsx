// The morning brief's read on `/app/` (src/app/brief.ts, item 350a): the owned workspace's update feed, read once a sign-in
// through `webFeed`, never for a person who owns no workspace, and nothing shown when the read fails. Practice's world has a
// summary for the owned workspace and none for the one the practice person helps, as the API gives a summary to the owner
// alone.
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WebAnswer, WebShop } from "../src/api";
import { PRACTICE_SHOPS, practiceOwner } from "../src/api/practiceOwner";
import { useBriefClock, useBriefFeed } from "../src/app/brief";
import { stubApi } from "./helpers";

const owned: WebShop = PRACTICE_SHOPS[0]!;
const helped: WebShop = PRACTICE_SHOPS[1]!;
const post = { id: "s-1", kind: "summary", member: "manut", at: "2026-12-06T01:00:00Z", opens: { page: "team" }, params: { day: "2026-12-05" }, text: "A quiet day." };

describe("the brief's feed read", () => {
  it("reads the owned workspace's feed once, and hands on its posts", async () => {
    const webFeed = vi.fn(async (): Promise<WebAnswer> => ({ status: 200, body: { posts: [post], next: null } }));
    const api = stubApi({ webFeed });
    const shops = [helped, owned];
    const { result, rerender } = renderHook(() => useBriefFeed(api, shops, true));
    await waitFor(() => expect(result.current.map((p) => p.id)).toEqual(["s-1"]));
    rerender();
    expect(webFeed).toHaveBeenCalledTimes(1);
    expect(webFeed).toHaveBeenCalledWith(owned.id);
    expect(result.current[0]!.text).toBe("A quiet day.");
  });

  it("reads nothing for a person who owns no workspace, signed out, or offline", async () => {
    const webFeed = vi.fn(async (): Promise<WebAnswer> => ({ status: 200, body: { posts: [post], next: null } }));
    const api = stubApi({ webFeed });
    renderHook(() => useBriefFeed(api, [helped], true));
    renderHook(() => useBriefFeed(api, null, true));
    renderHook(() => useBriefFeed(api, [owned], false));
    await new Promise((done) => setTimeout(done, 20));
    expect(webFeed).not.toHaveBeenCalled();
  });

  it("shows nothing when the read fails or is refused", async () => {
    const failing = stubApi({ webFeed: async () => Promise.reject(new Error("network")) });
    const refused = stubApi({ webFeed: async () => ({ status: 503, body: { error: "unavailable" } }) });
    const a = renderHook(() => useBriefFeed(failing, [owned], true));
    const b = renderHook(() => useBriefFeed(refused, [owned], true));
    await new Promise((done) => setTimeout(done, 20));
    expect(a.result.current).toEqual([]);
    expect(b.result.current).toEqual([]);
  });
});

describe("the brief's feed read, reaching and refreshing (CodeRabbit, #575)", () => {
  const shopsOwned = [owned];
  const filler = (n: number, from: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `j-${from + i}`, kind: "job.done", member: "nam", at: "2026-12-06T02:00:00Z", opens: { task: "t" }, params: { taskId: "t" } }));

  it("follows next until it reaches the summary a full page of newer posts pushed off the first page", async () => {
    const webFeed = vi.fn(async (_shop: string, page?: { before?: string }): Promise<WebAnswer> =>
      page?.before === undefined
        ? { status: 200, body: { posts: filler(50, 0), next: "c1" } }
        : { status: 200, body: { posts: [post], next: null } });
    const api = stubApi({ webFeed });
    const shops = [owned];
    const { result } = renderHook(() => useBriefFeed(api, shops, true));
    await waitFor(() => expect(result.current.some((p) => p.id === "s-1")).toBe(true));
    expect(webFeed).toHaveBeenNthCalledWith(2, owned.id, { before: "c1" });
  });

  it("keeps reading past the first summary, so the thread has the older ones too", async () => {
    const older = { ...post, id: "s-0", at: "2026-12-05T01:00:00Z" };
    const webFeed = vi.fn(async (_shop: string, page?: { before?: string }): Promise<WebAnswer> =>
      page?.before === undefined
        ? { status: 200, body: { posts: [post], next: "c1" } }
        : { status: 200, body: { posts: [older], next: null } });
    const api = stubApi({ webFeed });
    const { result } = renderHook(() => useBriefFeed(api, shopsOwned, true));
    await waitFor(() => expect(result.current.map((p) => p.id)).toEqual(["s-1", "s-0"]));
    expect(webFeed).toHaveBeenCalledTimes(2);
  });

  it("keeps the earlier read when a later page of a refresh is refused", async () => {
    let second: WebAnswer = { status: 200, body: { posts: [], next: null } };
    let tick = 0;
    const webFeed = vi.fn(async (_shop: string, page?: { before?: string }): Promise<WebAnswer> => {
      if (page?.before !== undefined) return second;
      return tick === 0 ? { status: 200, body: { posts: [post], next: null } } : { status: 200, body: { posts: filler(50, 0), next: "c1" } };
    });
    const api = stubApi({ webFeed });
    const { result, rerender } = renderHook(({ n }) => useBriefFeed(api, shopsOwned, true, n), { initialProps: { n: 0 } });
    await waitFor(() => expect(result.current.map((p) => p.id)).toEqual(["s-1"]));
    tick = 1;
    second = { status: 503, body: { error: "unavailable" } };
    rerender({ n: 1 });
    await waitFor(() => expect(webFeed).toHaveBeenCalledTimes(3));
    expect(result.current.map((p) => p.id)).toEqual(["s-1"]);
  });

  it("stops after ten pages when no summary is there", async () => {
    const webFeed = vi.fn(async (): Promise<WebAnswer> => ({ status: 200, body: { posts: filler(1, 0), next: "more" } }));
    const api = stubApi({ webFeed });
    const shops = [owned];
    const { result } = renderHook(() => useBriefFeed(api, shops, true));
    await waitFor(() => expect(result.current).toHaveLength(10));
    expect(webFeed).toHaveBeenCalledTimes(10);
  });

  it("reads again when the app refreshes, so a summary published after it opened arrives, and keeps the old read when that fails", async () => {
    let answer: WebAnswer = { status: 200, body: { posts: [], next: null } };
    const webFeed = vi.fn(async (): Promise<WebAnswer> => answer);
    const api = stubApi({ webFeed });
    const { result, rerender } = renderHook(({ tick }) => useBriefFeed(api, shopsOwned, true, tick), { initialProps: { tick: 0 } });
    await waitFor(() => expect(webFeed).toHaveBeenCalledTimes(1));
    answer = { status: 200, body: { posts: [post], next: null } };
    rerender({ tick: 1 });
    await waitFor(() => expect(result.current.map((p) => p.id)).toEqual(["s-1"]));
    answer = { status: 503, body: { error: "unavailable" } };
    rerender({ tick: 2 });
    await waitFor(() => expect(webFeed).toHaveBeenCalledTimes(3));
    expect(result.current.map((p) => p.id)).toEqual(["s-1"]);
  });

  it("drops the read when the sign-in ends, so the same workspace signed into again is read afresh", async () => {
    let answer: WebAnswer = { status: 200, body: { posts: [], next: null } };
    const webFeed = vi.fn(async (): Promise<WebAnswer> => answer);
    const api = stubApi({ webFeed });
    const { result, rerender } = renderHook(({ shops }: { shops: readonly WebShop[] | null }) => useBriefFeed(api, shops, true), { initialProps: { shops: shopsOwned as readonly WebShop[] | null } });
    await waitFor(() => expect(webFeed).toHaveBeenCalledTimes(1));
    rerender({ shops: null });
    answer = { status: 200, body: { posts: [post], next: null } };
    rerender({ shops: shopsOwned });
    await waitFor(() => expect(result.current.map((p) => p.id)).toEqual(["s-1"]));
    expect(webFeed).toHaveBeenCalledTimes(2);
  });
});

describe("practice's feed", () => {
  it("has this morning's summary for the owned workspace, saying it is practice, and none for the helped one", async () => {
    const world = await practiceOwner(() => Date.parse("2026-12-06T03:00:00Z"));
    const mine = (await world.feed(owned.id)).body as { posts: { kind: string; text?: string }[] };
    const theirs = (await world.feed(helped.id)).body as { posts: { kind: string }[] };
    const brief = mine.posts.find((p) => p.kind === "summary");
    expect(brief?.text).toMatch(/^Practice summary:/);
    expect(theirs.posts.some((p) => p.kind === "summary")).toBe(false);
    expect((await world.feed("someone-else")).status).toBe(403);
  });

  it("keeps its posts newest first, the job before the older summary (CodeRabbit, #575)", async () => {
    const world = await practiceOwner(() => Date.parse("2026-12-06T03:00:00Z"));
    const mine = (await world.feed(owned.id)).body as { posts: { at: string }[] };
    const times = mine.posts.map((p) => Date.parse(p.at));
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });
});

describe("the brief's clock (CodeRabbit, #575)", () => {
  it("moves on by its own timer, with no network refresh, so an offline page still expires the card", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-06T00:00:00Z"));
      const { result } = renderHook(() => useBriefClock(1000));
      const first = result.current;
      act(() => {
        vi.advanceTimersByTime(25 * 3600_000);
      });
      expect(result.current - first).toBeGreaterThanOrEqual(25 * 3600_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves on when the page comes back into view", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-06T00:00:00Z"));
      const { result } = renderHook(() => useBriefClock(3_600_000));
      const first = result.current;
      vi.setSystemTime(new Date("2026-12-07T05:00:00Z"));
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(result.current).toBeGreaterThan(first);
    } finally {
      vi.useRealTimers();
    }
  });
});
