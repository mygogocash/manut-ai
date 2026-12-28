// Signing the desktop in to apps/api with the sign-in the lifted backend has (/v1/auth/exchange, /refresh, /session),
// keeping the session in the keychain, refreshing it before it expires, and ending it.
import { describe, expect, it, vi } from "vitest";
import { ApiSession, REFRESH_EARLY_MS, type StoredSession } from "./session";
import { clock, fakeApi, memoryVault, ORIGIN, tokens, type FakeApi } from "./testkit";

const IDENTITY = "eyJhbGciOiJFUzI1NiIsImtpZCI6InRlc3Qta2V5LTEifQ.eyJzdWIiOiJvd25lciJ9.c2ln";
const NONCE = "client-nonce-value";

function setup(saved: StoredSession | string | null = null, onEnd?: () => unknown) {
  const api = fakeApi();
  const vault = memoryVault(saved === null ? null : typeof saved === "string" ? saved : JSON.stringify(saved));
  const c = clock();
  let devices = 0;
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, now: c.now, deviceId: () => `device-${++devices}`, onEnd });
  return { api, vault, c, session };
}

/** A session as the keychain holds it after a sign-in at `now`. */
function stored(now: number, over: Partial<StoredSession> = {}): StoredSession {
  return {
    v: 1,
    origin: ORIGIN,
    tenant: "apple:owner-1",
    deviceId: "device-1",
    accessToken: "access-1",
    refreshToken: "refresh-1",
    accessExpiresAt: now + 3600_000,
    signedInAt: now,
    ...over,
  };
}

const kept = (vault: { value: string | null }) => (vault.value ? (JSON.parse(vault.value) as StoredSession) : null);

/** No token is ever part of an address. */
function noTokenInUrls(api: FakeApi) {
  for (const call of api.calls) expect(call.url, call.url).not.toMatch(/access-|refresh-|eyJ/);
}

describe("loading the session", () => {
  it("is signed out with nothing in the keychain", async () => {
    const { session } = setup();
    expect(session.state).toEqual({ kind: "loading" });
    await session.load();
    expect(session.state).toEqual({ kind: "signed_out" });
  });

  it("is signed in with the keychain's session for this origin", async () => {
    const c0 = clock();
    const { session } = setup(stored(c0.now()));
    await session.load();
    expect(session.state).toEqual({ kind: "signed_in", tenant: "apple:owner-1", signedInAt: c0.now() });
  });

  it("never sends another API's session here: a session for another origin reads as signed out", async () => {
    const { session, api } = setup(stored(Date.now(), { origin: "https://staging.manut.xyz" }));
    await session.load();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(await session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
    expect(api.calls).toEqual([]);
  });

  it("reads an unreadable keychain value as signed out", async () => {
    for (const raw of ["{", "null", '{"v":2}', JSON.stringify({ ...stored(0), accessToken: 5 })]) {
      const { session } = setup(raw);
      await session.load();
      expect(session.state, raw).toEqual({ kind: "signed_out" });
    }
  });

  it("says when this computer's shell has no keychain, and then signs in nowhere", async () => {
    const { session, vault, api } = setup();
    vault.missing = true;
    await session.load();
    expect(session.state).toEqual({ kind: "no_keychain" });
    expect(await session.signIn(IDENTITY, NONCE)).toEqual({ kind: "no_keychain" });
    expect(api.calls).toEqual([]);
  });
});

describe("signing in", () => {
  it("exchanges the identity for a session and keeps it in the keychain, never anywhere else", async () => {
    const { session, api, vault, c } = setup();
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(1) });
    await session.load();
    const seen: string[] = [];
    session.subscribe((s) => seen.push(s.kind));
    expect(await session.signIn(` ${IDENTITY} `, NONCE)).toEqual({ kind: "signed_in", tenant: "apple:owner-1", signedInAt: c.now() });
    expect(seen).toEqual(["signing_in", "signed_in"]);
    expect(api.to("POST", "/v1/auth/exchange")).toEqual([
      expect.objectContaining({ bearer: null, body: { provider: "apple", identityToken: IDENTITY, nonce: NONCE, deviceId: "device-1" } }),
    ]);
    expect(kept(vault)).toEqual({
      v: 2,
      origin: ORIGIN,
      tenant: "apple:owner-1",
      deviceId: "device-1",
      accessToken: "access-1",
      refreshToken: "refresh-1",
      accessExpiresAt: c.now() + 3600_000,
      signedInAt: c.now(),
      // a new sign-in holds no shop session yet
      shops: {},
    });
    // the csrf token is for company-console writes, which this read-only runtime never makes: it is not kept
    expect(vault.value).not.toContain("csrf");
    noTokenInUrls(api);
  });

  it("stays signed out and says why when the API refuses", async () => {
    const cases: [Parameters<FakeApi["on"]>[2], string][] = [
      [{ status: 401, json: { error: "invalid_identity" } }, "invalid_identity"],
      [{ status: 400, json: { error: "invalid_request" } }, "invalid_identity"],
      [{ status: 400, json: { error: "identity_not_configured" } }, "not_configured"],
      [{ status: 429, json: { error: "rate_limited" } }, "rate_limited"],
      [{ status: 503, json: { error: "rate_limit_unavailable" } }, "unavailable"],
      [{ status: 500, text: "<html>oops</html>" }, "unavailable"],
      [{ status: 200, json: { accessToken: "a" } }, "unavailable"],
      ["offline", "offline"],
      ["failed", "unavailable"],
    ];
    for (const [answer, failure] of cases) {
      const { session, api, vault } = setup();
      api.on("POST", "/v1/auth/exchange", answer);
      await session.load();
      expect(await session.signIn(IDENTITY, NONCE), failure).toEqual({ kind: "signed_out", failure });
      expect(vault.value).toBeNull();
    }
  });

  it("asks nothing for an empty token or nonce", async () => {
    const { session, api } = setup();
    await session.load();
    expect(await session.signIn("  ", NONCE)).toEqual({ kind: "signed_out", failure: "invalid_identity" });
    expect(await session.signIn(IDENTITY, "")).toEqual({ kind: "signed_out", failure: "invalid_identity" });
    expect(api.calls).toEqual([]);
  });

  it("ends the session already here before a second sign-in, so the first is not left live on the API", async () => {
    const { session, api, vault } = setup(stored(clock().now()));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    await session.load();
    expect(await session.signIn(IDENTITY, NONCE)).toMatchObject({ kind: "signed_in", tenant: "apple:owner-2" });
    expect(api.calls.map((r) => [r.method, r.path, r.bearer])).toEqual([
      ["DELETE", "/v1/auth/session", "access-1"],
      ["POST", "/v1/auth/exchange", null],
    ]);
    expect(kept(vault)).toMatchObject({ accessToken: "access-2", tenant: "apple:owner-2" });
  });

  it("ends another API's session left in the keychain on its own API before signing in here, and sends it nowhere else", async () => {
    const other = "https://staging.manut.xyz";
    const { session, api, vault } = setup(stored(clock().now(), { origin: other, accessToken: "access-other" }));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(1) });
    await session.load();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect((await session.signIn(IDENTITY, NONCE)).kind).toBe("signed_in");
    expect(api.calls.map((r) => [r.method, r.url, r.bearer])).toEqual([
      ["DELETE", `${other}/v1/auth/session`, "access-other"],
      ["POST", `${ORIGIN}/v1/auth/exchange`, null],
    ]);
    expect(kept(vault)).toMatchObject({ origin: ORIGIN, accessToken: "access-1" });
  });

  it("ends a new session it cannot keep, so no live token is left behind", async () => {
    const { session, api, vault } = setup();
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(1) }).on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } });
    await session.load();
    vault.refuse = true;
    expect(await session.signIn(IDENTITY, NONCE)).toEqual({ kind: "signed_out", failure: "keychain" });
    expect(api.to("DELETE", "/v1/auth/session")).toEqual([expect.objectContaining({ bearer: "access-1" })]);
  });
});

