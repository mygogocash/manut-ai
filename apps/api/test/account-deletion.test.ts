import { createExecutionContext, runDurableObjectAlarm, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHash, MAX_TRIES, REVOKE, type AccountDeletionRecord } from "../src/account-store";
import worker from "../src/index";
import type { PilotDeletionRecord } from "../src/pilot-store";
import { tenantExport } from "../src/tenant-data";
import {
  admin,
  appleIdentity,
  asSession,
  auditEntries,
  bindings,
  callWith,
  emailSignIn,
  failingWhere,
  joinHelper,
  linkAccount,
  linkedOwner,
  setFlags,
  setupShop,
  type Shop,
  type SignedIn,
} from "./people-fixtures";
import { withinRateLimitWindow } from "./rate-limit-window";
import { sourceWorker } from "./source-worker";

// Deleting your own account from the app (item 124; docs/pilot-api.md, "Deleting your own account"), through the real
// Worker and objects. An owner deletes their account and their shop with it, through the same deletion record and wipe the
// operator's flow uses; a helper deletes theirs and leaves the shop, which keeps everything; nobody else can ask, and
// only for their own account; a deletion that stops part way says so and the same request finishes it; and an account
// made with Sign in with Apple has the token its sign-in kept revoked at Apple, which is stood in here at
// https://apple.test (wrangler.test.json, `TEST_APPLE_ORIGIN`). A failure there never stops the deletion: it is recorded
// and tried again. The global fetch answers Apple and LINE and everything else 599, so nothing leaves the test.

const PATH = "/v1/account/deletion";
const NONCE = "people-nonce";
/// The made-up key's public half; its private half is `TEST_APPLE_PRIVATE_KEY` in wrangler.test.json.
const SECRET_PUBLIC_JWK = { kty: "EC", crv: "P-256", x: "6XmBtgTmnHCf28NyOMesQZh9I155KBOpYMyZUWTyoZM",
  y: "89aDmsRGPv6W0F7dAyGZXvZaTqeZgjj8GSCDugz61Gk" };

type AppleCall = { url: string; form: URLSearchParams };

/// Apple's token and revoke endpoints, as the REST API's documentation describes them: a code a sign-in was given is
/// exchanged once for a refresh token whose id token names the same person; revoking answers 200 with no body, also for a
/// token already revoked. `revokeAnswer` makes the revoke fail.
class FakeApple {
  readonly calls: AppleCall[] = [];
  readonly revoked = new Set<string>();
  revokeAnswer: number | "throw" = 200;
  private readonly codes = new Map<string, { sub: string; refresh: string; used: boolean }>();

  /// A code Apple gives the app with an identity token for `sub`.
  code(sub: string): string {
    const code = `c${crypto.randomUUID().replaceAll("-", "")}.0.ab`;
    this.codes.set(code, { sub, refresh: `r${crypto.randomUUID()}`, used: false });
    return code;
  }

  /// The refresh token `code` was exchanged for.
  refreshOf(code: string | undefined): string {
    return this.codes.get(code ?? "")?.refresh ?? "";
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://api.line.me/")) return Response.json({ displayName: "Somchai" });
    if (!url.startsWith("https://apple.test/")) return Response.json({ error: "unexpected_outbound_call" }, { status: 599 });
    const form = new URLSearchParams(String(init?.body ?? ""));
    this.calls.push({ url, form });
    if (!(await this.secretIsGood(form))) return Response.json({ error: "invalid_client" }, { status: 400 });
    if (url === "https://apple.test/auth/token") {
      const kept = this.codes.get(form.get("code") ?? "");
      if (!kept || kept.used || form.get("grant_type") !== "authorization_code") {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      kept.used = true;
      const idToken = `${b64(JSON.stringify({ alg: "RS256" }))}.${b64(JSON.stringify({ sub: kept.sub }))}.sig`;
      return Response.json({ access_token: "a1", token_type: "Bearer", expires_in: 3600, refresh_token: kept.refresh,
        id_token: idToken });
    }
    if (url === "https://apple.test/auth/revoke") {
      if (this.revokeAnswer === "throw") throw new Error("fixture: Apple did not answer");
      if (this.revokeAnswer !== 200) return Response.json({ error: "server_error" }, { status: this.revokeAnswer });
      this.revoked.add(form.get("token") ?? "");
      return new Response(null, { status: 200 });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };

  /// The client secret as "Creating a client secret" asks: ES256 under the key's id, from the team, for the client.
  private async secretIsGood(form: URLSearchParams): Promise<boolean> {
    if (form.get("client_id") !== "test-client") return false;
    const [head, claims, signature] = (form.get("client_secret") ?? "").split(".");
    if (!head || !claims || !signature) return false;
    const header = JSON.parse(unb64(head)) as Record<string, unknown>;
    const body = JSON.parse(unb64(claims)) as Record<string, number | string>;
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== "ES256" || header.kid !== "TESTKEY001" || body.iss !== "TESTTEAM01" || body.sub !== "test-client" ||
        body.aud !== "https://appleid.apple.com" || Number(body.exp) <= now || Number(body.exp) - Number(body.iat) > 15_777_000) {
      return false;
    }
    const key = await crypto.subtle.importKey("jwk", SECRET_PUBLIC_JWK, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(signature),
      new TextEncoder().encode(`${head}.${claims}`));
  }
}

function b64(text: string): string {
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64(text: string): string {
  return atob(text.replace(/-/g, "+").replace(/_/g, "/"));
}
function bytes(text: string): Uint8Array {
  const raw = unb64(text);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

let apple: FakeApple;

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true })).status).toBe(200);
  apple = new FakeApple();
  vi.spyOn(globalThis, "fetch").mockImplementation(apple.fetch);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// Signing in with Apple through the real exchange, with the authorization code the app was given when `withCode`.
async function appleSignIn(options: { email?: string; withCode?: boolean } = {}): Promise<SignedIn & { code?: string }> {
  const sub = `apple-${crypto.randomUUID()}`;
  const identityToken = await appleIdentity({ sub, ...(options.email ? { email: options.email, email_verified: true } : {}) });
  const code = options.withCode === false ? undefined : apple.code(sub);
  const deviceId = `device-${crypto.randomUUID()}`;
  const response = await sourceWorker.fetch("https://api.manut.test/v1/auth/exchange", { method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "apple", identityToken, nonce: NONCE, deviceId, ...(code ? { authorizationCode: code } : {}) }) });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { tenant: string; accessToken: string; refreshToken: string };
  return { ...body, deviceId, headers: { authorization: `Bearer ${body.accessToken}` }, ...(code ? { code } : {}) };
}

function authStub() {
  return bindings.AUTH.get(bindings.AUTH.idFromName("auth"));
}

async function accountRecord(subject: string): Promise<AccountDeletionRecord | null> {
  const response = await authStub().fetch(`https://auth/account-deletion?subject=${encodeURIComponent(subject)}`);
  return ((await response.json()) as { record: AccountDeletionRecord | null }).record;
}

async function pendingRevoke(subject: string): Promise<{ tries: number; nextAt: number } | undefined> {
  const hash = await accountHash(subject);
  return runInDurableObject(authStub(), (_instance, state) => state.storage.get(`${REVOKE}${hash}`));
}

function deleteAccount(person: { headers: { authorization?: string } }, owned: { shop: string; name: string }[]) {
  return asSession<Record<string, unknown>>(person.headers, "POST", PATH, { owned });
}

