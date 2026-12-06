import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRecord, ApprovalRequest } from "@manut/approval-core";
import worker, { type Env } from "../src/index";
import { sha256Hex } from "../src/auth";
import { routineTenantRoute } from "../src/routine-store";
import { scheduleStub, tenantCall, tenantDelete, tenantStub } from "../src/tenant-data";
import { tenantSession } from "./authenticated-fixtures";
import { admin, auditEntries, bindings, joinHelper, linkedOwner, setupShop, type Shop } from "./people-fixtures";

// Item 238b: an owner removes a routine only through the shared removal approval (removal-approval.ts), as a
// conversation (item 172), a link and a fact (item 175) are removed. The same cases as theirs, through the real Worker
// and objects in workerd: `{ routineId }` alone refused, the exact action named, another routine with the same name,
// another shop, a helper, a no, a stale revision, an expired ask, a replay, two consumptions at once, an owner changed
// between the steps, a storage failure, and the operator's relay left as it was. The global fetch answers 599, so
// anything that tried to leave the Worker would fail the test that made it.

type Headers = { authorization: string };
type Stored = { owner: string; record: ApprovalRecord; consumedAt?: number };
const NAME = "Morning brief";
const prefix = "routine-removal:";
const key = (shop: Shop, id: string) => `${prefix}${encodeURIComponent(shop.tenant)}:${id}`;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 })) as unknown as typeof fetch);
});
afterEach(() => { vi.restoreAllMocks(); });

async function send(headers: Partial<Headers>, path: string, body?: unknown, env: Env = bindings as Env) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://api.manut.test${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: await response.json() as Record<string, any> };
}

async function make(headers: Headers, name = NAME): Promise<string> {
  const answer = await send(headers, "/v1/routines", { name, action: "brief", trigger: { kind: "daily", at: "08:00" } });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.routine.id as string;
}
async function open(headers: Headers, routineId: string, name = NAME): Promise<ApprovalRequest> {
  const answer = await send(headers, "/v1/routines/removal", { routineId, name });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.request as ApprovalRequest;
}
const settle = (headers: Headers, ask: ApprovalRequest, approve = true, seenRevision = ask.revision) =>
  send(headers, "/v1/routines/removal/decision", { approval: ask.id, seenRevision, approve });
const consume = (headers: Headers, routineId: string, ask: ApprovalRequest) =>
  send(headers, "/v1/routines/remove", { routineId, approval: ask.id });
async function listed(headers: Headers): Promise<string[]> {
  const answer = await send(headers, "/v1/routines");
  expect(answer.status).toBe(200);
  return (answer.body.routines as { id: string }[]).map((one) => one.id);
}
async function edit(shop: Shop, ask: ApprovalRequest, update: (stored: Stored) => Stored) {
  await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
    const stored = await state.storage.get<Stored>(key(shop, ask.id));
    await state.storage.put(key(shop, ask.id), update(stored!));
  });
}
async function hasClock(tenant: string, routineId: string): Promise<boolean> {
  return runInDurableObject(scheduleStub(bindings, tenant), async (_instance, state) =>
    (await state.storage.get(`sched:${routineId}`)) !== undefined);
}

