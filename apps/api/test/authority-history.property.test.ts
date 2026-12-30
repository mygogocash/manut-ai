import fc from "fast-check";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { peopleCall, readPeople } from "../src/people";
import { emptyState, routineStateKey, type StoredRoutine } from "../src/routine-store";
import { pilotShopKey } from "../src/shop-waits";
import { tenantCall, tenantStub } from "../src/tenant-data";
import { shopCookieName } from "../src/web-session";
import { asSession, bindings, call, emailSignIn, linkedOwner, setFlags, setupShop } from "./people-fixtures";

const name = fc.array(fc.constantFrom(...Array.from("abcdefghijklmnopqrstuvwxyz0123456789")), { minLength: 1, maxLength: 30 }).map((s) => s.join(""));
const NOW = Date.UTC(2026, 10, 30, 0, 0, 0);
let nextTenant = 0;
const fresh = () => `property-history:${nextTenant++}`;

beforeEach(() => {
  // A regression must fail locally, never send an outbound request while exercising the real Worker.
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
});
afterEach(() => vi.restoreAllMocks());

async function tenantPost(tenant: string, path: string, header: string, body: Record<string, unknown>) {
  return tenantCall(bindings, tenant, path, { method: "POST", headers: { "content-type": "application/json", [header]: "1" },
    body: JSON.stringify({ tenant, ...body }) });
}

async function people(tenant: string, path: string, body: Record<string, unknown>) {
  const response = await peopleCall(bindings, tenant, path, body);
  return { status: response.status, body: await response.json() };
}