async function listedShops(): Promise<string[]> {
  const listed = await admin<{ shops: { tenant: string }[] }>("GET", "/v1/admin/pilot/shops");
  expect(listed.status).toBe(200);
  return listed.body.shops.map((shop) => shop.tenant);
}

async function shopDeletion(tenant: string): Promise<PilotDeletionRecord | null> {
  const response = await authStub().fetch(`https://auth/pilot-deletions?tenant=${encodeURIComponent(tenant)}`);
  return ((await response.json()) as { deletion: PilotDeletionRecord | null }).deletion;
}

/// Whether the signed-in session still works: its own list of shops answers it.
async function stillSignedIn(person: { headers: { authorization?: string } }): Promise<boolean> {
  return (await asSession(person.headers, "GET", "/v1/shops")).status === 200;
}

/// A shop with LINE, an owner signed in with Apple (keeping their token) and linked to it, and a helper.
async function ownedShop(name = "Northlight Studio"): Promise<{ shop: Shop; owner: Awaited<ReturnType<typeof linkedOwner>> & {
  person: SignedIn & { code?: string } } }> {
  const shop = await setupShop(name);
  const person = await appleSignIn();
  const owner = await linkedOwner(shop, person);
  return { shop, owner: { ...owner, person } };
}

/// A source address of its own, so a test's tries never share the limit on deleting one's own data with another test's.
function freshAddress(): string {
  const groups = crypto.randomUUID().replaceAll("-", "").slice(0, 24).match(/.{4}/g)!;
  return `2001:db8:${groups.join(":")}`;
}

/// A deletion request through bindings with one object failing, as `callWith` sends it.
function deleteThrough(target: Parameters<typeof callWith>[0], person: { headers: { authorization: string } },
  owned: { shop: string; name: string }[]) {
  return callWith(target, PATH, { method: "POST",
    headers: { ...person.headers, "cf-connecting-ip": freshAddress() } as { authorization: string }, body: { owned } });
}

/// An owner's deletion that stops at their decision, as the sixth security read's M1 starts: AuthObject cannot settle it,
/// so the first shop's confirmation is open and waiting, and the account's record covers every shop named.
async function stopAtDecision(person: { headers: { authorization: string } }, owned: { shop: string; name: string }[]) {
  const failing = failingWhere("AUTH", (request) => new URL(request.url).pathname === "/pilot-deletions/decide");
  const stopped = await deleteThrough(failing, person, owned);
  expect(stopped.status).toBe(500);
  expect(stopped.body).toMatchObject({ error: "deletion_incomplete", step: "shops" });
}

/// Bindings with AUTH failing the requests `auth` picks and TENANT the ones `tenant` picks, each as `failingWhere` fails one.
function failingBoth(auth: (request: Request) => boolean, tenant: (request: Request) => boolean): typeof bindings {
  return { ...failingWhere("AUTH", auth), TENANT: failingWhere("TENANT", tenant).TENANT };
}

/// The Worker's bindings with `run` done once, just before the first request to `name`'s objects that `picks` chooses goes
/// on to its object. An operator's change then lands in that very moment of a deletion, whatever the load: two requests
/// sent at once would only overlap there by luck.
function landingBefore(name: "AUTH" | "TENANT", picks: (request: Request) => boolean, run: () => Promise<void>):
  typeof bindings {
  const namespace = bindings[name];
  let ran = false;
  return { ...bindings, [name]: {
    idFromName: (id: string) => namespace.idFromName(id),
    get: (id: DurableObjectId) => {
      const stub = namespace.get(id);
      return { fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        if (!ran && picks(request)) {
          ran = true;
          await run();
        }
        return stub.fetch(request);
      } };
    },
  } as unknown as DurableObjectNamespace };
}

/// Whether `request` is `method path`, and for a read, a read of `tenant`'s, which names it in its query (a write names it
/// in its body, which this leaves unread).
function shopAsked(request: Request, tenant: string, method: string, path: string): boolean {
  const url = new URL(request.url);
  if (request.method !== method || url.pathname !== path) return false;
  return method === "GET" ? url.searchParams.get("tenant") === tenant : true;
}

/// The person's makes on AuthObject's journal of makes.
function journalOf(person: SignedIn) {
  return runInDurableObject(authStub(), (_instance, state) =>
    [...state.storage.kv.list<{ tenant: string; by: string | null }>({ prefix: "pilot-making:" })].map(([, row]) => row)
      .filter((row) => row.by === person.tenant));
}

/// A shop the person begins to make that stops at its very last step, listing it: whole in its own object, on no list, and
/// on the journal of makes. Answers its tenant.
async function makeStoppingAtList(person: SignedIn, name: string): Promise<string> {
  const stopping = failingWhere("AUTH", (request) => new URL(request.url).pathname === "/shops-made/finish");
  const made = await callWith(stopping, "/v1/shops/new", { method: "POST",
    headers: { ...person.headers, "cf-connecting-ip": freshAddress() } as { authorization: string },
    body: { name, ownerName: "Dao", template: null } });
  expect(made.status).toBe(503);
  const [make] = await journalOf(person);
  expect(make).toBeDefined();
  return make!.tenant;
}

/// The operator asks to delete a live shop: nothing is deleted, and the answer is the owner's link. Answers its token.
async function askedOnLink(shop: Shop): Promise<string> {
  const asked = await admin<{ status: string; confirmUrl: string }>("POST", "/v1/admin/pilot/deletions",
    { tenant: shop.tenant, confirmName: shop.name });
  expect(asked.status).toBe(202);
  return asked.body.confirmUrl.split("/delete/")[1]!;
}

/// The owner says yes on the link, through `target`, from a source address of its own (the link's limit is per address).
function linkSaysYes(target: typeof bindings, token: string) {
  return callWith(target, `/v1/pilot/deletions/${token}/decision`, { method: "POST",
    headers: { "cf-connecting-ip": freshAddress() } as { authorization?: string }, body: { approve: true } });
}

/// The same make asked for again, which finds it on the journal, finishes it and lists the shop as the person's.
async function makeAgain(person: SignedIn, name: string): Promise<void> {
  const again = await asSession(person.headers, "POST", "/v1/shops/new", { name, ownerName: "Dao", template: null });
  expect(again.status).toBe(201);
}

type Confirmation = { status: string; request: { id: string }; decision?: { decidedBy: string; role: string } };

/// The shop's current owner confirmation, which outlives the shop as its deletion record does.
async function shopConfirmation(tenant: string): Promise<Confirmation | null> {
  const response = await authStub().fetch(`https://auth/pilot-deletions?tenant=${encodeURIComponent(tenant)}`);
  return ((await response.json()) as { confirmation: Confirmation | null }).confirmation;
}

/// The shop is whole: on the console's list, and its export answers with its record and its LINE connection.
async function expectWhole(shop: Shop): Promise<void> {
  expect(await listedShops()).toContain(shop.tenant);
  const exportedRes = await tenantExport(bindings, shop.tenant);
  expect(exportedRes.status).toBe(200);
  const exported = (await exportedRes.json()) as { pilot: { shop: { name: string; lineConnectionId?: string } | null };
    connections: unknown[] };
  expect(exported.pilot.shop).toMatchObject({ name: shop.name, lineConnectionId: shop.connectionId });
  expect(exported.connections).toHaveLength(1);
}

function unlink(tenant: string) {
  return admin("POST", "/v1/admin/shops/owner/unlink", { tenant });
}

