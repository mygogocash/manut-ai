// Settings › Permission on the connected runtime (consent.ts), through the real host and session over a fake API: the consent read
// with the owner's session of the shop the switcher shows, a shop the person helps at refused with nothing sent, given and taken
// back with a PUT of exactly `{ enabled }` to the shop it was read for, answers read field by field, and nothing sent while only a
// kept read of the shop is shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { ShopCache } from "./cache";
import { CONSENT_PATH, decodeConsent } from "./consent";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  fakeApi,
  iso,
  memoryCacheStore,
  memoryVault,
  ORIGIN,
  serveShop,
  serveShops,
  SHOP_A,
  SHOP_B,
  shopToken,
  storedSession,
  T0,
  useMicrotaskCrypto,
  type FakeAnswer,
  type FakeApi,
  type Recorded,
  type ServedShops,
  type ShopJson,
} from "./testkit";

const NOW = T0 + 600_000;
/** A second shop the person owns, so a change can be told to go to the shop it was read for and not the one shown now. */
const SHOP_C: ShopJson = { id: "pilot:shop-c", name: "Khao Tom Fon", ownerName: "Fon", role: "owner" };
const OWNER_A = shopToken(SHOP_A.id, "owner");
const OWNER_C = shopToken(SHOP_C.id, "owner");

/** What the fake API keeps of each shop's consent, and answers, as apps/api does: a shop session for its own shop, a helper's
 *  refused `owner_only` on both routes, a record that was never written read as `{ cloudWork: false }`, and a PUT that takes
 *  exactly a true or false `enabled` and answers what it wrote. */
function serveConsent(api: FakeApi, served: ServedShops | null, over: { get?: () => FakeAnswer | null; put?: () => FakeAnswer | null } = {}) {
  const kept = new Map<string, { cloudWork: boolean; updatedAt: string }>();
  const held = (req: Recorded) => (req.bearer ? served?.tokens.get(req.bearer) : undefined);
  const owned = (req: Recorded, answer: (shop: string) => FakeAnswer): FakeAnswer => {
    const who = held(req);
    if (!who || served?.refused.has(req.bearer!)) return { status: 401, json: { error: "unauthorized" } };
    return who.role === "owner" ? answer(who.shop) : { status: 403, json: { error: "owner_only" } };
  };
  api
    .on("GET", CONSENT_PATH, (req) => owned(req, (shop) => over.get?.() ?? { status: 200, json: kept.get(shop) ?? { cloudWork: false } }))
    .on("PUT", CONSENT_PATH, (req) =>
      owned(req, (shop) => {
        const body = req.body as Record<string, unknown> | null;
        if (!body || Object.keys(body).join() !== "enabled" || typeof body.enabled !== "boolean") return { status: 400, json: { error: "invalid_request" } };
        const set = over.put?.();
        if (set) return set;
        const record = { cloudWork: body.enabled, updatedAt: iso(Date.now()) };
        kept.set(shop, record);
        return { status: 200, json: record };
      }),
    );
  return kept;
}