describe("authorised reads", () => {
  it("sends the access token and reads the JSON answer", async () => {
    const { session, api, c } = setup(stored(clock().now()));
    api.on("GET", "/v1/schedules", { status: 200, json: { schedules: [] } });
    c.pass(10 * 60_000);
    expect(await session.read("/v1/schedules")).toEqual({ kind: "ok", status: 200, json: { schedules: [] } });
    expect(api.calls).toEqual([expect.objectContaining({ method: "GET", url: `${ORIGIN}/v1/schedules`, bearer: "access-1" })]);
  });

  it("refreshes before the access token expires, so an expired token is never sent", async () => {
    // The lifted API deletes the refresh grant when a request carries an expired access token (AuthObject.verify),
    // so sending one would sign the computer out.
    const start = clock().now();
    const { session, api, vault, c } = setup(stored(start));
    api.on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) }).on("GET", "/v1/schedules", { status: 200, json: { schedules: [] } });
    c.pass(3600_000 - REFRESH_EARLY_MS + 1);
    expect((await session.read("/v1/schedules")).kind).toBe("ok");
    expect(api.calls.map((r) => [r.method, r.path, r.bearer])).toEqual([
      ["POST", "/v1/auth/refresh", null],
      ["GET", "/v1/schedules", "access-2"],
    ]);
    expect(api.to("POST", "/v1/auth/refresh")[0].body).toEqual({ refreshToken: "refresh-1", deviceId: "device-1" });
    expect(kept(vault)).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-2", accessExpiresAt: c.now() + 3600_000, signedInAt: start });
    noTokenInUrls(api);
  });

  it("on a 401 refreshes once and tries again once", async () => {
    const { session, api } = setup(stored(clock().now()));
    api
      .on("GET", "/v1/schedules", { status: 401, json: { error: "unauthorized" } }, { status: 200, json: { schedules: [{ id: "s1" }] } })
      .on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) });
    expect(await session.read("/v1/schedules")).toEqual({ kind: "ok", status: 200, json: { schedules: [{ id: "s1" }] } });
    expect(api.calls.map((r) => [r.path, r.bearer])).toEqual([
      ["/v1/schedules", "access-1"],
      ["/v1/auth/refresh", null],
      ["/v1/schedules", "access-2"],
    ]);
  });

  it("refreshes once for requests that fail together, so one rotation does not undo the other", async () => {
    const { session, api } = setup(stored(clock().now()));
    api
      .on("GET", "/v1/schedules", (r) => (r.bearer === "access-1" ? { status: 401, json: {} } : { status: 200, json: { schedules: [] } }))
      .on("GET", "/v1/inbound/attention", (r) => (r.bearer === "access-1" ? { status: 401, json: {} } : { status: 200, json: { items: [] } }))
      .on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) }, { status: 401, json: { error: "invalid_grant" } });
    const [a, b] = await Promise.all([session.read("/v1/schedules"), session.read("/v1/inbound/attention")]);
    expect([a.kind, b.kind]).toEqual(["ok", "ok"]);
    expect(api.to("POST", "/v1/auth/refresh")).toHaveLength(1);
  });

  it("signs out when the API ends the session, and forgets the tokens", async () => {
    for (const error of ["invalid_grant", "session_expired"]) {
      const { session, api, vault } = setup(stored(clock().now()));
      api.on("GET", "/v1/schedules", { status: 401, json: {} }).on("POST", "/v1/auth/refresh", { status: 401, json: { error } });
      expect(await session.read("/v1/schedules"), error).toEqual({ kind: "signed_out" });
      expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
      expect(vault.value).toBeNull();
    }
  });

  it("signs out when the token is refused again right after a refresh", async () => {
    const { session, api, vault } = setup(stored(clock().now()));
    api.on("GET", "/v1/schedules", { status: 401, json: {} }).on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) });
    expect(await session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
    expect(api.to("GET", "/v1/schedules")).toHaveLength(2);
    expect(vault.value).toBeNull();
  });

  it("keeps the session when a refresh cannot reach the API, and sends nothing with the old token", async () => {
    const start = clock().now();
    const { session, api, vault, c } = setup(stored(start));
    api.on("POST", "/v1/auth/refresh", "offline").on("GET", "/v1/schedules", { status: 200, json: {} });
    c.pass(3600_000);
    expect(await session.read("/v1/schedules")).toEqual({ kind: "offline", unsent: true });
    expect(api.to("GET", "/v1/schedules")).toEqual([]);
    expect(kept(vault)?.refreshToken).toBe("refresh-1");
    expect(session.state.kind).toBe("signed_in");
  });

  it("says offline, unavailable or refused for what came back", async () => {
    const { session, api } = setup(stored(clock().now()));
    api
      .on("GET", "/v1/a", "offline")
      .on("GET", "/v1/b", { status: 502, text: "bad gateway" })
      .on("GET", "/v1/c", { status: 403, json: { error: "feature_disabled", feature: "officeInbound" } })
      .on("GET", "/v1/d", { status: 200, text: "not json" })
      .on("GET", "/v1/e", "failed")
      .on("GET", "/v1/f", { status: 404, text: "" });
    expect(await session.read("/v1/a")).toEqual({ kind: "offline" });
    expect(await session.read("/v1/b")).toEqual({ kind: "unavailable", status: 502 });
    // A 5xx that carries the API's own code keeps it, so Google's 503 google_not_configured is no outage, and keeps what else it said, since
    // a job that could not be started says there whose work it was (item 383c3c); one with no code, or a code that is not text, says none.
    api.on("GET", "/v1/g", { status: 503, json: { error: "google_not_configured", job: { kind: "post", member: "pim" } } });
    api.on("GET", "/v1/h", { status: 500, json: { error: 7 } });
    expect(await session.read("/v1/g")).toEqual({ kind: "unavailable", status: 503, code: "google_not_configured", json: { error: "google_not_configured", job: { kind: "post", member: "pim" } } });
    expect(await session.read("/v1/h")).toEqual({ kind: "unavailable", status: 500 });
    expect(await session.read("/v1/c")).toEqual({ kind: "refused", status: 403, code: "feature_disabled", json: { error: "feature_disabled", feature: "officeInbound" } });
    expect(await session.read("/v1/d")).toEqual({ kind: "unavailable", status: 200 });
    expect(await session.read("/v1/e")).toEqual({ kind: "unavailable" });
    expect(await session.read("/v1/f")).toEqual({ kind: "refused", status: 404, code: "", json: null });
  });

  it("reads nothing while signed out", async () => {
    const { session, api } = setup();
    expect(await session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
    expect(api.calls).toEqual([]);
  });

  it("says that a request never reached the API only when that is known (item 383c3b)", async () => {
    const start = clock().now();
    // the shell never reached the host
    const never = setup(stored(start));
    never.api.on("POST", "/v1/a", "unsent");
    expect(await never.session.write("/v1/a", {})).toEqual({ kind: "offline", unsent: true });
    // the request went out, and its answer was lost, was no answer or could not be made out
    for (const [answer, said] of [
      ["offline", { kind: "offline" }],
      ["failed", { kind: "unavailable" }],
      [{ status: 502, text: "bad gateway" }, { kind: "unavailable", status: 502 }],
    ] as const) {
      never.api.on("POST", "/v1/a", answer);
      expect(await never.session.write("/v1/a", {}), JSON.stringify(answer)).toEqual(said);
    }
    // the sign-in could not be renewed first, whatever came of that: the request itself was never sent
    for (const [answer, said] of [
      ["offline", { kind: "offline", unsent: true }],
      ["unsent", { kind: "offline", unsent: true }],
      [{ status: 503, json: { error: "auth_unavailable" } }, { kind: "unavailable", unsent: true }],
    ] as const) {
      const { session, api, c } = setup(stored(start));
      api.on("POST", "/v1/auth/refresh", answer);
      c.pass(3600_000 - REFRESH_EARLY_MS + 1);
      expect(await session.write("/v1/a", {}), JSON.stringify(answer)).toEqual(said);
      expect(api.to("POST", "/v1/a")).toEqual([]);
      // the same after a 401, which the API answers before it reads what was sent
      const refused = setup(stored(start));
      refused.api.on("POST", "/v1/a", { status: 401, json: { error: "unauthorized" } }).on("POST", "/v1/auth/refresh", answer);
      expect(await refused.session.write("/v1/a", {}), `401, ${JSON.stringify(answer)}`).toEqual(said);
      expect(refused.api.to("POST", "/v1/a")).toHaveLength(1);
    }
  });

  it("ends the session at once for a helper the owner removed: no refresh can bring that back", async () => {
    let ended = 0;
    const { session, api, vault } = setup(stored(clock().now()), () => (ended += 1));
    const removed = { error: "removed", removedAt: "2026-11-22T14:05:00.000Z" };
    api.on("GET", "/v1/approvals", { status: 401, json: removed });
    expect(await session.read("/v1/approvals?state=open")).toEqual({ kind: "refused", status: 401, code: "removed", json: removed });
    expect(api.to("POST", "/v1/auth/refresh")).toEqual([]);
    expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
    expect(vault.value).toBeNull();
    expect(ended).toBe(1);
  });
});