describe("who may ask", () => {
  it("answers no session, the operator key and a shop session 401, before the method, and deletes nothing", async () => {
    const { shop, owner } = await ownedShop();
    const helper = await joinHelper(shop);
    for (const headers of [{}, { authorization: "Bearer test-key" }, owner.headers, helper.headers,
      { authorization: "Bearer not-a-session" }]) {
      const answer = await asSession(headers, "POST", PATH, { owned: [{ shop: shop.tenant, name: shop.name }] });
      expect(answer).toEqual({ status: 401, body: { error: "unauthorized" } });
      expect((await asSession(headers, "GET", PATH)).status).toBe(401);
    }
    expect(await listedShops()).toContain(shop.tenant);
    expect(await accountRecord(owner.person.tenant)).toBeNull();
    // Signed in, a wrong method is refused, and so is a body that names anything but the shops.
    expect((await asSession(owner.person.headers, "GET", PATH)).status).toBe(405);
    for (const body of [{}, { owned: [], account: owner.person.tenant }, { owned: [{ shop: shop.tenant }] },
      { owned: [{ shop: shop.tenant, name: shop.name, role: "owner" }] }, { owned: "all" }]) {
      expect(await asSession(owner.person.headers, "POST", PATH, body)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect(await listedShops()).toContain(shop.tenant);
    expect(await stillSignedIn(owner.person)).toBe(true);
  });

  it("deletes only the asker's own account: another person's shop cannot be named, and nothing of theirs goes", async () => {
    const mine = await ownedShop("Khao Hom");
    const theirs = await ownedShop("Northlight Studio");
    // Naming someone else's shop, with its exact name, as if it were one's own: refused, with one's own list.
    const refused = await deleteAccount(mine.owner.person, [{ shop: theirs.shop.tenant, name: theirs.shop.name }]);
    expect(refused).toEqual({ status: 409, body: { error: "owned_changed", owned: [{ id: mine.shop.tenant, name: "Khao Hom" }] } });
    // Leaving one's own shop out is refused too: nothing goes that was not shown by name.
    expect((await deleteAccount(mine.owner.person, [])).body.error).toBe("owned_changed");
    expect(await listedShops()).toEqual(expect.arrayContaining([mine.shop.tenant, theirs.shop.tenant]));
    // The other owner is untouched by the one who does delete.
    expect((await deleteAccount(mine.owner.person, [{ shop: mine.shop.tenant, name: "Khao Hom" }])).status).toBe(200);
    expect(await listedShops()).toContain(theirs.shop.tenant);
    expect(await stillSignedIn(theirs.owner.person)).toBe(true);
    expect((await asSession(theirs.owner.headers, "GET", "/v1/people")).status).toBe(200);
  });

  it("asks for the shop's own name, and a wrong one deletes nothing", async () => {
    const { shop, owner } = await ownedShop("Northlight Studio");
    const wrong = await deleteAccount(owner.person, [{ shop: shop.tenant, name: "Baan Mal" }]);
    expect(wrong).toEqual({ status: 409, body: { error: "name_mismatch", shop: shop.tenant } });
    expect(await listedShops()).toContain(shop.tenant);
    expect(await accountRecord(owner.person.tenant)).toBeNull();
    // Outer spaces and how an accent was typed do not count, as for the operator's name.
    expect((await deleteAccount(owner.person, [{ shop: shop.tenant, name: "  Northlight Studio " }])).status).toBe(200);
  });
});

describe("an owner", () => {
  it("deletes their account and their shop, through the operator's deletion record and wipe, and is signed out", async () => {
    const { shop, owner } = await ownedShop();
    const helper = await joinHelper(shop);
    const before = Date.now();
    const answer = await deleteAccount(owner.person, [{ shop: shop.tenant, name: shop.name }]);
    expect(answer).toEqual({ status: 200, body: { deleted: true, shops: [{ id: shop.tenant, name: shop.name }], left: [],
      apple: "revoked" } });

    // The shop is gone as the operator's deletion leaves it: off the list, its data deleted, its export says when.
    expect(await listedShops()).not.toContain(shop.tenant);
    const exportedRes = await tenantExport(bindings, shop.tenant);
    expect(exportedRes.status).toBe(404);
    expect((await exportedRes.json()) as { error: string }).toMatchObject({ error: "tenant_deleted" });
    // Its deletion record says the owner asked, by their linked account's id, and the confirmation is the owner's yes.
    const record = await shopDeletion(shop.tenant);
    expect(record).toMatchObject({ tenant: shop.tenant, name: shop.name, deletedBy: null, askedBy: owner.accountId });
    expect(record?.deletedAt).toBeDefined();
    const confirmation = await authStub().fetch(`https://auth/pilot-deletions?tenant=${encodeURIComponent(shop.tenant)}`);
    const stored = (await confirmation.json()) as { confirmation: { status: string; decision: { decidedBy: string; role: string } } };
    expect(stored.confirmation.status).toBe("decided");
    expect(stored.confirmation.decision).toMatchObject({ decidedBy: owner.accountId, role: "owner" });

    // Every session ends: the sign-in, its refresh, the owner's shop session and the helper's, which the shop took with it.
    expect(await stillSignedIn(owner.person)).toBe(false);
    const refreshed = await sourceWorker.fetch("https://api.manut.test/v1/auth/refresh", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: owner.person.refreshToken, deviceId: owner.person.deviceId }) });
    expect(refreshed.status).toBe(401);
    expect((await asSession(owner.headers, "GET", "/v1/people")).status).toBe(401);
    expect((await asSession(helper.headers, "GET", "/v1/approvals?state=open")).status).toBe(401);

    // The record of the account's deletion: who asked (the account's hash, never its Apple id), when, what it covered.
    const kept = await accountRecord(owner.person.tenant);
    expect(kept).toMatchObject({ account: await accountHash(owner.person.tenant), kind: "apple",
      owned: [{ shop: shop.tenant, name: shop.name, account: owner.accountId }], helping: [], apple: "revoked" });
    expect(Date.parse(kept!.requestedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(kept?.finishedAt).toBeDefined();
    expect(kept?.runningUntil).toBeUndefined();
    expect(JSON.stringify(kept)).not.toContain(owner.person.tenant);

    // Apple was asked to revoke the very refresh token the sign-in's code was exchanged for, with a good client secret.
    expect(apple.revoked).toEqual(new Set([apple.refreshOf(owner.person.code)]));
    const revokes = apple.calls.filter((one) => one.url === "https://apple.test/auth/revoke");
    expect(revokes).toHaveLength(1);
    expect(revokes[0]!.form.get("token_type_hint")).toBe("refresh_token");
    expect(await pendingRevoke(owner.person.tenant)).toBeUndefined();
  });

  it("a second request after the deletion is answered as no session at all", async () => {
    const { shop, owner } = await ownedShop();
    expect((await deleteAccount(owner.person, [{ shop: shop.tenant, name: shop.name }])).status).toBe(200);
    expect(await deleteAccount(owner.person, [{ shop: shop.tenant, name: shop.name }]))
      .toEqual({ status: 401, body: { error: "unauthorized" } });
  });

  it("a second request while one runs is refused, and deletes nothing twice", async () => {
    const { shop, owner } = await ownedShop();
    // Another request holds the deletion, as one still running would.
    const held = await authStub().fetch("https://auth/account-deletion/begin", { method: "POST",
      headers: { "content-type": "application/json", "x-admin": "1" },
      body: JSON.stringify({ subject: owner.person.tenant, owned: [], helping: [] }) });
    expect(held.status).toBe(200);
    expect(await deleteAccount(owner.person, [{ shop: shop.tenant, name: shop.name }]))
      .toEqual({ status: 409, body: { error: "deletion_running" } });
    expect(await listedShops()).toContain(shop.tenant);
    expect(await stillSignedIn(owner.person)).toBe(true);
  });

  it("a deletion that stops part way says so, keeps the session, and the same request finishes it", async () => {
    const { shop, owner } = await ownedShop();
    // The shop's own object cannot take its wipe: the deletion stops at the shop.
    const failing = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/tenant-wipe");
    const response = await callWith(failing, PATH, { method: "POST",
      headers: { ...owner.person.headers, "cf-connecting-ip": "203.0.113.77" } as { authorization: string },
      body: { owned: [{ shop: shop.tenant, name: shop.name }] } });
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: "deletion_incomplete", step: "shops", failed: [shop.tenant] });
    // Nothing of the person's own went: they can press again.
    expect(await stillSignedIn(owner.person)).toBe(true);
    const kept = await accountRecord(owner.person.tenant);
    expect(kept?.finishedAt).toBeUndefined();
    expect(kept?.runningUntil).toBeUndefined();
    // The shop's data is part gone and its record may be too, so the person's list no longer shows it: the same request,
    // naming it still, finishes the same deletion.
    const finished = await deleteAccount(owner.person, [{ shop: shop.tenant, name: shop.name }]);
    expect(finished.status).toBe(200);
    expect(await listedShops()).not.toContain(shop.tenant);
    expect(await stillSignedIn(owner.person)).toBe(false);
    expect((await accountRecord(owner.person.tenant))?.requestedAt).toBe(kept?.requestedAt);
  });
});

