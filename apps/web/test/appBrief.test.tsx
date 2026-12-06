// The morning brief's read on `/app/` (src/app/brief.ts, item 350a): the owned workspace's update feed, read once a sign-in
// through `webFeed`, never for a person who owns no workspace, and nothing shown when the read fails. Practice's world has a
// summary for the owned workspace and none for the one the practice person helps, as the API gives a summary to the owner
// alone.
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WebAnswer, WebShop } from "../src/api";
import { PRACTICE_SHOPS, practiceOwner } from "../src/api/practiceOwner";
import { useBriefFeed } from "../src/app/brief";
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
});
