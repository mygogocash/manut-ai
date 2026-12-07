// The side menu's budget pill on the connected runtime (budget.ts, item 247b), through the real host and session over a fake API:
// the month read with the session of the shop the switcher shows, a helper's session sent as it is with the API's refusal passed
// on, a person in no shops refused with nothing sent, answers read field by field as whole satang, and nothing sent while only a
// kept read of the shop is shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { BUDGET_PATH, decodeBudget } from "./budget";
import { ShopCache } from "./cache";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  fakeApi,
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
  type Recorded,
  type ServedShops,
} from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const MONTH = { month: "2026-12", capSatang: 30_000, spentSatang: 18_600, heldSatang: 120, remainingSatang: 11_280 };

/** The connected runtime as the app runs it, for a person in shop A (owned) and B (helped), or in none. The fake API answers
 *  the owner's session with `MONTH` (or `over`), and a helper's as the real route does when the owner has not let them see
 *  sales. */
async function setup(opts: { shops: boolean; over?: () => FakeAnswer | null }) {
  const api = fakeApi();
  const served: ServedShops | null = opts.shops ? serveShops(api, [SHOP_A, SHOP_B]) : null;
  if (!opts.shops) serveShop(api).on("GET", "/v1/shops", { status: 200, json: { shops: [] } });
  api.on("GET", BUDGET_PATH, (req: Recorded) => {
    const who = req.bearer ? served?.tokens.get(req.bearer) : undefined;
    if (!who) return { status: 404, json: { error: "not_found" } };
    if (who.role !== "owner") return { status: 403, json: { error: "owner_only" } };
    return opts.over?.() ?? { status: 200, json: MONTH };
  });
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)) });
  const host = new HttpHost({ session, cache: new ShopCache(memoryCacheStore()) });
  const rt = new HttpRuntime(host);
  await rt.connect();
  return { api, host, ask: rt.request.bind(rt) };
}

const code = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e.code);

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

describe("reading the month's budget", () => {
  it("reads the shop the switcher shows with that shop's own session, and gives the spend and the cap in whole satang", async () => {
    const { api, ask } = await setup({ shops: true });
    expect(await ask("budget.read", {})).toEqual({ shop: SHOP_A.id, month: "2026-12", spentSatang: 18_600, capSatang: 30_000 });
    expect(api.to("GET", BUDGET_PATH).map((c) => [c.bearer, c.url])).toEqual([[OWNER_A, `${ORIGIN}${BUDGET_PATH}`]]);
  });

  it("refuses a shop the person helps at and a person in no shops, each with nothing sent, and passes on the API's own refusal", async () => {
    const { api, ask } = await setup({ shops: true });
    await ask("shops.switch", { shop: SHOP_B.id });
    expect(await code(ask("budget.read", {}))).toBe("owner_only");
    expect(api.to("GET", BUDGET_PATH)).toEqual([]);
    const stale = await setup({ shops: true, over: () => ({ status: 403, json: { error: "owner_only" } }) });
    expect(await code(stale.ask("budget.read", {}))).toBe("owner_only");
    const none = await setup({ shops: false });
    expect(await code(none.ask("budget.read", {}))).toBe("no_shop");
    expect(none.api.to("GET", BUDGET_PATH)).toEqual([]);
  });

  it("shows nothing on a guess: an answer that is not the route's is unreadable, and a 5xx is unavailable", async () => {
    let answer: FakeAnswer = { status: 200, json: {} };
    const { ask } = await setup({ shops: true, over: () => answer });
    for (const json of [{ ...MONTH, spentSatang: 186.5 }, { ...MONTH, capSatang: -1 }, { ...MONTH, month: "December" }, { spent: 1 }, null]) {
      answer = { status: 200, json };
      expect(await code(ask("budget.read", {})), JSON.stringify(json)).toBe("unavailable");
    }
    answer = { status: 503, json: { error: "budget_unavailable" } };
    expect(await code(ask("budget.read", {}))).toBe("unavailable");
  });

  it("sends nothing while only a kept read of the shop is shown", async () => {
    const { api, ask, host } = await setup({ shops: true });
    host.cache = { kind: "showing", at: NOW - 60_000 };
    expect(await code(ask("budget.read", {}))).toBe("offline");
    expect(api.to("GET", BUDGET_PATH)).toEqual([]);
  });
});

describe("the answer, read field by field", () => {
  it("takes the month, the spend and the cap, and leaves the API's held and remaining figures", () => {
    expect(decodeBudget(MONTH)).toEqual({ month: "2026-12", spentSatang: 18_600, capSatang: 30_000 });
    expect(decodeBudget({ month: "2026-01", spentSatang: 0, capSatang: 0 })).toEqual({ month: "2026-01", spentSatang: 0, capSatang: 0 });
    for (const bad of [{ ...MONTH, month: "2026-13" }, { ...MONTH, spentSatang: "18600" }, { ...MONTH, capSatang: Number.MAX_SAFE_INTEGER + 2 }, [], "x", undefined]) {
      expect(decodeBudget(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});