describe("authorised writes", () => {
  const PATH = "/v1/approvals/action-1/decision";
  const BODY = { optionId: "approve", seenRevision: 1 };

  it("sends the body as JSON with the access token, apart from the address, and reads the JSON answer", async () => {
    const { session, api } = setup(stored(clock().now()));
    api.on("POST", PATH, { status: 200, json: { result: { ok: true }, action: "confirmed" } });
    expect(await session.write(PATH, BODY)).toEqual({ kind: "ok", status: 200, json: { result: { ok: true }, action: "confirmed" } });
    expect(api.calls).toEqual([expect.objectContaining({ method: "POST", url: `${ORIGIN}${PATH}`, bearer: "access-1", body: BODY })]);
    noTokenInUrls(api);
  });

  it("refreshes before the access token expires, so an expired token is never sent", async () => {
    const start = clock().now();
    const { session, api, c } = setup(stored(start));
    api.on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) }).on("POST", PATH, { status: 200, json: { result: { ok: true } } });
    c.pass(3600_000 - REFRESH_EARLY_MS + 1);
    expect((await session.write(PATH, BODY)).kind).toBe("ok");
    expect(api.calls.map((r) => [r.method, r.path, r.bearer])).toEqual([
      ["POST", "/v1/auth/refresh", null],
      ["POST", PATH, "access-2"],
    ]);
  });

  it("on a 401 refreshes once and sends the same body once more, never a third time", async () => {
    // A 401 is the API refusing the session before it reads the body, so nothing was decided by the first one.
    const { session, api, vault } = setup(stored(clock().now()));
    api.on("POST", PATH, { status: 401, json: { error: "unauthorized" } }).on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) });
    expect(await session.write(PATH, BODY)).toEqual({ kind: "signed_out" });
    expect(api.calls.map((r) => [r.path, r.bearer, r.body])).toEqual([
      [PATH, "access-1", BODY],
      ["/v1/auth/refresh", null, { refreshToken: "refresh-1", deviceId: "device-1" }],
      [PATH, "access-2", BODY],
    ]);
    expect(vault.value).toBeNull();
  });

  it("ends the session at once for a removed helper, and keeps the API's answer so the card can say when", async () => {
    const { session, api, vault } = setup(stored(clock().now()));
    const removed = { error: "removed", removedAt: "2026-11-22T14:05:00.000Z" };
    api.on("POST", PATH, { status: 401, json: removed });
    expect(await session.write(PATH, BODY)).toEqual({ kind: "refused", status: 401, code: "removed", json: removed });
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(api.to("POST", "/v1/auth/refresh")).toEqual([]);
    expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
    expect(vault.value).toBeNull();
  });

  it("sends it once when no answer comes back: the API may have it, so it is never sent again on its own", async () => {
    const { session, api } = setup(stored(clock().now()));
    api.on("POST", PATH, "offline");
    expect(await session.write(PATH, BODY)).toEqual({ kind: "offline" });
    api.on("POST", PATH, { status: 503, json: { error: "approvals_unavailable" } });
    expect(await session.write(PATH, BODY)).toEqual({ kind: "unavailable", status: 503, code: "approvals_unavailable", json: { error: "approvals_unavailable" } });
    expect(api.to("POST", PATH)).toHaveLength(2);
  });

  it("writes nothing while signed out", async () => {
    const { session, api } = setup();
    expect(await session.write(PATH, BODY)).toEqual({ kind: "signed_out" });
    expect(api.calls).toEqual([]);
  });
});

