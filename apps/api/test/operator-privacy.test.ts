import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Fact, MemoryState } from "@manut/shop-memory";
import worker, { type Env } from "../src/index";
import { proposeFact } from "../src/memory";
import { tenantCall, tenantExport, tenantStub } from "../src/tenant-data";
import { runWorker } from "../src/workers";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  call,
  CUSTOMER,
  joinHelper,
  linkedOwner,
  plantRequest,
  proposeReply,
  setFlags,
  setupShop,
  shopConsents,
  shopTask,
  stubLine,
} from "./people-fixtures";

// Item 332b (#1008): wire-level privacy on every operator console route and retirement of operator message/export reads,
// exercised end to end in real workerd against the real Durable Objects. Every customer string, private-looking fact,
// draft text, helper note, and bearer approval link uses a unique marker so a raw-JSON scan proves nothing leaks on
// the wire while owner routes keep full access.

const enc = encodeURIComponent;
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const OPS = { kind: "operator", email: "ops@manut.test" } as const;
const onFlags = async () => ({ officeCloud: true, officeExternalWrites: true });

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// Sends an unauthenticated or partially authenticated request directly to the Worker to verify adminGate runs before
/// route-level 410 retirement responses.
async function rawAdminRequest(
  method: string,
  path: string,
  options: { audience?: string; bearer?: string },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const context = createExecutionContext();
  if (options.audience !== undefined) {
    Object.defineProperty(context, "access", {
      value: { aud: options.audience, getIdentity: async () => undefined },
      configurable: true,
    });
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.bearer !== undefined) headers.authorization = `Bearer ${options.bearer}`;
  const response = await worker.fetch(
    new Request(`https://api.manut.test${path}`, { method, headers }),
    bindings,
    context,
  );
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/// Plants legacy pre-item-364 memory facts directly in TenantObject storage because current write paths refuse private
/// strings at ingress.
async function seedLegacyFacts(
  tenant: string,
  entries: { text: string; status: Fact["status"]; source: Fact["source"] }[],
): Promise<string[]> {
  return runInDurableObject(tenantStub(bindings, tenant), async (_instance, state) => {
    const key = `memory:${enc(tenant)}`;
    const current = state.storage.kv.get<MemoryState>(key) ?? { facts: [], forgotten: [], nextId: 1 };
    const ids = entries.map((_, index) => `f${current.nextId + index}`);
    const now = Date.now();
    entries.forEach((entry, index) => {
      current.facts.push({
        id: ids[index]!,
        text: entry.text,
        status: entry.status,
        createdAt: now + index,
        updatedAt: now + index,
        source: entry.source,
      });
    });
    state.storage.kv.put(key, { ...current, nextId: current.nextId + entries.length });
    return ids;
  });
}

describe("retired operator messages and export routes (403 before 410)", () => {
  it("returns 403 to unauthenticated callers before returning 410 to authenticated operators", async () => {
    const shop = await setupShop();
    const paths = [
      `/v1/admin/pilot/messages?tenant=${enc(shop.tenant)}`,
      `/v1/admin/pilot/export?tenant=${enc(shop.tenant)}`,
    ];

    for (const path of paths) {
      for (const creds of [
        {},
        { bearer: "test-key" },
        { audience: "wrong-audience", bearer: "test-key" },
        { audience: bindings.ADMIN_ACCESS_AUD!, bearer: "wrong-key" },
      ]) {
        expect(await rawAdminRequest("GET", path, creds)).toEqual({ status: 403, body: { error: "forbidden" } });
      }
    }

    // Authenticated operators receive 410 with the exact retirement payload regardless of tenant presence or existence.
    for (const path of [
      `/v1/admin/pilot/messages?tenant=${enc(shop.tenant)}`,
      "/v1/admin/pilot/messages?tenant=pilot%3Anobody",
      "/v1/admin/pilot/messages",
    ]) {
      expect(await admin("GET", path)).toEqual({ status: 410, body: { error: "operator_messages_retired" } });
    }
    for (const path of [
      `/v1/admin/pilot/export?tenant=${enc(shop.tenant)}`,
      "/v1/admin/pilot/export?tenant=pilot%3Anobody",
      "/v1/admin/pilot/export",
    ]) {
      expect(await admin("GET", path)).toEqual({
        status: 410,
        body: { error: "operator_export_retired", ownerExport: "/v1/tenant/export" },
      });
    }
  });

  it("keeps owner export routes returning the complete workspace export with customer data", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    await proposeReply(shop, "Owner export reply marker p332b-reply");

    const ownerExport = await call("/v1/tenant/export", { headers: owner.headers });
    expect(ownerExport.status).toBe(200);
    expect(ownerExport.headers.get("cache-control")).toBe("no-store");
    const ownerBody = (await ownerExport.json()) as {
      tenant: string;
      pilot: { messages: { text: string }[]; replies: unknown[] };
    };
    expect(ownerBody.tenant).toBe(shop.tenant);
    expect(ownerBody.pilot.messages.some((m) => m.text.includes("p332b-reply"))).toBe(true);
    expect(ownerBody.pilot.replies).toHaveLength(1);

    const directExport = await tenantExport(bindings, shop.tenant);
    expect(directExport.status).toBe(200);
    expect(((await directExport.json()) as { tenant: string }).tenant).toBe(shop.tenant);
  });
});

