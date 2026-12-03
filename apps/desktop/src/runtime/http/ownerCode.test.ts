// The owner's link code on the connected runtime (docs/pilot-api.md, `POST /v1/shops/owner-code`), over a fake API: the request goes
// with the person's own sign-in, never a shop's session, with an empty body and to an address with nothing after the path; the answer
// is read field by field and a code of the wrong shape is never handed on; every refusal has words that cannot hold the code; the
// code is handed to the page that asked and kept nowhere (not the keychain item, not the events, not a log line); and while only a
// kept read of the shop is shown nothing is sent. The page's own rules (how long it stays on the screen) are pages/ownerCode.test.ts's.
//
// The code in these tests is made up, in the API's alphabet (Crockford base 32: no I, L, O or U), and names nobody's account.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../../i18n";
import type { BridgeError, BridgeEvent } from "../../lib/protocol";
import { OWNER_CODE_LIFE_MS, OWNER_CODE_SHAPE } from "../ownerCode";
import { ShopCache } from "./cache";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { decodeOwnerCode, OWNER_CODE_PATH } from "./ownerCode";
import { ApiSession } from "./session";
import { fakeApi, iso, memoryCacheStore, memoryVault, ORIGIN, savedRead, serveShop, serveShops, SHOP_A, SHOP_B, storedSession, T0, tokens, type FakeAnswer, type ShopJson } from "./testkit";

const NOW = T0 + 600_000;
const CODE = "K7M2-9QXA";
/** What the API answers (apps/api's `shops.ts`): the code, and when it ends, 15 minutes on. */
const ASKED: FakeAnswer = { status: 200, json: { code: CODE, expiresAt: iso(NOW + OWNER_CODE_LIFE_MS) } };

function setup(opts: { signedIn?: boolean; shops?: ShopJson[]; answer?: FakeAnswer } = {}) {
  const api = fakeApi();
  // In no shop unless a test says: then the signed-in tenant is read as before shops.
  const served = serveShops(api, opts.shops ?? []);
  if (!opts.shops) serveShop(api);
  api.on("POST", OWNER_CODE_PATH, opts.answer ?? ASKED);
  const vault = memoryVault(opts.signedIn === false ? null : storedSession(NOW));
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, deviceId: () => "device-2" });
  const host = new HttpHost({ session });
  const rt = new HttpRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((ev) => events.push(ev));
  return { api, served, vault, host, rt, events };
}

const ask = (rt: HttpRuntime) => rt.request("shops.ownerCode", {});
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => ({ code: e.code, message: e.message }));
const unavailable = { code: "unavailable", message: t("linkcode.fail.unavailable") };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("asking for the link code on the connected runtime", () => {
  it("asks once with the sign-in, an empty body and an address with no query, and answers the code and when it ends", async () => {
    const { api, rt } = setup();
    await rt.connect();
    const code = await ask(rt);
    expect(code).toEqual({ code: CODE, expiresAt: (NOW + OWNER_CODE_LIFE_MS) / 1000 });
    expect(OWNER_CODE_SHAPE.test(code.code)).toBe(true);
    const sent = api.to("POST", OWNER_CODE_PATH);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.bearer).toBe("access-1");
    expect(sent[0]!.body).toEqual({});
    expect(sent[0]!.url).toBe(`${ORIGIN}${OWNER_CODE_PATH}`);
  });

  it("asks with the sign-in even when the person is in shops, and never with a shop's own session", async () => {
    const { api, served, rt } = setup({ shops: [SHOP_A, SHOP_B] });
    await rt.connect();
    // the shop is open: every read of it goes with its own session
    expect(api.calls.some((c) => /^m[oh]s1\./.test(c.bearer ?? ""))).toBe(true);
    expect(await ask(rt)).toEqual({ code: CODE, expiresAt: (NOW + OWNER_CODE_LIFE_MS) / 1000 });
    const sent = api.to("POST", OWNER_CODE_PATH);
    expect(sent.map((c) => c.bearer)).toEqual(["access-1"]);
    expect(served.tokens.has(sent[0]!.bearer!)).toBe(false);
  });

  it("asks again when the person asks again: each ask is one request, and the API's newest answer is the one given", async () => {
    const { api, rt } = setup();
    await rt.connect();
    expect((await ask(rt)).code).toBe(CODE);
    api.on("POST", OWNER_CODE_PATH, { status: 200, json: { code: "7F3D-PW2R", expiresAt: iso(NOW + OWNER_CODE_LIFE_MS) } });
    expect((await ask(rt)).code).toBe("7F3D-PW2R");
    expect(api.to("POST", OWNER_CODE_PATH)).toHaveLength(2);
  });

  it("asks a second time only after a 401, with the sign-in renewed: the first one decided nothing", async () => {
    const { api, rt } = setup();
    api.on("POST", OWNER_CODE_PATH, { status: 401, json: { error: "unauthorized" } }, ASKED).on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) });
    await rt.connect();
    expect((await ask(rt)).code).toBe(CODE);
    expect(api.to("POST", OWNER_CODE_PATH).map((c) => c.bearer)).toEqual(["access-1", "access-2"]);
  });
});