describe("signing out", () => {
  it("forgets the session locally first, then ends it on the API", async () => {
    const { session, api, vault } = setup(stored(clock().now()));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } });
    expect(await session.signOut()).toEqual({ revoked: true });
    expect(api.calls).toEqual([expect.objectContaining({ method: "DELETE", path: "/v1/auth/session", bearer: "access-1" })]);
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(await session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
  });

  it("clears the stored session and shop sessions before remote sign-out requests settle", async () => {
    const now = clock().now();
    const ownerTok = "mos1.fake-shop-a.not-a-real-secret";
    const helperTok = "mhs1.fake-shop-b.not-a-real-secret";
    const initial = stored(now, {
      v: 2,
      shops: {
        "pilot:shop-a": { role: "owner", accessToken: ownerTok, expiresAt: now + 30 * 86_400_000 },
        "pilot:shop-b": { role: "helper", accessToken: helperTok, expiresAt: now + 30 * 86_400_000 },
      },
    });
    const api = fakeApi();
    const vault = memoryVault(JSON.stringify(initial));
    const c = clock();
    const events: string[] = [];
    const vaultDuringFetch: (string | null)[] = [];
    const clear = vault.clear.bind(vault);
    vault.clear = async () => {
      events.push("vault.clear:start");
      await clear();
      events.push("vault.clear:done");
    };
    const session = new ApiSession({
      origin: ORIGIN,
      vault,
      now: c.now,
      fetch: (url, init) => {
        events.push(`${init.method} ${new URL(url).pathname}`);
        vaultDuringFetch.push(vault.value);
        return api.fetch(url, init);
      },
    });
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/shops/session/end", { status: 200, json: { ended: {} } });
    const revokeGate = api.hold("DELETE", "/v1/auth/session");
    const shopGateA = api.hold("POST", "/v1/shops/session/end", (r) => r.bearer === ownerTok);
    const shopGateB = api.hold("POST", "/v1/shops/session/end", (r) => r.bearer === helperTok);

    const signingOut = session.signOut();
    await vi.waitFor(() => {
      expect(api.to("DELETE", "/v1/auth/session")).toHaveLength(1);
      expect(api.to("POST", "/v1/shops/session/end")).toHaveLength(2);
    });

    // Local cleanup and state transition have already completed while the network requests are still pending.
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(session.heldShops()).toEqual([]);
    expect(await session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
    expect(api.to("GET", "/v1/schedules")).toEqual([]);
    expect(vaultDuringFetch).toEqual([null, null, null]);
    expect(events.slice(0, 2)).toEqual(["vault.clear:start", "vault.clear:done"]);

    revokeGate.release();
    shopGateA.release();
    shopGateB.release();
    expect(await signingOut).toEqual({ revoked: true });
    expect(api.calls.map((r) => [r.method, r.path, r.bearer])).toEqual([
      ["DELETE", "/v1/auth/session", "access-1"],
      ["POST", "/v1/shops/session/end", ownerTok],
      ["POST", "/v1/shops/session/end", helperTok],
    ]);
    noTokenInUrls(api);
  });

  it("forgets the session here even when the API cannot be told or fetch rejects", async () => {
    for (const answer of ["offline", "failed", { status: 500, json: {} }, { status: 401, json: { error: "invalid_session" } }] as const) {
      const { session, api, vault } = setup(stored(clock().now()));
      api.on("DELETE", "/v1/auth/session", answer);
      expect((await session.signOut()).revoked).toBe(false);
      expect(vault.value).toBeNull();
      expect(session.state).toEqual({ kind: "signed_out" });
    }
    const vault = memoryVault(JSON.stringify(stored(clock().now())));
    let vaultAtReject: string | null = "not-called";
    const session = new ApiSession({
      origin: ORIGIN,
      vault,
      now: clock().now,
      fetch: async () => {
        vaultAtReject = vault.value;
        throw new Error("socket reset");
      },
    });
    expect(await session.signOut()).toEqual({ revoked: false });
    expect(vaultAtReject).toBeNull();
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
  });

  it("still revokes remotely when local keychain clear fails, reports the keychain failure, and retries clearing on the next signOut", async () => {
    const now = clock().now();
    const ownerTok = "mos1.fake-shop-a.not-a-real-secret";
    const { session, api, vault } = setup(
      stored(now, {
        v: 2,
        shops: { "pilot:shop-a": { role: "owner", accessToken: ownerTok, expiresAt: now + 30 * 86_400_000 } },
      }),
    );
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/shops/session/end", { status: 200, json: { ended: {} } });
    await session.load();
    vault.refuse = true;

    expect(await session.signOut()).toEqual({ revoked: true });
    expect(session.state).toEqual({ kind: "signed_out", failure: "keychain" });
    expect(await session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
    expect(api.calls.map((r) => [r.method, r.path, r.bearer])).toEqual([
      ["DELETE", "/v1/auth/session", "access-1"],
      ["POST", "/v1/shops/session/end", ownerTok],
    ]);
    expect(vault.value).not.toBeNull();

    // Once the keychain accepts writes again, another signOut clears the remaining stored item without re-calling the API.
    vault.refuse = false;
    expect(await session.signOut()).toEqual({ revoked: false });
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(api.to("DELETE", "/v1/auth/session")).toHaveLength(1);
  });

  it("prevents a concurrent network refresh from restoring the cleared session during or after sign-out", async () => {
    const start = clock().now();
    const { session, api, vault, c } = setup(stored(start));
    api
      .on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) })
      .on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } })
      .on("GET", "/v1/schedules", { status: 200, json: { schedules: [] } });
    const refreshGate = api.hold("POST", "/v1/auth/refresh");
    const signOutGate = api.hold("DELETE", "/v1/auth/session", (r) => r.bearer === "access-1");

    await session.load();
    c.pass(3600_000 - REFRESH_EARLY_MS + 1);
    const read = session.read("/v1/schedules");
    await vi.waitFor(() => expect(api.to("POST", "/v1/auth/refresh")).toHaveLength(1));

    const signingOut = session.signOut();
    await vi.waitFor(() => expect(api.to("DELETE", "/v1/auth/session")).toHaveLength(1));
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });

    // Resolve the refresh while sign-out revocation is still pending: the rotated token is revoked and never stored.
    refreshGate.release();
    expect(await read).toEqual({ kind: "signed_out" });
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(api.to("DELETE", "/v1/auth/session").map((r) => r.bearer)).toEqual(["access-1", "access-2"]);

    signOutGate.release();
    expect(await signingOut).toEqual({ revoked: true });
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(await session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
    expect(api.to("GET", "/v1/schedules")).toEqual([]);
  });

  it("clears a refresh write already in flight in the keychain before sending remote sign-out", async () => {
    const start = clock().now();
    const { session, api, vault, c } = setup(stored(start));
    api
      .on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) })
      .on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } })
      .on("GET", "/v1/schedules", { status: 200, json: { schedules: [] } });
    let releaseWrite!: () => void;
    let writeStarted!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const wroteStarted = new Promise<void>((resolve) => {
      writeStarted = resolve;
    });
    const origWrite = vault.write.bind(vault);
    vault.write = async (v: string) => {
      writeStarted();
      await writeGate;
      await origWrite(v);
    };

    await session.load();
    c.pass(3600_000 - REFRESH_EARLY_MS + 1);
    const read = session.read("/v1/schedules");
    await wroteStarted;

    // Sign out while rotate()'s vault.write is suspended: clear waits in turn behind write, then wipes before DELETE.
    const signingOut = session.signOut();
    await Promise.resolve();
    expect(api.to("DELETE", "/v1/auth/session")).toEqual([]);

    releaseWrite();
    expect(await signingOut).toEqual({ revoked: true });
    expect(await read).toEqual({ kind: "signed_out" });
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(api.to("DELETE", "/v1/auth/session")).toEqual([expect.objectContaining({ bearer: "access-2" })]);
  });

  it("deduplicates a second signOut arriving mid-flight without repeating cleanup or remote calls", async () => {
    const api = fakeApi();
    const vault = memoryVault(JSON.stringify(stored(clock().now())));
    let onSignOutCalls = 0;
    let onEndCalls = 0;
    let clearCalls = 0;
    const origClear = vault.clear.bind(vault);
    vault.clear = async () => {
      clearCalls += 1;
      await origClear();
    };
    const session = new ApiSession({
      origin: ORIGIN,
      fetch: api.fetch,
      vault,
      now: clock().now,
      onSignOut: () => {
        onSignOutCalls += 1;
      },
      onEnd: () => {
        onEndCalls += 1;
      },
    });
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } });
    const revokeGate = api.hold("DELETE", "/v1/auth/session");

    const first = session.signOut();
    await vi.waitFor(() => expect(api.to("DELETE", "/v1/auth/session")).toHaveLength(1));
    const second = session.signOut();

    revokeGate.release();
    expect(await Promise.all([first, second])).toEqual([{ revoked: true }, { revoked: true }]);
    expect(onSignOutCalls).toBe(1);
    expect(onEndCalls).toBe(1);
    expect(clearCalls).toBe(1);
    expect(api.to("DELETE", "/v1/auth/session")).toHaveLength(1);
    expect(vault.value).toBeNull();
  });

  it("keeps a new sign-in intact when an older sign-out revocation settles later, and lets a later sign-out end it", async () => {
    const { session, api, vault } = setup(stored(clock().now()));
    api
      .on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } })
      .on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    const oldRevoke = api.hold("DELETE", "/v1/auth/session", (r) => r.bearer === "access-1");

    const firstOut = session.signOut();
    await vi.waitFor(() => expect(api.to("DELETE", "/v1/auth/session")).toHaveLength(1));
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });

    // Sign in again while the old session's remote revocation is still pending.
    expect(await session.signIn(IDENTITY, NONCE)).toMatchObject({ kind: "signed_in", tenant: "apple:owner-2" });
    expect(kept(vault)).toMatchObject({ accessToken: "access-2", tenant: "apple:owner-2" });

    oldRevoke.release();
    expect(await firstOut).toEqual({ revoked: true });
    expect(session.state).toMatchObject({ kind: "signed_in", tenant: "apple:owner-2" });
    expect(kept(vault)).toMatchObject({ accessToken: "access-2", tenant: "apple:owner-2" });

    // Signing out the new session still revokes and clears it cleanly.
    expect(await session.signOut()).toEqual({ revoked: true });
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(api.to("DELETE", "/v1/auth/session").map((r) => r.bearer)).toEqual(["access-1", "access-2"]);
  });

  it("allows a fresh sign-out after signing in again while an earlier remote sign-out is still pending", async () => {
    const api = fakeApi();
    const vault = memoryVault(JSON.stringify(stored(clock().now())));
    let onSignOutCalls = 0;
    let devices = 0;
    const session = new ApiSession({
      origin: ORIGIN,
      fetch: api.fetch,
      vault,
      now: clock().now,
      deviceId: () => `device-${++devices}`,
      onSignOut: () => {
        onSignOutCalls += 1;
      },
    });
    api
      .on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } })
      .on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    const oldRevoke = api.hold("DELETE", "/v1/auth/session", (r) => r.bearer === "access-1");

    const firstOut = session.signOut();
    await vi.waitFor(() => expect(api.to("DELETE", "/v1/auth/session")).toHaveLength(1));
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(onSignOutCalls).toBe(1);

    // Sign in again with a second token while the earlier remote sign-out is still pending.
    expect(await session.signIn(IDENTITY, NONCE)).toMatchObject({ kind: "signed_in", tenant: "apple:owner-2" });
    expect(kept(vault)).toMatchObject({ accessToken: "access-2", tenant: "apple:owner-2" });

    // Sign out the new session while the earlier remote sign-out is still pending.
    const secondOut = session.signOut();
    expect(await secondOut).toEqual({ revoked: true });
    expect(api.to("DELETE", "/v1/auth/session").map((r) => r.bearer)).toEqual(["access-1", "access-2"]);
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(onSignOutCalls).toBe(2);

    // Settling the older remote sign-out afterwards leaves the signed-out state intact.
    oldRevoke.release();
    expect(await firstOut).toEqual({ revoked: true });
    expect(vault.value).toBeNull();
    expect(session.state).toEqual({ kind: "signed_out" });
    expect(onSignOutCalls).toBe(2);
  });

  it("clears a prior keychain wipe retry flag after a fresh sign-in succeeds", async () => {
    const api = fakeApi();
    const vault = memoryVault(JSON.stringify(stored(clock().now())));
    let clearCalls = 0;
    let onEndCalls = 0;
    let releaseSecondClear!: () => void;
    const secondClearGate = new Promise<void>((resolve) => {
      releaseSecondClear = resolve;
    });
    let secondClearStarted!: () => void;
    const secondClearReached = new Promise<void>((resolve) => {
      secondClearStarted = resolve;
    });
    const origClear = vault.clear.bind(vault);
    vault.clear = async () => {
      clearCalls += 1;
      if (clearCalls === 2) {
        secondClearStarted();
        await secondClearGate;
      }
      await origClear();
    };
    let devices = 0;
    const session = new ApiSession({
      origin: ORIGIN,
      fetch: api.fetch,
      vault,
      now: clock().now,
      deviceId: () => `device-${++devices}`,
      onEnd: () => {
        onEndCalls += 1;
      },
    });
    api
      .on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } })
      .on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });

    // First sign-out fails keychain clear, arming a pending wipe retry.
    await session.load();
    vault.refuse = true;
    expect(await session.signOut()).toEqual({ revoked: true });
    expect(session.state).toEqual({ kind: "signed_out", failure: "keychain" });
    expect(clearCalls).toBe(1);
    expect(onEndCalls).toBe(1);

    // Keychain recovers and a fresh sign-in overwrites the stored session.
    vault.refuse = false;
    expect(await session.signIn(IDENTITY, NONCE)).toMatchObject({ kind: "signed_in", tenant: "apple:owner-2" });
    expect(kept(vault)).toMatchObject({ accessToken: "access-2", tenant: "apple:owner-2" });

    // A concurrent sign-out during the next sign-out's keychain clear must deduplicate rather than retrying a stale wipe.
    const secondOut = session.signOut();
    await secondClearReached;
    const dupOut = session.signOut();
    releaseSecondClear();
    expect(await Promise.all([secondOut, dupOut])).toEqual([{ revoked: true }, { revoked: true }]);
    expect(clearCalls).toBe(2);
    expect(onEndCalls).toBe(2);
    expect(vault.value).toBeNull();
    expect(api.to("DELETE", "/v1/auth/session").map((r) => r.bearer)).toEqual(["access-1", "access-2"]);
  });

  it("asks nothing when there is no session", async () => {
    const { session, api } = setup();
    expect(await session.signOut()).toEqual({ revoked: false });
    expect(api.calls).toEqual([]);
  });
});