describe("GET /v1/admin/pilot/actions wire redaction", () => {
  it("omits replyText and approvalUrl, includes expiresAt, and keeps POST replies working", async () => {
    const shop = await setupShop();
    const secretReply = "Private reply marker p332b-action-text";
    const proposed = await proposeReply(shop, secretReply);

    const listed = await admin<{ actions: Record<string, unknown>[] }>(
      "GET",
      `/v1/admin/pilot/actions?tenant=${enc(shop.tenant)}`,
    );
    expect(listed.status).toBe(200);
    expect(listed.body.actions).toHaveLength(1);
    const [action] = listed.body.actions;
    expect(action).toMatchObject({
      taskId: proposed.taskId,
      actionId: proposed.actionId,
      messageId: expect.any(String),
      state: "proposed",
      proposedAt: expect.any(String),
      expiresAt: expect.any(String),
    });
    expect(Date.parse(String(action!.expiresAt))).toBeGreaterThan(Date.parse(String(action!.proposedAt)));
    expect(Object.hasOwn(action!, "replyText")).toBe(false);
    expect(Object.hasOwn(action!, "approvalUrl")).toBe(false);
    const wire = JSON.stringify(listed.body);
    expect(wire).not.toContain(secretReply);
    expect(wire).not.toContain("/approve/");
    expect(wire).not.toContain(proposed.token);
  });
});

describe("GET /v1/admin/workers/drafts wire redaction", () => {
  it("omits draft.text on the wire while preserving draft metadata and null drafts", async () => {
    const shop = await setupShop();
    await shopConsents(shop.tenant);

    // Store one customer message and run Nam to create a draft with customer words in its text.
    const secretCustomer = "Customer words marker p332b-draft-customer";
    const written = await tenantCall(bindings, shop.tenant, "/pilot/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-pilot": "1" },
      body: JSON.stringify({
        tenant: shop.tenant,
        connectionId: shop.connectionId,
        events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text: secretCustomer }],
      }),
    });
    expect(written.status).toBe(200);
    const { created } = (await written.json()) as { created: { id: string }[] };
    const messageId = created[0]!.id;

    const ranReply = await runWorker(
      flowEnv,
      { tenant: shop.tenant, member: "nam", job: { kind: "reply", messageId }, startedBy: OPS },
      { flags: onFlags },
    );
    expect(ranReply).toMatchObject({ ok: true, outcome: "done" });

    // Create a second job that fails on zero budget so its draft stays null.
    expect((await tenantCall(bindings, shop.tenant, "/model/cap", {
      method: "POST",
      headers: { "content-type": "application/json", "x-model": "1" },
      body: JSON.stringify({ tenant: shop.tenant, capSatang: 0, setBy: null }),
    })).status).toBe(200);
    const ranFailed = await runWorker(
      flowEnv,
      { tenant: shop.tenant, member: "pim", job: { kind: "post", topic: "p332b-failed-post" }, startedBy: OPS },
      { flags: onFlags },
    );
    expect(ranFailed).toMatchObject({ ok: true, outcome: "failed", reason: "budget" });

    const page = await admin<{ jobs: { taskId: string; draft: Record<string, unknown> | null }[] }>(
      "GET",
      `/v1/admin/workers/drafts?tenant=${enc(shop.tenant)}`,
    );
    expect(page.status).toBe(200);
    expect(page.body.jobs).toHaveLength(2);
    const [failedJob, replyJob] = page.body.jobs;
    expect(failedJob!.draft).toBeNull();
    expect(replyJob!.draft).toEqual({
      at: expect.any(String),
      about: { messageId },
      send: { answer: "draft_only", kind: "reply" },
    });
    expect(Object.hasOwn(replyJob!.draft!, "text")).toBe(false);
    expect(JSON.stringify(page.body)).not.toContain(secretCustomer);
  });
});