// Item 140, the sixth security read's M1: a deletion that stopped part way keeps the shops it covered, each with the
// account it was asked under, and sending it again finishes it. A shop is deleted that way only while that person owns it
// now (pilot.ts, `ownerDeletesShop`), or finished once it is gone.
describe("a shop the account no longer owns", () => {
  it("is refused to its former owner after the operator unlinked them: whole, with nothing decided in their name", async () => {
    const { shop, owner } = await ownedShop("Stale Shop");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    await stopAtDecision(owner.person, owned);
    const waiting = await shopConfirmation(shop.tenant);
    expect(waiting?.status).toBe("pending");
    expect(await listedShops()).toContain(shop.tenant);
    // The operator unlinks the owner: the account no longer owns the shop, though its stopped deletion still covers it.
    expect((await unlink(shop.tenant)).status).toBe(200);

    // The same person asks again and names the shop they were shown the first time.
    const refused = await deleteAccount(owner.person, owned);
    expect(refused).toEqual({ status: 409, body: { error: "not_owner_now", shop: shop.tenant } });
    await expectWhole(shop);
    // Nothing was decided in the former owner's name: their stopped request had claimed the shop for that confirmation,
    // so the unlink withdrew it (item 169), and the shop's log holds only the first request, made while they owned it.
    expect(await shopConfirmation(shop.tenant)).toEqual({ ...waiting, status: "withdrawn", withdrawnAt: expect.any(Number) });
    const actions = (await auditEntries(shop.tenant)).map((entry) => entry.action);
    expect(actions.filter((action) => action === "deletion.requested")).toHaveLength(1);
    expect(actions).not.toContain("deletion.decided");
    expect(await stillSignedIn(owner.person)).toBe(true);

    // The record stops covering the shop, so the person can still delete their account: the same request is told the
    // list as it now is, and their account goes without the shop, which stays whole.
    expect((await accountRecord(owner.person.tenant))?.owned).toEqual([]);
    expect(await deleteAccount(owner.person, owned)).toEqual({ status: 409, body: { error: "owned_changed", owned: [] } });
    expect(await deleteAccount(owner.person, [])).toEqual({ status: 200, body: { deleted: true, shops: [], left: [],
      apple: "revoked" } });
    await expectWhole(shop);
    expect(await stillSignedIn(owner.person)).toBe(false);
  });

  it("linked to a new owner since: the former owner is refused, and the new owner's own deletion still works", async () => {
    const { shop, owner } = await ownedShop("Baan Mai");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    await stopAtDecision(owner.person, owned);
    const waiting = await shopConfirmation(shop.tenant);
    expect((await unlink(shop.tenant)).status).toBe(200);
    const next = await linkedOwner(shop, await appleSignIn());

    // The shop has an owner again, and it is not them.
    expect(await deleteAccount(owner.person, owned)).toEqual({ status: 409, body: { error: "not_owner_now", shop: shop.tenant } });
    await expectWhole(shop);
    expect(await shopConfirmation(shop.tenant)).toMatchObject({ status: "withdrawn", request: { id: waiting!.request.id } });
    expect((await asSession(next.headers, "GET", "/v1/people")).status).toBe(200);

    // The new owner deletes their account and the shop with it. The former owner's confirmation was withdrawn when they
    // were unlinked, so the new owner's request opens one of its own and decides it in their name.
    const answer = await deleteAccount(next.person, owned);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ deleted: true, shops: [{ id: shop.tenant, name: shop.name }], left: [] });
    expect(await listedShops()).not.toContain(shop.tenant);
    const decided = await shopConfirmation(shop.tenant);
    expect(decided?.request.id).not.toBe(waiting?.request.id);
    expect(decided).toMatchObject({ status: "decided", decision: { decidedBy: next.accountId, role: "owner" } });
    expect(await shopDeletion(shop.tenant)).toMatchObject({ askedBy: next.accountId, deletedBy: null });
  });

  it("a stopped deletion is finished by the owner who still owns the shop, decided in their name", async () => {
    const { shop, owner } = await ownedShop();
    const owned = [{ shop: shop.tenant, name: shop.name }];
    await stopAtDecision(owner.person, owned);
    expect(await deleteAccount(owner.person, owned)).toEqual({ status: 200, body: { deleted: true,
      shops: [{ id: shop.tenant, name: shop.name }], left: [], apple: "revoked" } });
    expect(await listedShops()).not.toContain(shop.tenant);
    expect(await shopConfirmation(shop.tenant)).toMatchObject({ status: "decided",
      decision: { decidedBy: owner.accountId, role: "owner" } });
  });

  it("unlinked and linked again, the same person finishes their deletion under the link they have now", async () => {
    const { shop, owner } = await ownedShop();
    const owned = [{ shop: shop.tenant, name: shop.name }];
    await stopAtDecision(owner.person, owned);
    expect((await unlink(shop.tenant)).status).toBe(200);
    const relinked = await linkAccount(shop, owner.person);
    expect(relinked).not.toBe(owner.accountId);
    // The record still names the first link, which the shop no longer has; the person owns the shop all the same.
    expect((await accountRecord(owner.person.tenant))?.owned).toEqual([{ ...owned[0], account: owner.accountId }]);
    const answer = await deleteAccount(owner.person, owned);
    expect(answer.status).toBe(200);
    expect(answer.body.shops).toEqual([{ id: shop.tenant, name: shop.name }]);
    expect(await listedShops()).not.toContain(shop.tenant);
    expect(await shopConfirmation(shop.tenant)).toMatchObject({ status: "decided",
      decision: { decidedBy: relinked, role: "owner" } });
  });

  it("a shop already gone is finished from the record, though its people went with it", async () => {
    const { shop, owner } = await ownedShop();
    const owned = [{ shop: shop.tenant, name: shop.name }];
    // The wipe stops at its very last step, taking the shop off the console's list: its records, people and all, are gone.
    const lastStep = failingWhere("AUTH", (request) => request.method === "DELETE" &&
      new URL(request.url).pathname === "/pilot-shops");
    const stopped = await deleteThrough(lastStep, owner.person, owned);
    expect(stopped).toEqual({ status: 500, body: { error: "deletion_incomplete", step: "shops", failed: [shop.tenant] } });
    expect(await listedShops()).toContain(shop.tenant);
    const { readPeople, readShop } = await import("../src/people");
    expect(await readShop(bindings, shop.tenant)).toBeNull();
    expect((await readPeople(bindings, shop.tenant))?.ownerAccount).toBeNull();

    // Nobody owns a shop that is gone, and that is no reason to refuse finishing it.
    const answer = await deleteAccount(owner.person, owned);
    expect(answer.status).toBe(200);
    expect(answer.body.shops).toEqual([{ id: shop.tenant, name: shop.name }]);
    expect(await listedShops()).not.toContain(shop.tenant);
  });

  it("is refused before a shop the account still owns is touched", async () => {
    const first = await ownedShop("Khao Hom");
    const person = first.owner.person;
    const other = await setupShop("Northlight Studio");
    await linkedOwner(other, person);
    const both = [{ shop: first.shop.tenant, name: first.shop.name }, { shop: other.tenant, name: other.name }];
    await stopAtDecision(person, both);
    // The record covers both, in the order it takes them. The operator unlinks the person from the second, so in that
    // order the shop they still own would be decided and wiped before the refusal came.
    const [kept, unlinked] = (await accountRecord(person.tenant))!.owned.map((one) => one.shop) as [string, string];
    expect([kept, unlinked].sort()).toEqual(both.map((one) => one.shop).sort());
    expect((await unlink(unlinked)).status).toBe(200);
    expect(await deleteAccount(person, both)).toEqual({ status: 409, body: { error: "not_owner_now", shop: unlinked } });
    expect(await listedShops()).toEqual(expect.arrayContaining([kept, unlinked]));
    expect((await shopConfirmation(kept))?.status).toBe("pending");

    // The person goes on with the shop they own now, and only that one goes.
    const now = both.filter((one) => one.shop === kept);
    expect(await deleteAccount(person, both)).toEqual({ status: 409, body: { error: "owned_changed",
      owned: now.map((one) => ({ id: one.shop, name: one.name })) } });
    expect((await deleteAccount(person, now)).status).toBe(200);
    expect(await listedShops()).not.toContain(kept);
    expect(await listedShops()).toContain(unlinked);
  });

  it("a people record that cannot be read stops the deletion, and is never taken for a shop with no owner", async () => {
    const { shop, owner } = await ownedShop();
    const owned = [{ shop: shop.tenant, name: shop.name }];
    // The person's list reads the shop's people first; the deletion's own read, before anything is opened, fails.
    let reads = 0;
    const second = failingWhere("TENANT", (request) => {
      const url = new URL(request.url);
      return request.method === "GET" && url.pathname === "/people" && url.searchParams.get("tenant") === shop.tenant &&
        ++reads === 2;
    });
    expect(await deleteThrough(second, owner.person, owned))
      .toEqual({ status: 500, body: { error: "deletion_incomplete", step: "shops", failed: [shop.tenant] } });
    expect(await shopConfirmation(shop.tenant)).toBeNull();
    await expectWhole(shop);
    // The record still covers the shop, and the same request finishes the deletion.
    expect((await accountRecord(owner.person.tenant))?.owned.map((one) => one.shop)).toEqual([shop.tenant]);
    expect((await deleteAccount(owner.person, owned)).status).toBe(200);
    expect(await listedShops()).not.toContain(shop.tenant);
  });
});

