// Manut's update feed on the connected runtime (updates.ts; docs/pilot-api.md, "Manut's updates"): the viewed shop's posts read with
// that shop's own session, an older page asked for by the id the API gave, and an answer read field by field, so a post this build
// cannot read, or any words that came with one, never reach the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { ShopCache } from "./cache";
import { decodeFeed, decodePost, FEED_PATH } from "./updates";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import { fakeApi, memoryCacheStore, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession, T0, useMicrotaskCrypto } from "./testkit";

const NOW = T0 + 600_000;
const AT = new Date(NOW - 60_000).toISOString();
const POST = { id: "upd-1", kind: "job.done", member: "ton", at: AT, opens: { task: "worker-task-1" }, params: { taskId: "worker-task-1" } };

async function opened() {
  const api = fakeApi();
  serveShops(api, [SHOP_A, SHOP_B], {}, () => NOW);
  const cache = new ShopCache(memoryCacheStore());
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const rt = new HttpRuntime(new HttpHost({ session, cache }));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, req };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});
afterEach(() => vi.useRealTimers());

describe("reading the feed", () => {
  it("reads the viewed shop's posts with its own session, and an older page by the id the API gave", async () => {
    const { api, req } = await opened();
    api.on("GET", FEED_PATH, { status: 200, json: { posts: [POST], next: "upd-1" } }, { status: 200, json: { posts: [], next: null } });
    expect(await req("updates.list", {})).toEqual({ shop: SHOP_A.id, next: "upd-1",
      posts: [{ ...POST, at: NOW - 60_000 }] });
    expect(await req("updates.list", { before: "upd-1" })).toEqual({ shop: SHOP_A.id, posts: [], next: null });
    const sent = api.to("GET", FEED_PATH).map((c) => [new URL(c.url).search, c.bearer]);
    expect(sent).toEqual([["?limit=50", shopToken(SHOP_A.id, "owner")], ["?limit=50&before=upd-1", shopToken(SHOP_A.id, "owner")]]);
  });

  it("reads a shop the person helps at with that shop's helper session, and leaves what the API decides to it", async () => {
    const { api, req } = await opened();
    await req("shops.switch", { shop: SHOP_B.id });
    api.on("GET", FEED_PATH, { status: 200, json: { posts: [], next: null } });
    expect(await req("updates.list", {})).toEqual({ shop: SHOP_B.id, posts: [], next: null });
    expect(api.to("GET", FEED_PATH).map((c) => c.bearer)).toEqual([shopToken(SHOP_B.id, "helper")]);
  });

  it("says when the feed cannot be read, and refuses an older page id it would not send", async () => {
    const { api, req } = await opened();
    api.on("GET", FEED_PATH, { status: 503, json: { error: "updates_unavailable" } });
    expect(await refusal(req("updates.list", {}))).toEqual({ code: "unavailable", message: t("mfeed.err.unavailable") });
    api.on("GET", FEED_PATH, { status: 200, json: { items: [] } });
    expect(await refusal(req("updates.list", {}))).toEqual({ code: "unavailable", message: t("mfeed.err.unavailable") });
    const before = api.calls.length;
    expect(await refusal(req("updates.list", { before: "a b/../c" }))).toMatchObject({ code: "invalid_request" });
    expect(api.calls.length).toBe(before);
  });
});

describe("reading a post", () => {
  it("keeps only counts and ids in its params, and leaves out a post it cannot read", () => {
    const worded = decodePost({ ...POST, params: { taskId: "worker-task-1", count: 2, note: "Khun Nok wants 3 bags", ratio: 0.5 } });
    expect(worded?.params).toEqual({ taskId: "worker-task-1", count: 2 });
    for (const bad of [{ ...POST, kind: "chat.said" }, { ...POST, member: "stranger" }, { ...POST, at: "soon" }, { ...POST, opens: { url: "https://x" } }, null]) {
      expect(decodePost(bad)).toBeNull();
    }
    expect(decodeFeed({ posts: [POST, { ...POST, kind: "chat.said" }], next: 7 })).toEqual({ posts: [decodePost(POST)], next: null });
    expect(decodeFeed({ posts: "none" })).toBeNull();
  });
});