describe("GET /v1/admin/memory redaction and atomic customer-fact mutation refusal", () => {
  it("redacts customer facts and notUsed facts on GET /v1/admin/memory while keeping GET /v1/memory full", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);

    const ownerOrdinary = "Shop closes at 8pm every day";
    const customerWords = "Customer secret marker p332b-cust-fact";
    const customerChat = "line:Up332bcustomerchat";
    const legacyPassword = "Wifi password: p332b-LegacyPin99";
    const legacyCustomerCard = "My card is 4111 1111 1111 1111 p332b-cust-card";
    const legacyCustomerChat = "line:Up332blegacychat";

    expect((await admin("POST", "/v1/admin/memory/remember", { tenant: shop.tenant, text: ownerOrdinary })).status).toBe(200);
    expect(await proposeFact(bindings, shop.tenant, customerWords, { kind: "customer", chat: customerChat }))
      .toMatchObject({ ok: true, fact: { status: "waiting" } });
    await seedLegacyFacts(shop.tenant, [
      { text: legacyPassword, status: "confirmed", source: { kind: "owner" } },
      { text: legacyCustomerCard, status: "waiting", source: { kind: "customer", chat: legacyCustomerChat } },
    ]);

    const adminRead = await admin<{ facts: (Fact & { notUsed?: string })[] }>(
      "GET",
      `/v1/admin/memory?tenant=${enc(shop.tenant)}`,
    );
    expect(adminRead.status).toBe(200);
    expect(adminRead.body.facts).toHaveLength(4);
    expect(adminRead.body.facts[0]).toMatchObject({ text: ownerOrdinary, source: { kind: "owner" } });
    expect(adminRead.body.facts[1]).toMatchObject({ text: "", status: "waiting", source: { kind: "customer", chat: "" } });
    expect(adminRead.body.facts[2]).toMatchObject({ text: "", status: "confirmed", source: { kind: "owner" }, notUsed: "looks_like_password" });
    expect(adminRead.body.facts[3]).toMatchObject({
      text: "",
      status: "waiting",
      source: { kind: "customer", chat: "" },
      notUsed: "looks_like_card_number",
    });
    const adminWire = JSON.stringify(adminRead.body);
    for (const secret of [customerWords, customerChat, legacyPassword, legacyCustomerCard, legacyCustomerChat]) {
      expect(adminWire).not.toContain(secret);
    }

    // Owner's own route still returns every fact's full words and source chat.
    const ownerRead = await asSession<{ facts: (Fact & { notUsed?: string })[] }>(owner.headers, "GET", "/v1/memory");
    expect(ownerRead.status).toBe(200);
    expect(ownerRead.body.facts.map((fact) => fact.text)).toEqual([
      ownerOrdinary,
      customerWords,
      legacyPassword,
      legacyCustomerCard,
    ]);
    expect(ownerRead.body.facts[1]!.source).toEqual({ kind: "customer", chat: customerChat });
    expect(ownerRead.body.facts[3]!.source).toEqual({ kind: "customer", chat: legacyCustomerChat });
  });

  it("refuses operator confirm, correct, and forget on customer facts inside the DO transaction while owner routes and non-customer operator routes keep working", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);

    const proposed = await proposeFact(bindings, shop.tenant, "Customer says parking is free p332b", {
      kind: "customer",
      chat: "line:Up332bmut",
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const customerFactId = proposed.fact.id;

    const [legacyOwnerId] = await seedLegacyFacts(shop.tenant, [
      { text: "Old door PIN 4821 p332b", status: "confirmed", source: { kind: "owner" } },
    ]);
    const ownerFactRes = await admin<Fact>("POST", "/v1/admin/memory/remember", {
      tenant: shop.tenant,
      text: "Closed on Sundays",
    });
    expect(ownerFactRes.status).toBe(200);
    const ownerFactId = ownerFactRes.body.id;

    const auditCountBefore = (await auditEntries(shop.tenant)).length;

    // Operator confirm, correct, and forget on the customer-sourced fact all return 403 customer_fact_owner_only.
    expect(await admin("POST", "/v1/admin/memory/confirm", { tenant: shop.tenant, id: customerFactId }))
      .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
    expect(await admin("POST", "/v1/admin/memory/correct", { tenant: shop.tenant, id: customerFactId, text: "Edited" }))
      .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
    expect(await admin("POST", "/v1/admin/memory/forget", { tenant: shop.tenant, id: customerFactId }))
      .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });

    // Direct Durable Object calls with an operator actor enforce the exact same refusal inside transactionSync.
    for (const [path, extra] of [
      ["/memory/confirm", { nowMs: Date.now() }],
      ["/memory/correct", { text: "Direct edit", nowMs: Date.now() }],
      ["/memory/forget", {}],
    ] as const) {
      const direct = await tenantCall(bindings, shop.tenant, path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-memory": "1" },
        body: JSON.stringify({ tenant: shop.tenant, id: customerFactId, actor: OPS, ...extra }),
      });
      expect(direct.status, path).toBe(403);
      expect(await direct.json(), path).toEqual({ error: "customer_fact_owner_only" });
    }

    // None of the refused operator mutations wrote to the audit log or altered the customer fact.
    expect((await auditEntries(shop.tenant)).length).toBe(auditCountBefore);

    // Owner confirms, corrects, and forgets the customer-sourced fact cleanly through the owner routes.
    expect(await asSession(owner.headers, "POST", "/v1/memory/confirm", { id: customerFactId }))
      .toMatchObject({ status: 200, body: { id: customerFactId, status: "confirmed" } });
    // Even after confirmation, operators are still refused on customer-sourced facts.
    expect(await admin("POST", "/v1/admin/memory/correct", { tenant: shop.tenant, id: customerFactId, text: "Still blocked" }))
      .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
    expect(await admin("POST", "/v1/admin/memory/forget", { tenant: shop.tenant, id: customerFactId }))
      .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });

    expect(await asSession(owner.headers, "POST", "/v1/memory/correct", { id: customerFactId, text: "Free parking in back" }))
      .toMatchObject({ status: 200, body: { id: customerFactId, text: "Free parking in back" } });
    const removal = await asSession<{ request: { id: string; revision: number } }>(
      owner.headers,
      "POST",
      "/v1/memory/removal",
      { id: customerFactId, text: "Free parking in back" },
    );
    expect(removal.status).toBe(200);
    expect((await asSession(owner.headers, "POST", "/v1/memory/removal/decision", {
      approval: removal.body.request.id,
      seenRevision: removal.body.request.revision,
      approve: true,
    })).status).toBe(200);
    expect(await asSession(owner.headers, "POST", "/v1/memory/forget", {
      id: customerFactId,
      approval: removal.body.request.id,
    })).toEqual({ status: 200, body: { id: customerFactId } });

    // Operator actions on non-customer facts (including owner-sourced notUsed facts) continue to work.
    expect(await admin("POST", "/v1/admin/memory/correct", {
      tenant: shop.tenant,
      id: ownerFactId,
      text: "Closed on Mondays and Sundays",
    })).toMatchObject({ status: 200, body: { id: ownerFactId, text: "Closed on Mondays and Sundays" } });
    expect(await admin("POST", "/v1/admin/memory/confirm", { tenant: shop.tenant, id: legacyOwnerId! }))
      .toMatchObject({ status: 200, body: { id: legacyOwnerId!, text: "", notUsed: "looks_like_password" } });
    expect(await admin("POST", "/v1/admin/memory/forget", { tenant: shop.tenant, id: legacyOwnerId! }))
      .toEqual({ status: 200, body: { id: legacyOwnerId! } });
  });

  it("fails closed when an operator identity email is empty, whitespace, or oversized, and normalizes it to null", async () => {
    const shop = await setupShop();
    const proposed = await proposeFact(bindings, shop.tenant, "Customer says free ice p332b-bad-email", {
      kind: "customer",
      chat: "line:Up332bbademail",
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const customerFactId = proposed.fact.id;

    // Authenticated admin requests whose Cloudflare Access identity carries an empty, whitespace, or oversized email.
    async function adminWithEmail(path: string, body: unknown, email: string) {
      const context = createExecutionContext();
      Object.defineProperty(context, "access", {
        value: { aud: bindings.ADMIN_ACCESS_AUD!, getIdentity: async () => ({ email }) },
        configurable: true,
      });
      const response = await worker.fetch(
        new Request(`https://api.manut.test${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer test-key" },
          body: JSON.stringify(body),
        }),
        bindings,
        context,
      );
      await waitOnExecutionContext(context);
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    }

    for (const badEmail of ["", "   ", "ops @manut.test", "a".repeat(255)]) {
      expect(await adminWithEmail("/v1/admin/memory/confirm", { tenant: shop.tenant, id: customerFactId }, badEmail))
        .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
      expect(await adminWithEmail("/v1/admin/memory/correct", { tenant: shop.tenant, id: customerFactId, text: "Edited" }, badEmail))
        .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
      expect(await adminWithEmail("/v1/admin/memory/forget", { tenant: shop.tenant, id: customerFactId }, badEmail))
        .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
      expect(await adminWithEmail("/v1/admin/memory/remember", { tenant: shop.tenant, text: "Customer says free ice p332b-bad-email" }, badEmail))
        .toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
    }

    // Direct Durable Object calls with malformed operator actors fail closed inside transactionSync.
    for (const malformedActor of [
      { kind: "operator", email: "" },
      { kind: "operator", email: "bad email" },
      { kind: "operator", email: "a".repeat(255) },
    ]) {
      for (const [path, payload] of [
        ["/memory/confirm", { id: customerFactId, nowMs: Date.now() }],
        ["/memory/correct", { id: customerFactId, text: "Direct edit", nowMs: Date.now() }],
        ["/memory/forget", { id: customerFactId }],
        ["/memory/remember", { text: "Customer says free ice p332b-bad-email", nowMs: Date.now() }],
      ] as const) {
        const direct = await tenantCall(bindings, shop.tenant, path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-memory": "1" },
          body: JSON.stringify({ tenant: shop.tenant, actor: malformedActor, ...payload }),
        });
        expect(direct.status, `${path} ${JSON.stringify(malformedActor)}`).toBe(403);
        expect(await direct.json(), path).toEqual({ error: "customer_fact_owner_only" });
      }
    }
    // Unknown actor kinds also fail closed across every mutation path (403 in applyWithin, or 400 in removal for forget).
    for (const [path, payload, expectedStatus] of [
      ["/memory/confirm", { id: customerFactId, nowMs: Date.now() }, 403],
      ["/memory/correct", { id: customerFactId, text: "Direct edit", nowMs: Date.now() }, 403],
      ["/memory/remember", { text: "Customer says free ice p332b-bad-email", nowMs: Date.now() }, 403],
      ["/memory/forget", { id: customerFactId }, 400],
    ] as const) {
      const direct = await tenantCall(bindings, shop.tenant, path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-memory": "1" },
        body: JSON.stringify({ tenant: shop.tenant, actor: { kind: "unknown" }, ...payload }),
      });
      expect(direct.status, path).toBe(expectedStatus);
    }

    // Non-customer operator writes with an empty Access email succeed and normalize the actor email to null in the audit log.
    const okWrite = await adminWithEmail("/v1/admin/memory/remember", { tenant: shop.tenant, text: "Open daily at 9am" }, "");
    expect(okWrite.status).toBe(200);
    const entries = await auditEntries(shop.tenant);
    const latest = entries.find((entry) => entry.action === "memory.remembered");
    expect(latest?.actor).toEqual({ kind: "operator", email: null });
  });

  it("refuses operator remember and question-answer on waiting customer facts while allowing owner confirmation and redacting customer-backed question reads", async () => {
    const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", {
      name: "Baan Remember Guard",
      ownerName: "Fon",
      template: "handmade",
    });
    expect(created.status).toBe(200);
    const tenant = created.body.tenant;
    const owner = await linkedOwner({ tenant });

    const customerFactText = "Free gift wrap on orders over 1000 baht";
    const customerChat = "line:Up332brememberchat";
    const proposed = await proposeFact(bindings, tenant, customerFactText, { kind: "customer", chat: customerChat });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;

    const secondCustomerText = "Closed on public holidays";
    const secondProposed = await proposeFact(bindings, tenant, secondCustomerText, {
      kind: "customer",
      chat: "line:Up332brememberchat2",
    });
    expect(secondProposed.ok).toBe(true);

    // Operator remember matching the waiting customer fact (even with different case/spacing) is refused with 403.
    const opRemember = await admin("POST", "/v1/admin/memory/remember", {
      tenant,
      text: "  FREE gift wrap ON orders over 1000 baht  ",
    });
    expect(opRemember).toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
    expect(JSON.stringify(opRemember.body)).not.toContain(customerChat);

    // Operator POST /v1/admin/questions/answer matching the waiting customer fact is refused with 403, not 503, and leaks no chat id.
    const opAnswer = await admin("POST", "/v1/admin/questions/answer", {
      tenant,
      questionId: "q1",
      text: customerFactText,
    });
    expect(opAnswer).toEqual({ status: 403, body: { error: "customer_fact_owner_only" } });
    expect(JSON.stringify(opAnswer.body)).not.toContain(customerChat);

    // Owner's own POST /v1/questions/answer confirms the waiting customer fact and links it to q1.
    const ownerAnswer = await asSession<{ question: { answer: { factId: string; text: string } }; fact: Fact }>(
      owner.headers,
      "POST",
      "/v1/questions/answer",
      { questionId: "q1", text: customerFactText },
    );
    expect(ownerAnswer.status).toBe(200);
    expect(ownerAnswer.body.fact).toMatchObject({
      id: proposed.fact.id,
      status: "confirmed",
      text: customerFactText,
      source: { kind: "customer", chat: customerChat },
    });
    expect(ownerAnswer.body.question.answer).toMatchObject({ factId: proposed.fact.id, text: customerFactText });

    // Owner's own POST /v1/memory/remember confirms the second waiting customer fact.
    const ownerRemember = await asSession<Fact>(owner.headers, "POST", "/v1/memory/remember", {
      text: secondCustomerText,
    });
    expect(ownerRemember.status).toBe(200);
    expect(ownerRemember.body).toMatchObject({ status: "confirmed", text: secondCustomerText });

    // Operator GET /v1/admin/questions blanks answer.text when the linked fact is customer-sourced.
    const adminQuestions = await admin<{ questions: { id: string; answer: { factId: string; text: string | null } | null }[] }>(
      "GET",
      `/v1/admin/questions?tenant=${enc(tenant)}`,
    );
    expect(adminQuestions.status).toBe(200);
    expect(adminQuestions.body.questions[0]!.answer).toMatchObject({ factId: proposed.fact.id, text: "" });
    expect(JSON.stringify(adminQuestions.body)).not.toContain(customerFactText);
    expect(JSON.stringify(adminQuestions.body)).not.toContain(customerChat);
  });
});

describe("GET /v1/admin/people note redaction", () => {
  it("empties passedOn notes on GET /v1/admin/people while keeping full notes on GET /v1/people", async () => {
    const shop = await setupShop();
    const owner = await linkedOwner(shop);
    const helper = await joinHelper(shop, "Mint");
    const taskId = await shopTask(shop.tenant);
    const requestId = await plantRequest(shop.tenant, taskId, "money");
    const secretNote = "Helper note quoting customer p332b-note";

    expect((await asSession(helper.headers, "POST", `/v1/approvals/${requestId}/pass-on`, { note: secretNote })).status)
      .toBe(200);

    const adminPeople = await admin<{ passedOn: { requestId: string; note: string; name: string }[] }>(
      "GET",
      `/v1/admin/people?tenant=${enc(shop.tenant)}`,
    );
    expect(adminPeople.status).toBe(200);
    expect(adminPeople.body.passedOn).toEqual([
      expect.objectContaining({ requestId, name: "Mint", note: "" }),
    ]);
    expect(JSON.stringify(adminPeople.body)).not.toContain(secretNote);

    const ownerPeople = await asSession<{ passedOn: { requestId: string; note: string; name: string }[] }>(
      owner.headers,
      "GET",
      "/v1/people",
    );
    expect(ownerPeople.status).toBe(200);
    expect(ownerPeople.body.passedOn).toEqual([
      expect.objectContaining({ requestId, name: "Mint", note: secretNote }),
    ]);
  });
});

describe("GET /v1/admin/questions notUsed answer redaction", () => {
  it("empties answer.text when answer.notUsed is set while leaving ordinary answers intact", async () => {
    const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", {
      name: "Baan Privacy Questions",
      ownerName: "Fon",
      template: "handmade",
    });
    expect(created.status).toBe(200);
    const tenant = created.body.tenant;

    const first = await admin<{ question: { answer: { factId: string } } }>("POST", "/v1/admin/questions/answer", {
      tenant,
      questionId: "q1",
      text: "Handmade candles start at 250 baht.",
    });
    const second = await admin<{ question: { answer: { factId: string } } }>("POST", "/v1/admin/questions/answer", {
      tenant,
      questionId: "q2",
      text: "We ship Monday through Friday.",
    });
    expect([first.status, second.status]).toEqual([200, 200]);

    // Rewrite q1's stored fact to simulate a pre-item-364 private answer.
    const secretAnswer = "Backroom PIN 4821 p332b-question-secret";
    const firstFactId = first.body.question.answer.factId;
    await runInDurableObject(tenantStub(bindings, tenant), async (_instance, state) => {
      const key = `memory:${enc(tenant)}`;
      const current = state.storage.kv.get<MemoryState>(key)!;
      state.storage.kv.put(key, {
        ...current,
        facts: current.facts.map((fact) => (fact.id === firstFactId ? { ...fact, text: secretAnswer } : fact)),
      });
    });

    const read = await admin<{
      questions: { id: string; answer: { factId: string; text: string | null; answeredAt: string; notUsed?: string } | null }[];
    }>("GET", `/v1/admin/questions?tenant=${enc(tenant)}`);
    expect(read.status).toBe(200);
    expect(read.body.questions[0]!.answer).toEqual({
      factId: firstFactId,
      text: "",
      answeredAt: expect.any(String),
      notUsed: "looks_like_password",
    });
    expect(read.body.questions[1]!.answer).toEqual({
      factId: second.body.question.answer.factId,
      text: "We ship Monday through Friday.",
      answeredAt: expect.any(String),
    });
    expect(read.body.questions[2]!.answer).toBeNull();
    expect(JSON.stringify(read.body)).not.toContain(secretAnswer);
  });
});
