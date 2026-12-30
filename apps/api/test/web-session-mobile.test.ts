import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODE_DAY_KEY, codeKey, emailAccount, emailTenant } from "../src/email-code";
import { testOutbox } from "../src/email-sender";
import worker, { type Env } from "../src/index";
import { proposeFact } from "../src/memory";
import { RECEIPT_TOKEN_LENGTH, receiptToken } from "../src/receipt";
import { tenantCall, tenantStub } from "../src/tenant-data";
import { forgetChatLinkSwitch } from "../src/chat-links";
import { ACCESS_COOKIE, SHOP_COOKIE_PREFIX, SIGN_IN_COOKIE, shopCookieName } from "../src/web-session";
import { callbackPath, googleEnv, installGoogle, lastMonth, world } from "./google-fixtures";
import {
  accept,
  admin,
  asSession,
  bindings,
  forgetTodaysMakes,
  invite,
  inviteToken,
  linkAccount,
  plantRequest,
  setFlags,
  setupShop,
  shopConsents,
  shopTask,
  storedRequest,
  stubLine,
  type Shop,
  type SignedIn,
} from "./people-fixtures";
import { withinRateLimitWindow } from "./rate-limit-window";
import { sourceWorker } from "./source-worker";

// Full mobile web `/app/` cookie-proxy routes (item 341b, web-session.ts), tested in real workerd against the real
// Worker and Durable Objects: chat, approval pass-on, routines, schedules, team, first-week questions, memory, budget,
// vault sign-ins and outposts, Google Sheets, self-serve shop creation, owner link codes, cloud consent, tenant export
// and account deletion. Every response carries `cache-control: no-store` and zero CORS headers, and no bearer token
// ever reaches the response body.

const API = "https://api.manut.test";
const HEX64 = /[0-9a-f]{64}/;
const SHOP_TOKEN = /m[oh]s1\.[A-Za-z0-9_-]+\.[0-9a-f]{64}/;
const standInEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env;

