import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import type { JobFlags } from "../src/job-flow";
import { standInProvider, type ModelProvider } from "../src/model-provider";
import type { AttemptJSON } from "../src/task-object";
import { credStub, tenantCall } from "../src/tenant-data";
import { readMultiMemberJob, runMultiMemberJob, stopMultiMemberJob } from "../src/workers";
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
    flowEnv as Env,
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
    expect(second).toMatchObject({ ok: true, groupId, cancelledParts: [], cancelledTasks: [] });
  });
});
