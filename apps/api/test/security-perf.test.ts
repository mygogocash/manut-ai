import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

// A test that pins the clock never leaks the pinned instant into the next one.
afterEach(() => {
  vi.useRealTimers();
});
import {
  checkApprovalToken,
  macCodeSource,
  macEmailCode,
  macMakeSource,
  mintApprovalToken,
} from "../src/approval-link";
import { sha256Hex, verifyAppleToken } from "../src/auth";
import { readLinear } from "../src/connectors/linear";
import { ConnectorError } from "../src/connectors/types";
import { keyTag, openSecret, sealSecret } from "../src/cred-crypto";
import { testOutbox } from "../src/email-sender";
import { verifyLinearSignature } from "../src/inbound";
import type { Env } from "../src/index";
import { linkCodeAttempt } from "../src/owner-line-rules";
import {
  deterministicTaskId,
  latestDueInstant,
  nextFire,
  occurrenceID,
  type ScheduleJSON,
} from "../src/schedule-object";
import { encryptPayload, pushKeysOk } from "../src/web-push-payload";
import { sendWebPush, webPushConfig } from "../src/web-push";
import { adminFetch } from "./authenticated-fixtures";
import { appleIdentity, signIn } from "./people-fixtures";
import { sourceWorker as SELF } from "./source-worker";

const bindings = env as unknown as Env;
const API = "https://api.manut.test";
const OPERATOR = { authorization: "Bearer test-key", "content-type": "application/json" };

function hexKey(byte: number): string {
  return byte.toString(16).padStart(2, "0").repeat(32);
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function trackedErrorResponse(
  status: number,
  body = "error",
  rejectCancel = false,
): { response: Response; cancelled: () => boolean } {
  let didCancel = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
    },
    cancel() {
      didCancel = true;
      if (rejectCancel) return Promise.reject(new Error("stream_cancel_failed"));
    },
  });
  return {
    response: new Response(stream, { status }),
    cancelled: () => didCancel,
  };
}