describe("what the link code answer must be", () => {
  const ends = iso(NOW + OWNER_CODE_LIFE_MS);
  const bad: [string, FakeAnswer][] = [
    ["no end", { status: 200, json: { code: CODE } }],
    ["no code", { status: 200, json: { expiresAt: ends } }],
    ["a code with a letter the alphabet leaves out", { status: 200, json: { code: "K7M2-9QXO", expiresAt: ends } }],
    ["a code in lower case", { status: 200, json: { code: "k7m2-9qxa", expiresAt: ends } }],
    ["a code with no dash", { status: 200, json: { code: "K7M29QXA", expiresAt: ends } }],
    ["a code of nine characters", { status: 200, json: { code: "K7M2-9QXAA", expiresAt: ends } }],
    ["a code with spaces round it", { status: 200, json: { code: ` ${CODE} `, expiresAt: ends } }],
    ["a code that is not text", { status: 200, json: { code: 79292357, expiresAt: ends } }],
    ["an end that is a number", { status: 200, json: { code: CODE, expiresAt: Math.floor((NOW + OWNER_CODE_LIFE_MS) / 1000) } }],
    ["an end that is not a time", { status: 200, json: { code: CODE, expiresAt: "soon" } }],
    ["an array", { status: 200, text: JSON.stringify([CODE]) }],
    ["null", { status: 200, text: "null" }],
    ["a bare string", { status: 200, text: JSON.stringify(CODE) }],
    ["text that is not JSON", { status: 200, text: `<html>${CODE}</html>` }],
  ];

  it("hands on no code of the wrong shape, says it is unavailable, and never puts the code it was given in the words", async () => {
    for (const [what, answer] of bad) {
      const { api, rt } = setup({ answer });
      await rt.connect();
      const refused = await refusal(ask(rt));
      expect(refused, what).toEqual(unavailable);
      expect(JSON.stringify(refused), what).not.toMatch(/K7M|9QXA/i);
      // sent once, and not again from here: a new code replaces the last one on the API, so asking is safe, but this is the person's to do
      expect(api.to("POST", OWNER_CODE_PATH), what).toHaveLength(1);
    }
  });

  it("reads the code and its end and leaves the other fields behind", () => {
    expect(decodeOwnerCode({ code: CODE, expiresAt: ends, tenant: "email:abc", extra: [1] })).toEqual({ code: CODE, expiresAt: (NOW + OWNER_CODE_LIFE_MS) / 1000 });
    expect(decodeOwnerCode({ code: CODE, expiresAt: ends })).toEqual({ code: CODE, expiresAt: Date.parse(ends) / 1000 });
  });

  it("takes every letter and digit of the API's alphabet and no other", () => {
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    for (const c of alphabet) expect(decodeOwnerCode({ code: `${c.repeat(4)}-${c.repeat(4)}`, expiresAt: ends }), c).not.toBeNull();
    for (const c of "ILOUilou-_ ") expect(decodeOwnerCode({ code: `${c.repeat(4)}-${c.repeat(4)}`, expiresAt: ends }), JSON.stringify(c)).toBeNull();
  });
});