// Item 169, the seventh security read's finding 5: item 140's check reads the owner, then AuthObject decides and the wipe
// runs, so an unlink and a link landing between the two used to wipe the new owner's shop. Now an owner's deletion claims
// the shop in its people record, in one write with the check, for the one confirmation it is about to decide; an unlink
// while that claim stands must first withdraw that confirmation, which fails once the owner's yes is in. Each test lands
// the operator's change in one exact moment of the deletion.
describe("an operator's transfer timed against an owner's deletion", () => {
  it("after the owner check and before anything is claimed: refused, with nothing decided or wiped", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    let next: Awaited<ReturnType<typeof linkedOwner>> | undefined;
    const transfer = landingBefore("AUTH", (request) => new URL(request.url).pathname === "/pilot-deletions/open",
      async () => {
        expect((await unlink(shop.tenant)).status).toBe(200);
        next = await linkedOwner(shop, await appleSignIn());
      });
    expect(await deleteThrough(transfer, owner.person, owned))
      .toEqual({ status: 409, body: { error: "not_owner_now", shop: shop.tenant } });
    await expectWhole(shop);
    // The confirmation the request opened in that moment waits, decided by nobody, and the shop's log says nothing of it.
    const waiting = await shopConfirmation(shop.tenant);
    expect(waiting).toMatchObject({ status: "pending" });
    const actions = (await auditEntries(shop.tenant)).map((entry) => entry.action);
    expect(actions).not.toContain("deletion.requested");
    expect(actions).not.toContain("deletion.decided");
    expect((await asSession(next!.headers, "GET", "/v1/people")).status).toBe(200);

    // The new owner's own deletion answers it, in their own name.
    expect((await deleteAccount(next!.person, owned)).status).toBe(200);
    expect(await listedShops()).not.toContain(shop.tenant);
    expect(await shopConfirmation(shop.tenant)).toMatchObject({ status: "decided", request: { id: waiting!.request.id },
      decision: { decidedBy: next!.accountId, role: "owner" } });
  });

  it("after the claim and before the decision: the unlink withdraws the confirmation, and the decision is refused", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    let unlinked: { status: number } | undefined;
    const transfer = landingBefore("AUTH", (request) => new URL(request.url).pathname === "/pilot-deletions/decide",
      async () => {
        unlinked = await unlink(shop.tenant);
        await linkedOwner(shop, await appleSignIn());
      });
    expect(await deleteThrough(transfer, owner.person, owned))
      .toEqual({ status: 500, body: { error: "deletion_incomplete", step: "shops", failed: [shop.tenant] } });
    expect(unlinked?.status).toBe(200);
    await expectWhole(shop);
    const withdrawn = await shopConfirmation(shop.tenant);
    expect(withdrawn).toMatchObject({ status: "withdrawn" });
    expect(withdrawn?.decision).toBeUndefined();
    expect((await auditEntries(shop.tenant)).map((entry) => entry.action)).not.toContain("deletion.decided");
    // From now on the former owner is refused, as item 140 refuses them.
    expect(await deleteAccount(owner.person, owned)).toEqual({ status: 409, body: { error: "not_owner_now", shop: shop.tenant } });
    await expectWhole(shop);
  });

  it("after the owner's yes: the unlink is refused until the deletion is done", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    let unlinked: { status: number; body: unknown } | undefined;
    // The wipe's first step reads the shop's index of tasks; the operator unlinks the owner just before it.
    const during = landingBefore("TENANT", (request) => shopAsked(request, shop.tenant, "GET", "/index"), async () => {
      unlinked = await unlink(shop.tenant);
    });
    expect((await deleteThrough(during, owner.person, owned)).status).toBe(200);
    expect(unlinked).toEqual({ status: 409, body: { error: "shop_deleting" } });
    expect(await listedShops()).not.toContain(shop.tenant);
    expect(await shopConfirmation(shop.tenant)).toMatchObject({ status: "decided",
      decision: { decidedBy: owner.accountId, role: "owner" } });
  });

  it("an unlink whose withdrawal cannot be written changes nothing, and the claim stands", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    await stopAtDecision(owner.person, owned);
    const failing = failingWhere("AUTH", (request) => new URL(request.url).pathname === "/pilot-deletions/withdraw");
    expect(await callWith(failing, "/v1/admin/shops/owner/unlink", { method: "POST", operator: true,
      body: { tenant: shop.tenant } })).toEqual({ status: 503, body: { error: "shops_unavailable" } });
    expect((await shopConfirmation(shop.tenant))?.status).toBe("pending");
    expect((await asSession(owner.headers, "GET", "/v1/people")).status).toBe(200);
    // The owner still owns the shop, so the same request finishes their deletion.
    expect((await deleteAccount(owner.person, owned)).status).toBe(200);
    expect(await listedShops()).not.toContain(shop.tenant);
  });

  it("an unlink clears only the claim whose confirmation it withdrew, and takes that claim with it", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    await stopAtDecision(owner.person, owned);
    const waiting = await shopConfirmation(shop.tenant);
    // The shop's object refuses an unlink that names any other confirmation than the one its claim is for.
    const { peopleCall } = await import("../src/people");
    const refused = await peopleCall(bindings, shop.tenant, "/people/unlink-owner",
      { actor: { kind: "system" }, clears: crypto.randomUUID() });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "deletion_claimed", confirmationId: waiting!.request.id });
    expect((await asSession(owner.headers, "GET", "/v1/people")).status).toBe(200);
    // The operator's own unlink withdraws it first, and the claim goes in the unlink's write: the next owner, who never
    // claimed anything, is unlinked without any withdrawal at all.
    expect((await unlink(shop.tenant)).status).toBe(200);
    // With nobody linked, a claim naming no account is refused as one naming nobody, never written.
    const nobody = await peopleCall(bindings, shop.tenant, "/people/claim-deletion", { confirmationId: crypto.randomUUID() });
    expect(nobody.status).toBe(400);
    await nobody.body?.cancel();
    await linkedOwner(shop, await appleSignIn());
    const noWithdrawal = failingWhere("AUTH", (request) => new URL(request.url).pathname === "/pilot-deletions/withdraw");
    expect((await callWith(noWithdrawal, "/v1/admin/shops/owner/unlink", { method: "POST", operator: true,
      body: { tenant: shop.tenant } })).status).toBe(200);
  });

  it("a late claim for an older confirmation never takes a newer one's, so the unlink waits on the newer (#880)", async () => {
    const { shop, owner } = await ownedShop("Baan Late");
    const { peopleCall } = await import("../src/people");
    const newer = crypto.randomUUID();
    const older = crypto.randomUUID();
    const claim = (confirmationId: string, requestedAt: number) =>
      peopleCall(bindings, shop.tenant, "/people/claim-deletion", { accountId: owner.accountId, confirmationId, requestedAt });
    const first = await claim(newer, 2_000);
    expect(first.status).toBe(200);
    await first.body?.cancel();
    const late = await claim(older, 1_000);
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: "claim_superseded" });
    // The claim still names the newer confirmation: the unlink is refused naming it, not the older one.
    const refused = await peopleCall(bindings, shop.tenant, "/people/unlink-owner",
      { actor: { kind: "system" }, clears: crypto.randomUUID() });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "deletion_claimed", confirmationId: newer });
    // A newer confirmation still replaces an older one's claim, and the same one claims again.
    const newest = crypto.randomUUID();
    const replaced = await claim(newest, 3_000);
    expect(replaced.status).toBe(200);
    await replaced.body?.cancel();
    const again = await claim(newest, 3_000);
    expect(again.status).toBe(200);
    await again.body?.cancel();
  });

  it("a claim that cannot be written stops the deletion, and is never taken for a refusal", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    const failing = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/people/claim-deletion");
    expect(await deleteThrough(failing, owner.person, owned))
      .toEqual({ status: 500, body: { error: "deletion_incomplete", step: "shops", failed: [shop.tenant] } });
    await expectWhole(shop);
    expect((await shopConfirmation(shop.tenant))?.status).toBe("pending");
    expect((await accountRecord(owner.person.tenant))?.owned.map((one) => one.shop)).toEqual([shop.tenant]);
    expect((await deleteAccount(owner.person, owned)).status).toBe(200);
    expect(await listedShops()).not.toContain(shop.tenant);
  });

  it("a yes given on the owner's link is finished under the account's claim, so the shop cannot be passed on", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    // The operator asks; the owner says yes on the link, and that wipe stops at its first read. The link claims nothing.
    const token = await askedOnLink(shop);
    const stoppedWipe = failingWhere("TENANT", (request) => shopAsked(request, shop.tenant, "GET", "/index"));
    expect((await linkSaysYes(stoppedWipe, token)).body).toMatchObject({ state: "deleting" });
    // The owner deletes their account, which finishes that approved deletion; the operator tries to unlink them as it runs.
    let unlinked: { status: number; body: unknown } | undefined;
    const during = landingBefore("TENANT", (request) => shopAsked(request, shop.tenant, "GET", "/index"), async () => {
      unlinked = await unlink(shop.tenant);
    });
    expect((await deleteThrough(during, owner.person, owned)).status).toBe(200);
    expect(unlinked).toEqual({ status: 409, body: { error: "shop_deleting" } });
    expect(await listedShops()).not.toContain(shop.tenant);
  });

  it("a yes given on the owner's link in the moment before the owner's own request opens one is finished the same way",
    async () => {
      const { shop, owner } = await ownedShop("Baan Race");
      const owned = [{ shop: shop.tenant, name: shop.name }];
      const token = await askedOnLink(shop);
      let unlinked: { status: number; body: unknown } | undefined;
      // The link's yes lands just before the account's deletion opens the confirmation (its wipe stopping at its first
      // read), and the operator tries to unlink the owner as the account's deletion then wipes.
      const stoppedWipe = failingWhere("TENANT", (request) => shopAsked(request, shop.tenant, "GET", "/index"));
      const linkFirst = landingBefore("AUTH", (request) => new URL(request.url).pathname === "/pilot-deletions/open",
        async () => {
          expect((await linkSaysYes(stoppedWipe, token)).body).toMatchObject({ state: "deleting" });
        });
      const during = landingBefore("TENANT", (request) => shopAsked(request, shop.tenant, "GET", "/index"), async () => {
        unlinked = await unlink(shop.tenant);
      });
      expect((await deleteThrough({ ...linkFirst, TENANT: during.TENANT }, owner.person, owned)).status).toBe(200);
      expect(unlinked).toEqual({ status: 409, body: { error: "shop_deleting" } });
      expect(await listedShops()).not.toContain(shop.tenant);
      expect(await shopConfirmation(shop.tenant)).toMatchObject({ status: "decided", decision: { decidedBy: "owner-link" } });
    });

  it("a shop wiped in the moment before its claim is finished as one already gone, not refused", async () => {
    const { shop, owner } = await ownedShop("Baan Race");
    const owned = [{ shop: shop.tenant, name: shop.name }];
    const wipe = landingBefore("TENANT", (request) => shopAsked(request, shop.tenant, "POST", "/people/claim-deletion"),
      async () => {
        const { tenantDelete } = await import("../src/tenant-data");
        expect((await tenantDelete(bindings, shop.tenant)).status).toBe(200);
      });
    const answer = await deleteThrough(wipe, owner.person, owned);
    expect(answer.status).toBe(200);
    expect(answer.body.shops).toEqual([{ id: shop.tenant, name: shop.name }]);
    expect(await listedShops()).not.toContain(shop.tenant);
  });
});