describe("sensitive API response caching headers", () => {
  it("sets cache-control: no-store on auth exchange, refresh, email code, and session revocation", async () => {
    const sub = `sec-auth-${crypto.randomUUID()}`;
    const exchange = await SELF.fetch(`${API}/v1/auth/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "apple",
        identityToken: await appleIdentity({ sub, email: "sec@northlight.example", email_verified: true }),
        nonce: "people-nonce",
        deviceId: "sec-device-1",
      }),
    });
    expect(exchange.status).toBe(200);
    expect(exchange.headers.get("cache-control")).toBe("no-store");
    const session = (await exchange.json()) as {
      accessToken: string;
      refreshToken: string;
      csrf: string;
      tenant: string;
    };

    const badExchange = await SELF.fetch(`${API}/v1/auth/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: "apple",
        identityToken: await appleIdentity({ sub, nonce: "wrong-nonce-digest" }),
        nonce: "people-nonce",
        deviceId: "sec-device-1",
      }),
    });
    expect(badExchange.status).toBe(401);
    expect(badExchange.headers.get("cache-control")).toBe("no-store");
    await badExchange.body?.cancel();

    const refreshed = await SELF.fetch(`${API}/v1/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken, deviceId: "sec-device-1" }),
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers.get("cache-control")).toBe("no-store");
    const rotated = (await refreshed.json()) as { accessToken: string; csrf: string };

    const badRefresh = await SELF.fetch(`${API}/v1/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken, deviceId: "sec-device-1" }),
    });
    expect(badRefresh.status).toBe(401);
    expect(badRefresh.headers.get("cache-control")).toBe("no-store");
    await badRefresh.body?.cancel();

    // Verify CSRF checks succeed for exact tokens and refuse wrong-length or mismatched values.
    const authStub = bindings.AUTH.get(bindings.AUTH.idFromName("auth"));
    const csrfOk = await authStub.fetch(new Request("https://auth/csrf-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: rotated.accessToken, csrf: rotated.csrf }),
    }));
    expect(await csrfOk.json()).toEqual({ ok: true });

    const csrfWrong = await authStub.fetch(new Request("https://auth/csrf-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: rotated.accessToken, csrf: `${rotated.csrf}x` }),
    }));
    expect(await csrfWrong.json()).toEqual({ ok: false });

    const revoked = await SELF.fetch(`${API}/v1/auth/session`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${rotated.accessToken}` },
    });
    expect(revoked.status).toBe(200);
    expect(revoked.headers.get("cache-control")).toBe("no-store");
    await revoked.body?.cancel();

    const email = `sec-email-${crypto.randomUUID()}@northlight.example`;
    const codeReq = await SELF.fetch(`${API}/v1/auth/email/code`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    });
    expect(codeReq.status).toBe(200);
    expect(codeReq.headers.get("cache-control")).toBe("no-store");
    await codeReq.body?.cancel();

    // Asking again within the resend window returns 429 with both retry-after and cache-control: no-store.
    const codeRateLimited = await SELF.fetch(`${API}/v1/auth/email/code`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    });
    expect(codeRateLimited.status).toBe(429);
    expect(codeRateLimited.headers.get("cache-control")).toBe("no-store");
    expect(Number(codeRateLimited.headers.get("retry-after"))).toBeGreaterThan(0);
    await codeRateLimited.body?.cancel();

    const sent = [...testOutbox()].reverse().find((mail) => mail.to === email);
    const codeMatch = sent?.text.match(/\b(\d{6})\b/);
    expect(codeMatch).not.toBeNull();
    const realCode = codeMatch![1]!;
    const wrongCode = realCode === "000000" ? "111111" : "000000";

    const wrongEmailExchange = await SELF.fetch(`${API}/v1/auth/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "email", email, code: wrongCode, deviceId: "sec-email-dev" }),
    });
    expect(wrongEmailExchange.status).toBe(401);
    expect(wrongEmailExchange.headers.get("cache-control")).toBe("no-store");
    await wrongEmailExchange.body?.cancel();

    const emailExchange = await SELF.fetch(`${API}/v1/auth/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "email", email, code: realCode, deviceId: "sec-email-dev" }),
    });
    expect(emailExchange.status).toBe(200);
    expect(emailExchange.headers.get("cache-control")).toBe("no-store");
    await emailExchange.body?.cancel();
  });

  it("sets cache-control: no-store on shops, self-serve, account deletion, reseal, redo, stripe, and admin pilot routes", async () => {
    const person = await signIn(`owner-${crypto.randomUUID()}@northlight.example`);
    const personHeaders = { authorization: `Bearer ${person.accessToken}`, "content-type": "application/json" };

    const shopsList = await SELF.fetch(`${API}/v1/shops`, { headers: personHeaders });
    expect(shopsList.status).toBe(200);
    expect(shopsList.headers.get("cache-control")).toBe("no-store");
    await shopsList.body?.cancel();

    const ownerCode = await SELF.fetch(`${API}/v1/shops/owner-code`, {
      method: "POST",
      headers: personHeaders,
      body: "{}",
    });
    expect(ownerCode.status).toBe(200);
    expect(ownerCode.headers.get("cache-control")).toBe("no-store");
    const { code } = (await ownerCode.json()) as { code: string };

    // Self-serve routes return no-store even when sign-ups are closed.
    const closedNew = await SELF.fetch(`${API}/v1/shops/new`, {
      method: "POST",
      headers: personHeaders,
      body: JSON.stringify({ name: "Northlight Studio", ownerName: "Mint", template: null }),
    });
    expect(closedNew.headers.get("cache-control")).toBe("no-store");
    await closedNew.body?.cancel();

    const closedFirst = await SELF.fetch(`${API}/v1/shops/first`, {
      method: "POST",
      headers: personHeaders,
      body: JSON.stringify({ name: "Northlight Studio", ownerName: "Mint" }),
    });
    expect(closedFirst.headers.get("cache-control")).toBe("no-store");
    await closedFirst.body?.cancel();

    const createdShop = await adminFetch(`${API}/v1/admin/pilot/shops`, {
      method: "POST",
      headers: OPERATOR,
      body: JSON.stringify({ name: "Security Shop", ownerName: "Mint" }),
    });
    expect(createdShop.status).toBe(200);
    expect(createdShop.headers.get("cache-control")).toBe("no-store");
    const { tenant } = (await createdShop.json()) as { tenant: string };

    const linked = await adminFetch(`${API}/v1/admin/shops/owner`, {
      method: "POST",
      headers: OPERATOR,
      body: JSON.stringify({ tenant, code }),
    });
    expect(linked.status).toBe(200);
    expect(linked.headers.get("cache-control")).toBe("no-store");
    await linked.body?.cancel();

    const openedSession = await SELF.fetch(`${API}/v1/shops/session`, {
      method: "POST",
      headers: personHeaders,
      body: JSON.stringify({ shop: tenant }),
    });
    expect(openedSession.status).toBe(200);
    expect(openedSession.headers.get("cache-control")).toBe("no-store");
    const { session: shopSession } = (await openedSession.json()) as { session: { accessToken: string } };
    const shopHeaders = { authorization: `Bearer ${shopSession.accessToken}`, "content-type": "application/json" };

    const schedules = await SELF.fetch(`${API}/v1/schedules`, { headers: shopHeaders });
    expect(schedules.status).toBe(200);
    expect(schedules.headers.get("cache-control")).toBe("no-store");
    await schedules.body?.cancel();

    const attention = await SELF.fetch(`${API}/v1/inbound/attention`, { headers: shopHeaders });
    expect(attention.status).toBe(200);
    expect(attention.headers.get("cache-control")).toBe("no-store");
    await attention.body?.cancel();

    const consent = await SELF.fetch(`${API}/v1/consent/cloud`, { headers: shopHeaders });
    expect(consent.status).toBe(200);
    expect(consent.headers.get("cache-control")).toBe("no-store");
    await consent.body?.cancel();

    const redoMissing = await SELF.fetch(`${API}/v1/jobs/redo`, {
      method: "POST",
      headers: shopHeaders,
      body: JSON.stringify({ taskId: "missing-task-id", note: "please retry" }),
    });
    expect(redoMissing.status).toBe(404);
    expect(redoMissing.headers.get("cache-control")).toBe("no-store");
    await redoMissing.body?.cancel();

    const ended = await SELF.fetch(`${API}/v1/shops/session/end`, {
      method: "POST",
      headers: shopHeaders,
      body: "{}",
    });
    expect(ended.status).toBe(200);
    expect(ended.headers.get("cache-control")).toBe("no-store");
    await ended.body?.cancel();

    const badDelete = await SELF.fetch(`${API}/v1/account/deletion`, {
      method: "POST",
      headers: personHeaders,
      body: JSON.stringify({ owned: [] }),
    });
    expect(badDelete.status).toBe(409);
    expect(badDelete.headers.get("cache-control")).toBe("no-store");
    await badDelete.body?.cancel();

    const hooksReseal = await adminFetch(`${API}/v1/admin/hooks/reseal`, {
      method: "POST",
      headers: OPERATOR,
      body: "{}",
    });
    expect(hooksReseal.status).toBe(200);
    expect(hooksReseal.headers.get("cache-control")).toBe("no-store");
    await hooksReseal.body?.cancel();

    const vaultReseal = await adminFetch(`${API}/v1/admin/vault/reseal`, {
      method: "POST",
      headers: OPERATOR,
      body: JSON.stringify({ tenant }),
    });
    expect(vaultReseal.status).toBe(200);
    expect(vaultReseal.headers.get("cache-control")).toBe("no-store");
    await vaultReseal.body?.cancel();

    const stripeDisabled = await adminFetch(`${API}/v1/admin/pilot/subscription-checkouts`, {
      method: "POST",
      headers: OPERATOR,
      body: JSON.stringify({ tenant }),
    });
    expect(stripeDisabled.headers.get("cache-control")).toBe("no-store");
    await stripeDisabled.body?.cancel();

    const pilotGate = await adminFetch(`${API}/v1/admin/pilot/gate`, { headers: OPERATOR });
    expect(pilotGate.status).toBe(200);
    expect(pilotGate.headers.get("cache-control")).toBe("no-store");
    await pilotGate.body?.cancel();
  });
});

describe("constant-time comparisons and error body cancellation", () => {
  it("cancels unread response bodies when Apple JWKS or Linear API returns non-ok statuses", async () => {
    const jwksError = trackedErrorResponse(503, "temporarily unavailable");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => jwksError.response) as typeof fetch;
    try {
      const token = await appleIdentity({ sub: `jwks-${crypto.randomUUID()}` });
      // Use a fresh RS256 header so verifyAppleToken reaches loadJwks via fetch rather than test jwksJson.
      const parts = token.split(".");
      const rsHeader = base64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", kid: "missing-kid" })));
      await expect(
        verifyAppleToken(`${rsHeader}.${parts[1]}.${parts[2]}`, "people-nonce", {
          clientId: "test-client",
          jwksUrl: `https://appleid.test/keys-${crypto.randomUUID()}`,
        }),
      ).rejects.toThrow("jwks_unavailable");
      expect(jwksError.cancelled()).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }

    for (const [status, expectedCode] of [
      [401, "auth"],
      [429, "rate_limited"],
      [502, "network"],
    ] as const) {
      for (const rejectCancel of [false, true]) {
        const tracked = trackedErrorResponse(status, "provider error body", rejectCancel);
        let caught: unknown;
        try {
          await readLinear(
            async () => tracked.response,
            { connectionId: "conn-1", accountId: "org-1", resourceIds: ["proj-1"], allowsActions: false },
            "token-1",
            { accountId: "org-1", projectIds: ["proj-1"], updatedSince: "2026-01-01T00:00:00Z", first: 5 },
          );
        } catch (error) {
          caught = error;
        }
        expect(tracked.cancelled()).toBe(true);
        expect(caught).toBeInstanceOf(ConnectorError);
        expect((caught as ConnectorError).code).toBe(expectedCode);
      }
    }

    // A rejecting cancel() on Apple's JWKS error response must still surface jwks_unavailable rather than the stream error.
    const jwksRejectCancel = trackedErrorResponse(503, "unavailable", true);
    globalThis.fetch = (async () => jwksRejectCancel.response) as typeof fetch;
    try {
      const token = await appleIdentity({ sub: `jwks-cancel-${crypto.randomUUID()}` });
      const parts = token.split(".");
      const rsHeader = base64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", kid: "missing-kid" })));
      await expect(
        verifyAppleToken(`${rsHeader}.${parts[1]}.${parts[2]}`, "people-nonce", {
          clientId: "test-client",
          jwksUrl: `https://appleid.test/keys-${crypto.randomUUID()}`,
        }),
      ).rejects.toThrow("jwks_unavailable");
      expect(jwksRejectCancel.cancelled()).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("cancels ScheduleObject task mint and tenant index response bodies while preserving occurrence outcomes", async () => {
    // Anchor the schedule at the latest 15-minute slot, then pin the clock one minute into it, so the test and
    // fireDue read the same instant and a slow run can never cross the 15-minute grace and record "missed".
    const slotMs = Math.floor(Date.now() / (15 * 60_000)) * 15 * 60_000;
    const now = slotMs + 60_000;
    vi.useFakeTimers({ toFake: ["Date"], now });
    const slotDate = new Date(slotMs);
    const hour = slotDate.getUTCHours();
    const minute = slotDate.getUTCMinutes();
    const createdAtMs = slotMs - 60_000;

    const runCase = async (
      label: string,
      taskStatus: number,
      indexStatus: number,
      rejectCancel: boolean,
    ) => {
      const tenant = `sched-cancel-${label}-${crypto.randomUUID()}`;
      const scheduleId = `sched-${label}`;
      const schedule: ScheduleJSON = {
        id: scheduleId,
        tenant,
        roleId: "role-1",
        name: "Daily check",
        prompt: "Check status.",
        hour,
        minute,
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        timeZone: "UTC",
        funding: "cloudBYOK",
        enabled: true,
        hasSchedulingConsent: true,
        revision: 1,
        nextFire: slotMs,
        createdAt: new Date(createdAtMs).toISOString(),
      };
      const due = latestDueInstant(hour, minute, schedule.weekdays, "UTC", now, createdAtMs);
      expect(due).not.toBeNull();
      const occId = occurrenceID(scheduleId, due!, 1);
      const expectedTaskId = await deterministicTaskId(occId);

      const stub = bindings.SCHEDULES.get(bindings.SCHEDULES.idFromName(`t:${tenant}`));
      const result = await runInDurableObject(stub, async (instance, state) => {
        // Construct tracked streams inside the DO's own I/O context so workerd can cancel them cleanly.
        const createdResp = trackedErrorResponse(taskStatus, JSON.stringify({ id: expectedTaskId }), rejectCancel);
        const indexedResp = trackedErrorResponse(indexStatus, JSON.stringify({ ok: indexStatus < 300 }), rejectCancel);
        let indexCalled = false;

        await state.storage.put(`sched:${scheduleId}`, schedule);
        const stubEnv = {
          AUTH: {
            idFromName: (name: string) => name,
            get: () => ({
              fetch: async () => Response.json({ officeCloud: true, officeRoutines: true }),
            }),
          },
          TASK: {
            idFromName: (name: string) => name,
            get: () => ({
              fetch: async () => createdResp.response,
            }),
          },
          TENANT: {
            idFromName: (name: string) => name,
            get: () => ({
              fetch: async (request: Request) => {
                if (new URL(request.url).pathname === "/consent") {
                  return Response.json({ cloudWork: true });
                }
                indexCalled = true;
                return indexedResp.response;
              },
            }),
          },
          OFFICE_CLOUD: "1",
          OFFICE_ROUTINES: "1",
        };
        Object.defineProperty(instance, "scheduleEnv", { value: stubEnv, configurable: true });
        try {
          await instance.alarm?.();
        } finally {
          delete (instance as unknown as Record<string, unknown>).scheduleEnv;
        }
        const occurrence = await state.storage.get<{ status: string; taskId?: string }>(`occ:${occId}`);
        return {
          occurrence,
          createdCancelled: createdResp.cancelled(),
          indexedCancelled: indexedResp.cancelled(),
          indexCalled,
        };
      });

      return {
        ...result,
        expectedTaskId,
      };
    };

    const okRun = await runCase("ok", 200, 200, false);
    expect(okRun.createdCancelled).toBe(true);
    expect(okRun.indexCalled).toBe(true);
    expect(okRun.indexedCancelled).toBe(true);
    expect(okRun.occurrence?.status).toBe("created");
    expect(okRun.occurrence?.taskId).toBe(okRun.expectedTaskId);

    // A foreign 404 mint must cancel the body even if cancel() rejects, skip indexing, and record blocked.
    const blockedRun = await runCase("blocked", 404, 200, true);
    expect(blockedRun.createdCancelled).toBe(true);
    expect(blockedRun.indexCalled).toBe(false);
    expect(blockedRun.occurrence?.status).toBe("blocked");
    expect(blockedRun.occurrence?.taskId).toBe(blockedRun.expectedTaskId);

    // A failed index must cancel both bodies even if cancel() rejects and leave the occurrence unclaimed for retry.
    const indexFailRun = await runCase("index-fail", 200, 503, true);
    expect(indexFailRun.createdCancelled).toBe(true);
    expect(indexFailRun.indexCalled).toBe(true);
    expect(indexFailRun.indexedCancelled).toBe(true);
    expect(indexFailRun.occurrence).toBeUndefined();
  });

  it("checks Apple token nonce hashes and Google sheet claim tokens without leaking mismatches", async () => {
    const goodToken = await appleIdentity({ sub: `nonce-${crypto.randomUUID()}` });
    const jwksJson = bindings.TEST_JWKS_JSON;
    expect(jwksJson).toBeTruthy();

    const verified = await verifyAppleToken(goodToken, "people-nonce", {
      clientId: "test-client",
      jwksJson,
    });
    expect(verified.provider).toBe("apple");

    await expect(
      verifyAppleToken(goodToken, "wrong-nonce", { clientId: "test-client", jwksJson }),
    ).rejects.toThrow("nonce");

    const tenant = `pilot:${crypto.randomUUID()}`;
    const cred = bindings.CRED.get(bindings.CRED.idFromName(`t:${tenant}`));
    const headers = { "content-type": "application/json", "x-tenant": tenant, "x-google": "1" };

    const created = await cred.fetch(new Request("https://cred/google/connections", {
      method: "POST",
      headers,
      body: JSON.stringify({ refreshToken: "refresh-secret-value", scopes: ["https://www.googleapis.com/auth/drive.file"] }),
    }));
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };

    const claimed = await cred.fetch(new Request("https://cred/google/sheet-claim", {
      method: "POST",
      headers,
      body: JSON.stringify({ id, replacing: null }),
    }));
    expect(claimed.status).toBe(200);
    const { claim } = (await claimed.json()) as { claim: string };

    // A mismatched claim must not release or bind the sheet.
    const wrongRelease = await cred.fetch(new Request("https://cred/google/sheet-release", {
      method: "POST",
      headers,
      body: JSON.stringify({ id, claim: `${claim}-wrong` }),
    }));
    expect(wrongRelease.status).toBe(200);
    await wrongRelease.body?.cancel();

    const wrongBind = await cred.fetch(new Request("https://cred/google/sheet", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id,
        claim: "0".repeat(claim.length),
        sheet: { id: "sheet_1", title: "Books", tab: "2026-12", url: "https://docs.google.com/spreadsheets/d/sheet_1" },
      }),
    }));
    expect(wrongBind.status).toBe(409);
    await wrongBind.body?.cancel();

    const rightBind = await cred.fetch(new Request("https://cred/google/sheet", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id,
        claim,
        sheet: { id: "sheet_1", title: "Books", tab: "2026-12", url: "https://docs.google.com/spreadsheets/d/sheet_1" },
      }),
    }));
    expect(rightBind.status).toBe(200);
    await rightBind.body?.cancel();
  });
});