/** The connected runtime as the app runs it, for a person in shops A and C (owned) and B (helped), or in none. */
async function setup(opts: { shops: boolean; get?: () => FakeAnswer | null; put?: () => FakeAnswer | null }) {
  const api = fakeApi();
  const served = opts.shops ? serveShops(api, [SHOP_A, SHOP_B, SHOP_C]) : null;
  if (!opts.shops) serveShop(api).on("GET", "/v1/shops", { status: 200, json: { shops: [] } });
  const kept = serveConsent(api, served, opts);
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)) });
  const host = new HttpHost({ session, cache: new ShopCache(memoryCacheStore()) });
  const rt = new HttpRuntime(host);
  await rt.connect();
  return { api, kept, host, ask: rt.request.bind(rt) };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  // the kept read is sealed, and Node's Web Crypto finishes on its thread pool, which the fake clock never waits for
  useMicrotaskCrypto();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("reading the shop's consent", () => {
  it("reads the shop the switcher shows with that shop's own owner session, and a shop never answered as no consent", async () => {
    const { api, kept, ask } = await setup({ shops: true });
    expect(await ask("consent.read", {})).toEqual({ shop: SHOP_A.id, cloudWork: false, at: null });
    kept.set(SHOP_A.id, { cloudWork: true, updatedAt: iso(T0 - 86_400_000) });
    expect(await ask("consent.read", {})).toEqual({ shop: SHOP_A.id, cloudWork: true, at: (T0 - 86_400_000) / 1000 });
    expect(api.to("GET", CONSENT_PATH).map((c) => c.bearer)).toEqual([OWNER_A, OWNER_A]);
  });

  it("refuses a shop the person helps at, and a person in no shops, with nothing sent", async () => {
    const { api, ask } = await setup({ shops: true });
    await ask("shops.switch", { shop: SHOP_B.id });
    expect(await refusal(ask("consent.read", {}))).toEqual({ code: "owner_only", message: t("consent.err.ownerOnly") });
    expect(api.to("GET", CONSENT_PATH)).toEqual([]);
    const none = await setup({ shops: false });
    expect(await refusal(none.ask("consent.read", {}))).toEqual({ code: "no_shop", message: t("consent.err.noShop") });
    expect(none.api.to("GET", CONSENT_PATH)).toEqual([]);
  });

  it("says the API's own refusal of a helper's session in the same words, should the list be out of date", async () => {
    const { ask } = await setup({ shops: true, get: () => ({ status: 403, json: { error: "owner_only" } }) });
    expect(await refusal(ask("consent.read", {}))).toEqual({ code: "owner_only", message: t("consent.err.ownerOnly") });
  });

  it("shows nothing on a guess: an answer that is not the route's is unreadable, and a 5xx says it could not be read", async () => {
    let answer: FakeAnswer = { status: 200, json: {} };
    const { ask } = await setup({ shops: true, get: () => answer });
    for (const json of [{ cloudWork: "yes" }, { cloudWork: true }, { cloudWork: false, updatedAt: "soon" }, { enabled: true }, "allowed", null]) {
      answer = { status: 200, json };
      expect(await refusal(ask("consent.read", {})), JSON.stringify(json)).toEqual({ code: "unavailable", message: t("consent.err.unreadable") });
    }
    for (const failed of [{ status: 503, json: { error: "consent_unavailable" } }, { status: 502, text: "bad gateway" }] as FakeAnswer[]) {
      answer = failed;
      expect(await refusal(ask("consent.read", {}))).toEqual({ code: "unavailable", message: t("consent.err.unavailable") });
    }
  });
});