describe("when the link code cannot be given", () => {
  it("says which, in words the person knows, asks once, and has no code in the words", async () => {
    const offline = { code: "offline", message: t("rt.offline") };
    const cases: [FakeAnswer, { code: string; message: string }][] = [
      [{ status: 400, json: { error: "invalid_request" } }, unavailable],
      [{ status: 400, json: { error: "invalid_json" } }, unavailable],
      [{ status: 405, json: { error: "method_not_allowed" } }, unavailable],
      [{ status: 429, json: { error: "rate_limited" } }, unavailable],
      [{ status: 503, json: { error: "shops_unavailable" } }, unavailable],
      [{ status: 500, json: { error: "internal" } }, unavailable],
      ["failed", unavailable],
      ["offline", offline],
    ];
    for (const [answer, refused] of cases) {
      const { api, rt } = setup({ answer });
      await rt.connect();
      expect(await refusal(ask(rt)), JSON.stringify(answer)).toEqual(refused);
      expect(api.to("POST", OWNER_CODE_PATH), JSON.stringify(answer)).toHaveLength(1);
    }
  });

  it("says the person has to sign in again when the API no longer takes their sign-in", async () => {
    const { api, rt } = setup();
    api.on("POST", OWNER_CODE_PATH, { status: 401, json: { error: "unauthorized" } }).on("POST", "/v1/auth/refresh", { status: 401, json: { error: "invalid_grant" } });
    await rt.connect();
    expect(await refusal(ask(rt))).toEqual({ code: "signed_out", message: t("rt.signedOut") });
  });

  it("sends nothing when nobody is signed in", async () => {
    const { api, rt } = setup({ signedIn: false });
    // Nobody signed in: the runtime does not open, and answers from what it holds.
    void rt.connect().catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(await refusal(ask(rt))).toEqual({ code: "signed_out", message: t("rt.signedOut") });
    expect(api.to("POST", OWNER_CODE_PATH)).toEqual([]);
  });

  it("has words for it in every language the app is shown in", () => {
    for (const l of LANGS) for (const k of ["linkcode.fail.unavailable", "rt.signedOut", "rt.offline"] as const) expect(t(k, undefined, l).trim(), `${l} ${k}`).not.toBe("");
  });
});

describe("what the connected runtime keeps of the link code", () => {
  it("hands it to the page that asked and keeps it nowhere: not in the keychain item, not in an event, not in a log line", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const { vault, host, rt, events } = setup();
    await rt.connect();
    const before = vault.value;
    expect((await ask(rt)).code).toBe(CODE);
    // the page's next reads and a minute of polling are no place for it either
    await rt.request("shops.list", {});
    await vi.advanceTimersByTimeAsync(60_000);
    const held = [vault.value, JSON.stringify(events), JSON.stringify(await rt.request("shops.list", {})), JSON.stringify(logs.flatMap((l) => l.mock.calls)), JSON.stringify(host.cache)];
    for (const where of held) expect(where).not.toMatch(/K7M|9QXA/i);
    // nothing in the keychain item changed, either: the code is for the page and the operator
    expect(vault.value).toBe(before);
  });
});

describe("the link code while only a kept read of the shop is shown", () => {
  /** An earlier run kept a read five minutes ago, and now the API cannot be reached, so the kept read stands in for the shop. */
  async function keptOnly() {
    const api = fakeApi();
    api.on("GET", "/v1/tasks", "offline").on("GET", "/v1/schedules", "offline").on("GET", "/v1/inbound/attention", "offline");
    api.on("POST", OWNER_CODE_PATH, ASKED);
    const kept = await savedRead(NOW - 300_000);
    const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), deviceId: () => "device-2" });
    const host = new HttpHost({ session, cache: new ShopCache(memoryCacheStore(kept)) });
    const rt = new HttpRuntime(host);
    await rt.connect();
    return { api, host, rt };
  }

  it("is refused as offline, with nothing sent: a code made now could not be shown as one the API gave", async () => {
    const { api, host, rt } = await keptOnly();
    expect(host.cache).toEqual({ kind: "showing", at: NOW - 300_000 });
    expect(await refusal(ask(rt))).toEqual({ code: "offline", message: t("rt.offline") });
    expect(api.to("POST", OWNER_CODE_PATH)).toEqual([]);
  });
});