describe("security-read authority histories in real workerd", () => {
  // Each case below runs a whole history in real workerd, and fast-check runs a hundred of them: one took 6.1 s of the
  // default 5 on CI's runner (1 Dec 2026, run 46606864388) and failed an unrelated push. A minute each.
  it("a self-serve shop reserves no budget and runs no routine before an operator counts it in", async () => {
    await fc.assert(fc.asyncProperty(name, fc.integer({ min: 1, max: 100_000 }), fc.integer({ min: 1, max: 1_000_000 }), async (model, worstMillisatang, offset) => {
      const tenant = fresh();
      const routine: StoredRoutine = { id: "rt-property", name: "Daily brief", action: "brief", asksFirst: false,
        trigger: { kind: "daily", at: "08:00" }, timeZone: "Asia/Bangkok", member: "pim", paused: false, createdAt: new Date(NOW).toISOString() };
      await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => {
        state.storage.kv.put(pilotShopKey(tenant), { selfServe: true });
        state.storage.kv.put(routineStateKey(tenant), { ...emptyState(), routines: [routine] });
      });
      const reservation = { model, feature: "team_work", member: "pim", worstMillisatang, defaultCapSatang: 100_000, nowMs: NOW + offset };
      const held = await tenantPost(tenant, "/model/reserve", "x-model", reservation);
      expect(held.status).toBe(403);
      expect(await held.json()).toEqual({ error: "not_counted_in" });
      expect(await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => [...state.storage.kv.list({ prefix: "model-" })])).toEqual([]);
      const claim = { routineId: routine.id, instant: NOW + offset, late: false, gate: null, nowMs: NOW + offset };
      const skipped = await tenantPost(tenant, "/routines/claim", "x-routines", claim);
      expect(skipped.status).toBe(200);
      expect(await skipped.json()).toMatchObject({ outcome: "settled", run: { status: "skipped", reason: "not_counted_in" } });
      // The same inputs become usable once the operator's cohort mark exists, so rejection above is the intended gate.
      await runInDurableObject(tenantStub(bindings, tenant), (_instance, state) => state.storage.kv.put(pilotShopKey(tenant), { selfServe: true, addedToCohortAt: new Date(NOW).toISOString() }));
      const allowed = await tenantPost(tenant, "/model/reserve", "x-model", reservation);
      expect(allowed.status).toBe(200);
      await allowed.body?.cancel();
      const running = await tenantPost(tenant, "/routines/claim", "x-routines", { ...claim, instant: claim.instant + 1000 });
      expect(running.status).toBe(200);
      expect(await running.json()).toMatchObject({ outcome: "claimed", run: { status: "running" } });
    }), propertyOptions);
  }, 60_000);

  it("ownership transfers cannot give a former owner a deletion claim, in either operation order", async () => {
    await fc.assert(fc.asyncProperty(name, name, fc.boolean(), async (account, confirmation, claimFirst) => {
      const tenant = fresh();
      const oldOwner = `old-${account}`;
      const newOwner = `new-${account}`;
      const confirmationId = `confirmation-${confirmation}`;
      expect((await people(tenant, "/people/link-owner", { accountId: oldOwner, subject: oldOwner })).status).toBe(200);
      if (claimFirst) {
        expect((await people(tenant, "/people/claim-deletion", { accountId: oldOwner, confirmationId })).status).toBe(200);
        expect(await people(tenant, "/people/unlink-owner", { clears: confirmationId + "-other" }))
          .toEqual({ status: 409, body: { error: "deletion_claimed", confirmationId } });
        expect((await readPeople(bindings, tenant))?.ownerAccount?.id).toBe(oldOwner);
      }
      expect((await people(tenant, "/people/unlink-owner", claimFirst ? { clears: confirmationId } : {})).status).toBe(200);
      expect((await people(tenant, "/people/link-owner", { accountId: newOwner, subject: newOwner })).status).toBe(200);
      expect(await people(tenant, "/people/claim-deletion", { accountId: oldOwner, confirmationId }))
        .toEqual({ status: 409, body: { error: "not_owner_now" } });
      expect((await readPeople(bindings, tenant))?.ownerAccount?.id).toBe(newOwner);
      expect((await people(tenant, "/people/claim-deletion", { accountId: newOwner, confirmationId: confirmationId + "-new" })).status).toBe(200);
      expect(await people(tenant, "/people/unlink-owner", { clears: confirmationId }))
        .toEqual({ status: 409, body: { error: "deletion_claimed", confirmationId: confirmationId + "-new" } });
    }), propertyOptions);
  }, 60_000);

  it("a valid shop cookie never reads or decides anything without the person's current sign-in", async () => {
    const shop = await setupShop("Cookie property");
    const owner = await linkedOwner(shop);
    const cookie = `${await shopCookieName(shop.tenant)}=${owner.accountId}~${owner.headers.authorization.slice(7)}`;
    // The credential really works through its authorized path; the following refusals are caused by the absent sign-in.
    expect((await asSession(owner.headers, "GET", "/v1/approvals?state=open")).status).toBe(200);
    await fc.assert(fc.asyncProperty(name, fc.boolean(), async (requestId, decide) => {
      const path = decide ? `/v1/web/approvals/${requestId}/decision` : `/v1/web/approvals?shop=${encodeURIComponent(shop.tenant)}&state=open`;
      const response = await call(path, { method: decide ? "POST" : "GET", headers: { cookie, "x-manut-web": "1", origin: "https://api.manut.test", "content-type": "application/json" },
        ...(decide ? { body: JSON.stringify({ shop: shop.tenant, optionId: "approve", seenRevision: 1 }) } : {}) });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "signed_out", emailSignIn: true });
      expect(response.headers.getSetCookie()).toContain(`${await shopCookieName(shop.tenant)}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict`);
    }), propertyOptions);
  }, 60_000);

  it("an email identity never acquires lifted tenant authority through generated route ids or payloads", async () => {
    expect((await setFlags({ officeCloud: true, officeRoutines: true, officeExternalWrites: true, officeInbound: true, officeSharing: true })).status).toBe(200);
    const person = await emailSignIn("property-authority@manut.test");
    const routes = [
      ["GET", "/v1/connections"], ["PUT", "/v1/consent/cloud"], ["POST", "/v1/schedules"],
      ["POST", "/v1/tasks"], ["GET", "/v1/tasks/"], ["PUT", "/v1/tasks/"],
      ["GET", "/v1/companies/"], ["DELETE", "/v1/schedules/"],
    ] as const;
    await fc.assert(fc.asyncProperty(fc.constantFrom(...routes), name, fc.jsonValue(), async ([method, prefix], id, payload) => {
      const path = prefix.endsWith("/") ? prefix + id : prefix;
      const body = method === "GET" || method === "DELETE" ? undefined : payload;
      expect(await asSession(person.headers, method, path, body)).toEqual({ status: 401, body: { error: "unauthorized" } });
    }), propertyOptions);
    expect((await asSession(person.headers, "GET", "/v1/shops")).status).toBe(200);
  }, 60_000);
});