describe("telling what was read with a session that it is over", () => {
  /** A session whose hook records, in order with the requests it makes to the API, when it was called. */
  function hooked(saved: StoredSession | null) {
    const api = fakeApi();
    const vault = memoryVault(saved === null ? null : JSON.stringify(saved));
    const c = clock();
    const log: string[] = [];
    let devices = 0;
    const session = new ApiSession({
      origin: ORIGIN,
      vault,
      now: c.now,
      deviceId: () => `device-${++devices}`,
      fetch: (url, init) => {
        log.push(`${init.method} ${new URL(url).pathname}`);
        return api.fetch(url, init);
      },
      onEnd: () => void log.push("ended"),
    });
    return { api, vault, c, session, log };
  }

  it("is called when the person signs out, before the API is asked and whatever the API answers", async () => {
    for (const answer of [{ status: 200, json: { revoked: true } }, "offline"] as const) {
      const { session, api, log } = hooked(stored(clock().now()));
      api.on("DELETE", "/v1/auth/session", answer);
      await session.signOut();
      expect(log).toEqual(["ended", "DELETE /v1/auth/session"]);
    }
  });

  it("is called when the API ends the session, a refresh refused or a token refused twice", async () => {
    const refused = hooked(stored(clock().now()));
    refused.api.on("GET", "/v1/schedules", { status: 401, json: {} }).on("POST", "/v1/auth/refresh", { status: 401, json: { error: "session_expired" } });
    await refused.session.read("/v1/schedules");
    expect(refused.log.filter((x) => x === "ended")).toHaveLength(1);
    const twice = hooked(stored(clock().now()));
    twice.api.on("GET", "/v1/schedules", { status: 401, json: {} }).on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) });
    await twice.session.read("/v1/schedules");
    expect(twice.log.filter((x) => x === "ended")).toHaveLength(1);
  });

  it("is called when a new sign-in replaces this origin's session, and before the new one is made", async () => {
    const { session, api, log } = hooked(stored(clock().now()));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    await session.load();
    await session.signIn(IDENTITY, NONCE);
    expect(log).toEqual(["ended", "DELETE /v1/auth/session", "POST /v1/auth/exchange"]);
  });

  it("is called when a new sign-in replaces another API's session left in the keychain", async () => {
    const { session, api, log } = hooked(stored(clock().now(), { origin: "https://staging.manut.xyz" }));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(1) });
    await session.load();
    await session.signIn(IDENTITY, NONCE);
    expect(log).toEqual(["ended", "DELETE /v1/auth/session", "POST /v1/auth/exchange"]);
  });

  it("is called by a sign-out with no session held, which still forgets a read an earlier session left", async () => {
    const { session, log } = hooked(null);
    await session.signOut();
    expect(log).toEqual(["ended"]);
  });

  it("is not called by a sign-in that fails, or by a read that works", async () => {
    const { session, api, log } = hooked(null);
    api.on("POST", "/v1/auth/exchange", { status: 401, json: { error: "invalid_identity" } });
    await session.load();
    await session.signIn(IDENTITY, NONCE);
    expect(log).toEqual(["POST /v1/auth/exchange"]);
    const live = hooked(stored(clock().now()));
    live.api.on("GET", "/v1/schedules", { status: 200, json: {} });
    await live.session.read("/v1/schedules");
    expect(live.log).toEqual(["GET /v1/schedules"]);
  });

  it("never lets a hook that throws, or that rejects, stop a sign-out", async () => {
    const { session, api, vault } = setup(stored(clock().now()), () => {
      throw new Error("disk");
    });
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } });
    expect(await session.signOut()).toEqual({ revoked: true });
    expect(vault.value).toBeNull();
    const rejecting = setup(stored(clock().now()), () => Promise.reject(new Error("disk")));
    rejecting.api.on("DELETE", "/v1/auth/session", { status: 200, json: {} });
    expect((await rejecting.session.signOut()).revoked).toBe(true);
    expect(rejecting.vault.value).toBeNull();
  });
});