describe("giving and taking back the consent", () => {
  it("gives it and takes it back with a PUT of exactly { enabled } and the owner's session, and answers what the API then keeps", async () => {
    const { api, ask } = await setup({ shops: true });
    vi.setSystemTime(NOW + 5_000);
    expect(await ask("consent.set", { shop: SHOP_A.id, cloudWork: true })).toEqual({ shop: SHOP_A.id, cloudWork: true, at: (NOW + 5_000) / 1000 });
    vi.setSystemTime(NOW + 9_000);
    expect(await ask("consent.set", { shop: SHOP_A.id, cloudWork: false })).toEqual({ shop: SHOP_A.id, cloudWork: false, at: (NOW + 9_000) / 1000 });
    expect(api.to("PUT", CONSENT_PATH).map((c) => [c.bearer, c.body])).toEqual([
      [OWNER_A, { enabled: true }],
      [OWNER_A, { enabled: false }],
    ]);
    expect(await ask("consent.read", {})).toEqual({ shop: SHOP_A.id, cloudWork: false, at: (NOW + 9_000) / 1000 });
  });

  it("changes the shop it was read for, with that shop's session, even when the switcher shows another shop now", async () => {
    const { api, ask, kept } = await setup({ shops: true });
    await ask("shops.switch", { shop: SHOP_C.id });
    await ask("consent.set", { shop: SHOP_A.id, cloudWork: true });
    expect(api.to("PUT", CONSENT_PATH).map((c) => c.bearer)).toEqual([OWNER_A]);
    expect(kept.get(SHOP_A.id)?.cloudWork).toBe(true);
    expect(kept.has(SHOP_C.id)).toBe(false);
    expect(await ask("consent.read", {})).toEqual({ shop: SHOP_C.id, cloudWork: false, at: null });
    expect(api.to("GET", CONSENT_PATH).map((c) => c.bearer)).toEqual([OWNER_C]);
  });

  it("is refused, with nothing sent, for a shop the person helps at, a shop that is not theirs, and anything but true or false", async () => {
    const { api, ask } = await setup({ shops: true });
    expect(await refusal(ask("consent.set", { shop: SHOP_B.id, cloudWork: false }))).toEqual({ code: "owner_only", message: t("consent.err.ownerOnly") });
    expect((await refusal(ask("consent.set", { shop: "pilot:elsewhere", cloudWork: false })))?.code).toBe("not_found");
    for (const cloudWork of ["false", 0, null, undefined]) {
      const out = await refusal(ask("consent.set", { shop: SHOP_A.id, cloudWork: cloudWork as unknown as boolean }));
      expect(out, String(cloudWork)).toEqual({ code: "invalid_request", message: t("rt.change.refused") });
    }
    expect(api.to("PUT", CONSENT_PATH)).toEqual([]);
  });

  it("does not show a change as done when the answer does not say what was asked, or when no answer came", async () => {
    let answer: FakeAnswer | null = null;
    const { ask } = await setup({ shops: true, put: () => answer });
    answer = { status: 200, json: { cloudWork: true, updatedAt: iso(NOW) } };
    expect(await refusal(ask("consent.set", { shop: SHOP_A.id, cloudWork: false }))).toEqual({ code: "unavailable", message: t("rt.change.unreadable") });
    answer = { status: 200, json: { ok: true } };
    expect(await refusal(ask("consent.set", { shop: SHOP_A.id, cloudWork: true }))).toEqual({ code: "unavailable", message: t("rt.change.unreadable") });
    answer = { status: 503, json: { error: "consent_unavailable" } };
    expect(await refusal(ask("consent.set", { shop: SHOP_A.id, cloudWork: true }))).toEqual({ code: "unavailable", message: t("rt.change.noReply") });
    answer = { status: 400, json: { error: "invalid_request" } };
    expect(await refusal(ask("consent.set", { shop: SHOP_A.id, cloudWork: true }))).toEqual({ code: "invalid_request", message: t("rt.change.refused") });
  });

  it("sends nothing while only a kept read of the shop is shown", async () => {
    const { api, ask, host } = await setup({ shops: true });
    host.cache = { kind: "showing", at: NOW - 60_000 };
    const before = api.calls.length;
    expect(await refusal(ask("consent.read", {}))).toEqual({ code: "offline", message: t("rt.offline") });
    expect(await refusal(ask("consent.set", { shop: SHOP_A.id, cloudWork: false }))).toEqual({ code: "offline", message: t("rt.offline") });
    expect(api.calls.length).toBe(before);
  });
});

describe("the answer, read field by field", () => {
  it("takes the route's two shapes and nothing else", () => {
    expect(decodeConsent({ cloudWork: false })).toEqual({ cloudWork: false, at: null });
    expect(decodeConsent({ cloudWork: true, updatedAt: "2026-12-03T10:00:00.000Z" })).toEqual({ cloudWork: true, at: Date.parse("2026-12-03T10:00:00.000Z") / 1000 });
    expect(decodeConsent({ cloudWork: false, updatedAt: "2026-12-03T10:00:00.000Z" })).toEqual({ cloudWork: false, at: Date.parse("2026-12-03T10:00:00.000Z") / 1000 });
    for (const bad of [{ cloudWork: true }, { cloudWork: 1 }, { cloudWork: false, updatedAt: 5 }, { cloudWork: true, updatedAt: "" }, [], "x", null, undefined]) {
      expect(decodeConsent(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});