describe("a shop the person began to make and never finished", () => {
  it("goes with the account, though no list shows it, and its make leaves the journal", async () => {
    const { forgetTodaysMakes } = await import("./people-fixtures");
    await forgetTodaysMakes();
    const person = await appleSignIn({ withCode: false });
    // The make stops at its very last step, listing the shop: the shop is whole in its own object and on no list.
    const tenant = await makeStoppingAtList(person, "Half Made");
    const { readShop } = await import("../src/people");
    expect(await readShop(bindings, tenant)).not.toBeNull();
    expect((await asSession<{ shops: unknown[] }>(person.headers, "GET", "/v1/shops")).body.shops).toEqual([]);

    expect((await deleteAccount(person, [])).status).toBe(200);
    expect(await readShop(bindings, tenant)).toBeNull();
    expect(await journalOf(person)).toEqual([]);
    expect((await shopDeletion(tenant))?.deletedAt).toBeDefined();
    expect((await accountRecord(person.tenant))?.makes).toEqual([tenant]);
  });

  // Item 169, the seventh security read's finding 1: the account's record keeps the makes it covered, and a make whose
  // deletion stopped part way used to be wiped when the same request came again, whoever owned the shop by then.
  it("listed and passed to someone else since its deletion stopped, is left whole with them", async () => {
    const { forgetTodaysMakes } = await import("./people-fixtures");
    await forgetTodaysMakes();
    const person = await appleSignIn({ withCode: false });
    const tenant = await makeStoppingAtList(person, "Half Made");
    // The account's deletion stops at the make before anything of it goes: the decision cannot be settled, and the
    // wipe's first read fails.
    const stopping = failingBoth((request) => new URL(request.url).pathname === "/pilot-deletions/decide",
      (request) => shopAsked(request, tenant, "GET", "/index"));
    expect(await deleteThrough(stopping, person, []))
      .toEqual({ status: 500, body: { error: "deletion_incomplete", step: "shops", failed: [tenant] } });
    expect((await accountRecord(person.tenant))?.makes).toEqual([tenant]);
    // The person makes the same shop again, which lists it as theirs; then the operator passes it to someone else.
    await makeAgain(person, "Half Made");
    expect(await listedShops()).toContain(tenant);
    expect((await unlink(tenant)).status).toBe(200);
    const next = await linkedOwner({ tenant }, await appleSignIn());

    // The record still covers the make, which is not the person's now: their account goes without it.
    expect(await deleteAccount(person, [])).toEqual({ status: 200, body: { deleted: true, shops: [], left: [],
      apple: "no_token" } });
    expect(await listedShops()).toContain(tenant);
    const { readShop } = await import("../src/people");
    expect(await readShop(bindings, tenant)).toMatchObject({ name: "Half Made" });
    expect((await asSession(next.headers, "GET", "/v1/people")).status).toBe(200);
    expect((await shopDeletion(tenant))?.deletedAt).toBeUndefined();
    expect((await auditEntries(tenant)).map((entry) => entry.action)).not.toContain("deletion.decided");
    // The record says what the deletion took, and the make is not among it.
    expect((await accountRecord(person.tenant))?.makes).toEqual([]);
  });

  it("whose people record cannot be read stops the deletion, and is never skipped as someone else's", async () => {
    const { forgetTodaysMakes } = await import("./people-fixtures");
    await forgetTodaysMakes();
    const person = await appleSignIn({ withCode: false });
    const tenant = await makeStoppingAtList(person, "Half Made");
    const failing = failingWhere("TENANT", (request) => shopAsked(request, tenant, "GET", "/people"));
    expect(await deleteThrough(failing, person, []))
      .toEqual({ status: 500, body: { error: "deletion_incomplete", step: "shops", failed: [tenant] } });
    const { readShop } = await import("../src/people");
    expect(await readShop(bindings, tenant)).not.toBeNull();
    expect((await accountRecord(person.tenant))?.makes).toEqual([tenant]);
    // The same request finishes it, decided in the maker's name.
    expect((await deleteAccount(person, [])).status).toBe(200);
    expect(await readShop(bindings, tenant)).toBeNull();
    expect(await shopConfirmation(tenant)).toMatchObject({ status: "decided", decision: { role: "owner" } });
  });

  it("listed since its owner said yes to its deletion, cannot be passed on, and the same request finishes it", async () => {
    const { forgetTodaysMakes } = await import("./people-fixtures");
    await forgetTodaysMakes();
    const person = await appleSignIn({ withCode: false });
    const tenant = await makeStoppingAtList(person, "Half Made");
    // The deletion stops at the wipe's first read, after everything that decides it.
    const stopping = failingWhere("TENANT", (request) => shopAsked(request, tenant, "GET", "/index"));
    expect(await deleteThrough(stopping, person, []))
      .toEqual({ status: 500, body: { error: "deletion_incomplete", step: "shops", failed: [tenant] } });
    await makeAgain(person, "Half Made");
    expect(await listedShops()).toContain(tenant);
    // The person said yes while the shop was theirs, and that deletion is under way: nobody else can be made its owner.
    expect(await unlink(tenant)).toEqual({ status: 409, body: { error: "shop_deleting" } });
    // It is on the person's own list now, so they name it, and the same deletion finishes, decided in their name.
    const answer = await deleteAccount(person, [{ shop: tenant, name: "Half Made" }]);
    expect(answer.status).toBe(200);
    expect(answer.body.shops).toEqual([{ id: tenant, name: "Half Made" }]);
    expect(await listedShops()).not.toContain(tenant);
    expect(await shopConfirmation(tenant)).toMatchObject({ status: "decided", decision: { role: "owner" } });
  });
});