// Item 377: what a person left half done on this computer goes with a sign-out they chose, and a session that only ran out keeps it
// ("Signed out while away: Typing is kept.", docs/design/redesign/flows/account.md). `onSignOut` is the hook for the first and never runs
// for the second, nor for any other way a session ends here.
describe("the hook for a sign-out the person chose", () => {
  /** A session whose two hooks record, in order with the requests it makes to the API, when each was called. */
  function chosen(saved: StoredSession | null, onSignOut: () => unknown = () => undefined) {
    const api = fakeApi();
    const vault = memoryVault(saved === null ? null : JSON.stringify(saved));
    const c = clock();
    const log: string[] = [];
    let devices = 0;
    const session = new ApiSession({
      origin: ORIGIN,
      vault,
      now: c.now,
      deviceId: () => `device-${++devices}`,
      fetch: (url, init) => {
        log.push(`${init.method} ${new URL(url).pathname}`);
        return api.fetch(url, init);
      },
      onEnd: () => void log.push("ended"),
      onSignOut: () => {
        log.push("on purpose");
        return onSignOut();
      },
    });
    return { api, vault, session, log };
  }

  it("is called by Sign out, first: before the session is let go, before the API is asked and whatever the API answers", async () => {
    for (const answer of [{ status: 200, json: { revoked: true } }, "offline"] as const) {
      const { session, api, log } = chosen(stored(clock().now()));
      api.on("DELETE", "/v1/auth/session", answer);
      const ending = session.signOut();
      // nothing was waited on before it: a send that ends while the API is asked already finds what was half done gone
      expect(log).toEqual(["on purpose"]);
      await ending;
      expect(log).toEqual(["on purpose", "ended", "DELETE /v1/auth/session"]);
    }
  });

  it("is called by Sign out with no session held: the person still chose to leave", async () => {
    const { session, log } = chosen(null);
    await session.signOut();
    expect(log).toEqual(["on purpose", "ended"]);
  });

  it("is not called when the API ends the session: a refresh refused, or a token refused right after a refresh", async () => {
    const refused = chosen(stored(clock().now()));
    refused.api.on("GET", "/v1/schedules", { status: 401, json: {} }).on("POST", "/v1/auth/refresh", { status: 401, json: { error: "session_expired" } });
    await refused.session.read("/v1/schedules");
    expect(refused.session.state).toEqual({ kind: "signed_out", ended: "expired" });
    expect(refused.log).toContain("ended");
    expect(refused.log).not.toContain("on purpose");
    const twice = chosen(stored(clock().now()));
    twice.api.on("GET", "/v1/schedules", { status: 401, json: {} }).on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) });
    await twice.session.read("/v1/schedules");
    expect(twice.log).toContain("ended");
    expect(twice.log).not.toContain("on purpose");
  });

  it("is not called when a new sign-in replaces the session held here, by Apple or by an emailed code: the person asked to sign in", async () => {
    const apple = chosen(stored(clock().now()));
    apple.api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    await apple.session.load();
    expect((await apple.session.signIn(IDENTITY, NONCE)).kind).toBe("signed_in");
    expect(apple.log).toEqual(["ended", "DELETE /v1/auth/session", "POST /v1/auth/exchange"]);
    const code = chosen(stored(clock().now()));
    code.api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "email:owner-2") });
    await code.session.load();
    expect((await code.session.signInWithCode("owner@example.com", "123456")).kind).toBe("signed_in");
    expect(code.log).toEqual(["ended", "DELETE /v1/auth/session", "POST /v1/auth/exchange"]);
  });

  it("is not called when a sign-in ends another API's session left in the keychain", async () => {
    const { session, api, log } = chosen(stored(clock().now(), { origin: "https://staging.manut.xyz" }));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(1) });
    await session.load();
    await session.signIn(IDENTITY, NONCE);
    expect(log).not.toContain("on purpose");
  });

  it("is called once the API says the account is deleted, and not for any answer that keeps the session", async () => {
    const done = chosen(stored(clock().now()));
    done.api.on("POST", "/v1/account/deletion", { status: 200, json: { deleted: true, shops: [], left: [] } });
    expect((await done.session.deleteAccount([])).kind).toBe("deleted");
    expect(done.log).toEqual(["POST /v1/account/deletion", "on purpose", "ended"]);
    const kept = chosen(stored(clock().now()));
    kept.api.on("POST", "/v1/account/deletion", { status: 409, json: { error: "deletion_running" } });
    expect((await kept.session.deleteAccount([])).kind).toBe("running");
    expect(kept.log).toEqual(["POST /v1/account/deletion"]);
  });

  it("is not called, and nothing is ended, by a deletion whose answer comes after the session it was asked under ended here", async () => {
    // signed out while the deletion was on its way, and someone else signed in before its answer came
    const swap = chosen(stored(clock().now()));
    swap.api
      .on("POST", "/v1/account/deletion", { status: 200, json: { deleted: true, shops: [], left: [] } })
      .on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } })
      .on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    const answer = swap.api.hold("POST", "/v1/account/deletion");
    const deleting = swap.session.deleteAccount([]);
    await vi.waitFor(() => expect(swap.api.to("POST", "/v1/account/deletion")).toHaveLength(1));
    await swap.session.signOut();
    expect((await swap.session.signIn(IDENTITY, NONCE)).kind).toBe("signed_in");
    const before = [...swap.log];
    answer.release();
    // told apart from a deletion of the sign-in held now, so Settings changes nothing on this computer for it
    expect(await deleting).toEqual({ kind: "deleted_after_end" });
    // the answer ran nothing: no second clear of what was half done, no end, and the new sign-in is held here and in the keychain
    expect(swap.log).toEqual(before);
    expect(swap.log.filter((l) => l === "on purpose")).toEqual(["on purpose"]);
    expect(swap.session.state).toMatchObject({ kind: "signed_in", tenant: "apple:owner-2" });
    expect(kept(swap.vault)?.tenant).toBe("apple:owner-2");
    // signed out while it was on its way, and nobody signed in since: the Sign out cleared once, and the answer clears nothing more
    const out = chosen(stored(clock().now()));
    out.api.on("POST", "/v1/account/deletion", { status: 200, json: { deleted: true, shops: [], left: [] } }).on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } });
    const later = out.api.hold("POST", "/v1/account/deletion");
    const asked = out.session.deleteAccount([]);
    await vi.waitFor(() => expect(out.api.to("POST", "/v1/account/deletion")).toHaveLength(1));
    await out.session.signOut();
    later.release();
    expect((await asked).kind).toBe("deleted_after_end");
    expect(out.log).toEqual(["POST /v1/account/deletion", "on purpose", "ended", "DELETE /v1/auth/session"]);
    expect(out.session.state).toEqual({ kind: "signed_out" });
  });

  it("never lets a hook that throws stop the sign-out", async () => {
    const { session, api, vault, log } = chosen(stored(clock().now()), () => {
      throw new Error("storage");
    });
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } });
    expect(await session.signOut()).toEqual({ revoked: true });
    expect(vault.value).toBeNull();
    expect(log).toEqual(["on purpose", "ended", "DELETE /v1/auth/session"]);
  });
});