describe("238b: removing a routine", () => {
  it("refuses routineId alone, names the exact action, settles once, consumes once and takes the clock", async () => {
    const shop = await setupShop(); const owner = await linkedOwner(shop); const { headers } = owner;
    const id = await make(headers);
    expect(await hasClock(shop.tenant, id)).toBe(true);
    expect(await send(headers, "/v1/routines/remove", { routineId: id })).toEqual({ status: 400, body: { error: "invalid_request" } });
    const ask = await open(headers, id);
    expect(ask).toMatchObject({ kind: "command", revision: 1, detail: {
      action: "routine.remove", tenant: shop.tenant, shopName: shop.name, routineId: id, name: NAME,
    } });
    expect(ask.options.map((option) => [option.id, option.effect])).toEqual([["remove", "approve"], ["keep", "decline"]]);
    expect(ask.expiresAt! - ask.createdAt).toBe(10 * 60 * 1000);
    expect(await listed(headers)).toEqual([id]);
    expect(await consume(headers, id, ask)).toEqual({ status: 409, body: { error: "approval_required" } });
    expect(await settle(headers, ask)).toMatchObject({ status: 200, body: { decision: { decidedBy: owner.accountId, role: "owner" } } });
    expect((await settle(headers, ask, false)).status).toBe(409);
    expect(await consume(headers, id, ask)).toEqual({ status: 200, body: { removed: id } });
    expect(await consume(headers, id, ask)).toEqual({ status: 409, body: { error: "approval_consumed" } });
    expect(await listed(headers)).toEqual([]);
    expect(await hasClock(shop.tenant, id)).toBe(false);
    const removed = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "routine.removed");
    expect(removed).toEqual([expect.objectContaining({ actor: { kind: "owner", id: owner.accountId }, subject: { routineId: id } })]);
  });

  it("works the same for the shop's own session", async () => {
    const shop = await setupShop(); const headers = await tenantSession(shop.tenant) as Headers;
    const id = await make(headers); const ask = await open(headers, id);
    expect(await settle(headers, ask)).toMatchObject({ status: 200, body: { decision: { decidedBy: "owner-session" } } });
    expect(await consume(headers, id, ask)).toEqual({ status: 200, body: { removed: id } });
    expect(await listed(headers)).toEqual([]);
  });

  it("refuses another routine with the same name, another shop and an unknown approval", async () => {
    const shop = await setupShop(); const owner = await linkedOwner(shop); const { headers } = owner;
    const id = await make(headers); const twin = await make(headers);
    const ask = await open(headers, id);
    expect((await settle(headers, ask)).status).toBe(200);
    expect(await consume(headers, twin, ask)).toEqual({ status: 409, body: { error: "approval_mismatch" } });
    const anotherShop = await setupShop(); const another = await linkedOwner(anotherShop, owner.person);
    const local = await make(another.headers);
    expect(await consume(another.headers, local, ask)).toEqual({ status: 404, body: { error: "approval_not_found" } });
    expect(await send(headers, "/v1/routines/remove", { routineId: id, approval: "unknown" }))
      .toEqual({ status: 404, body: { error: "approval_not_found" } });
    expect(await listed(headers)).toEqual([id, twin]);
    expect(await listed(another.headers)).toEqual([local]);
  });

  it("refuses a no, a stale revision and an expired ask, a settled yes included", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const no = await open(headers, id);
    expect((await settle(headers, no, true, 2)).status).toBe(409);
    expect((await settle(headers, no, false)).status).toBe(200);
    expect(await consume(headers, id, no)).toEqual({ status: 409, body: { error: "approval_declined" } });
    for (const yes of [false, true]) {
      const ask = await open(headers, id);
      if (yes) expect((await settle(headers, ask)).status).toBe(200);
      await edit(shop, ask, (stored) => ({ ...stored, record: { ...stored.record, request: { ...stored.record.request, expiresAt: 1 } } }));
      expect(await consume(headers, id, ask)).toEqual({ status: 410, body: { error: "approval_expired" } });
      if (!yes) expect(await settle(headers, ask)).toMatchObject({ status: 410, body: { error: "approval_expired" } });
    }
    expect(await listed(headers)).toEqual([id]);
    expect(await hasClock(shop.tenant, id)).toBe(true);
  });

  it("refuses a helper at every step and never carries an old owner's yes to a new owner", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id); const helper = await joinHelper(shop);
    expect(await send(helper.headers, "/v1/routines/removal", { routineId: id, name: NAME })).toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await settle(helper.headers, ask)).status).toBe(403);
    expect((await consume(helper.headers, id, ask)).status).toBe(403);
    expect((await settle(headers, ask)).status).toBe(200);
    expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
    const replacement = await linkedOwner(shop);
    expect(await consume(replacement.headers, id, ask)).toEqual({ status: 403, body: { error: "approval_owner_mismatch" } });
    expect(await settle(replacement.headers, ask)).toMatchObject({ status: 403 });
    expect(await listed(replacement.headers)).toEqual([id]);
  });

  it("refuses a name the routine does not have, and lets one of two consumptions at once through", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    expect(await send(headers, "/v1/routines/removal", { routineId: id, name: "Evening brief" }))
      .toEqual({ status: 409, body: { error: "routine_changed" } });
    expect(await send(headers, "/v1/routines/removal", { routineId: "rt-0000-none", name: NAME }))
      .toEqual({ status: 404, body: { error: "not_found" } });
    const ask = await open(headers, id); expect((await settle(headers, ask)).status).toBe(200);
    const answers = await Promise.all([consume(headers, id, ask), consume(headers, id, ask)]);
    expect(answers.map((one) => one.status).sort()).toEqual([200, 409]);
    expect(answers.find((one) => one.status === 409)?.body).toEqual({ error: "approval_consumed" });
  });

  it("takes exactly each step's fields, and never a shop", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id);
    for (const [path, body] of [
      ["/v1/routines/removal", { routineId: id }],
      ["/v1/routines/removal", { routineId: id, name: NAME, extra: 1 }],
      ["/v1/routines/removal", { routineId: id, name: NAME, tenant: shop.tenant }],
      ["/v1/routines/removal", { routineId: id, name: "" }],
      ["/v1/routines/removal", { routineId: id, name: "x".repeat(81) }],
      ["/v1/routines/removal", { routineId: "sched-1", name: NAME }],
      ["/v1/routines/removal/decision", { approval: ask.id, seenRevision: 0, approve: true }],
      ["/v1/routines/removal/decision", { approval: ask.id, seenRevision: 1, approve: "yes" }],
      ["/v1/routines/removal/decision", { approval: ask.id, seenRevision: 1 }],
      ["/v1/routines/remove", { routineId: id, approval: ask.id, owner: "owner-session" }],
      ["/v1/routines/remove", { routineId: id, approval: "a b" }],
    ] as const) {
      expect([path, body, await send(headers, path, body)]).toEqual([path, body, { status: 400, body: { error: "invalid_request" } }]);
    }
    expect(await listed(headers)).toEqual([id]);
  });

  it.each(["open", "decide", "consume"])("refuses an owner's %s delayed across an ownership transfer", async (step) => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id);
    if (step === "consume") expect((await settle(headers, ask)).status).toBe(200);
    const path = step === "open" ? "/v1/routines/removal" : step === "decide" ? "/v1/routines/removal/decision" : "/v1/routines/remove";
    const internal = path.slice(3);
    const delayed = { ...bindings, TENANT: {
      idFromName: (name: string) => bindings.TENANT.idFromName(name),
      get: (object: DurableObjectId) => ({ fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname === internal) {
          expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
          await linkedOwner(shop);
        }
        return bindings.TENANT.get(object).fetch(request);
      } }),
    } } as unknown as Env;
    const body = step === "open" ? { routineId: id, name: NAME } : step === "decide" ?
      { approval: ask.id, seenRevision: ask.revision, approve: true } : { routineId: id, approval: ask.id };
    expect(await send(headers, path, body, delayed)).toEqual({ status: 403, body: { error: "approval_owner_mismatch" } });
  });

  it("rolls the consumption, the deletion and the audit entry back together on a storage failure", async () => {
    const shop = await setupShop(); const owner = await linkedOwner(shop); const { headers } = owner;
    const id = await make(headers); const ask = await open(headers, id);
    expect((await settle(headers, ask)).status).toBe(200);
    const ownerSessionHash = await sha256Hex(headers.authorization.slice("Bearer ".length));
    const before = await auditEntries(shop.tenant);
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      // The native SQLite transaction runs every write, then the injected storage failure makes it roll back.
      const storage = { kv: state.storage.kv, transactionSync: (fn: () => unknown) => state.storage.transactionSync(() => {
        fn(); throw new Error("fixture storage failure");
      }) } as unknown as DurableObjectStorage;
      const url = new URL("https://tenant/routines/remove");
      const request = new Request(url, { method: "POST", headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant: shop.tenant, routineId: id, approval: ask.id, owner: owner.accountId, ownerSessionHash,
          actor: { kind: "owner", id: owner.accountId } }) });
      await expect(routineTenantRoute(storage, request, url)).rejects.toThrow("fixture storage failure");
      expect(state.storage.kv.get<Stored>(key(shop, ask.id))?.consumedAt).toBeUndefined();
    });
    expect(await listed(headers)).toEqual([id]);
    expect(await auditEntries(shop.tenant)).toEqual(before);
    expect(await consume(headers, id, ask)).toEqual({ status: 200, body: { removed: id } });
  });

  it("checks the request and the decision at consumption, and wipes the asks with the shop", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id); expect((await settle(headers, ask)).status).toBe(200);
    const original = await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      (await state.storage.get<Stored>(key(shop, ask.id)))!);
    const mutations: ((stored: Stored) => Stored)[] = [
      (s) => ({ ...s, record: { ...s.record, request: { ...s.record.request, id: "another" } } }),
      (s) => ({ ...s, record: { ...s.record, request: { ...s.record.request, detail: { ...(s.record.request.detail as object), tenant: "another" } } } }),
      (s) => ({ ...s, record: { ...s.record, request: { ...s.record.request, kind: "reply" } } }),
      (s) => ({ ...s, record: { ...s.record, request: { ...s.record.request, detail: { ...(s.record.request.detail as object), action: "memory.forget" } } } }),
      (s) => s.record.status === "decided" ? ({ ...s, record: { ...s.record, decision: { ...s.record.decision, decidedBy: "another" } } }) : s,
      (s) => s.record.status === "decided" ? ({ ...s, record: { ...s.record, decision: { ...s.record.decision, role: "helper" } } }) : s,
      (s) => s.record.status === "decided" ? ({ ...s, record: { ...s.record, decision: { ...s.record.decision, seenRevision: 2 } } }) : s,
    ];
    for (const mutate of mutations) {
      await edit(shop, ask, () => mutate(original));
      expect(await consume(headers, id, ask)).toEqual({ status: 409, body: { error: "approval_mismatch" } });
    }
    // A name changed under a settled yes (no route renames a routine yet) is refused rather than removed.
    await edit(shop, ask, () => ({ ...original, record: { ...original.record, request: { ...original.record.request,
      detail: { ...(original.record.request.detail as object), name: "Another name" } } } }));
    expect(await consume(headers, id, ask)).toEqual({ status: 409, body: { error: "routine_changed" } });
    await edit(shop, ask, () => original);
    expect(await listed(headers)).toEqual([id]);
    expect((await tenantDelete(bindings, shop.tenant)).status).toBe(200);
    expect(await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...await state.storage.list({ prefix })])).toEqual([]);
  });

  it("leaves the operator's removal as it was, and the shop's object refuses an id alone from anyone else", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id); expect((await settle(headers, ask)).status).toBe(200);
    for (const actor of [undefined, { kind: "system" }, { kind: "owner", id: "owner-session" }]) {
      for (const owner of [{}, { owner: "owner-session" }]) {
        const direct = await tenantCall(bindings, shop.tenant, "/routines/remove", { method: "POST",
          headers: { "content-type": "application/json", "x-routines": "1" },
          body: JSON.stringify({ tenant: shop.tenant, routineId: id, ...owner, ...(actor ? { actor } : {}) }) });
        expect([actor, owner, direct.status, await direct.json()]).toEqual([actor, owner, 400, { error: "invalid_request" }]);
      }
    }
    expect(await listed(headers)).toEqual([id]);
    expect(await admin("POST", "/v1/admin/routines/remove", { tenant: shop.tenant, routineId: id }))
      .toMatchObject({ status: 200, body: { removed: id } });
    expect(await hasClock(shop.tenant, id)).toBe(false);
    // The owner's yes, still unconsumed, now names a routine that is gone.
    expect(await consume(headers, id, ask)).toEqual({ status: 404, body: { error: "not_found" } });
  });
});