beforeEach(async () => {
  await forgetTodaysMakes();
  expect((await setFlags({
    buddyChat: true,
    officeInbound: true,
    officeCloud: true,
    officeRoutines: true,
    officeExternalWrites: true,
  })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const address = (name = "fon") => `${name}-${crypto.randomUUID()}@northlight.example`;

function freshIp(): string {
  const groups = crypto.randomUUID().replaceAll("-", "").slice(0, 24).match(/.{4}/g)!;
  return `2001:db8:${groups.join(":")}`;
}

function codeFor(email: string): string {
  const sent = testOutbox().filter((one) => one.to === email);
  const code = /sign-in code is (\d{6})\./.exec(sent.at(-1)?.text ?? "")?.[1];
  if (!code) throw new Error("no code in the outbox for that address");
  return code;
}

async function forgetSends(email: string): Promise<void> {
  const key = codeKey(await emailAccount(email));
  // Reset both the per-account send log and the shared daily counter so cumulative test sign-ins never hit ALL_DAILY_CODES (503 codes_paused).
  await runInDurableObject(bindings.AUTH.get(bindings.AUTH.idFromName("auth")), async (_instance, state) => {
    await state.storage.delete([key, CODE_DAY_KEY]);
  });
}

async function askCode(email: string): Promise<string> {
  await forgetSends(email);
  const asked = await sourceWorker.fetch(`${API}/v1/auth/email/code`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  expect(asked.status).toBe(200);
  return codeFor(email);
}

async function lifted(email: string): Promise<SignedIn> {
  const deviceId = `device-${crypto.randomUUID()}`;
  const response = await sourceWorker.fetch(`${API}/v1/auth/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "email", email, code: await askCode(email), deviceId }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { tenant: string; accessToken: string; refreshToken: string };
  return { ...body, deviceId, headers: { authorization: `Bearer ${body.accessToken}` } };
}

type Sent = { status: number; body: Record<string, unknown>; cookies: string[]; text: string; headers: Headers };

/// A browser holding this origin's cookies, sending every request with the app's CSRF header and same-origin headers,
/// and asserting `cache-control: no-store` and zero CORS headers on every response.
class Browser {
  readonly jar = new Map<string, string>();

  async send(method: string, path: string, body?: unknown, options: {
    headers?: Record<string, string>;
    env?: Env;
    ip?: string;
    omitOrigin?: boolean;
  } = {}): Promise<Sent> {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const headers: Record<string, string> = {
      "x-manut-web": "1",
      ...(options.omitOrigin ? {} : { origin: API }),
      "cf-connecting-ip": options.ip ?? freshIp(),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(cookie ? { cookie } : {}),
      ...options.headers,
    };
    const context = createExecutionContext();
    const response = await worker.fetch(new Request(`${API}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), options.env ?? bindings, context);
    await waitOnExecutionContext(context);
    const cookies = response.headers.getSetCookie();
    for (const line of cookies) {
      const [pair] = line.split(";");
      const at = pair!.indexOf("=");
      const name = pair!.slice(0, at);
      const value = pair!.slice(at + 1);
      if (/Max-Age=0(;|$)/.test(line)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    const text = await response.text();
    return { status: response.status, body: JSON.parse(text) as Record<string, unknown>, cookies, text, headers: response.headers };
  }

  async signIn(email: string): Promise<Sent> {
    return this.send("POST", "/v1/web/sign-in", { email, code: await askCode(email) });
  }

  shops(): Promise<Sent> {
    return this.send("POST", "/v1/web/shops", {});
  }

  shopCookies(): string[] {
    return [...this.jar.keys()].filter((name) => name.startsWith(SHOP_COOKIE_PREFIX));
  }
}

/// A person who owns `owned` (linked by operator) and helps at `helped` (joined by invite), signed in via cookies with
/// both shop cookies already opened.
async function ownerAndHelper(template?: string): Promise<{
  email: string;
  owned: Shop;
  helped: Shop;
  browser: Browser;
  helperId: string;
  accountId: string;
  person: SignedIn;
}> {
  const email = address();
  const person = await lifted(email);
  let owned: Shop;
  if (template) {
    const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops",
      { name: "Northlight Studio", ownerName: "Fon", template });
    expect(created.status).toBe(200);
    owned = { tenant: created.body.tenant, connectionId: "", name: "Northlight Studio" };
  } else {
    owned = await setupShop("Northlight Studio");
  }
  const accountId = await linkAccount(owned, person);
  const helped = await setupShop("Khao Soi Nimman");
  const made = await invite(helped, "Fon", { kind: "email", address: email });
  expect(made.status).toBe(200);
  const joined = await accept(person, inviteToken(made.body.inviteUrl));
  expect(joined.status).toBe(200);
  const helperId = (joined.body.helper as { id: string }).id;
  const browser = new Browser();
  expect((await browser.signIn(email)).status).toBe(200);
  expect((await browser.shops()).status).toBe(200);
  return { email, owned, helped, browser, helperId, accountId, person };
}

describe("CSRF, origin, method, headers and rate limits across all new mobile routes", () => {
  const sampleShop = "pilot:sample";
  const allNewRoutes: [string, string, unknown?][] = [
    ["POST", "/v1/web/approvals/req-1/pass-on", { shop: sampleShop, note: "please check" }],
    ["GET", `/v1/web/chat/threads?shop=${encodeURIComponent(sampleShop)}`],
    ["GET", `/v1/web/chat/threads/th-1?shop=${encodeURIComponent(sampleShop)}`],
    ["GET", `/v1/web/chat/companion?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/chat/messages", { shop: sampleShop, text: "hello" }],
    ["POST", "/v1/web/chat/messages", { shop: sampleShop, thread: "companion", text: "hello" }],
    ["POST", "/v1/web/chat/stop", { shop: sampleShop, requestId: "chatstop-0000000000000001" }],
    ["POST", "/v1/web/chat/threads/removal", { shop: sampleShop, id: "th-1", title: "Hello" }],
    ["POST", "/v1/web/chat/threads/removal/decision", { shop: sampleShop, approval: "ap-1", seenRevision: 1, approve: true }],
    ["POST", "/v1/web/chat/threads/remove", { shop: sampleShop, id: "th-1", approval: "ap-1" }],
    ["POST", "/v1/web/chat/threads/pin", { shop: sampleShop, id: "th-1", pinned: true }],
    ["GET", `/v1/web/chat-links?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/chat-links/ask", { shop: sampleShop, thread: "cht-1", includeDetails: false }],
    ["POST", "/v1/web/chat-links/ask/decision", { shop: sampleShop, approval: "ap-1", seenRevision: 1, approve: true }],
    ["POST", "/v1/web/chat-links/stop", { shop: sampleShop, id: "chl-1" }],
    ["GET", `/v1/web/chat/model?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/chat/model", { shop: sampleShop, model: "claude-haiku-5-5" }],
    ["GET", `/v1/web/routines?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/routines", { shop: sampleShop, name: "Morning", action: "brief", trigger: { kind: "daily", at: "08:00" } }],
    ["GET", `/v1/web/schedules?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/routines/pause", { shop: sampleShop, routineId: "rt-1" }],
    ["POST", "/v1/web/routines/resume", { shop: sampleShop, routineId: "rt-1" }],
    ["POST", "/v1/web/routines/removal", { shop: sampleShop, routineId: "rt-1", name: "Morning" }],
    ["POST", "/v1/web/routines/removal/decision", { shop: sampleShop, approval: "ap-1", seenRevision: 1, approve: true }],
    ["POST", "/v1/web/routines/remove", { shop: sampleShop, routineId: "rt-1", approval: "ap-1" }],
    ["POST", "/v1/web/routines/allowance", { shop: sampleShop, routineId: "rt-1", scope: "order_status_reply" }],
    ["POST", "/v1/web/routines/allowance/revoke", { shop: sampleShop, routineId: "rt-1" }],
    ["POST", "/v1/web/team/pause", { shop: sampleShop }],
    ["POST", "/v1/web/team/resume", { shop: sampleShop }],
    ["POST", "/v1/web/team/member/pause", { shop: sampleShop, member: "pim" }],
    ["POST", "/v1/web/team/member/resume", { shop: sampleShop, member: "pim" }],
    ["POST", "/v1/web/team/add", { shop: sampleShop, member: "pim" }],
    ["POST", "/v1/web/team/removal", { shop: sampleShop, member: "pim" }],
    ["POST", "/v1/web/team/removal/decision", { shop: sampleShop, approval: "ap-1", seenRevision: 1, approve: true }],
    ["POST", "/v1/web/team/remove", { shop: sampleShop, member: "pim", approval: "ap-1" }],
    ["POST", "/v1/web/questions/answer", { shop: sampleShop, questionId: "q-1", text: "Open 9am to 6pm" }],
    ["GET", `/v1/web/memory?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/memory/remember", { shop: sampleShop, text: "Closed Mondays" }],
    ["POST", "/v1/web/memory/confirm", { shop: sampleShop, id: "f-1" }],
    ["POST", "/v1/web/memory/correct", { shop: sampleShop, id: "f-1", text: "Closed Tuesdays" }],
    ["POST", "/v1/web/memory/removal", { shop: sampleShop, id: "f-1", text: "Closed Mondays" }],
    ["POST", "/v1/web/memory/removal/decision", { shop: sampleShop, approval: "ap-1", seenRevision: 1, approve: true }],
    ["POST", "/v1/web/memory/forget", { shop: sampleShop, id: "f-1", approval: "ap-1" }],
    ["GET", `/v1/web/budget?shop=${encodeURIComponent(sampleShop)}`],
    ["GET", `/v1/web/feed?shop=${encodeURIComponent(sampleShop)}&limit=20`],
    ["GET", `/v1/web/vault/sign-ins?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/vault/sign-ins", { shop: sampleShop, site: "Shopee", origins: ["https://seller.shopee.co.th"], username: "a", password: "b", members: ["nam"] }],
    ["POST", "/v1/web/vault/sign-ins/password", { shop: sampleShop, signInId: "si-1", password: "b" }],
    ["POST", "/v1/web/vault/sign-ins/members", { shop: sampleShop, signInId: "si-1", members: ["nam"] }],
    ["POST", "/v1/web/vault/sign-ins/rename", { shop: sampleShop, signInId: "si-1", site: "Lazada" }],
    ["POST", "/v1/web/vault/sign-ins/change", { shop: sampleShop, signInId: "si-1", origins: ["https://seller.shopee.co.th"], username: "a", password: null }],
    ["POST", "/v1/web/vault/sign-ins/remove", { shop: sampleShop, signInId: "si-1" }],
    ["GET", `/v1/web/vault/outposts?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/vault/outposts/rename", { shop: sampleShop, outpostId: "op-1", name: "Mac" }],
    ["POST", "/v1/web/vault/outposts/remove", { shop: sampleShop, outpostId: "op-1" }],
    ["GET", `/v1/web/google?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/google/connect", { shop: sampleShop }],
    ["POST", "/v1/web/google/disconnect", { shop: sampleShop }],
    ["POST", "/v1/web/google/books", { shop: sampleShop, month: "2026-11" }],
    ["POST", "/v1/web/shops/new", { name: "Khao Hom", ownerName: "Dao", template: "food" }],
    ["POST", "/v1/web/shops/owner-code", {}],
    ["GET", `/v1/web/consent/cloud?shop=${encodeURIComponent(sampleShop)}`],
    ["PUT", "/v1/web/consent/cloud", { shop: sampleShop, enabled: true }],
    ["GET", `/v1/web/tenant/export?shop=${encodeURIComponent(sampleShop)}`],
    ["POST", "/v1/web/account/deletion", { owned: [] }],
  ];

  it("refuses missing x-manut-web, foreign origin, cross-site sec-fetch-site and originless mutations on every route", async () => {
    const browser = new Browser();
    for (const [method, path, body] of allNewRoutes) {
      const noHeader = await browser.send(method, path, body, { headers: { "x-manut-web": "" } });
      expect([method, path, noHeader.status, noHeader.body]).toEqual([method, path, 403, { error: "csrf_required" }]);
      const foreign = await browser.send(method, path, body, { headers: { origin: "https://evil.example" } });
      expect([method, path, foreign.status, foreign.body]).toEqual([method, path, 403, { error: "origin_forbidden" }]);
      const crossSite = await browser.send(method, path, body, { headers: { "sec-fetch-site": "cross-site" } });
      expect([method, path, crossSite.status, crossSite.body]).toEqual([method, path, 403, { error: "origin_forbidden" }]);
      if (method !== "GET") {
        const noOrigin = await browser.send(method, path, body, { omitOrigin: true });
        expect([method, path, noOrigin.status, noOrigin.body]).toEqual([method, path, 403, { error: "origin_forbidden" }]);
      }
    }
  });

  it("answers 405 for wrong methods, including static chat removal paths and vault outposts", async () => {
    const browser = new Browser();
    const wrongMethods: [string, string, unknown?][] = [
      ["GET", "/v1/web/approvals/req-1/pass-on?shop=pilot%3Ax"],
      ["POST", "/v1/web/chat/threads", { shop: sampleShop }],
      ["POST", "/v1/web/chat/threads/th-1", { shop: sampleShop }],
      ["POST", "/v1/web/chat/companion", { shop: sampleShop }],
      ["GET", "/v1/web/chat/threads/removal?shop=pilot%3Ax"],
      ["GET", "/v1/web/chat/threads/removal/decision?shop=pilot%3Ax"],
      ["GET", "/v1/web/chat/threads/remove?shop=pilot%3Ax"],
      ["GET", "/v1/web/chat/threads/pin?shop=pilot%3Ax"],
      ["GET", "/v1/web/chat/stop?shop=pilot%3Ax"],
      ["DELETE", "/v1/web/chat/model", { shop: sampleShop }],
      ["DELETE", "/v1/web/routines", { shop: sampleShop }],
      ["POST", "/v1/web/schedules", { shop: sampleShop }],
      ["POST", "/v1/web/budget", { shop: sampleShop }],
      ["POST", "/v1/web/feed", { shop: sampleShop }],
      ["POST", "/v1/web/vault/outposts", { shop: sampleShop }],
      ["POST", "/v1/web/consent/cloud", { shop: sampleShop, enabled: true }],
      ["POST", "/v1/web/tenant/export", { shop: sampleShop }],
      ["GET", "/v1/web/shops/new"],
      ["GET", "/v1/web/shops/owner-code"],
      ["GET", "/v1/web/account/deletion"],
    ];
    for (const [method, path, body] of wrongMethods) {
      const result = await browser.send(method, path, body);
      expect([method, path, result.status, result.body]).toEqual([method, path, 405, { error: "method_not_allowed" }]);
    }
  });

  it("answers 401 signed_out when signed out on every new route", async () => {
    const browser = new Browser();
    for (const [method, path, body] of allNewRoutes) {
      const result = await browser.send(method, path, body);
      expect([method, path, result.status, result.body]).toEqual([method, path, 401, { error: "signed_out", emailSignIn: true }]);
    }
  });

  it("enforces ingress rate limits on web chat, self-serve shop creation and account deletion", async () => {
    const exhaust = (method: string, path: string, body: unknown, limit: number) =>
      withinRateLimitWindow(
        async () => {
          const browser = new Browser();
          const ip = freshIp();
          for (let i = 0; i < limit; i++) {
            expect((await browser.send(method, path, body, { ip })).status).toBe(401);
          }
          return browser.send(method, path, body, { ip });
        },
        (result) => result.status === 429,
      );

    const delLimited = await exhaust("POST", "/v1/web/account/deletion", { owned: [] }, 10);
    expect(delLimited.status).toBe(429);

    const shopLimited = await exhaust("POST", "/v1/web/shops/new", { name: "X", ownerName: "Y", template: null }, 10);
    expect(shopLimited.status).toBe(429);

    const chatLimited = await exhaust("GET", "/v1/web/chat/threads?shop=pilot%3Ax", undefined, 60);
    expect(chatLimited.status).toBe(429);
  });

  it("refuses a cross-site web request before it is charged to the ingress bucket", async () => {
    const ip = freshIp();
    const raw = async (headers: Record<string, string>): Promise<Response> => {
      const context = createExecutionContext();
      const response = await worker.fetch(new Request(`${API}/v1/web/chat/threads?shop=pilot%3Ax`, {
        headers: { "cf-connecting-ip": ip, ...headers },
      }), bindings, context);
      await waitOnExecutionContext(context);
      return response;
    };
    // Far more than the bucket holds: none of these may count against the person's own source group.
    for (let i = 0; i < 70; i++) expect((await raw({})).status).toBe(403);
    const browser = new Browser();
    expect((await browser.send("GET", "/v1/web/chat/threads?shop=pilot%3Ax", undefined, { ip })).status).toBe(401);
  });

  it("answers a limiter failure on a web route with 503 and no-store", async () => {
    const browser = new Browser();
    const missing = await browser.send("GET", "/v1/web/chat/threads?shop=pilot%3Ax", undefined,
      { env: { ...bindings, CHAT_LIMITER: undefined } as unknown as Env });
    expect([missing.status, missing.body]).toEqual([503, { error: "rate_limit_unavailable" }]);
    const throwing = await browser.send("GET", "/v1/web/chat/threads?shop=pilot%3Ax", undefined,
      { env: { ...bindings, CHAT_LIMITER: { limit: () => Promise.reject(new Error("down")) } } as unknown as Env });
    expect([throwing.status, throwing.body]).toEqual([503, { error: "rate_limit_unavailable" }]);
  });

  it("keeps the refreshed cookies when account deletion fails before it starts", async () => {
    const browser = new Browser();
    expect((await browser.signIn(address())).status).toBe(200);
    browser.jar.delete(ACCESS_COOKIE);
    // AUTH answers the refresh, then rejects whatever the deletion asks next.
    const real = bindings.AUTH;
    const flaky = {
      ...bindings,
      AUTH: {
        idFromName: (name: string) => real.idFromName(name),
        get: (id: DurableObjectId) => {
          const stub = real.get(id);
          return { fetch: (request: Request) => new URL(request.url).pathname === "/refresh" ? stub.fetch(request)
            : Promise.reject(new Error("auth down")) };
        },
      },
    } as unknown as Env;
    const failed = await browser.send("POST", "/v1/web/account/deletion", { owned: [] }, { env: flaky });
    expect([failed.status, failed.body]).toEqual([503, { error: "web_unavailable" }]);
    expect(failed.cookies.some((line) => line.startsWith(`${ACCESS_COOKIE}=`))).toBe(true);
    expect(failed.cookies.some((line) => line.startsWith(`${SIGN_IN_COOKIE}=`))).toBe(true);
  });

  it("refuses non-JSON mutation bodies with 415 json_required, no-store and zero CORS headers", async () => {
    for (const [method, path] of [
      ["POST", "/v1/web/chat/messages"],
      ["POST", "/v1/web/chat/stop"],
      ["POST", "/v1/web/routines"],
      ["POST", "/v1/web/memory/remember"],
      ["PUT", "/v1/web/consent/cloud"],
      ["POST", "/v1/web/account/deletion"],
    ] as const) {
      const context = createExecutionContext();
      const response = await worker.fetch(new Request(`${API}${path}`, {
        method,
        headers: {
          "x-manut-web": "1",
          origin: API,
          "content-type": "text/plain",
          "cf-connecting-ip": freshIp(),
        },
        body: "{}",
      }), bindings, context);
      await waitOnExecutionContext(context);
      expect(response.status).toBe(415);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(await response.json()).toEqual({ error: "json_required" });
    }
  });
});

describe("stillSignedIn gate after sign-in revocation across shop-scoped routes", () => {
  it("refuses with 401 signed_out and clears all shop cookies after sign-in data is wiped", async () => {
    const { email, owned, browser } = await ownerAndHelper();
    const kept = new Map(browser.jar);
    const tenant = emailTenant(await emailAccount(email));
    expect((await bindings.AUTH.get(bindings.AUTH.idFromName("auth")).fetch("https://auth/tenant-wipe", {
      method: "POST",
      headers: { "content-type": "application/json", "x-wipe": "1" },
      body: JSON.stringify({ tenant }),
    })).status).toBe(200);

    const probes: [string, string, unknown?][] = [
      ["GET", `/v1/web/chat/threads?shop=${encodeURIComponent(owned.tenant)}`],
      ["POST", "/v1/web/chat/messages", { shop: owned.tenant, text: "hi" }],
      ["GET", `/v1/web/routines?shop=${encodeURIComponent(owned.tenant)}`],
      ["GET", `/v1/web/schedules?shop=${encodeURIComponent(owned.tenant)}`],
      ["GET", `/v1/web/memory?shop=${encodeURIComponent(owned.tenant)}`],
      ["GET", `/v1/web/budget?shop=${encodeURIComponent(owned.tenant)}`],
      ["GET", `/v1/web/vault/sign-ins?shop=${encodeURIComponent(owned.tenant)}`],
      ["GET", `/v1/web/google?shop=${encodeURIComponent(owned.tenant)}`],
      ["GET", `/v1/web/consent/cloud?shop=${encodeURIComponent(owned.tenant)}`],
      ["GET", `/v1/web/tenant/export?shop=${encodeURIComponent(owned.tenant)}`],
      ["POST", "/v1/web/approvals/req-1/pass-on", { shop: owned.tenant, note: "check" }],
    ];
    for (const [method, path, body] of probes) {
      const stale = new Browser();
      for (const [name, value] of kept) stale.jar.set(name, value);
      const res = await stale.send(method, path, body);
      expect([method, path, res.status, res.body]).toEqual([method, path, 401, { error: "signed_out", emailSignIn: true }]);
      expect(stale.shopCookies()).toEqual([]);
      expect(stale.jar.has(ACCESS_COOKIE)).toBe(false);
    }
  });

  it("refreshes an expired access cookie transparently on shop-scoped and person-scoped routes", async () => {
    const { owned, browser } = await ownerAndHelper();
    browser.jar.delete(ACCESS_COOKIE);
    const before = browser.jar.get(SIGN_IN_COOKIE);
    const budget = await browser.send("GET", `/v1/web/budget?shop=${encodeURIComponent(owned.tenant)}`);
    expect(budget.status).toBe(200);
    expect(browser.jar.get(ACCESS_COOKIE)).toMatch(/^[0-9a-f]{64}$/);
    expect(browser.jar.get(SIGN_IN_COOKIE)).not.toBe(before);

    browser.jar.delete(ACCESS_COOKIE);
    const beforeCode = browser.jar.get(SIGN_IN_COOKIE);
    const code = await browser.send("POST", "/v1/web/shops/owner-code", {});
    expect(code.status).toBe(200);
    expect(browser.jar.get(ACCESS_COOKIE)).toMatch(/^[0-9a-f]{64}$/);
    expect(browser.jar.get(SIGN_IN_COOKIE)).not.toBe(beforeCode);
  });
});

describe("approvals pass-on", () => {
  it("lets a helper pass a command request on to the owner, and refuses an owner", async () => {
    const { owned, helped, browser, helperId } = await ownerAndHelper();
    await shopConsents(helped.tenant);
    const task = await shopTask(helped.tenant);
    const command = await plantRequest(helped.tenant, task, "command");

    const passed = await browser.send("POST", `/v1/web/approvals/${encodeURIComponent(command)}/pass-on`, {
      shop: helped.tenant,
      note: "Please review this command",
    });
    expect(passed.status).toBe(200);
    expect(passed.body.passedOn).toMatchObject({ by: helperId, note: "Please review this command" });
    // Passing on never settles the request.
    expect((await storedRequest(helped.tenant, task, command)).record.status).toBe("pending");

    // An extra field like role is rejected before reaching the inner handler.
    const extra = await browser.send("POST", `/v1/web/approvals/${encodeURIComponent(command)}/pass-on`, {
      shop: helped.tenant,
      note: "x",
      role: "helper",
    });
    expect(extra.status).toBe(400);
    expect(extra.body).toEqual({ error: "invalid_request" });

    // An owner cannot pass a request on.
    await shopConsents(owned.tenant);
    const ownedTask = await shopTask(owned.tenant);
    const ownedCommand = await plantRequest(owned.tenant, ownedTask, "command");
    const refused = await browser.send("POST", `/v1/web/approvals/${encodeURIComponent(ownedCommand)}/pass-on`, {
      shop: owned.tenant,
      note: "note",
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: "not_a_helper" });
  });
});

describe("chat and three-step thread deletion through approval-core", () => {
  it("chats, reads threads, refuses helpers, and settles thread deletion once through approval-core", async () => {
    const { owned, helped, browser, accountId } = await ownerAndHelper();
    await shopConsents(owned.tenant);

    // Owner sends a message to Buddy via the stand-in provider.
    const sent = await browser.send("POST", "/v1/web/chat/messages", {
      shop: owned.tenant,
      text: "What are our shop hours?",
    }, { env: standInEnv });
    expect(sent.status).toBe(200);
    const thread = sent.body.thread as { id: string; title: string };
    expect(thread.id).toMatch(/^cht-/);
    expect(Number.isInteger(sent.body.costSatang)).toBe(true);
    expect(sent.text).not.toMatch(SHOP_TOKEN);

    // List threads and read the thread with a limit parameter.
    const listed = await browser.send("GET", `/v1/web/chat/threads?shop=${encodeURIComponent(owned.tenant)}`);
    expect(listed.status).toBe(200);
    expect((listed.body.threads as { id: string }[]).map((one) => one.id)).toEqual([thread.id]);

    const read = await browser.send("GET", `/v1/web/chat/threads/${encodeURIComponent(thread.id)}?shop=${encodeURIComponent(owned.tenant)}&limit=10`);
    expect(read.status).toBe(200);
    expect((read.body.messages as unknown[]).length).toBe(2);
    // Seen (item 343): the owner's message the model was given carries when it was let through; Manut's answer carries none.
    const [mine, answer] = read.body.messages as { from: string; seenAt?: string }[];
    expect(mine).toMatchObject({ from: "owner", seenAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
    expect(answer!.seenAt).toBeUndefined();

    // A pin through the web route (item 343): exactly `id` and `pinned` besides `shop`, kept with the thread and listed.
    const pinPath = "/v1/web/chat/threads/pin";
    expect((await browser.send("POST", pinPath, { shop: owned.tenant, id: thread.id })).status).toBe(400);
    expect((await browser.send("POST", pinPath, { shop: owned.tenant, id: thread.id, pinned: true, title: "x" })).status).toBe(400);
    expect((await browser.send("POST", pinPath, { shop: owned.tenant, id: thread.id, pinned: "yes" })).status).toBe(400);
    const pinned = await browser.send("POST", pinPath, { shop: owned.tenant, id: thread.id, pinned: true });
    expect(pinned.status).toBe(200);
    expect(pinned.body.thread).toMatchObject({ id: thread.id, pinned: true });
    const pinnedList = await browser.send("GET", `/v1/web/chat/threads?shop=${encodeURIComponent(owned.tenant)}`);
    expect((pinnedList.body.threads as { id: string; pinned?: true }[])[0]).toMatchObject({ id: thread.id, pinned: true });
    const unpinned = await browser.send("POST", pinPath, { shop: owned.tenant, id: thread.id, pinned: false });
    expect((unpinned.body.thread as { pinned?: true }).pinned).toBeUndefined();

    // The companion (item 342a): none yet, made by the first message to it, then read; the query takes `shop` alone.
    const companionPath = `/v1/web/chat/companion?shop=${encodeURIComponent(owned.tenant)}`;
    expect((await browser.send("GET", companionPath)).body).toEqual({ current: null, earlier: [], canSend: true });
    expect((await browser.send("GET", `${companionPath}&before=m1`)).status).toBe(400);
    const toCompanion = await browser.send("POST", "/v1/web/chat/messages",
      { shop: owned.tenant, thread: "companion", text: "Good morning" }, { env: standInEnv });
    expect(toCompanion.status).toBe(200);
    expect(toCompanion.body.thread).toMatchObject({ companion: true, segment: 1 });
    expect((await browser.send("GET", companionPath)).body).toMatchObject({
      current: { id: (toCompanion.body.thread as { id: string }).id, companion: true }, earlier: [] });
    // The drawer's list marks the companion so it can leave it out of Chats.
    const marked = await browser.send("GET", `/v1/web/chat/threads?shop=${encodeURIComponent(owned.tenant)}`);
    expect((marked.body.threads as { id: string; companion?: true }[]).map((one) => [one.id, one.companion ?? false]))
      .toEqual([[(toCompanion.body.thread as { id: string }).id, true], [thread.id, false]]);
    // Remove the companion segment through the same approval, so the rest of this test sees only the task thread.
    const companionThread = toCompanion.body.thread as { id: string; title: string };
    const openedCompanion = await browser.send("POST", "/v1/web/chat/threads/removal",
      { shop: owned.tenant, id: companionThread.id, title: companionThread.title });
    const companionAsk = openedCompanion.body.request as { id: string; revision: number };
    expect((await browser.send("POST", "/v1/web/chat/threads/removal/decision",
      { shop: owned.tenant, approval: companionAsk.id, seenRevision: companionAsk.revision, approve: true })).status).toBe(200);
    expect((await browser.send("POST", "/v1/web/chat/threads/remove",
      { shop: owned.tenant, id: companionThread.id, approval: companionAsk.id })).status).toBe(200);

    // Three-step thread deletion settles once through approval-core.
    const opened = await browser.send("POST", "/v1/web/chat/threads/removal", {
      shop: owned.tenant,
      id: thread.id,
      title: thread.title,
    });
    expect(opened.status).toBe(200);
    const request = opened.body.request as { id: string; kind: string; revision: number };
    expect(request.kind).toBe("command");
    expect(request.revision).toBe(1);

    // Consuming before deciding is refused.
    const tooEarly = await browser.send("POST", "/v1/web/chat/threads/remove", {
      shop: owned.tenant,
      id: thread.id,
      approval: request.id,
    });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body).toEqual({ error: "approval_required" });

    // Settle the removal decision once.
    const decided = await browser.send("POST", "/v1/web/chat/threads/removal/decision", {
      shop: owned.tenant,
      approval: request.id,
      seenRevision: 1,
      approve: true,
    });
    expect(decided.status).toBe(200);
    expect(decided.body.decision).toMatchObject({ decidedBy: accountId, role: "owner" });

    // A second decision is refused by approval-core.
    const secondDecision = await browser.send("POST", "/v1/web/chat/threads/removal/decision", {
      shop: owned.tenant,
      approval: request.id,
      seenRevision: 1,
      approve: false,
    });
    expect(secondDecision.status).toBe(409);

    // Consume the settled approval once to delete the thread.
    const removed = await browser.send("POST", "/v1/web/chat/threads/remove", {
      shop: owned.tenant,
      id: thread.id,
      approval: request.id,
    });
    expect(removed.status).toBe(200);

    // Consuming a second time is refused.
    const consumedTwice = await browser.send("POST", "/v1/web/chat/threads/remove", {
      shop: owned.tenant,
      id: thread.id,
      approval: request.id,
    });
    expect(consumedTwice.status).toBe(409);
    expect(consumedTwice.body).toEqual({ error: "approval_consumed" });

    const afterList = await browser.send("GET", `/v1/web/chat/threads?shop=${encodeURIComponent(owned.tenant)}`);
    expect(afterList.body.threads).toEqual([]);

    // Helper is refused on every chat route.
    for (const [method, path, body] of [
      ["GET", `/v1/web/chat/threads?shop=${encodeURIComponent(helped.tenant)}`],
      ["GET", `/v1/web/chat/threads/${encodeURIComponent(thread.id)}?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/chat/messages", { shop: helped.tenant, text: "hi" }],
      ["GET", `/v1/web/chat/companion?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/chat/messages", { shop: helped.tenant, thread: "companion", text: "hi" }],
      ["POST", "/v1/web/chat/threads/removal", { shop: helped.tenant, id: thread.id, title: "x" }],
      ["POST", "/v1/web/chat/threads/removal/decision", { shop: helped.tenant, approval: request.id, seenRevision: 1, approve: true }],
      ["POST", "/v1/web/chat/threads/remove", { shop: helped.tenant, id: thread.id, approval: request.id }],
      ["POST", "/v1/web/chat/threads/pin", { shop: helped.tenant, id: thread.id, pinned: true }],
      ["POST", "/v1/web/chat/stop", { shop: helped.tenant, requestId: "chatstop-0000000000000001" }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, path, body, { env: standInEnv });
      expect([method, path, refused.status, refused.body]).toEqual([method, path, 403, { error: "owner_only" }]);
    }
  });

  // The model menu with prices (items 238i and 238ic) through the web route: the owner reads the same menu the desktop
  // does and picks with exactly `model`, a helper is refused, and nothing but `shop` and `model` reaches the chat route.
  it("reads the model menu with prices, picks a model with exactly model, and refuses a helper", async () => {
    const { owned, helped, browser } = await ownerAndHelper();
    const shop = encodeURIComponent(owned.tenant);
    const path = "/v1/web/chat/model";

    const menu = await browser.send("GET", `${path}?shop=${shop}`, undefined, { env: standInEnv });
    expect(menu.status).toBe(200);
    const models = menu.body.models as { id: string; inputSatangPerMillion: number; outputSatangPerMillion: number }[];
    expect(models.length).toBeGreaterThan(0);
    for (const one of models) {
      expect(Number.isInteger(one.inputSatangPerMillion)).toBe(true);
      expect(Number.isInteger(one.outputSatangPerMillion)).toBe(true);
    }
    const dearer = models.find((one) => one.id !== menu.body.model)!;

    // Anything beside `model` or an unpriced model is refused before a write, and the choice stays as it was.
    expect((await browser.send("POST", path, { shop: owned.tenant }, { env: standInEnv })).status).toBe(400);
    expect((await browser.send("POST", path, { shop: owned.tenant, model: dearer.id, extra: 1 }, { env: standInEnv })).status).toBe(400);
    const unknown = await browser.send("POST", path, { shop: owned.tenant, model: "no-such-model" }, { env: standInEnv });
    expect([unknown.status, unknown.body]).toEqual([400, { error: "unknown_model" }]);
    expect((await browser.send("GET", `${path}?shop=${shop}`, undefined, { env: standInEnv })).body.model).toBe(menu.body.model);
    // A query the route does not read is refused rather than passed on.
    expect((await browser.send("GET", `${path}?shop=${shop}&model=${dearer.id}`, undefined, { env: standInEnv })).status).toBe(400);

    const picked = await browser.send("POST", path, { shop: owned.tenant, model: dearer.id }, { env: standInEnv });
    expect([picked.status, picked.body]).toEqual([200, { model: dearer.id }]);
    expect((await browser.send("GET", `${path}?shop=${shop}`, undefined, { env: standInEnv })).body.model).toBe(dearer.id);

    for (const [method, route, body] of [
      ["GET", `${path}?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", path, { shop: helped.tenant, model: dearer.id }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, route, body, { env: standInEnv });
      expect([method, refused.status, refused.body]).toEqual([method, 403, { error: "owner_only" }]);
    }
  });
});

describe("routines, schedules, team, questions and night allowance", () => {
  it("manages routines, schedules, night allowance, team removal and first-week questions, refusing helpers", async () => {
    const { owned, helped, browser } = await ownerAndHelper("food");

    // Read routines (with unanswered template questions) and schedules.
    const initial = await browser.send("GET", `/v1/web/routines?shop=${encodeURIComponent(owned.tenant)}`);
    expect(initial.status).toBe(200);
    const questions = initial.body.questions as { id: string; text: string }[];
    expect(questions.length).toBeGreaterThan(0);

    const schedules = await browser.send("GET", `/v1/web/schedules?shop=${encodeURIComponent(owned.tenant)}`);
    expect(schedules.status).toBe(200);
    expect(Array.isArray(schedules.body.schedules)).toBe(true);

    // Create a midnight-crossing reply routine so night allowance is allowable.
    const created = await browser.send("POST", "/v1/web/routines", {
      shop: owned.tenant,
      name: "Night replies",
      action: "reply",
      trigger: { kind: "window", from: "22:00", to: "07:00" },
      timeZone: "Asia/Bangkok",
      asksFirst: true,
      member: "nam",
    });
    expect(created.status).toBe(200);
    const routine = created.body.routine as { id: string; allowable: boolean; paused: boolean; allowance: unknown };
    expect(routine.allowable).toBe(true);
    expect(routine.paused).toBe(false);
    expect(routine.allowance).toBeNull();

    // Pause and resume routine.
    const paused = await browser.send("POST", "/v1/web/routines/pause", { shop: owned.tenant, routineId: routine.id });
    expect(paused.status).toBe(200);
    expect((paused.body.routine as { paused: boolean }).paused).toBe(true);

    const resumed = await browser.send("POST", "/v1/web/routines/resume", { shop: owned.tenant, routineId: routine.id });
    expect(resumed.status).toBe(200);
    expect((resumed.body.routine as { paused: boolean }).paused).toBe(false);

    // Night allowance through approval-core: grant once, refuse duplicate or non-reply routines, then revoke.
    const dailyBrief = await browser.send("POST", "/v1/web/routines", {
      shop: owned.tenant,
      name: "Morning brief",
      action: "brief",
      trigger: { kind: "daily", at: "08:00" },
      timeZone: "Asia/Bangkok",
      asksFirst: false,
      member: "ton",
    });
    expect(dailyBrief.status).toBe(200);
    const briefId = (dailyBrief.body.routine as { id: string }).id;
    const refusedBrief = await browser.send("POST", "/v1/web/routines/allowance", {
      shop: owned.tenant,
      routineId: briefId,
      scope: "order_status_reply",
    });
    expect(refusedBrief.status).toBe(409);

    // A grant that names a window the routine no longer holds is refused, and the allowance stays off until the owner confirms again.
    const staleWindow = await browser.send("POST", "/v1/web/routines/allowance", {
      shop: owned.tenant, routineId: routine.id, scope: "order_status_reply", from: "20:00", to: "07:00",
    });
    expect(staleWindow.status).toBe(409);
    expect(staleWindow.body.error).toBe("window_changed");
    const halfWindow = await browser.send("POST", "/v1/web/routines/allowance", {
      shop: owned.tenant, routineId: routine.id, scope: "order_status_reply", from: "22:00",
    });
    expect(halfWindow.status).toBe(400);

    const granted = await browser.send("POST", "/v1/web/routines/allowance", {
      shop: owned.tenant,
      routineId: routine.id,
      scope: "order_status_reply",
    });
    expect(granted.status).toBe(200);
    const allowance = (granted.body.routine as { allowance: { id: string; scope: string } }).allowance;
    expect(allowance.scope).toBe("order_status_reply");
    expect(typeof allowance.id).toBe("string");

    // A grant naming the window the routine holds is the same grant, and answers the allowance already on.
    const matched = await browser.send("POST", "/v1/web/routines/allowance", {
      shop: owned.tenant, routineId: routine.id, scope: "order_status_reply", from: "22:00", to: "07:00",
    });
    expect(matched.status).toBe(200);
    expect((matched.body.routine as { allowance: { id: string } }).allowance.id).toBe(allowance.id);

    // A second grant while active is idempotent under approval-core and keeps the same allowance id.
    const grantedTwice = await browser.send("POST", "/v1/web/routines/allowance", {
      shop: owned.tenant,
      routineId: routine.id,
      scope: "order_status_reply",
    });
    expect(grantedTwice.status).toBe(200);
    expect((grantedTwice.body.routine as { allowance: { id: string } }).allowance.id).toBe(allowance.id);

    const revoked = await browser.send("POST", "/v1/web/routines/allowance/revoke", {
      shop: owned.tenant,
      routineId: routine.id,
    });
    expect(revoked.status).toBe(200);
    expect((revoked.body.routine as { allowance: unknown }).allowance).toBeNull();

    // Revoking again when already revoked is idempotent and leaves allowance null.
    const revokedTwice = await browser.send("POST", "/v1/web/routines/allowance/revoke", {
      shop: owned.tenant,
      routineId: routine.id,
    });
    expect(revokedTwice.status).toBe(200);
    expect((revokedTwice.body.routine as { allowance: unknown }).allowance).toBeNull();

    // Remove the routine.
    // A bare remove is refused: removal needs the owner's settled yes for this exact routine.
    expect((await browser.send("POST", "/v1/web/routines/remove", { shop: owned.tenant, routineId: routine.id })).status).toBe(400);
    const openRoutine = await browser.send("POST", "/v1/web/routines/removal", { shop: owned.tenant, routineId: routine.id, name: "Night replies" });
    expect(openRoutine.status).toBe(200);
    const routineReq = openRoutine.body.request as { id: string; revision: number };
    const settleRoutine = await browser.send("POST", "/v1/web/routines/removal/decision", {
      shop: owned.tenant, approval: routineReq.id, seenRevision: routineReq.revision, approve: true,
    });
    expect(settleRoutine.status).toBe(200);
    const removedRoutine = await browser.send("POST", "/v1/web/routines/remove", {
      shop: owned.tenant, routineId: routine.id, approval: routineReq.id,
    });
    expect(removedRoutine.status).toBe(200);
    expect(removedRoutine.body).toEqual({ removed: routine.id });

    // Pause and resume the whole team.
    const teamPaused = await browser.send("POST", "/v1/web/team/pause", { shop: owned.tenant });
    expect(teamPaused.status).toBe(200);
    expect((teamPaused.body.team as { paused: boolean }).paused).toBe(true);

    const teamResumed = await browser.send("POST", "/v1/web/team/resume", { shop: owned.tenant });
    expect(teamResumed.status).toBe(200);
    expect((teamResumed.body.team as { paused: boolean }).paused).toBe(false);

    // Three-step team member removal through approval-core, then re-add (the food template starts with nam and ton).
    const openMember = await browser.send("POST", "/v1/web/team/removal", { shop: owned.tenant, member: "ton" });
    expect(openMember.status).toBe(200);
    const memberReq = openMember.body.request as { id: string; revision: number };
    const settleMember = await browser.send("POST", "/v1/web/team/removal/decision", {
      shop: owned.tenant,
      approval: memberReq.id,
      seenRevision: memberReq.revision,
      approve: true,
    });
    expect(settleMember.status).toBe(200);
    // Settling twice is refused by approval-core.
    expect((await browser.send("POST", "/v1/web/team/removal/decision", {
      shop: owned.tenant,
      approval: memberReq.id,
      seenRevision: memberReq.revision,
      approve: false,
    })).status).toBe(409);
    const removeMember = await browser.send("POST", "/v1/web/team/remove", {
      shop: owned.tenant,
      member: "ton",
      approval: memberReq.id,
    });
    expect(removeMember.status).toBe(200);
    expect((removeMember.body.team as { members: string[] }).members).not.toContain("ton");

    // The proxy must pass `addId` through: if it were dropped from the allowed keys the add would answer 400, and the replay
    // would not be told apart from another device's add.
    const addedBack = await browser.send("POST", "/v1/web/team/add", { shop: owned.tenant, member: "ton", addId: "add-ton-1" });
    expect(addedBack.status).toBe(200);
    expect((addedBack.body.team as { members: string[] }).members).toContain("ton");
    const replayed = await browser.send("POST", "/v1/web/team/add", { shop: owned.tenant, member: "ton", addId: "add-ton-1" });
    expect(replayed.status).toBe(200);
    expect(replayed.body.alreadyAddedByThisRequest).toBe(true);
    const otherAdd = await browser.send("POST", "/v1/web/team/add", { shop: owned.tenant, member: "ton", addId: "add-ton-2" });
    expect(otherAdd.status).toBe(409);

    // Answer a first-week question once; answering again is refused.
    const answered = await browser.send("POST", "/v1/web/questions/answer", {
      shop: owned.tenant,
      questionId: questions[0]!.id,
      text: "Free delivery over 1,000 baht",
    });
    expect(answered.status).toBe(200);
    const answeredAgain = await browser.send("POST", "/v1/web/questions/answer", {
      shop: owned.tenant,
      questionId: questions[0]!.id,
      text: "Different answer",
    });
    expect(answeredAgain.status).toBe(409);

    // Helper is refused on every routines, schedules, team and questions route.
    for (const [method, path, body] of [
      ["GET", `/v1/web/routines?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/routines", { shop: helped.tenant, name: "Morning", action: "brief", trigger: { kind: "daily", at: "08:00" } }],
      ["GET", `/v1/web/schedules?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/routines/pause", { shop: helped.tenant, routineId: routine.id }],
      ["POST", "/v1/web/routines/resume", { shop: helped.tenant, routineId: routine.id }],
      ["POST", "/v1/web/routines/removal", { shop: helped.tenant, routineId: routine.id, name: "Night replies" }],
      ["POST", "/v1/web/routines/removal/decision", { shop: helped.tenant, approval: routineReq.id, seenRevision: 1, approve: true }],
      ["POST", "/v1/web/routines/remove", { shop: helped.tenant, routineId: routine.id, approval: routineReq.id }],
      ["POST", "/v1/web/routines/allowance", { shop: helped.tenant, routineId: routine.id, scope: "order_status_reply" }],
      ["POST", "/v1/web/routines/allowance/revoke", { shop: helped.tenant, routineId: routine.id }],
      ["POST", "/v1/web/team/pause", { shop: helped.tenant }],
      ["POST", "/v1/web/team/resume", { shop: helped.tenant }],
      ["POST", "/v1/web/team/member/pause", { shop: helped.tenant, member: "pim" }],
      ["POST", "/v1/web/team/member/resume", { shop: helped.tenant, member: "pim" }],
      ["POST", "/v1/web/team/add", { shop: helped.tenant, member: "pim" }],
      ["POST", "/v1/web/team/removal", { shop: helped.tenant, member: "pim" }],
      ["POST", "/v1/web/team/removal/decision", { shop: helped.tenant, approval: memberReq.id, seenRevision: 1, approve: true }],
      ["POST", "/v1/web/team/remove", { shop: helped.tenant, member: "pim", approval: memberReq.id }],
      ["POST", "/v1/web/questions/answer", { shop: helped.tenant, questionId: questions[0]!.id, text: "hi" }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, path, body);
      expect([method, path, refused.status, refused.body]).toEqual([method, path, 403, { error: "owner_only" }]);
    }
  });

  it("supports owner CRUD and refuses helpers on /v1/web/team/characters", async () => {
    const { owned, helped, browser } = await ownerAndHelper();
    const character = {
      id: "ch-web-1",
      name: "Mali Web",
      role: "Sales closer",
      look: { colour: "peach", accessory: "none" },
      soul: { persona: "Warm and helpful.", tone: "friendly", length: "short", boundaries: "Always ask first.", starterPrompts: [] },
      skills: ["Follow up"],
      connectors: [],
      powers: { externalWrites: "ask", shellCommands: "never", spendMoney: "never" },
    };
    const saved = await browser.send("POST", "/v1/web/team/characters", { shop: owned.tenant, character });
    expect(saved.status).toBe(200);
    expect((saved.body.character as { id: string }).id).toBe("ch-web-1");

    const listed = await browser.send("GET", `/v1/web/team/characters?shop=${encodeURIComponent(owned.tenant)}`);
    expect(listed.status).toBe(200);
    expect((listed.body.characters as { id: string }[]).map((c) => c.id)).toEqual(["ch-web-1"]);

    for (const [method, path, body] of [
      ["GET", `/v1/web/team/characters?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/team/characters", { shop: helped.tenant, character }],
      ["POST", "/v1/web/team/characters/delete", { shop: helped.tenant, id: "ch-web-1" }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, path, body);
      expect([method, path, refused.status, refused.body]).toEqual([method, path, 403, { error: "owner_only" }]);
    }

    const removed = await browser.send("POST", "/v1/web/team/characters/delete", { shop: owned.tenant, id: "ch-web-1" });
    expect(removed.status).toBe(200);
    expect(removed.body.characters).toEqual([]);
  });

  it("supports owner reads/writes and refuses helpers and 'allowed' on /v1/web/team/powers and /v1/web/team/members/propose (item 386b)", async () => {
    const { owned, helped, browser } = await ownerAndHelper();

    const readPowers = await browser.send("GET", `/v1/web/team/powers?shop=${encodeURIComponent(owned.tenant)}&member=nam`);
    expect(readPowers.status).toBe(200);
    expect(readPowers.body).toEqual({ member: "nam", never: [] });

    const setNever = await browser.send("POST", "/v1/web/team/powers", {
      shop: owned.tenant,
      member: "nam",
      power: "reply_customers",
      answer: "never",
    });
    expect(setNever.status).toBe(200);
    expect(setNever.body).toEqual({ member: "nam", never: ["reply_customers"] });

    const badAllowed = await browser.send("POST", "/v1/web/team/powers", {
      shop: owned.tenant,
      member: "nam",
      power: "reply_customers",
      answer: "allowed",
    });
    expect(badAllowed.status).toBe(400);
    expect(badAllowed.body).toEqual({ error: "not_offered" });

    const proposed = await browser.send("POST", "/v1/web/team/members/propose", {
      shop: owned.tenant,
      sentence: "Draft warm replies to customers on LINE",
    });
    expect(proposed.status).toBe(200);
    expect((proposed.body.proposal as { jobKind: string }).jobKind).toBe("reply");

    for (const [method, path, body] of [
      ["GET", `/v1/web/team/powers?shop=${encodeURIComponent(helped.tenant)}&member=nam`],
      ["POST", "/v1/web/team/powers", { shop: helped.tenant, member: "nam", power: "reply_customers", answer: "never" }],
      ["POST", "/v1/web/team/members/propose", { shop: helped.tenant, sentence: "Draft replies" }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, path, body);
      expect([method, path, refused.status, refused.body]).toEqual([method, path, 403, { error: "owner_only" }]);
    }
  });
});

describe("customize and memory", () => {
  it("reads, remembers, confirms, corrects and forgets via three-step approval, refusing helpers", async () => {
    const { owned, helped, browser } = await ownerAndHelper();

    const remembered = await browser.send("POST", "/v1/web/memory/remember", {
      shop: owned.tenant,
      text: "Closed on Mondays",
    });
    expect(remembered.status).toBe(200);
    const factId = remembered.body.id as string;
    // Item 364: words that look like an ID number are refused by what they looked like (the number is made up).
    const refused = await browser.send("POST", "/v1/web/memory/remember", { shop: owned.tenant, text: "ID 1-2345-67890-12-1" });
    expect([refused.status, refused.body]).toEqual([400, { error: "looks_like_id_number" }]);

    // Propose a customer-sourced waiting fact so we can confirm it through the proxy.
    const proposed = await proposeFact(bindings, owned.tenant, "Parking behind the shop", { kind: "customer", chat: "chat-1" });
    expect(proposed.ok).toBe(true);
    const waitingId = proposed.ok ? proposed.fact.id : "";

    const listed = await browser.send("GET", `/v1/web/memory?shop=${encodeURIComponent(owned.tenant)}`);
    expect(listed.status).toBe(200);
    expect((listed.body.facts as { id: string }[]).map((f) => f.id)).toEqual([factId, waitingId]);

    const confirmed = await browser.send("POST", "/v1/web/memory/confirm", { shop: owned.tenant, id: waitingId });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe("confirmed");

    const corrected = await browser.send("POST", "/v1/web/memory/correct", {
      shop: owned.tenant,
      id: factId,
      text: "Closed on Tuesdays",
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.text).toBe("Closed on Tuesdays");

    // Forgetting without an approval is refused.
    const bareForget = await browser.send("POST", "/v1/web/memory/forget", { shop: owned.tenant, id: factId });
    expect(bareForget.status).toBe(400);

    // Three-step approval-core forget settles once and consumes once.
    const opened = await browser.send("POST", "/v1/web/memory/removal", {
      shop: owned.tenant,
      id: factId,
      text: "Closed on Tuesdays",
    });
    expect(opened.status).toBe(200);
    const ask = opened.body.request as { id: string; revision: number };

    const settled = await browser.send("POST", "/v1/web/memory/removal/decision", {
      shop: owned.tenant,
      approval: ask.id,
      seenRevision: ask.revision,
      approve: true,
    });
    expect(settled.status).toBe(200);
    expect((await browser.send("POST", "/v1/web/memory/removal/decision", {
      shop: owned.tenant,
      approval: ask.id,
      seenRevision: ask.revision,
      approve: false,
    })).status).toBe(409);

    const forgotten = await browser.send("POST", "/v1/web/memory/forget", {
      shop: owned.tenant,
      id: factId,
      approval: ask.id,
    });
    expect(forgotten.status).toBe(200);
    expect(forgotten.body).toEqual({ id: factId });

    const forgottenTwice = await browser.send("POST", "/v1/web/memory/forget", {
      shop: owned.tenant,
      id: factId,
      approval: ask.id,
    });
    expect(forgottenTwice.status).toBe(409);
    expect(forgottenTwice.body).toEqual({ error: "approval_consumed" });

    // Helper is refused on every memory read and write route.
    for (const [method, path, body] of [
      ["GET", `/v1/web/memory?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/memory/remember", { shop: helped.tenant, text: "Test" }],
      ["POST", "/v1/web/memory/confirm", { shop: helped.tenant, id: waitingId }],
      ["POST", "/v1/web/memory/correct", { shop: helped.tenant, id: waitingId, text: "Edited" }],
      ["POST", "/v1/web/memory/removal", { shop: helped.tenant, id: waitingId, text: "Parking behind the shop" }],
      ["POST", "/v1/web/memory/removal/decision", { shop: helped.tenant, approval: ask.id, seenRevision: 1, approve: true }],
      ["POST", "/v1/web/memory/forget", { shop: helped.tenant, id: waitingId, approval: ask.id }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, path, body);
      expect([method, path, refused.status, refused.body]).toEqual([method, path, 403, { error: "owner_only" }]);
    }
  });
});

describe("Manut's update feed", () => {
  it("reads the owner's posts a page at a time, shows a helper none of the owner's, and passes on no other query", async () => {
    const { owned, helped, browser } = await ownerAndHelper();
    for (const [shop, at] of [[owned.tenant, 1], [helped.tenant, 2]] as const) {
      const posted = await tenantCall(bindings, shop, "/updates/post", { method: "POST",
        headers: { "content-type": "application/json", "x-updates": "1" }, body: JSON.stringify({ tenant: shop,
          kind: "routine.done", member: "ton", at: Date.now() + at, opens: { routine: "rt-a" }, params: { routineId: "rt-a" } }) });
      expect(posted.status).toBe(200);
    }
    const read = await browser.send("GET", `/v1/web/feed?shop=${encodeURIComponent(owned.tenant)}&limit=1`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ posts: [{ kind: "routine.done", member: "ton", opens: { routine: "rt-a" } }],
      next: null });
    // At the shop the person only helps at, a routine is the owner's: the helper reads nothing of it, nor of their own
    // sign-in there.
    // An empty `before` is the first page, not an invalid id.
    const empty = await browser.send("GET", `/v1/web/feed?shop=${encodeURIComponent(owned.tenant)}&before=&limit=20`);
    expect(empty).toMatchObject({ status: 200, body: { posts: [{ kind: "routine.done" }] } });
    const helping = await browser.send("GET", `/v1/web/feed?shop=${encodeURIComponent(helped.tenant)}`);
    expect(helping).toMatchObject({ status: 200, body: { posts: [], next: null } });
    for (const query of ["&tenant=x", "&role=owner", "&since=1"]) {
      const refused = await browser.send("GET", `/v1/web/feed?shop=${encodeURIComponent(owned.tenant)}${query}`);
      expect([query, refused.status]).toEqual([query, 400]);
    }
  });
});

describe("budget and limits in integer satang", () => {
  it("returns integer satang for the owner, refuses a helper without sales grant, and allows one with sales grant", async () => {
    const { owned, helped, browser, helperId } = await ownerAndHelper();

    const ownerBudget = await browser.send("GET", `/v1/web/budget?shop=${encodeURIComponent(owned.tenant)}`);
    expect(ownerBudget.status).toBe(200);
    expect(typeof ownerBudget.body.month).toBe("string");
    for (const field of ["capSatang", "spentSatang", "heldSatang", "remainingSatang"]) {
      expect(Number.isInteger(ownerBudget.body[field])).toBe(true);
    }

    // Helper without `sales` grant is refused.
    const denied = await browser.send("GET", `/v1/web/budget?shop=${encodeURIComponent(helped.tenant)}`);
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({ error: "owner_only" });

    // Owner of `helped` grants `sales` visibility to this helper.
    const helpedOwnerPerson = await lifted(address("helped-owner"));
    await linkAccount(helped, helpedOwnerPerson);
    const opened = await asSession<{ session: { accessToken: string } }>(
      helpedOwnerPerson.headers, "POST", "/v1/shops/session", { shop: helped.tenant },
    );
    expect(opened.status).toBe(200);
    const granted = await asSession(
      { authorization: `Bearer ${opened.body.session.accessToken}` },
      "POST", "/v1/people/access", { helperId, access: "sales", on: true },
    );
    expect(granted.status).toBe(200);

    // Helper with `sales` grant can now read the shop's budget in integer satang.
    const allowed = await browser.send("GET", `/v1/web/budget?shop=${encodeURIComponent(helped.tenant)}`);
    expect(allowed.status).toBe(200);
    for (const field of ["capSatang", "spentSatang", "heldSatang", "remainingSatang"]) {
      expect(Number.isInteger(allowed.body[field])).toBe(true);
    }
  });
});

describe("vault sign-ins, outposts and Google Sheets", () => {
  it("manages vault sign-ins and outposts for the owner without leaking passwords, and refuses helpers", async () => {
    const { owned, helped, browser } = await ownerAndHelper();
    const secretPw = "SuperSecretShopPass!2026";

    const created = await browser.send("POST", "/v1/web/vault/sign-ins", {
      shop: owned.tenant,
      site: "Shopee Seller",
      origins: ["https://seller.shopee.co.th", "https://accounts.shopee.co.th"],
      username: "northlight",
      password: secretPw,
      members: ["nam"],
    });
    expect(created.status).toBe(200);
    expect(created.text).not.toContain(secretPw);
    const signInId = (created.body.signIn as { id: string }).id;

    const listed = await browser.send("GET", `/v1/web/vault/sign-ins?shop=${encodeURIComponent(owned.tenant)}`);
    expect(listed.status).toBe(200);
    expect(listed.text).not.toContain(secretPw);
    expect((listed.body.signIns as { id: string }[]).map((s) => s.id)).toEqual([signInId]);

    const newPw = "RotatedShopPass!2026";
    const rotated = await browser.send("POST", "/v1/web/vault/sign-ins/password", {
      shop: owned.tenant,
      signInId,
      password: newPw,
    });
    expect(rotated.status).toBe(200);
    expect(rotated.text).not.toContain(newPw);

    const members = await browser.send("POST", "/v1/web/vault/sign-ins/members", {
      shop: owned.tenant,
      signInId,
      members: ["nam", "ton"],
    });
    expect(members.status).toBe(200);
    expect((members.body.signIn as { members: string[] }).members).toEqual(["nam", "ton"]);

    const renamed = await browser.send("POST", "/v1/web/vault/sign-ins/rename", {
      shop: owned.tenant,
      signInId,
      site: "Shopee Main",
    });
    expect(renamed.status).toBe(200);
    expect((renamed.body.signIn as { site: string }).site).toBe("Shopee Main");

    const narrowed = await browser.send("POST", "/v1/web/vault/sign-ins/change", {
      shop: owned.tenant,
      signInId,
      origins: ["https://seller.shopee.co.th"],
      username: "northlight",
      password: null,
    });
    expect(narrowed.status).toBe(200);
    expect((narrowed.body.signIn as { origins: string[] }).origins).toEqual(["https://seller.shopee.co.th"]);

    const removedSignIn = await browser.send("POST", "/v1/web/vault/sign-ins/remove", {
      shop: owned.tenant,
      signInId,
    });
    expect(removedSignIn.status).toBe(200);
    expect(removedSignIn.body).toMatchObject({ removed: true, signInId });

    // Register an outpost via operator so we can list, rename and remove it through the web proxy.
    const registered = await admin<{ outpost: { id: string } }>("POST", "/v1/admin/outposts", {
      tenant: owned.tenant,
      name: "Shop Mac",
      kind: "this_mac",
    });
    expect(registered.status).toBe(200);
    const outpostId = registered.body.outpost.id;

    const outposts = await browser.send("GET", `/v1/web/vault/outposts?shop=${encodeURIComponent(owned.tenant)}`);
    expect(outposts.status).toBe(200);
    expect((outposts.body.outposts as { id: string }[]).map((o) => o.id)).toEqual([outpostId]);

    const renamedOutpost = await browser.send("POST", "/v1/web/vault/outposts/rename", {
      shop: owned.tenant,
      outpostId,
      name: "Front Desk Mac",
    });
    expect(renamedOutpost.status).toBe(200);
    expect((renamedOutpost.body.outpost as { name: string }).name).toBe("Front Desk Mac");

    const removedOutpost = await browser.send("POST", "/v1/web/vault/outposts/remove", {
      shop: owned.tenant,
      outpostId,
    });
    expect(removedOutpost.status).toBe(200);
    expect(removedOutpost.body).toMatchObject({ removed: true, outpostId });

    // Helper is refused on every vault route.
    for (const [method, path, body] of [
      ["GET", `/v1/web/vault/sign-ins?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/vault/sign-ins", { shop: helped.tenant, site: "X", origins: ["https://x.example"], username: "u", password: "p", members: ["nam"] }],
      ["POST", "/v1/web/vault/sign-ins/password", { shop: helped.tenant, signInId, password: "p" }],
      ["POST", "/v1/web/vault/sign-ins/members", { shop: helped.tenant, signInId, members: ["nam"] }],
      ["POST", "/v1/web/vault/sign-ins/rename", { shop: helped.tenant, signInId, site: "Y" }],
      ["POST", "/v1/web/vault/sign-ins/change", { shop: helped.tenant, signInId, origins: ["https://x.example"], username: "u", password: null }],
      ["POST", "/v1/web/vault/sign-ins/remove", { shop: helped.tenant, signInId }],
      ["GET", `/v1/web/vault/outposts?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/vault/outposts/rename", { shop: helped.tenant, outpostId, name: "X" }],
      ["POST", "/v1/web/vault/outposts/remove", { shop: helped.tenant, outpostId }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, path, body);
      expect([method, path, refused.status, refused.body]).toEqual([method, path, 403, { error: "owner_only" }]);
    }
  });

  it("proxies Google status, connect, books and disconnect for the owner, and refuses helpers", async () => {
    installGoogle();
    const gEnv = googleEnv;
    const { owned, helped, browser } = await ownerAndHelper();

    // Unconfigured env answers 503 google_not_configured for a signed-in owner.
    const unconfigured = await browser.send("GET", `/v1/web/google?shop=${encodeURIComponent(owned.tenant)}`);
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body).toEqual({ error: "google_not_configured" });

    // Configured env: initial status is disconnected.
    const before = await browser.send("GET", `/v1/web/google?shop=${encodeURIComponent(owned.tenant)}`, undefined, { env: gEnv });
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ connected: false, connection: null });

    // Start OAuth connect and finish the public callback with the fake Google.
    const started = await browser.send("POST", "/v1/web/google/connect", { shop: owned.tenant }, { env: gEnv });
    expect(started.status).toBe(200);
    const authUrl = started.body.url as string;
    expect(authUrl).toContain("https://google.test/");
    const cbContext = createExecutionContext();
    const cbRes = await worker.fetch(new Request(`${API}${callbackPath(world.google.consent(authUrl))}`, {
      headers: { "cf-connecting-ip": freshIp() },
    }), gEnv, cbContext);
    await waitOnExecutionContext(cbContext);
    expect(cbRes.status).toBe(200);

    const connected = await browser.send("GET", `/v1/web/google?shop=${encodeURIComponent(owned.tenant)}`, undefined, { env: gEnv });
    expect(connected.status).toBe(200);
    expect(connected.body.connected).toBe(true);

    // Asking Ton for books goes through the owner session (consent required when shop has not consented, invalid_month for bad format).
    const badMonth = await browser.send("POST", "/v1/web/google/books", {
      shop: owned.tenant,
      month: "not-a-month",
    }, { env: gEnv });
    expect(badMonth.status).toBe(400);
    expect(badMonth.body).toEqual({ error: "invalid_month" });
    const needsConsent = await browser.send("POST", "/v1/web/google/books", {
      shop: owned.tenant,
      month: lastMonth(),
    }, { env: gEnv });
    expect(needsConsent.status).toBe(403);
    expect(needsConsent.body).toEqual({ error: "consent_required" });

    // Disconnect revokes at fake Google and forgets in the vault.
    const disconnected = await browser.send("POST", "/v1/web/google/disconnect", { shop: owned.tenant }, { env: gEnv });
    expect(disconnected.status).toBe(200);
    expect(disconnected.body).toEqual({ disconnected: true, revoked: true });
    expect(world.google.elsewhere).toEqual([]);

    // Helper is refused on every Google route.
    for (const [method, path, body] of [
      ["GET", `/v1/web/google?shop=${encodeURIComponent(helped.tenant)}`],
      ["POST", "/v1/web/google/connect", { shop: helped.tenant }],
      ["POST", "/v1/web/google/disconnect", { shop: helped.tenant }],
      ["POST", "/v1/web/google/books", { shop: helped.tenant, month: "2026-11" }],
    ] as [string, string, unknown?][]) {
      const refused = await browser.send(method, path, body, { env: gEnv });
      expect([method, path, refused.status, refused.body]).toEqual([method, path, 403, { error: "owner_only" }]);
    }
  });
});

describe("self-serve shop creation, owner link code, consent, export and account deletion", () => {
  it("creates a self-serve shop, stores its session only in an HttpOnly cookie, and mints an owner link code", async () => {
    const email = address("founder");
    const browser = new Browser();
    expect((await browser.signIn(email)).status).toBe(200);

    // When SELF_SERVE_SHOPS is closed, the route answers sign_ups_closed without creating anything.
    const closedEnv = { ...bindings } as Record<string, unknown>;
    delete closedEnv.SELF_SERVE_SHOPS;
    const closed = await browser.send("POST", "/v1/web/shops/new", {
      name: "Khao Hom",
      ownerName: "Dao",
      template: "food",
    }, { env: closedEnv as unknown as Env });
    expect(closed.status).toBe(403);
    expect(closed.body).toEqual({ error: "sign_ups_closed" });

    // When open, creates the shop, sets its HttpOnly shop cookie, and strips the bearer token from JSON.
    const made = await browser.send("POST", "/v1/web/shops/new", {
      name: "Khao Hom",
      ownerName: "Dao",
      template: "food",
    });
    expect(made.status).toBe(201);
    expect(made.body.role).toBe("owner");
    expect(made.body.ready).toBe(true);
    expect(made.body).not.toHaveProperty("session");
    expect(made.text).not.toMatch(SHOP_TOKEN);
    expect(made.text).not.toMatch(HEX64);
    const createdShopId = (made.body.shop as { id: string }).id;
    const cookieName = await shopCookieName(createdShopId);
    expect(browser.jar.has(cookieName)).toBe(true);
    expect(made.cookies.find((c) => c.startsWith(`${cookieName}=`))).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Strict$/);

    // The newly minted shop cookie works immediately on shop-scoped routes.
    const consent = await browser.send("GET", `/v1/web/consent/cloud?shop=${encodeURIComponent(createdShopId)}`);
    expect(consent.status).toBe(200);
    expect(consent.body.cloudWork).toBe(false);

    // Owner link code mints an 8-character Crockford base32 code with hyphen.
    const code = await browser.send("POST", "/v1/web/shops/owner-code", {});
    expect(code.status).toBe(200);
    expect(code.body.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(typeof code.body.expiresAt).toBe("string");
  });

  it("counts web makes against the browser's own source, the same day cap the desktop's makes share", async () => {
    // The proxy carries the browser's address to the inner route, so three people on one network make three shops and
    // a fourth from there is refused, while another network still makes one (item 305's per-source cap).
    const here = freshIp();
    const shop = { name: "Khao Hom", ownerName: "Dao", template: "food" };
    for (let i = 0; i < 3; i++) {
      const browser = new Browser();
      expect((await browser.signIn(address(`net-${i}`))).status).toBe(200);
      expect((await browser.send("POST", "/v1/web/shops/new", shop, { ip: here })).status).toBe(201);
    }
    const fourth = new Browser();
    expect((await fourth.signIn(address("net-3"))).status).toBe(200);
    const refused = await fourth.send("POST", "/v1/web/shops/new", shop, { ip: here });
    expect(refused.status).toBe(429);
    expect(refused.body.error).toBe("too_many_from_here");
    expect(refused.headers.get("retry-after")).toMatch(/^\d+$/);
    expect((await fourth.send("POST", "/v1/web/shops/new", shop)).status).toBe(201);
  });

  it("reads and updates cloud consent and exports shop data for the owner, refusing helpers", async () => {
    const { owned, helped, browser } = await ownerAndHelper();

    const readBefore = await browser.send("GET", `/v1/web/consent/cloud?shop=${encodeURIComponent(owned.tenant)}`);
    expect(readBefore.status).toBe(200);
    expect(readBefore.body.cloudWork).toBe(false);

    const updated = await browser.send("PUT", "/v1/web/consent/cloud", { shop: owned.tenant, enabled: true });
    expect(updated.status).toBe(200);
    expect(updated.body.cloudWork).toBe(true);

    const readAfter = await browser.send("GET", `/v1/web/consent/cloud?shop=${encodeURIComponent(owned.tenant)}`);
    expect(readAfter.status).toBe(200);
    expect(readAfter.body.cloudWork).toBe(true);

    const exported = await browser.send("GET", `/v1/web/tenant/export?shop=${encodeURIComponent(owned.tenant)}`);
    expect(exported.status).toBe(200);
    expect(exported.body.tenant).toBe(owned.tenant);
    expect(typeof exported.body.exportedAt).toBe("string");

    // Helper is refused on consent read, consent write and tenant export.
    expect((await browser.send("GET", `/v1/web/consent/cloud?shop=${encodeURIComponent(helped.tenant)}`)).status).toBe(403);
    expect((await browser.send("PUT", "/v1/web/consent/cloud", { shop: helped.tenant, enabled: true })).status).toBe(403);
    expect((await browser.send("GET", `/v1/web/tenant/export?shop=${encodeURIComponent(helped.tenant)}`)).status).toBe(403);
  });

  it("refuses deleting a shop the person only helps at, deletes an owner's account, and clears all cookies on success", async () => {
    // 1. A helper-only person cannot delete a shop they help at.
    const helperEmail = address("helper-only");
    const helperPerson = await lifted(helperEmail);
    const otherShop = await setupShop("Som Tam Corner");
    const inv = await invite(otherShop, "Mint", { kind: "email", address: helperEmail });
    expect(inv.status).toBe(200);
    expect((await accept(helperPerson, inviteToken(inv.body.inviteUrl))).status).toBe(200);
    const helperBrowser = new Browser();
    expect((await helperBrowser.signIn(helperEmail)).status).toBe(200);
    expect((await helperBrowser.shops()).status).toBe(200);

    const triedShop = await helperBrowser.send("POST", "/v1/web/account/deletion", {
      owned: [{ shop: otherShop.tenant, name: "Som Tam Corner" }],
    });
    expect(triedShop.status).toBe(409);
    expect(triedShop.body).toEqual({ error: "owned_changed", owned: [] });
    // Session cookies stay intact after a refusal.
    expect(helperBrowser.jar.has(SIGN_IN_COOKIE)).toBe(true);
    expect(helperBrowser.shopCookies()).toHaveLength(1);

    // 2. An owner who owns one shop and helps at another deletes their account; even when the access cookie expired
    //    and refreshed internally, the 200 answer clears every cookie and sets no fresh token cookie.
    const { owned, helped, browser } = await ownerAndHelper();
    const keptBeforeDelete = new Map(browser.jar);

    // Wrong shop name is refused and keeps cookies.
    const wrongName = await browser.send("POST", "/v1/web/account/deletion", {
      owned: [{ shop: owned.tenant, name: "Wrong Shop" }],
    });
    expect(wrongName.status).toBe(409);
    expect(wrongName.body).toEqual({ error: "name_mismatch", shop: owned.tenant });
    expect(browser.jar.has(SIGN_IN_COOKIE)).toBe(true);

    // Drop access cookie to prove refresh-then-delete still emits only Max-Age=0 clear cookies.
    browser.jar.delete(ACCESS_COOKIE);
    const deleted = await browser.send("POST", "/v1/web/account/deletion", {
      owned: [{ shop: owned.tenant, name: "Northlight Studio" }],
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({
      deleted: true,
      shops: [{ id: owned.tenant, name: "Northlight Studio" }],
      left: [{ id: helped.tenant, name: "Khao Soi Nimman" }],
    });
    expect(browser.jar.size).toBe(0);
    expect(deleted.cookies.length).toBeGreaterThanOrEqual(4);
    expect(deleted.cookies.every((line) => /Max-Age=0(;|$)/.test(line))).toBe(true);
    expect(deleted.cookies.some((line) => line.startsWith(`${SIGN_IN_COOKIE}=;`))).toBe(true);
    expect(deleted.cookies.some((line) => line.startsWith(`${ACCESS_COOKIE}=;`))).toBe(true);
    expect(deleted.cookies.some((line) => line.startsWith(`${SHOP_COOKIE_PREFIX}`))).toBe(true);

    // Any stale cookies kept before deletion no longer work on any route.
    const stale = new Browser();
    for (const [name, value] of keptBeforeDelete) stale.jar.set(name, value);
    const afterCheck = await stale.send("GET", `/v1/web/consent/cloud?shop=${encodeURIComponent(owned.tenant)}`);
    expect(afterCheck.status).toBe(401);
    expect(afterCheck.body).toEqual({ error: "signed_out", emailSignIn: true });
    expect(stale.shopCookies()).toEqual([]);

    // 3. The helper-only person deleting their own account with `{ owned: [] }` leaves the helped shop intact and
    //    clears every cookie.
    const helperDeleted = await helperBrowser.send("POST", "/v1/web/account/deletion", { owned: [] });
    expect(helperDeleted.status).toBe(200);
    expect(helperDeleted.body).toEqual({
      deleted: true,
      shops: [],
      left: [{ id: otherShop.tenant, name: "Som Tam Corner" }],
    });
    expect(helperBrowser.jar.size).toBe(0);
    // The helped shop itself still exists in the operator list.
    const shopStillThere = await admin<{ shops: { tenant: string }[] }>("GET", "/v1/admin/pilot/shops");
    expect(shopStillThere.body.shops.some((s) => s.tenant === otherShop.tenant)).toBe(true);
  });
});

describe("a chat link's read (item 331b): the link grants nothing, and every refusal answers alike", () => {
  const linkPath = (shop: string, thread: string) =>
    `/v1/web/chat/link?shop=${encodeURIComponent(shop)}&thread=${encodeURIComponent(thread)}`;
  const REFUSED = { error: "chat_not_found" };

  /// A chat in `shop`, made by a browser signed in as that workspace's owner.
  async function chatIn(owner: Browser, shop: string): Promise<string> {
    await shopConsents(shop);
    const sent = await owner.send("POST", "/v1/web/chat/messages", { shop, text: "What are our hours?" }, { env: standInEnv });
    expect(sent.status).toBe(200);
    return (sent.body.thread as { id: string }).id;
  }

  it("reads a chat for its owner and answers a missing chat, another workspace and a malformed link with one 404", async () => {
    const { owned, browser } = await ownerAndHelper();
    const thread = await chatIn(browser, owned.tenant);

    const read = await browser.send("GET", linkPath(owned.tenant, thread));
    expect(read.status).toBe(200);
    expect((read.body.thread as { id: string }).id).toBe(thread);
    expect((read.body.messages as unknown[]).length).toBe(2);
    expect(read.text).not.toMatch(SHOP_TOKEN);

    // Another owner's workspace, holding a chat of its own: this person has no session there.
    const other = await setupShop("Som Tam Corner");
    const otherOwner = new Browser();
    const otherEmail = address("som");
    await linkAccount(other, await lifted(otherEmail));
    expect((await otherOwner.signIn(otherEmail)).status).toBe(200);
    expect((await otherOwner.shops()).status).toBe(200);
    const otherThread = await chatIn(otherOwner, other.tenant);

    const missing = "cht-000000000-000-00000000";
    for (const [shop, id] of [
      [owned.tenant, missing],
      [other.tenant, otherThread],
      [other.tenant, missing],
      ["pilot:no-such-workspace", thread],
      [owned.tenant, "not-a-chat"],
      [owned.tenant, `${thread}/x`],
      ["", thread],
    ] as const) {
      const refused = await browser.send("GET", linkPath(shop, id));
      expect([shop, id, refused.status, refused.body]).toEqual([shop, id, 404, REFUSED]);
    }
    // The other workspace's owner still reads their own chat, and not this one's.
    expect((await otherOwner.send("GET", linkPath(other.tenant, otherThread))).status).toBe(200);
    expect((await otherOwner.send("GET", linkPath(owned.tenant, thread))).body).toEqual(REFUSED);
  });

  it("keeps the refreshed sign-in cookies when the chat read itself fails", async () => {
    const { owned, browser } = await ownerAndHelper();
    const thread = await chatIn(browser, owned.tenant);
    // The access cookie is gone, so the route refreshes the sign-in first; the chat read then fails.
    browser.jar.delete(ACCESS_COOKIE);
    const real = bindings.TENANT;
    const flaky = {
      ...bindings,
      TENANT: {
        idFromName: (name: string) => real.idFromName(name),
        get: (id: DurableObjectId) => {
          const stub = real.get(id);
          return { fetch: (request: Request) => new URL(request.url).pathname.startsWith("/chat")
            // A reply whose body breaks part-way: the chat route reads it and throws instead of answering.
            ? Promise.resolve(new Response(new ReadableStream({ start: (c) => c.error(new Error("cut")) }), { status: 200 }))
            : stub.fetch(request) };
        },
      },
    } as unknown as Env;
    const failed = await browser.send("GET", linkPath(owned.tenant, thread), undefined, { env: flaky });
    expect([failed.status, failed.body]).toEqual([503, { error: "web_unavailable" }]);
    expect(failed.cookies.some((line) => line.startsWith(`${ACCESS_COOKIE}=`))).toBe(true);
  });

  it("refuses a helper alike, with no grant and with every grant, and a removed helper, clearing their session", async () => {
    const { helped, browser, helperId } = await ownerAndHelper();
    const helpedOwnerEmail = address("helped-owner");
    const helpedOwnerPerson = await lifted(helpedOwnerEmail);
    await linkAccount(helped, helpedOwnerPerson);
    const helpedOwner = new Browser();
    expect((await helpedOwner.signIn(helpedOwnerEmail)).status).toBe(200);
    expect((await helpedOwner.shops()).status).toBe(200);
    const thread = await chatIn(helpedOwner, helped.tenant);
    const missing = "cht-000000000-000-00000000";

    // The helper's session reads no chat with Manut (chat.ts answers it 403 owner_only), so a link to one that exists
    // answers exactly as a link to one that does not.
    expect((await browser.send("GET", linkPath(helped.tenant, thread))).body).toEqual(REFUSED);
    expect((await browser.send("GET", linkPath(helped.tenant, missing))).body).toEqual(REFUSED);

    // Both of what a helper may see (`sales` and `chats`) open no chat with Manut either.
    const opened = await asSession<{ session: { accessToken: string } }>(
      helpedOwnerPerson.headers, "POST", "/v1/shops/session", { shop: helped.tenant },
    );
    const ownerHeaders = { authorization: `Bearer ${opened.body.session.accessToken}` };
    for (const access of ["sales", "chats"]) {
      expect((await asSession(ownerHeaders, "POST", "/v1/people/access", { helperId, access, on: true })).status).toBe(200);
    }
    const granted = await browser.send("GET", linkPath(helped.tenant, thread));
    expect([granted.status, granted.body]).toEqual([404, REFUSED]);

    // Removed: the same answer, and the session that can open nothing again is cleared.
    const cookie = await shopCookieName(helped.tenant);
    expect(browser.jar.has(cookie)).toBe(true);
    expect((await admin("POST", "/v1/admin/people/remove", { tenant: helped.tenant, helperId })).status).toBe(200);
    const removed = await browser.send("GET", linkPath(helped.tenant, thread));
    expect([removed.status, removed.body]).toEqual([404, REFUSED]);
    expect(browser.jar.has(cookie)).toBe(false);
    expect((await browser.send("GET", linkPath(helped.tenant, thread))).body).toEqual(REFUSED);

    // The owner reads it all along.
    expect((await helpedOwner.send("GET", linkPath(helped.tenant, thread))).status).toBe(200);
  });

  it("answers signed out as every route does, so the page can sign in and come back, and refuses any other query or method", async () => {
    const { owned, browser } = await ownerAndHelper();
    const thread = await chatIn(browser, owned.tenant);
    const signedOut = await new Browser().send("GET", linkPath(owned.tenant, thread));
    expect([signedOut.status, signedOut.body]).toEqual([401, { error: "signed_out", emailSignIn: true }]);

    // `before` pages back as the chat read does; anything else is a request the page never makes.
    const earlier = await browser.send("GET", `${linkPath(owned.tenant, thread)}&before=m2`);
    expect(earlier.status).toBe(200);
    expect((earlier.body.messages as { id: string }[]).map((one) => one.id)).toEqual(["m1"]);
    expect((await browser.send("GET", `${linkPath(owned.tenant, thread)}&before=x`)).status).toBe(400);
    expect((await browser.send("GET", `${linkPath(owned.tenant, thread)}&limit=1`)).status).toBe(400);
    expect((await browser.send("GET", `${linkPath(owned.tenant, thread)}&thread=${thread}`)).status).toBe(400);
    expect((await browser.send("POST", linkPath(owned.tenant, thread), {})).status).toBe(405);
  });
});

describe("workspace notifications from the web app (item 349)", () => {
  it("registers this browser under the shop session the cookie holds, reads and sets the toggle, and forgets it at sign-out", async () => {
    const { owned, helped, browser } = await ownerAndHelper();
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const web = { endpoint: "https://fcm.googleapis.com/fcm/send/web-session-349", p256dh: b64(raw),
      auth: b64(crypto.getRandomValues(new Uint8Array(16))) };
    const read = await browser.send("GET", `/v1/web/notify?shop=${encodeURIComponent(owned.tenant)}`);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ on: true, quietHours: { start: "22:00", end: "08:00" }, device: { web: false, apns: false } });
    const made = await browser.send("POST", "/v1/web/notify/device", { shop: owned.tenant, web });
    expect(made.status).toBe(200);
    expect((made.body as { device: unknown }).device).toEqual({ web: true, apns: false });
    // Only a browser subscription goes through the web app: a phone token is the phone's own route.
    expect((await browser.send("POST", "/v1/web/notify/device", { shop: owned.tenant, apns: { token: "a".repeat(64), env: "sandbox" } }))
      .status).toBe(400);
    const off = await browser.send("PUT", "/v1/web/notify/prefs", { shop: owned.tenant, on: false });
    expect((off.body as { on: boolean }).on).toBe(false);
    // The helper's shop is theirs to set apart: a helper hears of approvals alone.
    const theirs = await browser.send("GET", `/v1/web/notify?shop=${encodeURIComponent(helped.tenant)}`);
    expect((theirs.body as { kinds: string[] }).kinds).toEqual(["approval"]);
    const kept = () => runInDurableObject(bindings.TENANT.get(bindings.TENANT.idFromName(`t:${owned.tenant}`)),
      async (_instance, state) => [...(await state.storage.list({ prefix: "wpush:dev:" })).keys()]);
    expect(await kept()).toHaveLength(1);
    expect((await browser.send("POST", "/v1/web/sign-out", {})).status).toBe(200);
    expect(await kept()).toHaveLength(0);
  });
});

describe("sharing a chat from a device with no desktop runtime (item 331f)", () => {
  beforeEach(async () => {
    expect((await setFlags({ chatLinks: true })).status).toBe(200);
    forgetChatLinkSwitch();
  });
  afterEach(async () => {
    expect((await setFlags({ chatLinks: false })).status).toBe(200);
    forgetChatLinkSwitch();
  });

  it("asks, settles once and makes the link only through the server-held ask, and refuses a helper and every other way", async () => {
    const { owned, helped, browser } = await ownerAndHelper();
    await shopConsents(owned.tenant);
    const sent = await browser.send("POST", "/v1/web/chat/messages", { shop: owned.tenant, text: "Our prices" }, { env: standInEnv });
    expect(sent.status).toBe(200);
    const thread = (sent.body.thread as { id: string }).id;

    // Exactly the ask's fields beside `shop`; there is no web route that makes a link on the conversation alone.
    expect((await browser.send("POST", "/v1/web/chat-links/ask", { shop: owned.tenant, thread })).status).toBe(400);
    expect((await browser.send("POST", "/v1/web/chat-links/ask",
      { shop: owned.tenant, thread, includeDetails: false, approval: "x" })).status).toBe(400);
    expect((await browser.send("POST", "/v1/web/chat-links", { shop: owned.tenant, thread, includeDetails: false })).status).toBe(405);

    const opened = await browser.send("POST", "/v1/web/chat-links/ask", { shop: owned.tenant, thread, includeDetails: false });
    expect(opened.status).toBe(200);
    const request = opened.body.request as { id: string; kind: string; revision: number; detail: { threadId: string } };
    expect(request).toMatchObject({ kind: "public_post", revision: 1, detail: { threadId: thread } });
    const listPath = `/v1/web/chat-links?shop=${encodeURIComponent(owned.tenant)}`;
    expect((await browser.send("GET", listPath)).body).toMatchObject({ publishing: "on", links: [] });

    const decision = { shop: owned.tenant, approval: request.id, seenRevision: request.revision, approve: true };
    const made = await browser.send("POST", "/v1/web/chat-links/ask/decision", decision);
    expect(made.status).toBe(200);
    const link = made.body.link as { id: string; url: string };
    expect(link.url).toMatch(/\/shared\/[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{32}$/);
    expect(made.text).not.toMatch(SHOP_TOKEN);
    // A replay of the same press makes nothing more, and names the link the first one made.
    expect(await browser.send("POST", "/v1/web/chat-links/ask/decision", decision))
      .toMatchObject({ status: 409, body: { error: "already_decided", linkId: link.id } });
    expect(((await browser.send("GET", listPath)).body.links as { id: string }[]).map((one) => one.id)).toEqual([link.id]);
    expect((await browser.send("POST", "/v1/web/chat-links/stop", { shop: owned.tenant, id: link.id })).body).toEqual({ id: link.id });

    // Where the person only helps, they can share none of the owner's conversations.
    expect(await browser.send("POST", "/v1/web/chat-links/ask", { shop: helped.tenant, thread, includeDetails: false }))
      .toMatchObject({ status: 403, body: { error: "not_yours" } });
  });
});

describe("a receipt's read (item 331j): only the workspace's owner reads it, and every refusal answers alike", () => {
  const readPath = (token: string) => `/v1/web/receipt?token=${encodeURIComponent(token)}`;
  const REFUSED = { error: "receipt_not_found" };

  /// A payment recorded for `tenant`, as the operator does once the money is seen, and its receipt token.
  async function paid(tenant: string, amountSatang = 49900): Promise<{ id: string; token: string }> {
    const made = await admin<{ id: string }>("POST", "/v1/admin/pilot/subscription-payments",
      { tenant, amountSatang, slipRef: `KB-${crypto.randomUUID()}`, slipNote: "private note from the slip" });
    expect(made.status).toBe(200);
    const token = receiptToken(tenant, made.body.id);
    expect(token).not.toBeNull();
    return { id: made.body.id, token: token! };
  }

  it("reads a recorded payment for its owner, with only what a receipt shows, in whole satang", async () => {
    const { owned, browser } = await ownerAndHelper();
    const { id, token } = await paid(owned.tenant);
    expect(token).toHaveLength(RECEIPT_TOKEN_LENGTH);

    const read = await browser.send("GET", readPath(token));
    expect(read.status).toBe(200);
    expect(read.body).toEqual({
      receipt: {
        reference: id,
        item: "subscription",
        amountSatang: 49900,
        currency: "thb",
        paidAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        business: "Northlight Studio",
      },
    });
    expect(Number.isInteger((read.body.receipt as { amountSatang: number }).amountSatang)).toBe(true);
    // Nothing of the slip, the shop's other records or a credential goes out with it.
    expect(read.text).not.toMatch(/KB-|private note|slipRef|pi_|cs_|tenant|pilot:/);
    expect(read.text).not.toMatch(SHOP_TOKEN);
  });

  it("answers a signed-out visitor, a malformed token, an unknown payment and another workspace's payment with one 404", async () => {
    const { owned, helped, browser } = await ownerAndHelper();
    const mine = await paid(owned.tenant);
    const theirs = await paid(helped.tenant);
    const other = await setupShop("Som Tam Corner");
    const strangers = await paid(other.tenant);
    const unknown = receiptToken(owned.tenant, "sub-000000000-000-00000000")!;
    // A payment of the helped workspace named under the owned one's id, and the owned payment under another workspace's.
    const crossed = receiptToken(owned.tenant, theirs.id)!;

    const refusals: [string, string][] = [
      ["unknown payment", readPath(unknown)],
      ["another workspace's payment under its own workspace", readPath(strangers.token)],
      ["a payment id of another workspace under mine", readPath(crossed)],
      ["no token", "/v1/web/receipt"],
      ["empty token", readPath("")],
      ["one character short", readPath(mine.token.slice(0, -1))],
      ["one character long", readPath(`${mine.token}0`)],
      ["upper case", readPath(mine.token.toUpperCase())],
      ["no dot", readPath(mine.token.replace(".", "-"))],
      ["a payment id alone", readPath(mine.id)],
      ["a path in it", readPath(`../${mine.token.slice(3)}`)],
      ["a second key", `${readPath(mine.token)}&shop=${encodeURIComponent(owned.tenant)}`],
      ["the token twice", `${readPath(mine.token)}&token=${mine.token}`],
    ];
    for (const [label, path] of refusals) {
      const refused = await browser.send("GET", path);
      expect([label, refused.status, refused.body]).toEqual([label, 404, REFUSED]);
    }
    const signedOut = await new Browser().send("GET", readPath(mine.token));
    expect([signedOut.status, signedOut.body]).toEqual([404, REFUSED]);
    // The owner still reads their own, so none of the above was the route being closed.
    expect((await browser.send("GET", readPath(mine.token))).status).toBe(200);
  });

  it("refuses a helper of the workspace, with every grant on, exactly as it refuses a stranger", async () => {
    const { helped, browser, helperId } = await ownerAndHelper();
    const theirs = await paid(helped.tenant);
    const refused = await browser.send("GET", readPath(theirs.token));
    expect([refused.status, refused.body]).toEqual([404, REFUSED]);

    const ownerEmail = address("helped-owner");
    const ownerPerson = await lifted(ownerEmail);
    await linkAccount(helped, ownerPerson);
    const owner = new Browser();
    expect((await owner.signIn(ownerEmail)).status).toBe(200);
    expect((await owner.shops()).status).toBe(200);
    const opened = await asSession<{ session: { accessToken: string } }>(
      ownerPerson.headers, "POST", "/v1/shops/session", { shop: helped.tenant },
    );
    const ownerHeaders = { authorization: `Bearer ${opened.body.session.accessToken}` };
    for (const access of ["sales", "chats"]) {
      expect((await asSession(ownerHeaders, "POST", "/v1/people/access", { helperId, access, on: true })).status).toBe(200);
    }
    expect((await browser.send("GET", readPath(theirs.token))).body).toEqual(REFUSED);
    expect((await owner.send("GET", readPath(theirs.token))).status).toBe(200);
  });

  it("keeps whole satang for any amount and refuses a stored amount that is not whole", async () => {
    const { owned, browser } = await ownerAndHelper();
    for (const amountSatang of [1, 24900, 49900, 1234567]) {
      const { token } = await paid(owned.tenant, amountSatang);
      const read = await browser.send("GET", readPath(token));
      expect((read.body.receipt as { amountSatang: number }).amountSatang).toBe(amountSatang);
      expect(read.text).toContain(`"amountSatang":${amountSatang},`);
    }
    // A record that somehow holds a fraction is not a receipt: money here is never a float.
    const bad = await paid(owned.tenant);
    await runInDurableObject(tenantStub(bindings, owned.tenant), async (_instance, state) => {
      const key = `pilot-sub:${encodeURIComponent(owned.tenant)}:${bad.id}`;
      const record = (await state.storage.get<Record<string, unknown>>(key))!;
      await state.storage.put(key, { ...record, amountSatang: 499.5 });
    });
    expect((await browser.send("GET", readPath(bad.token))).body).toEqual(REFUSED);
  });

  it("is a read only: any other method is refused and nothing is changed", async () => {
    const { owned, browser } = await ownerAndHelper();
    const { token } = await paid(owned.tenant);
    for (const method of ["POST", "PUT", "DELETE"]) {
      expect((await browser.send(method, readPath(token))).status).toBe(405);
    }
  });
});