describe("the shop sessions kept with the sign-in (docs/several-shops.md)", () => {
  /** Plainly fake shop tokens: a real one is `mos1.` or `mhs1.`, the shop in base64url, and 64 hex digits. */
  const OWNER_TOKEN = "mos1.fake-shop-a.not-a-real-secret";
  const HELPER_TOKEN = "mhs1.fake-shop-b.not-a-real-secret";
  const held = (now: number) => ({
    "pilot:shop-a": { role: "owner" as const, accessToken: OWNER_TOKEN, expiresAt: now + 30 * 86_400_000 },
    "pilot:shop-b": { role: "helper" as const, accessToken: HELPER_TOKEN, expiresAt: now + 30 * 86_400_000 },
  });
  const withShops = (now: number) => stored(now, { v: 2, shops: held(now) });

  it("reads today's value, which keeps none, as a sign-in with no shop session, and writes nothing for it", async () => {
    const { session, vault } = setup(stored(clock().now()));
    const before = vault.value;
    await session.load();
    expect(session.state.kind).toBe("signed_in");
    expect(session.heldShops()).toEqual([]);
    expect(vault.value).toBe(before);
  });

  it("reads each shop session the value keeps, and leaves out one that is not whole rather than signing out", async () => {
    const now = clock().now();
    const broken = { ...held(now), "pilot:shop-c": { role: "boss", accessToken: "x", expiresAt: 1 }, "pilot:shop-d": { role: "owner", accessToken: 5, expiresAt: 1 } };
    const { session } = setup(stored(now, { v: 2, shops: broken as never }));
    await session.load();
    expect(session.state.kind).toBe("signed_in");
    expect(session.heldShops()).toEqual(["pilot:shop-a", "pilot:shop-b"]);
    expect(session.shopSession("pilot:shop-b")).toEqual(held(now)["pilot:shop-b"]);
    expect(session.shopSession("pilot:shop-c")).toBeNull();
  });

  it("keeps a shop session in the one keychain item, beside the sign-in, and drops it again", async () => {
    const now = clock().now();
    const { session, vault } = setup(stored(now));
    await session.load();
    expect(await session.keepShopSession("pilot:shop-a", held(now)["pilot:shop-a"], session.signInChain)).toBe(true);
    expect(kept(vault)).toEqual({ ...stored(now), v: 2, shops: { "pilot:shop-a": held(now)["pilot:shop-a"] } });
    await session.dropShopSessions(["pilot:shop-a", "pilot:not-held"]);
    expect(kept(vault)).toEqual({ ...stored(now), v: 2, shops: {} });
  });

  it("writes the item one change at a time, and a refresh keeps the shop session kept while it was on its way", async () => {
    const now = clock().now();
    const { session, vault, api, c } = setup(stored(now));
    // A keychain that takes a moment per write, and notes how many writes ran at once.
    let running = 0;
    let most = 0;
    const write = vault.write.bind(vault);
    vault.write = async (v: string) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      await write(v);
      running -= 1;
    };
    let answer!: () => void;
    const held_ = new Promise<void>((r) => (answer = r));
    api.on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) }).on("GET", "/v1/schedules", { status: 200, json: {} });
    const fetch = api.fetch;
    // the refresh's answer waits until the shop session has been kept
    (session as unknown as { fetch: typeof fetch }).fetch = async (url, init) => {
      if (url.endsWith("/v1/auth/refresh")) await held_;
      return fetch(url, init);
    };
    await session.load();
    c.pass(3600_000);
    const read = session.read("/v1/schedules");
    await session.keepShopSession("pilot:shop-a", held(now)["pilot:shop-a"], session.signInChain);
    answer();
    expect((await read).kind).toBe("ok");
    await session.keepShopSession("pilot:shop-b", held(now)["pilot:shop-b"], session.signInChain);
    expect(most).toBe(1);
    expect(kept(vault)).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-2", shops: held(now) });
  });

  it("does not keep a shop session opened under a sign-in that ended meanwhile: it is ended on the API instead", async () => {
    const now = clock().now();
    const { session, vault, api } = setup(stored(now));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: {} }).on("POST", "/v1/shops/session/end", { status: 200, json: { ended: {} } });
    await session.load();
    const chain = session.signInChain;
    await session.signOut();
    expect(await session.keepShopSession("pilot:shop-a", held(now)["pilot:shop-a"], chain)).toBe(false);
    await Promise.resolve();
    expect(vault.value).toBeNull();
    expect(api.to("POST", "/v1/shops/session/end")).toEqual([expect.objectContaining({ bearer: OWNER_TOKEN, body: {} })]);
  });

  it("signing out clears the stored shop sessions first, then ends each one with itself as the bearer and exactly {}", async () => {
    const now = clock().now();
    const { session, vault, api } = setup(withShops(now));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: { revoked: true } }).on("POST", "/v1/shops/session/end", { status: 200, json: { ended: {} } });
    expect(await session.signOut()).toEqual({ revoked: true });
    expect(api.calls.map((r) => [r.method, r.path, r.bearer, r.body])).toEqual([
      ["DELETE", "/v1/auth/session", "access-1", undefined],
      ["POST", "/v1/shops/session/end", OWNER_TOKEN, {}],
      ["POST", "/v1/shops/session/end", HELPER_TOKEN, {}],
    ]);
    expect(vault.value).toBeNull();
    expect(session.heldShops()).toEqual([]);
    expect(session.shopSession("pilot:shop-a")).toBeNull();
    for (const call of api.calls) expect(call.url, call.url).not.toMatch(/mos1|mhs1|access-/);
  });

  it("a sign-out that cannot reach the API still clears this computer, and says the API was not told", async () => {
    const now = clock().now();
    for (const [del, end] of [["offline", "offline"], [{ status: 200, json: {} }, "offline"], [{ status: 200, json: {} }, { status: 503, json: { error: "people_unavailable" } }]] as const) {
      const { session, vault, api } = setup(withShops(now));
      api.on("DELETE", "/v1/auth/session", del).on("POST", "/v1/shops/session/end", end);
      expect(await session.signOut()).toEqual({ revoked: false });
      expect(vault.value).toBeNull();
      expect(session.heldShops()).toEqual([]);
    }
    // A session the API already ended (a removal, an unlinking) is over there: it counts as told.
    const { session, api } = setup(withShops(now));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: {} }).on("POST", "/v1/shops/session/end", { status: 401, json: { error: "removed", removedAt: "2026-11-22T10:00:00.000Z" } });
    expect(await session.signOut()).toEqual({ revoked: true });
  });

  it("ends the shop sessions too when the API ends the sign-in, and before a new sign-in", async () => {
    const now = clock().now();
    const ended = setup(withShops(now));
    ended.api
      .on("GET", "/v1/schedules", { status: 401, json: {} })
      .on("POST", "/v1/auth/refresh", { status: 401, json: { error: "session_expired" } })
      .on("POST", "/v1/shops/session/end", { status: 200, json: {} });
    expect(await ended.session.read("/v1/schedules")).toEqual({ kind: "signed_out" });
    await Promise.resolve();
    expect(ended.api.to("POST", "/v1/shops/session/end").map((r) => r.bearer)).toEqual([OWNER_TOKEN, HELPER_TOKEN]);
    expect(ended.vault.value).toBeNull();

    const again = setup(withShops(now));
    again.api
      .on("DELETE", "/v1/auth/session", { status: 200, json: {} })
      .on("POST", "/v1/shops/session/end", { status: 200, json: {} })
      .on("POST", "/v1/auth/exchange", { status: 200, json: tokens(2, "apple:owner-2") });
    await again.session.load();
    await again.session.signIn(IDENTITY, NONCE);
    expect(again.api.calls.map((r) => [r.method, r.path, r.bearer])).toEqual([
      ["DELETE", "/v1/auth/session", "access-1"],
      ["POST", "/v1/shops/session/end", OWNER_TOKEN],
      ["POST", "/v1/shops/session/end", HELPER_TOKEN],
      ["POST", "/v1/auth/exchange", null],
    ]);
    expect(kept(again.vault)).toMatchObject({ accessToken: "access-2", shops: {} });
  });

  it("ends another API's shop sessions on that API before a sign-in here", async () => {
    const other = "https://staging.manut.xyz";
    const { session, api } = setup(stored(clock().now(), { origin: other, accessToken: "access-other", v: 2, shops: held(clock().now()) }));
    api.on("DELETE", "/v1/auth/session", { status: 200, json: {} }).on("POST", "/v1/shops/session/end", { status: 200, json: {} }).on("POST", "/v1/auth/exchange", { status: 200, json: tokens(1) });
    await session.load();
    expect(session.heldShops()).toEqual([]);
    await session.signIn(IDENTITY, NONCE);
    expect(api.calls.map((r) => [r.method, r.url, r.bearer])).toEqual([
      ["DELETE", `${other}/v1/auth/session`, "access-other"],
      ["POST", `${other}/v1/shops/session/end`, OWNER_TOKEN],
      ["POST", `${other}/v1/shops/session/end`, HELPER_TOKEN],
      ["POST", `${ORIGIN}/v1/auth/exchange`, null],
    ]);
  });

  it("sends a shop session's token only as the bearer, to its own origin, and reads its 401 as the API said it", async () => {
    const { session, api } = setup(withShops(clock().now()));
    api.on("GET", "/v1/approvals", { status: 401, json: { error: "unlinked", unlinkedAt: "2026-11-22T10:00:00.000Z" } });
    await session.load();
    expect(await session.sendAs(OWNER_TOKEN, "GET", "/v1/approvals?state=open")).toEqual({
      kind: "refused",
      status: 401,
      code: "unlinked",
      json: { error: "unlinked", unlinkedAt: "2026-11-22T10:00:00.000Z" },
    });
    expect(api.calls).toEqual([expect.objectContaining({ url: `${ORIGIN}/v1/approvals?state=open`, bearer: OWNER_TOKEN })]);
    // nothing about the sign-in moved: a shop session's 401 is not the sign-in's
    expect(session.state.kind).toBe("signed_in");
    expect(api.to("POST", "/v1/auth/refresh")).toEqual([]);
  });
});