describe("a helper", () => {
  it("deletes their account and leaves the shop, which keeps all of its data", async () => {
    const { shop, owner } = await ownedShop();
    const email = `mint-${crypto.randomUUID()}@northlight.example`;
    const person = await appleSignIn({ email });
    const invited = await admin<{ inviteUrl: string }>("POST", "/v1/admin/people/invites",
      { tenant: shop.tenant, name: "Mint", identity: { kind: "email", address: email } });
    const joined = await asSession<{ helper: { id: string }; session: { accessToken: string } }>(person.headers, "POST",
      "/v1/people/accept", { token: invited.body.inviteUrl.split("/join/")[1] });
    expect(joined.status).toBe(200);
    const helperSession = { authorization: `Bearer ${joined.body.session.accessToken}` };
    // A helper owns no shop: naming the shop they help at is refused, and nothing goes.
    expect((await deleteAccount(person, [{ shop: shop.tenant, name: shop.name }])).body.error).toBe("owned_changed");

    const answer = await deleteAccount(person, []);
    expect(answer).toEqual({ status: 200, body: { deleted: true, shops: [], left: [{ id: shop.tenant, name: shop.name }],
      apple: "revoked" } });
    // The shop is all there, and its owner still works it.
    expect(await listedShops()).toContain(shop.tenant);
    expect(await shopDeletion(shop.tenant)).toBeNull();
    const people = await asSession<{ helpers: unknown[]; removed: { id: string; name: string }[] }>(owner.headers, "GET", "/v1/people");
    expect(people.status).toBe(200);
    expect(people.body.helpers).toEqual([]);
    expect(people.body.removed).toEqual([{ id: joined.body.helper.id, name: "Mint" }]);
    // Their place there is gone on every device, and the log says it was their own doing.
    expect((await asSession(helperSession, "GET", "/v1/approvals?state=open")).body.error).toBe("removed");
    const left = (await auditEntries(shop.tenant)).find((entry) => entry.action === "helper.left");
    expect(left).toMatchObject({ actor: { kind: "helper", id: joined.body.helper.id }, subject: { helperId: joined.body.helper.id },
      outcome: "ok" });
    expect(await stillSignedIn(person)).toBe(false);
    expect(await accountRecord(person.tenant)).toMatchObject({ owned: [],
      helping: [{ shop: shop.tenant, name: shop.name, helper: joined.body.helper.id }] });
  });

  it("signed in by email, has no Apple token to speak of", async () => {
    const shop = await setupShop();
    const helper = await joinHelper(shop, "Ice");
    // joinHelper signs in with Apple; this helper's own email sign-in is the one deleted here.
    const person = await emailSignIn(helper.email);
    // A helper is known by the address the owner invited, so this sign-in opens the shop too, and lists it from then on.
    expect((await asSession(person.headers, "POST", "/v1/people/session", { shop: shop.tenant })).status).toBe(200);
    const answer = await deleteAccount(person, []);
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ deleted: true, shops: [], left: [{ id: shop.tenant, name: shop.name }] });
    expect(apple.calls).toEqual([]);
  });
});

