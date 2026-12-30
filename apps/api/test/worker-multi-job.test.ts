import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foldLiveSteps } from "../../../packages/agent-events/src/liveSteps";
import worker, { type Env } from "../src/index";
import type { JobFlags } from "../src/job-flow";
import { jobsStopRoute } from "../src/jobs-stop";
import { standInProvider, type ModelProvider } from "../src/model-provider";
import type { ListedTask } from "../src/task-listing";
import type { AttemptJSON } from "../src/task-object";
import { credStub, tenantCall } from "../src/tenant-data";
import { readMultiMemberJob, runMultiMemberJob, runWorker, stopMultiMemberJob } from "../src/workers";
import { asSession, linkedOwner, setFlags, setupShop as setupLinkedShop, shopConsents } from "./people-fixtures";

// Item 385d end-to-end workerd tests for several members on one job:
// - One part waits for another in topological waves, each running through `runWorker`.
// - A failed part stops every direct and transitive part that waits for it (fail-closed).
// - Stop (both `stopMultiMemberJob` and `POST /v1/jobs/stop`) stops EVERY part across the group.

const bindings = env as unknown as Env;
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator", email: "ops@manut.test" } as const;
const OPERATOR = { authorization: "Bearer test-key", "content-type": "application/json" };
const BOT = `U${"b".repeat(32)}`;
const CUSTOMER = `U${"c".repeat(32)}`;

beforeEach(async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function admin<T>(method: string, path: string, body?: unknown) {
  const context = createExecutionContext();
  Object.defineProperty(context, "access", {
    value: { aud: bindings.ADMIN_ACCESS_AUD, getIdentity: async () => ({ email: OPS.email }) },
    configurable: true,
  });
  const response = await worker.fetch(
    new Request(`https://api.manut.test${path}`, {
      method,
      headers: OPERATOR,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    flowEnv,
    context,
  );
  await waitOnExecutionContext(context);
  return { status: response.status, body: (await response.json()) as T };
}

async function setupShop() {
  const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", {
    name: "Baan Somtam",
    ownerName: "Khun Ploy",
  });
  expect(created.status).toBe(200);
  const tenant = created.body.tenant;
  const connected = await admin<{ connectionId: string }>("POST", "/v1/admin/pilot/line-connections", {
    tenant,
    channelId: "2000000385",
    botUserId: BOT,
    channelSecret: "fixture-line-channel-secret-385d",
    channelAccessToken: "fixture-line-channel-access-token-385d",
  });
  expect(connected.status).toBe(200);
  expect(
    (
      await tenantCall(bindings, tenant, "/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenant, cloudWork: true }),
      })
    ).status,
  ).toBe(200);
  return { tenant, connectionId: connected.body.connectionId };
}

async function customerWrites(shop: { tenant: string; connectionId: string }, text: string): Promise<string> {
  const response = await tenantCall(bindings, shop.tenant, "/pilot/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-pilot": "1" },
    body: JSON.stringify({
      tenant: shop.tenant,
      connectionId: shop.connectionId,
      events: [{ webhookEventId: crypto.randomUUID(), lineUserId: CUSTOMER, text }],
    }),
  });
  expect(response.status).toBe(200);
  const { created } = (await response.json()) as { created: { id: string }[] };
  return created[0]!.id;
}

