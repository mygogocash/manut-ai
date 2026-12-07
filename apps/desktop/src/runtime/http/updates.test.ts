// Manut's update feed on the connected runtime (updates.ts; docs/pilot-api.md, "Manut's updates"): the viewed shop's posts read with
// that shop's own session, an older page asked for by the id the API gave, and an answer read field by field, so a post this build
// cannot read, or any words that came with one, never reach the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { summaryLanguageOf } from "../updates";
import { ShopCache } from "./cache";
import { decodeFeed, decodePost, decodeSummary, FEED_PATH, SUMMARY_PATH } from "./updates";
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

// Manut's daily summary (item 333b): the owner's switch read and set with the shop's own owner session, never asked for in a shop the
// person only helps at, and a summary post's own words kept while every other kind still carries none.
describe("the daily summary", () => {
  const SWITCH = { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", updatedAt: null, maxDailySatang: 2 };

  it("reads and sets the owner's switch with the owner's own session", async () => {
    const { api, req } = await opened();
    api.on("GET", SUMMARY_PATH, { status: 200, json: SWITCH });
    expect(await req("updates.summary", {})).toEqual({ shop: SHOP_A.id,
      summary: { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 } });
    api.on("POST", SUMMARY_PATH, { status: 200, json: { ...SWITCH, on: true, hour: 19 } });
    expect(await req("updates.setSummary", { shop: SHOP_A.id, on: true, hour: 19, minute: 0 })).toMatchObject({ shop: SHOP_A.id,
      summary: { on: true, hour: 19 } });
    const sent = api.to("POST", SUMMARY_PATH);
    expect(sent.map((c) => [c.bearer, c.body])).toEqual([[shopToken(SHOP_A.id, "owner"), { on: true, hour: 19, minute: 0 }]]);
  });

  it("passes the language the app names on to the API, and names none when the app names none", async () => {
    const { api, req } = await opened();
    api.on("POST", SUMMARY_PATH, { status: 200, json: { ...SWITCH, on: true, language: "ko" } });
    await req("updates.setSummary", { shop: SHOP_A.id, on: true, language: "ko" });
    expect(api.to("POST", SUMMARY_PATH).map((c) => c.body)).toEqual([{ on: true, language: "ko" }]);
  });

  it("maps each of the app's languages to the summary's own, and any other to English", () => {
    for (const l of ["en", "ja", "ko", "zh"]) expect(summaryLanguageOf(l)).toBe(l);
    expect(["th", "fr", "", "constructor"].map(summaryLanguageOf)).toEqual(["th", "en", "en", "en"]);
  });

  it("sends no switch value for an edit of the hour alone, so a stale read cannot turn the summary on", async () => {
    const { api, req } = await opened();
    api.on("POST", SUMMARY_PATH, { status: 200, json: { ...SWITCH, hour: 9 } });
    await req("updates.setSummary", { shop: SHOP_A.id, hour: 9, minute: 0 });
    expect(api.to("POST", SUMMARY_PATH).map((c) => c.body)).toEqual([{ hour: 9, minute: 0 }]);
  });

  it("refuses a write for a shop that is no longer the one on screen, before anything is sent", async () => {
    const { api, req } = await opened();
    await req("shops.switch", { shop: SHOP_B.id });
    // The owner clicked on shop A's card, and the switcher moved to B before the host read the request.
    expect(await refusal(req("updates.setSummary", { shop: SHOP_A.id, on: true }))).toMatchObject({ code: "no_shop" });
    expect(api.to("POST", SUMMARY_PATH)).toEqual([]);
  });

  it("shows a helper nothing of it, and asks the API nothing for them", async () => {
    const { api, req } = await opened();
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await req("updates.summary", {})).toEqual({ shop: SHOP_B.id, summary: null });
    expect(await refusal(req("updates.setSummary", { shop: SHOP_B.id, on: true }))).toMatchObject({ code: "owner_only" });
    expect(api.to("GET", SUMMARY_PATH)).toEqual([]);
    expect(api.to("POST", SUMMARY_PATH)).toEqual([]);
  });

  it("says when the switch cannot be read or set", async () => {
    const { api, req } = await opened();
    api.on("GET", SUMMARY_PATH, { status: 503, json: { error: "summary_unavailable" } });
    expect(await refusal(req("updates.summary", {}))).toMatchObject({ code: "unavailable" });
    api.on("POST", SUMMARY_PATH, { status: 200, json: { on: "yes" } });
    expect(await refusal(req("updates.setSummary", { shop: SHOP_A.id, on: true }))).toMatchObject({ code: "unavailable" });
    expect(decodeSummary({ ...SWITCH, maxDailySatang: -1, language: "fr" })).toMatchObject({ maxDailySatang: null, language: "en" });
  });

  it("keeps a summary's words, and only a summary's", () => {
    const summary = { ...POST, kind: "summary", member: "manut", opens: { page: "team" }, params: { day: "2026-12-04" },
      text: "A calm day: two jobs done." };
    expect(decodePost(summary)).toMatchObject({ kind: "summary", text: "A calm day: two jobs done.", params: {} });
    expect(decodePost({ ...summary, text: "" })).toBeNull();
    expect(decodePost({ ...POST, text: "Khun Nok wants 3 bags" })).not.toHaveProperty("text");
    expect(decodePost({ ...POST, kind: "summary.skipped", member: "manut", opens: { page: "budget" },
      params: { reason: "budget_used", month: "2026-12" } })).toMatchObject({ kind: "summary.skipped" });
  });
});