describe("bounded caches and hot-path crypto helpers", () => {
  it("isolates approval-link HMAC keys across rotations past the cache cap", async () => {
    const now = Date.now();
    const secrets = Array.from({ length: 12 }, (_, idx) => `approval-secret-${idx.toString().padStart(2, "0")}-${"k".repeat(24)}`);
    const claim = {
      tenant: "pilot:00000000-0000-4000-8000-000000000099",
      taskId: "task-rot",
      actionId: "act-rot",
      expiresAtMs: now + 60_000,
    };

    const tokens = await Promise.all(secrets.map((secret) => mintApprovalToken(secret, claim)));
    // Re-verify all secrets including entries evicted from the 8-slot cache.
    for (let i = 0; i < secrets.length; i++) {
      const checked = await checkApprovalToken(secrets[i], tokens[i]!, now);
      expect(checked).toEqual({ ok: true, claim });
      const cross = await checkApprovalToken(secrets[(i + 1) % secrets.length], tokens[i]!, now);
      expect(cross).toEqual({ ok: false, error: "link_invalid" });
    }

    const emailMacA = await macEmailCode(secrets[0], "a".repeat(64), "123456");
    const emailMacB = await macEmailCode(secrets[1], "a".repeat(64), "123456");
    expect(emailMacA).not.toBe(emailMacB);
    expect(await macCodeSource(secrets[0], "203.0.113.10")).not.toBe(await macMakeSource(secrets[0], "203.0.113.10"));
  });

  it("handles AES-GCM key cache overflow, case normalization, and rotation fallback in cred-crypto", async () => {
    const keys = Array.from({ length: 12 }, (_, idx) => hexKey(idx + 1));
    const sealed = await Promise.all(keys.map((key, idx) => sealSecret(`secret-value-${idx}`, key)));

    for (let i = 0; i < keys.length; i++) {
      expect(await openSecret(sealed[i]!, keys[i]!)).toBe(`secret-value-${i}`);
      // Uppercase spelling must map to the exact same key and tag.
      expect(await keyTag(keys[i]!.toUpperCase())).toBe(sealed[i]!.keyTag);
      expect(await openSecret(sealed[i]!, keys[i]!.toUpperCase())).toBe(`secret-value-${i}`);
    }

    // Invalid current key must never poison the cache or prevent fallback to the previous key.
    expect(await openSecret(sealed[0]!, "not-a-hex-key", keys[0]!)).toBe("secret-value-0");
    await expect(keyTag("invalid")).rejects.toThrow("key");
  });

  it("verifies Linear HMAC signatures across more secrets than the cache cap", async () => {
    const encoded = new TextEncoder().encode(JSON.stringify({ type: "Issue", action: "create" }));
    const raw = encoded.slice().buffer;
    const secrets = Array.from({ length: 12 }, (_, idx) => `linear-webhook-secret-${idx}`);
    for (const secret of secrets) {
      const hmacKey = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, raw))]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      expect(await verifyLinearSignature(secret, raw, sig)).toBe(true);
      expect(await verifyLinearSignature(`${secret}-other`, raw, sig)).toBe(false);
    }
  });

  it("matches owner LINE link codes with the hoisted pattern and hashes strings identically", async () => {
    expect(linkCodeAttempt("1234 5678")).toBe("12345678");
    expect(linkCodeAttempt("๑๒๓๔-๕๖๗๘")).toBe("12345678");
    expect(linkCodeAttempt("１２３４ ５６７８")).toBe("12345678");
    expect(linkCodeAttempt("1234567")).toBeNull();
    expect(linkCodeAttempt("123456789")).toBeNull();
    expect(linkCodeAttempt("hello 12345678")).toBeNull();
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("encrypts Web Push payloads and bounds VAPID token and Intl formatter caches cleanly", async () => {
    const subKeys = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const rawPub = new Uint8Array((await crypto.subtle.exportKey("raw", subKeys.publicKey)) as ArrayBuffer);
    const keys = { p256dh: base64url(rawPub), auth: base64url(crypto.getRandomValues(new Uint8Array(16))) };
    expect(pushKeysOk(keys)).toBe(true);
    const encrypted = await encryptPayload(keys, new TextEncoder().encode('{"v":1,"k":"workspace","n":2}'));
    expect(encrypted).not.toBeNull();
    expect(encrypted!.byteLength).toBeGreaterThan(86);

    // Sign VAPID tokens for 34 distinct subjects to exercise cache cap eviction past 32 entries.
    const vapidPair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const vapidPub = base64url((await crypto.subtle.exportKey("raw", vapidPair.publicKey)) as ArrayBuffer);
    const vapidJwk = (await crypto.subtle.exportKey("jwk", vapidPair.privateKey)) as JsonWebKey;
    expect(typeof vapidJwk.d).toBe("string");
    const vapidPrivate = vapidJwk.d as string;
    for (let i = 0; i < 34; i++) {
      const config = webPushConfig({
        WEB_PUSH_PUBLIC_KEY: vapidPub,
        WEB_PUSH_PRIVATE_KEY: vapidPrivate,
        PUBLIC_API_ORIGIN: `https://api-${i}.manut.test`,
      });
      expect(config).not.toBeNull();
      const tracked = trackedErrorResponse(201, "");
      const outcome = await sendWebPush(config!, "https://web.push.apple.com/sub-test", async () => tracked.response);
      expect(outcome).toBe("sent");
      expect(tracked.cancelled()).toBe(true);
    }

    // Scan more than 64 distinct IANA time zones to verify bounded Intl.DateTimeFormat eviction works.
    const zones = Intl.supportedValuesOf("timeZone").slice(0, 70);
    const fromMs = Date.UTC(2026, 11, 1, 0, 0, 0);
    for (const zone of zones) {
      const fire = nextFire(9, 0, [1, 2, 3, 4, 5, 6, 7], zone, fromMs);
      expect(fire).not.toBeNull();
      expect(fire!).toBeGreaterThan(fromMs);
    }
    expect(() => nextFire(9, 0, [1], "Invalid/Not_A_Zone", fromMs)).toThrow();
  });
});