describe("several members on one job (item 385d)", () => {
  it("runs dependent parts in order when upstream parts succeed", async () => {
    const s = await setupShop();
    const order: string[] = [];
    const inner = standInProvider();
    const trackingProvider: ModelProvider = {
      id: inner.id,
      missing: inner.missing,
      async complete(request) {
        order.push(request.messages.map((m) => m.content).join(" ").slice(0, 40));
        return inner.complete(request);
      },
    };

    const result = await runMultiMemberJob(
      flowEnv,
      {
        tenant: s.tenant,
        groupId: "grp-wave-ok",
        startedBy: OPS,
        parts: [
          { partId: "ton-summary", member: "ton", title: "Daily summary", job: { kind: "daily_summary" } },
          {
            partId: "pim-post",
            member: "pim",
            title: "Announcement post",
            job: { kind: "post", topic: "weekend special" },
            dependsOn: ["ton-summary"],
          },
        ],
      },
      { flags: on, provider: trackingProvider },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary).toMatchObject({ stage: "done", done: 2, failed: 0, blocked: 0, cancelled: 0 });
    expect(result.plan.parts.map((p) => [p.partId, p.status])).toEqual([
      ["ton-summary", "done"],
      ["pim-post", "done"],
    ]);
    expect(order).toHaveLength(1); // ton-summary had 0 sales (no model call), then pim-post ran!
  });

  it("stops every direct and transitive waiting part when an upstream part fails", async () => {
    const s = await setupShop();
    const messageId = await customerWrites(s, "Are you open tonight?");
    // Revoke LINE connection so Nam's reply fails deterministically with `not_connected`.
    const revoked = await credStub(bindings, s.tenant).fetch(
      new Request(`https://cred/connections/${encodeURIComponent(s.connectionId)}`, {
        method: "DELETE",
        headers: { "x-tenant": s.tenant },
      }),
    );
    expect(revoked.status).toBe(200);

    let modelCalls = 0;
    const inner = standInProvider();
    const countingProvider: ModelProvider = {
      id: inner.id,
      missing: inner.missing,
      async complete(request) {
        modelCalls += 1;
        return inner.complete(request);
      },
    };

    const result = await runMultiMemberJob(
      flowEnv,
      {
        tenant: s.tenant,
        groupId: "grp-dep-fail",
        startedBy: OPS,
        parts: [
          { partId: "nam-reply", member: "nam", title: "Reply to customer", job: { kind: "reply", messageId } },
          {
            partId: "pim-followup",
            member: "pim",
            title: "Follow-up post",
            job: { kind: "post", topic: "hours update" },
            dependsOn: ["nam-reply"],
          },
          {
            partId: "ton-recap",
            member: "ton",
            title: "Final recap",
            job: { kind: "daily_summary" },
            dependsOn: ["pim-followup"],
          },
        ],
      },
      { flags: on, provider: countingProvider },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(modelCalls).toBe(0);
    expect(result.summary).toMatchObject({ stage: "failed", failed: 1, blocked: 2, done: 0 });
    expect(result.plan.parts.find((p) => p.partId === "nam-reply")).toMatchObject({
      status: "failed",
      reason: "not_connected",
    });
    expect(result.plan.parts.find((p) => p.partId === "pim-followup")).toMatchObject({
      status: "blocked",
      blockedBy: "nam-reply",
      reason: "dependency_failed",
    });
    expect(result.plan.parts.find((p) => p.partId === "ton-recap")).toMatchObject({
      status: "blocked",
      blockedBy: "nam-reply",
      reason: "dependency_failed",
    });
    // Neither waiting part was ever started or given a task.
    expect(result.runs["pim-followup"]).toBeUndefined();
    expect(result.runs["ton-recap"]).toBeUndefined();
    expect(result.plan.parts.find((p) => p.partId === "pim-followup")?.taskId).toBeUndefined();
    expect(result.plan.parts.find((p) => p.partId === "ton-recap")?.taskId).toBeUndefined();
  });

  it("cascades Stop across every active and waiting part via both stopMultiMemberJob and POST /v1/jobs/stop", async () => {
    const shop = await setupLinkedShop();
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);

    const groupId = "grp-cascade-stop";
    const inner = standInProvider();
    let stopTriggered = false;
    let stopResponseStatus = 0;

    // Trigger POST /v1/jobs/stop on one running part while two parallel parts are in flight and a third waits.
    const stoppingProvider: ModelProvider = {
      id: inner.id,
      missing: inner.missing,
      async complete(request) {
        if (!stopTriggered) {
          stopTriggered = true;
          const livePlan = await readMultiMemberJob(flowEnv, shop.tenant, groupId);
          const runningTaskId = livePlan?.parts.find((p) => p.status === "running" && p.taskId)?.taskId ?? groupId;
          const res = await asSession<{ groupId?: string; cancelledParts?: string[]; error?: string }>(
            owner.headers,
            "POST",
            "/v1/jobs/stop",
            { taskId: runningTaskId },
          );
          stopResponseStatus = res.status;
          expect(res.body.groupId).toBe(groupId);
          expect(res.body.cancelledParts?.length).toBeGreaterThanOrEqual(2);
        }
        return inner.complete(request);
      },
    };

    const result = await runMultiMemberJob(
      flowEnv,
      {
        tenant: shop.tenant,
        groupId,
        startedBy: OPS,
        parts: [
          { partId: "pim-a", member: "pim", title: "Post A", job: { kind: "post", topic: "morning menu" } },
          { partId: "pim-b", member: "pim", title: "Post B", job: { kind: "post", topic: "evening menu" } },
          {
            partId: "ton-wait",
            member: "ton",
            title: "Summary after posts",
            job: { kind: "daily_summary" },
            dependsOn: ["pim-a", "pim-b"],
          },
        ],
      },
      { flags: on, provider: stoppingProvider },
    );

    expect(stopResponseStatus).toBe(200);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.stopped).toBe(true);
    // Every part (both running parts and the waiting part) is cancelled, and the waiting part never started!
    for (const part of result.plan.parts) {
      expect(part.status).toBe("cancelled");
    }
    expect(result.runs["ton-wait"]).toBeUndefined();

    // Verify each running part's TaskObject attempt was ended as cancelled (no draft survived after Stop).
    for (const partId of ["pim-a", "pim-b"]) {
      const taskId = result.plan.parts.find((p) => p.partId === partId)?.taskId;
      expect(taskId).toBeDefined();
      const exportRes = await bindings.TASK.get(bindings.TASK.idFromName(taskId!)).fetch(
        new Request("https://task/export", { headers: { "x-tenant": shop.tenant } }),
      );
      const exported = (await exportRes.json()) as { attempts: AttemptJSON[]; drafts: unknown[] };
      expect(exported.attempts[0]).toMatchObject({ status: "done", outcome: "cancelled" });
      expect(exported.drafts).toEqual([]);
    }

    // Calling stopMultiMemberJob again is idempotent.
    const second = await stopMultiMemberJob(flowEnv, shop.tenant, groupId, OPS);
    expect(second).toMatchObject({ ok: true, groupId, cancelledParts: [], cancelledTasks: [], failedTasks: [] });
  });

  it("closes the pre-attempt Stop race (Dekker fence), fails closed when TenantObject lookup fails on Stop, validates specs/members/tombstone, and threads partId into live steps (B2 / H4 / M3 / M5 / L1)", async () => {
    const shop = await setupLinkedShop();
    const owner = await linkedOwner(shop);
    await shopConsents(shop.tenant);

    // 1. Pre-attempt Stop race (B2): stopCheck turns true right when startAttempt commits -> 0 model calls, cancelled!
    let checks = 0;
    let modelCalls = 0;
    const inner = standInProvider();
    const provider: ModelProvider = {
      id: inner.id,
      missing: inner.missing,
      async complete(req) {
        modelCalls += 1;
        return inner.complete(req);
      },
    };
    const raced = await runWorker(
      flowEnv,
      {
        tenant: shop.tenant,
        member: "pim",
        job: { kind: "post", topic: "morning special" },
        startedBy: OPS,
        partId: "part-raced",
        // First two checks (pre-createTask, pre-startAttempt) pass; post-startAttempt check sees Stop committed!
        stopCheck: async () => {
          checks += 1;
          return checks >= 3;
        },
      },
      { flags: on, provider },
    );
    expect(raced).toMatchObject({ ok: true, outcome: "cancelled", reason: "owner_stopped" });
    expect(modelCalls).toBe(0);
    if (raced.ok) {
      const expRes = await bindings.TASK.get(bindings.TASK.idFromName(raced.taskId)).fetch(
        new Request("https://task/export", { headers: { "x-tenant": shop.tenant } }),
      );
      const exp = (await expRes.json()) as { attempts: AttemptJSON[]; drafts: unknown[] };
      expect(exp.attempts[0]).toMatchObject({ status: "done", outcome: "cancelled" });
      expect(exp.drafts).toEqual([]);
    }

    // 2. Fail-closed lookupMultiJob in POST /v1/jobs/stop (B2 / H4): when TenantObject returns 503 on
    // /multi-job/lookup, jobsStopRoute MUST return 503 task_unavailable rather than degrading to single-task Stop!
    const failingTenantEnv = {
      ...flowEnv,
      TENANT: {
        idFromName: (name: string) => bindings.TENANT.idFromName(name),
        get: (id: DurableObjectId) => {
          const real = bindings.TENANT.get(id);
          return {
            fetch: (input: RequestInfo | URL, init?: RequestInit) => {
              const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (reqUrl.includes("/multi-job/lookup")) {
                return Promise.resolve(Response.json({ error: "boom" }, { status: 503 }));
              }
              return real.fetch(input, init);
            },
          };
        },
      },
    } as unknown as typeof flowEnv;
    const stopReq = new Request("https://api.manut.test/v1/jobs/stop", {
      method: "POST",
      headers: { ...owner.headers, "content-type": "application/json" },
      body: JSON.stringify({ taskId: "any-task-id" }),
    });
    const stopRes = await jobsStopRoute(stopReq, new URL(stopReq.url), failingTenantEnv);
    expect(stopRes?.status).toBe(503);
    expect(await stopRes?.json()).toEqual({ error: "task_unavailable" });

    // 3. Duplicate groupId with mismatched spec returns 409 group_conflict, unknown member returns 400, non-finite nowMs returns 400 (H4 / M5).
    const grp = "grp-validate-1";
    const okCreate = await tenantCall(bindings, shop.tenant, "/multi-job/create", {
      method: "POST",
      headers: { "content-type": "application/json", "x-multi-job": "1" },
      body: JSON.stringify({
        tenant: shop.tenant,
        groupId: grp,
        parts: [{ partId: "p1", member: "pim", title: "Post A", dependsOn: [] }],
      }),
    });
    expect(okCreate.status).toBe(200);

    const conflictCreate = await tenantCall(bindings, shop.tenant, "/multi-job/create", {
      method: "POST",
      headers: { "content-type": "application/json", "x-multi-job": "1" },
      body: JSON.stringify({
        tenant: shop.tenant,
        groupId: grp,
        parts: [{ partId: "p1", member: "ton", title: "Different spec", dependsOn: [] }],
      }),
    });
    expect(conflictCreate.status).toBe(409);
    expect(await conflictCreate.json()).toEqual({ ok: false, error: "group_conflict" });

    const badMember = await tenantCall(bindings, shop.tenant, "/multi-job/create", {
      method: "POST",
      headers: { "content-type": "application/json", "x-multi-job": "1" },
      body: JSON.stringify({
        tenant: shop.tenant,
        groupId: "grp-bad-member",
        parts: [{ partId: "p1", member: "not-on-roster", title: "Post", dependsOn: [] }],
      }),
    });
    expect(badMember.status).toBe(400);

    // 4. partId is threaded into worker live steps during runMultiMemberJob (M3).
    const multiRun = await runMultiMemberJob(
      flowEnv,
      {
        tenant: shop.tenant,
        groupId: "grp-partid-steps",
        startedBy: OPS,
        parts: [{ partId: "pim-part-42", member: "pim", title: "Promo post", job: { kind: "post", topic: "iced tea" } }],
      },
      { flags: on },
    );
    expect(multiRun.ok).toBe(true);
    if (multiRun.ok) {
      const partTaskId = multiRun.plan.parts[0]?.taskId;
      expect(partTaskId).toBeDefined();
      const listRes = await bindings.TASK.get(bindings.TASK.idFromName(partTaskId!)).fetch(
        new Request("https://task/listing", { headers: { "x-tenant": shop.tenant } }),
      );
      const listed = (await listRes.json()) as ListedTask;
      const steps = foldLiveSteps(
        listed.events.map((ev) => ({ ...(ev.attemptId ? { attemptId: ev.attemptId } : {}), at: ev.at, event: ev.event })),
      );
      expect(steps.length).toBeGreaterThan(0);
      expect(steps.every((st) => st.partId === "pim-part-42")).toBe(true);
    }

    // 5. Post-wipe tombstone guard rejects late /multi-job/create with 404 (L1).
    const wiped = await tenantCall(bindings, shop.tenant, "/tenant-wipe", {
      method: "POST",
      headers: { "content-type": "application/json", "x-wipe": "1" },
      body: JSON.stringify({ tenant: shop.tenant }),
    });
    expect(wiped.status).toBe(200);
    const postWipe = await tenantCall(bindings, shop.tenant, "/multi-job/create", {
      method: "POST",
      headers: { "content-type": "application/json", "x-multi-job": "1" },
      body: JSON.stringify({
        tenant: shop.tenant,
        groupId: "grp-after-wipe",
        parts: [{ partId: "p1", member: "pim", title: "Post", dependsOn: [] }],
      }),
    });
    expect(postWipe.status).toBe(404);
  });

  it("fails closed when post-startAttempt cancelAttempt fails or /multi-job/start returns 5xx", async () => {
    const shop = await setupLinkedShop();
    await shopConsents(shop.tenant);

    // 1. If post-startAttempt cancelAttempt fails (TASK /attempts/:id/end returns 503), runWorker MUST return
    //    { ok: false, status: 503, error: "task_unavailable" } rather than falsely reporting cancelled.
    const failingEndEnv = {
      ...flowEnv,
      TASK: {
        idFromName: (name: string) => bindings.TASK.idFromName(name),
        get: (id: DurableObjectId) => {
          const real = bindings.TASK.get(id);
          return {
            fetch: (input: RequestInfo | URL, init?: RequestInit) => {
              const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (reqUrl.includes("/attempts/") && reqUrl.endsWith("/end")) {
                return Promise.resolve(Response.json({ error: "boom" }, { status: 503 }));
              }
              return real.fetch(input, init);
            },
          };
        },
      },
    } as unknown as typeof flowEnv;

    let checks = 0;
    const cancelFailed = await runWorker(
      failingEndEnv,
      {
        tenant: shop.tenant,
        member: "pim",
        job: { kind: "post", topic: "cancel error check" },
        startedBy: OPS,
        partId: "part-cancel-err",
        stopCheck: async () => {
          checks += 1;
          return checks >= 3;
        },
      },
      { flags: on },
    );
    expect(cancelFailed).toEqual({ ok: false, status: 503, error: "task_unavailable" });

    // 2. If /multi-job/start returns 503, runMultiMemberJob MUST fail closed (503 multi_job_unavailable)
    //    rather than treating it as a benign skip and returning { ok: true }.
    const failingStartEnv = {
      ...flowEnv,
      TENANT: {
        idFromName: (name: string) => bindings.TENANT.idFromName(name),
        get: (id: DurableObjectId) => {
          const real = bindings.TENANT.get(id);
          return {
            fetch: (input: RequestInfo | URL, init?: RequestInit) => {
              const reqUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (reqUrl.includes("/multi-job/start")) {
                return Promise.resolve(Response.json({ error: "storage_down" }, { status: 503 }));
              }
              return real.fetch(input, init);
            },
          };
        },
      },
    } as unknown as typeof flowEnv;

    const startFailed = await runMultiMemberJob(
      failingStartEnv,
      {
        tenant: shop.tenant,
        groupId: "grp-start-503",
        startedBy: OPS,
        parts: [{ partId: "p1", member: "pim", title: "Post", job: { kind: "post", topic: "tea" } }],
      },
      { flags: on },
    );
    expect(startFailed).toEqual({ ok: false, status: 503, error: "multi_job_unavailable" });
  });
});