describe("a write whose body crosses once (the owner's new password for a site)", () => {
  const PATH = "/v1/vault/sign-ins/password";
  const BODY = { signInId: "signin-1", password: "made-up-pw-31c9" };

  it("refreshes a token near its end first, as every request does, then sends the body once", async () => {
    const start = clock().now();
    const { session, api, c } = setup(stored(start));
    api.on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) }).on("POST", PATH, { status: 200, json: { signIn: { id: "signin-1" } } });
    c.pass(3600_000 - REFRESH_EARLY_MS + 1);
    expect(await session.writeOnce(PATH, BODY)).toEqual({ kind: "ok", status: 200, json: { signIn: { id: "signin-1" } } });
    expect(api.calls.map((r) => [r.method, r.path, r.bearer, r.body])).toEqual([
      ["POST", "/v1/auth/refresh", null, { refreshToken: "refresh-1", deviceId: "device-1" }],
      ["POST", PATH, "access-2", BODY],
    ]);
    noTokenInUrls(api);
  });

  it("does not send it again after a 401, though the API refused the first before reading it", async () => {
    const { session, api } = setup(stored(clock().now()));
    api.on("POST", PATH, { status: 401, json: { error: "unauthorized" } }).on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) });
    expect(await session.writeOnce(PATH, BODY)).toEqual({ kind: "refused", status: 401, code: "unauthorized", json: { error: "unauthorized" } });
    expect(api.calls.map((r) => [r.path, r.body])).toEqual([[PATH, BODY]]);
    // The session is not taken for ended on that alone: the next request refreshes, or signs out, as usual.
    expect(session.state.kind).toBe("signed_in");
  });

  it("ends the session at once for a removed helper, as every request does, without a second send", async () => {
    const { session, api } = setup(stored(clock().now()));
    api.on("POST", PATH, { status: 401, json: { error: "removed", removedAt: "2026-11-22T14:05:00.000Z" } });
    expect((await session.writeOnce(PATH, BODY)).kind).toBe("refused");
    expect(api.to("POST", PATH)).toHaveLength(1);
    expect(session.state).toEqual({ kind: "signed_out", ended: "expired" });
  });

  it("ignores __proto__ keys in stored keychain shop sessions", async () => {
    const now = clock().now();
    const ownerTok = "mos1.owner-token";
    const raw = JSON.stringify({
      ...stored(now),
      v: 2,
      shops: { "pilot:shop-a": { role: "owner", accessToken: ownerTok, expiresAt: now + 60_000 } },
    }).replace(
      '"shops":{',
      `"shops":{"__proto__":{"role":"owner","accessToken":"evil","expiresAt":${now + 60_000}},`,
    );
    const { session } = setup(raw);
    await session.load();
    expect(session.heldShops()).toEqual(["pilot:shop-a"]);
    expect(session.shopSession("__proto__")).toBeNull();
    expect(session.shopSession("pilot:shop-a")?.accessToken).toBe(ownerTok);
  });
});

describe("onSignIn hook", () => {
  it("fires once on a good sign-in, and never on keychain load, token refresh, refused sign-in, keychain refusal, or sign-out", async () => {
    const fired: number[] = [];
    const api = fakeApi();
    const c = clock();
    const vault = memoryVault(JSON.stringify(stored(c.now())));
    let devices = 0;
    const session = new ApiSession({
      origin: ORIGIN,
      fetch: api.fetch,
      vault,
      now: c.now,
      deviceId: () => `device-${++devices}`,
      onSignIn: () => fired.push(c.now()),
    });

    // Keychain load does NOT fire onSignIn.
    await session.load();
    expect(session.state.kind).toBe("signed_in");
    expect(fired).toEqual([]);

    // Token refresh does NOT fire onSignIn.
    api
      .on("POST", "/v1/auth/refresh", { status: 200, json: tokens(2) })
      .on("GET", "/v1/shops", { status: 200, json: { shops: [] } });
    c.pass(3600_000 - REFRESH_EARLY_MS + 1);
    expect((await session.read("/v1/shops")).kind).toBe("ok");
    expect(fired).toEqual([]);

    // Sign-out does NOT fire onSignIn.
    api.on("DELETE", "/v1/auth/session", { status: 200, json: {} });
    await session.signOut();
    expect(fired).toEqual([]);

    // Refused sign-in does NOT fire onSignIn.
    api.on("POST", "/v1/auth/exchange", { status: 401, json: { error: "bad_code" } });
    expect(await session.signIn(IDENTITY, NONCE)).toMatchObject({ kind: "signed_out" });
    expect(fired).toEqual([]);

    // Keychain write refusal during sign-in does NOT fire onSignIn.
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(3) });
    vault.refuse = true;
    expect(await session.signIn(IDENTITY, NONCE)).toEqual({ kind: "signed_out", failure: "keychain" });
    expect(fired).toEqual([]);

    // Good sign-in fires onSignIn exactly once.
    vault.refuse = false;
    api.on("POST", "/v1/auth/exchange", { status: 200, json: tokens(4) });
    expect((await session.signIn(IDENTITY, NONCE)).kind).toBe("signed_in");
    expect(fired).toHaveLength(1);
  });
});