describe("the Apple token", () => {
  it("is kept sealed from a sign-in that carried its code, and never in the clear", async () => {
    const person = await appleSignIn();
    const refresh = apple.refreshOf(person.code);
    expect(refresh).not.toBe("");
    const hash = await accountHash(person.tenant);
    const kept = await runInDurableObject(authStub(), (_instance, state) => state.storage.get(`apple-grant:${hash}`));
    expect(kept).toMatchObject({ sealed: { keyTag: expect.any(String), iv: expect.any(String), data: expect.any(String) } });
    const exchanged = apple.calls.find((one) => one.url === "https://apple.test/auth/token");
    expect(exchanged?.form.get("code")).toBe(person.code);
    expect(exchanged?.form.has("redirect_uri")).toBe(false);
    const raw = await runInDurableObject(authStub(), async (_instance, state) => JSON.stringify([...(await state.storage.list()).entries()]));
    expect(raw).not.toContain(refresh);
  });

  it("a code that is not one is refused, and one Apple refuses still signs the person in, with nothing kept", async () => {
    const identityToken = await appleIdentity({});
    const refused = await sourceWorker.fetch("https://api.manut.test/v1/auth/exchange", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "apple", identityToken, nonce: NONCE, deviceId: "d1", authorizationCode: "not a code" }) });
    expect(refused.status).toBe(400);
    const sub = `apple-${crypto.randomUUID()}`;
    const signed = await sourceWorker.fetch("https://api.manut.test/v1/auth/exchange", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "apple", identityToken: await appleIdentity({ sub }), nonce: NONCE, deviceId: "d2",
        authorizationCode: "never.given.out" }) });
    expect(signed.status).toBe(200);
    const hash = await accountHash(`apple:${sub}`);
    expect(await runInDurableObject(authStub(), (_instance, state) => state.storage.get(`apple-grant:${hash}`))).toBeUndefined();
  });

  it("never kept (signed in without a code): the deletion finishes and says Apple's link was not ended by us", async () => {
    const shop = await setupShop();
    const person = await appleSignIn({ withCode: false });
    const owner = await linkedOwner(shop, person);
    expect(owner.accountId).toMatch(/^owner-/);
    const answer = await deleteAccount(person, [{ shop: shop.tenant, name: shop.name }]);
    expect(answer.status).toBe(200);
    expect(answer.body.apple).toBe("no_token");
    expect(apple.calls.filter((one) => one.url.endsWith("/auth/revoke"))).toEqual([]);
    expect((await accountRecord(person.tenant))?.apple).toBe("no_token");
  });

  it("Apple failing never stops the deletion: the failure is recorded and tried again until it is revoked", async () => {
    const { shop, owner } = await ownedShop();
    apple.revokeAnswer = 503;
    const answer = await deleteAccount(owner.person, [{ shop: shop.tenant, name: shop.name }]);
    expect(answer.status).toBe(200);
    expect(answer.body.apple).toBe("retrying");
    expect(await listedShops()).not.toContain(shop.tenant);
    expect(await stillSignedIn(owner.person)).toBe(false);
    const pending = await pendingRevoke(owner.person.tenant);
    expect(pending?.tries).toBe(1);
    expect(pending!.nextAt).toBeGreaterThan(Date.now());
    expect((await accountRecord(owner.person.tenant))?.apple).toBe("retrying");

    // Apple answers again; the alarm's next try, once due, revokes it and forgets the token.
    apple.revokeAnswer = 200;
    const hash = await accountHash(owner.person.tenant);
    await runInDurableObject(authStub(), async (_instance, state) => {
      const row = await state.storage.get<{ nextAt: number }>(`${REVOKE}${hash}`);
      await state.storage.put(`${REVOKE}${hash}`, { ...row, nextAt: Date.now() - 1 });
    });
    expect(await runDurableObjectAlarm(authStub())).toBe(true);
    expect(await pendingRevoke(owner.person.tenant)).toBeUndefined();
    expect((await accountRecord(owner.person.tenant))?.apple).toBe("revoked");
    expect(apple.revoked.size).toBe(1);
  });

  it("gives up after the last try, forgets the token, and the record says so", async () => {
    const { shop, owner } = await ownedShop();
    apple.revokeAnswer = "throw";
    expect((await deleteAccount(owner.person, [{ shop: shop.tenant, name: shop.name }])).body.apple).toBe("retrying");
    const hash = await accountHash(owner.person.tenant);
    for (let tried = 1; tried < MAX_TRIES; tried++) {
      await runInDurableObject(authStub(), async (_instance, state) => {
        const row = await state.storage.get<{ nextAt: number }>(`${REVOKE}${hash}`);
        await state.storage.put(`${REVOKE}${hash}`, { ...row, nextAt: Date.now() - 1 });
      });
      await runDurableObjectAlarm(authStub());
    }
    expect(await pendingRevoke(owner.person.tenant)).toBeUndefined();
    expect((await accountRecord(owner.person.tenant))?.apple).toBe("gave_up");
  });
});

describe("limits", () => {
  it("counts every try against the address's limit on deleting one's own data", async () => {
    const person = await appleSignIn({ withCode: false });
    const limited = await withinRateLimitWindow(
      async () => {
        const ip = freshAddress();
        let count = 0;
        for (let i = 0; i < 12; i++) {
          const context = createExecutionContext();
          const response = await worker.fetch(new Request(`https://api.manut.test${PATH}`, { method: "POST",
            headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...person.headers },
            body: JSON.stringify({ owned: [{ shop: "pilot:none", name: "x" }] }) }), bindings, context);
          await waitOnExecutionContext(context);
          if (response.status === 429) count++;
          await response.body?.cancel();
        }
        return count;
      },
      (count) => count > 0,
    );
    expect(limited).toBeGreaterThan(0);
  });
});
