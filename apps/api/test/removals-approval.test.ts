import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApprovalRecord, ApprovalRequest } from "@manut/approval-core";
import worker, { type Env } from "../src/index";
import { sha256Hex } from "../src/auth";
import { artifactTenantRoute } from "../src/artifact-store";
import { memoryTenantRoute } from "../src/memory-store";
import { tenantDelete, tenantStub } from "../src/tenant-data";
import { admin, auditEntries, bindings, joinHelper, linkedOwner, setFlags, setupShop, type Shop } from "./people-fixtures";

const target = { ...bindings, ARTIFACT_ORIGIN: "https://links.manut-pages.test" } as Env;
type Headers = { authorization: string };
type Stored = { owner: string; record: ApprovalRecord; consumedAt?: number };

async function send(headers: Headers, path: string, body?: unknown, env: Env = target) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://api.manut.test${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: await response.json() as Record<string, any> };
}

beforeEach(async () => { expect((await setFlags({ artifactLinks: true, skillLinks: true })).status).toBe(200); });
afterEach(async () => { await setFlags({ artifactLinks: false, skillLinks: false }); });

describe.each(["artifact", "memory"] as const)("175: %s removal", kind => {
  const base = kind === "artifact" ? "/v1/artifacts" : "/v1/memory";
  const remove = `${base}/${kind === "artifact" ? "remove" : "forget"}`;
  const field = kind === "artifact" ? "title" : "text";
  const idField = kind === "artifact" ? "artifactId" : "factId";
  const words = "Closed on Mondays";
  const prefix = `${kind}-removal:`;
  const key = (shop: Shop, id: string) => `${prefix}${encodeURIComponent(shop.tenant)}:${id}`;
  async function make(headers: Headers, text = words, skills = false): Promise<string> {
    const body = kind === "artifact" ? skills
      ? { title: text, kind: "skills", skills: [{ name: "menu", files: [{ path: "SKILL.md", text: "# Menu" }] }] }
      : { title: text, kind: "markdown", text: "Menu" } : { text };
    const answer = await send(headers, kind === "artifact" ? base : `${base}/remember`, body);
    expect(answer.status).toBe(200);
    return kind === "artifact" ? answer.body.artifact.id : answer.body.id;
  }
  async function open(headers: Headers, id: string, text = words): Promise<ApprovalRequest> {
    const answer = await send(headers, `${base}/removal`, { id, [field]: text });
    expect(answer.status).toBe(200);
    return answer.body.request as ApprovalRequest;
  }
  const settle = (headers: Headers, ask: ApprovalRequest, approve = true, seenRevision = ask.revision) =>
    send(headers, `${base}/removal/decision`, { approval: ask.id, seenRevision, approve });
  const consume = (headers: Headers, id: string, ask: ApprovalRequest) => send(headers, remove, { id, approval: ask.id });
  async function edit(shop: Shop, ask: ApprovalRequest, update: (stored: Stored) => Stored) {
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      const stored = await state.storage.get<Stored>(key(shop, ask.id));
      await state.storage.put(key(shop, ask.id), update(stored!));
    });
  }
  async function listed(headers: Headers): Promise<string[]> {
    const answer = await send(headers, base);
    expect(answer.status).toBe(200);
    return (kind === "artifact" ? answer.body.artifacts : answer.body.facts).map((one: { id: string }) => one.id);
  }

  it("refuses id alone, names the exact action, settles once and consumes once", async () => {
    const shop = await setupShop(); const owner = await linkedOwner(shop); const headers = owner.headers;
    const id = await make(headers);
    expect(await send(headers, remove, { id })).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    const ask = await open(headers, id);
    expect(ask).toMatchObject({ kind: "command", revision: 1, detail: {
      action: kind === "artifact" ? "artifact.remove" : "memory.forget", tenant: shop.tenant,
      shopName: shop.name, [idField]: id, [field]: words,
    } });
    expect(ask.expiresAt! - ask.createdAt).toBe(10 * 60 * 1000);
    expect(await consume(headers, id, ask)).toMatchObject({ status: 409, body: { error: "approval_required" } });
    expect(await settle(headers, ask)).toMatchObject({ status: 200, body: { decision: { decidedBy: owner.accountId, role: "owner" } } });
    expect((await settle(headers, ask, false)).status).toBe(409);
    expect(await consume(headers, id, ask)).toEqual({ status: 200, body: { id } });
    expect(await consume(headers, id, ask)).toEqual({ status: 409, body: { error: "approval_consumed" } });
    expect(await listed(headers)).toEqual([]);
    const entries = await auditEntries(shop.tenant);
    expect(entries.filter(one => one.action === (kind === "artifact" ? "artifact.removed" : "memory.forgotten"))).toHaveLength(1);
  });

  it("refuses another id even with the same displayed words, another shop and an unknown approval", async () => {
    const shop = await setupShop(); const owner = await linkedOwner(shop); const headers = owner.headers;
    const id = await make(headers);
    // Artifacts can share a title; memory can reuse words after correcting the original fact.
    const beforeCorrection = kind === "memory" ? await open(headers, id) : null;
    if (kind === "memory") expect((await send(headers, `${base}/correct`, { id, text: "Other words" })).status).toBe(200);
    const otherId = await make(headers);
    const ask = beforeCorrection ?? await open(headers, id);
    expect((await settle(headers, ask)).status).toBe(200);
    expect(await consume(headers, otherId, ask)).toEqual({ status: 409, body: { error: "approval_mismatch" } });
    const anotherShop = await setupShop(); const another = await linkedOwner(anotherShop, owner.person);
    const localId = await make(another.headers);
    expect(await consume(another.headers, localId, ask)).toEqual({ status: 404, body: { error: "approval_not_found" } });
    expect(await send(headers, remove, { id, approval: "unknown" })).toEqual({ status: 404, body: { error: "approval_not_found" } });
    expect(await listed(headers)).toHaveLength(2);
  });

  it("refuses a no, stale revision and expired approvals including a settled yes", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const no = await open(headers, id);
    expect((await settle(headers, no, true, 2)).status).toBe(409);
    expect((await settle(headers, no, false)).status).toBe(200);
    expect(await consume(headers, id, no)).toEqual({ status: 409, body: { error: "approval_declined" } });
    for (const yes of [false, true]) {
      const ask = await open(headers, id);
      if (yes) expect((await settle(headers, ask)).status).toBe(200);
      await edit(shop, ask, stored => ({ ...stored, record: { ...stored.record, request: { ...stored.record.request, expiresAt: 1 } } }));
      expect(await consume(headers, id, ask)).toEqual({ status: 410, body: { error: "approval_expired" } });
      if (!yes) expect(await settle(headers, ask)).toMatchObject({ status: 410, body: { error: "approval_expired" } });
    }
    expect(await listed(headers)).toEqual([id]);
  });

  it("refuses helpers at every step and cannot transfer an old owner's yes", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id); const helper = await joinHelper(shop);
    expect((await send(helper.headers, `${base}/removal`, { id, [field]: words })).status).toBe(403);
    expect((await settle(helper.headers, ask)).status).toBe(403);
    expect((await consume(helper.headers, id, ask)).status).toBe(403);
    expect((await settle(headers, ask)).status).toBe(200);
    expect((await admin("POST", "/v1/admin/shops/owner/unlink", { tenant: shop.tenant })).status).toBe(200);
    const replacement = await linkedOwner(shop);
    expect(await consume(replacement.headers, id, ask)).toEqual({ status: 403, body: { error: "approval_owner_mismatch" } });
    expect(await settle(replacement.headers, ask)).toMatchObject({ status: 403 });
    expect(await listed(replacement.headers)).toEqual([id]);
  });

  it("refuses changed displayed words and serializes concurrent consumption", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    expect(await send(headers, `${base}/removal`, { id, [field]: "Stale words" }))
      .toEqual({ status: 409, body: { error: kind === "artifact" ? "artifact_changed" : "fact_changed" } });
    const ask = await open(headers, id); expect((await settle(headers, ask)).status).toBe(200);
    if (kind === "memory") {
      expect((await send(headers, `${base}/correct`, { id, text: "New words" })).status).toBe(200);
      expect(await consume(headers, id, ask)).toEqual({ status: 409, body: { error: "fact_changed" } });
      expect((await send(headers, `${base}/correct`, { id, text: words })).status).toBe(200);
    }
    const answers = await Promise.all([consume(headers, id, ask), consume(headers, id, ask)]);
    expect(answers.map(one => one.status).sort()).toEqual([200, 409]);
    expect(answers.find(one => one.status === 409)?.body).toEqual({ error: "approval_consumed" });
  });

  it("checks request and decision identity at consumption and wipes approval records with the shop", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id); expect((await settle(headers, ask)).status).toBe(200);
    const original = await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      (await state.storage.get<Stored>(key(shop, ask.id)))!);
    const mutations: ((stored: Stored) => Stored)[] = [
      s => ({ ...s, record: { ...s.record, request: { ...s.record.request, id: "another" } } }),
      s => ({ ...s, record: { ...s.record, request: { ...s.record.request, detail: { ...(s.record.request.detail as object), tenant: "another" } } } }),
      s => ({ ...s, record: { ...s.record, request: { ...s.record.request, kind: "reply" } } }),
      s => ({ ...s, record: { ...s.record, request: { ...s.record.request, detail: { ...(s.record.request.detail as object), action: "another" } } } }),
      s => s.record.status === "decided" ? ({ ...s, record: { ...s.record, decision: { ...s.record.decision, decidedBy: "another" } } }) : s,
      s => s.record.status === "decided" ? ({ ...s, record: { ...s.record, decision: { ...s.record.decision, role: "helper" } } }) : s,
      s => s.record.status === "decided" ? ({ ...s, record: { ...s.record, decision: { ...s.record.decision, requestId: "another" } } }) : s,
      s => s.record.status === "decided" ? ({ ...s, record: { ...s.record, decision: { ...s.record.decision, seenRevision: 2 } } }) : s,
    ];
    for (const mutate of mutations) {
      await edit(shop, ask, () => mutate(original));
      expect(await consume(headers, id, ask)).toEqual({ status: 409, body: { error: "approval_mismatch" } });
    }
    await edit(shop, ask, () => original);
    expect((await tenantDelete(bindings, shop.tenant)).status).toBe(200);
    expect(await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...await state.storage.list({ prefix })])).toEqual([]);
  });

  it.each(["open", "decide", "consume"])("refuses an owner's %s delayed across an ownership transfer", async step => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id);
    if (step === "consume") expect((await settle(headers, ask)).status).toBe(200);
    const path = step === "open" ? `${base}/removal` : step === "decide" ? `${base}/removal/decision` : remove;
    const internal = path.slice(3);
    const delayed = { ...target, TENANT: {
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
    const body = step === "open" ? { id, [field]: words } : step === "decide" ?
      { approval: ask.id, seenRevision: ask.revision, approve: true } : { id, approval: ask.id };
    expect(await send(headers, path, body, delayed)).toEqual({ status: 403, body: { error: "approval_owner_mismatch" } });
  });

  it("rolls consumption, deletion and audit back together on a storage failure", async () => {
    const shop = await setupShop(); const owner = await linkedOwner(shop); const headers = owner.headers;
    const id = await make(headers); const ask = await open(headers, id);
    expect((await settle(headers, ask)).status).toBe(200);
    const ownerSessionHash = await sha256Hex(headers.authorization.slice("Bearer ".length));
    const before = await auditEntries(shop.tenant);
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      // The native SQLite transaction runs every write, then the injected storage failure makes it roll back.
      const storage = { kv: state.storage.kv, transactionSync: (fn: () => unknown) => state.storage.transactionSync(() => {
        fn(); throw new Error("fixture storage failure");
      }) } as unknown as DurableObjectStorage;
      const url = new URL(`https://tenant${remove.slice(3)}`);
      const request = new Request(url, { method: "POST", headers: { "content-type": "application/json", [`x-${kind === "artifact" ? "artifacts" : "memory"}`]: "1" },
        body: JSON.stringify({ tenant: shop.tenant, id, approval: ask.id, owner: owner.accountId, ownerSessionHash,
          actor: { kind: "owner", id: owner.accountId } }) });
      const attempt = kind === "artifact" ? artifactTenantRoute(storage, request, url, state.id.toString()) : memoryTenantRoute(storage, request, url);
      await expect(attempt).rejects.toThrow("fixture storage failure");
      expect(state.storage.kv.get<Stored>(key(shop, ask.id))?.consumedAt).toBeUndefined();
    });
    expect(await listed(headers)).toEqual([id]);
    expect(await auditEntries(shop.tenant)).toEqual(before);
    expect(await consume(headers, id, ask)).toEqual({ status: 200, body: { id } });
  });

  if (kind === "memory") it("forgets the words from every approval too, retaining single-use markers", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const asks = [await open(headers, id), await open(headers, id)];
    expect((await settle(headers, asks[0]!)).status).toBe(200);
    expect((await consume(headers, id, asks[0]!)).status).toBe(200);
    const approvals = await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...await state.storage.list({ prefix })]);
    expect(JSON.stringify(approvals)).not.toContain(words);
    expect(await consume(headers, id, asks[0]!)).toEqual({ status: 409, body: { error: "approval_consumed" } });
  });

  if (kind === "memory") it("scrubs owner asks when the unchanged operator relay forgets the fact", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers);
    const ask = await open(headers, id); expect((await settle(headers, ask)).status).toBe(200);
    expect((await admin("POST", "/v1/admin/memory/forget", { tenant: shop.tenant, id })).status).toBe(200);
    const approvals = await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...await state.storage.list({ prefix })]);
    expect(JSON.stringify(approvals)).not.toContain(words);
    expect(await consume(headers, id, ask)).toEqual({ status: 404, body: { error: "not_found" } });
  });

  if (kind === "artifact") it("uses the same server gate for a skill link", async () => {
    const shop = await setupShop(); const { headers } = await linkedOwner(shop); const id = await make(headers, words, true);
    expect((await send(headers, remove, { id })).status).toBe(400);
    const ask = await open(headers, id); expect((await settle(headers, ask)).status).toBe(200);
    expect(await consume(headers, id, ask)).toEqual({ status: 200, body: { id } });
  });
});
