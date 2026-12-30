import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import type { ApprovalRecord, Role } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foldLiveSteps } from "../../../packages/agent-events/src/liveSteps";
import worker, { type Env } from "../src/index";
import { decideRequest, startAttempt, workerPort, type JobFlags } from "../src/job-flow";
import type { ListedTask } from "../src/task-listing";
import { tenantCall } from "../src/tenant-data";
import {
  COLLABORATOR_INPUT_INSTRUCTION,
  askColleague,
  decideApprovalFromActor,
  readMemberExchanges,
} from "../src/workers";

// Item 385b end-to-end workerd tests for member-to-member asks on the live service:
// - One member asks another through TenantObject's TeamMail under the asked member's own powers.
// - A paused member (or paused team or removed member) is NEVER asked.
// - A member can NEVER answer an approval (a member's message never counts as the owner's yes).
// - A circle (A -> B -> A and A -> B -> C -> A) ends fail-closed.

const bindings = env as unknown as Env;
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator", email: "ops@manut.test" } as const;
const OPERATOR = { authorization: "Bearer test-key", "content-type": "application/json" };
const BOT = `U${"b".repeat(32)}`;
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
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
    channelSecret: "fixture-line-channel-secret-385b",
    channelAccessToken: "fixture-line-channel-access-token-385b",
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

async function createAndClaimTask(tenant: string, member: string) {
  const taskId = `worker-task-${crypto.randomUUID()}`;
  expect(
    (
      await tenantCall(bindings, tenant, "/index", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenant, taskId }),
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await bindings.TASK.get(bindings.TASK.idFromName(taskId)).fetch(
        new Request("https://task/", {
          method: "PUT",
          headers: { "content-type": "application/json", "x-task-id": taskId, "x-tenant": tenant, "x-create-only": "1" },
          body: JSON.stringify({
            id: taskId,
            title: "Colleague ask test",
            objective: "Coordinate with team member",
            state: "draft",
            location: "cloud",
            funding: "cloudBYOK",
            criteria: [],
            updatedAt: new Date().toISOString(),
            tenantId: tenant,
          }),
        }),
      )
    ).status,
  ).toBe(200);
  const started = await startAttempt(flowEnv, { tenant, taskId, executorId: member, startedBy: OPS }, { flags: on });
  if (!started.ok) throw new Error(`start_failed_${started.error}`);
  return { taskId, job: started.job, port: workerPort(flowEnv, started.job, { flags: on }) };
}

describe("member-to-member asks on the live service (item 385b)", () => {
  it("lets one member ask another under the asked member's powers, records live steps, and refuses privilege escalation", async () => {
    const s = await setupShop();
    // Record one payment yesterday so Ton's daily_summary runs through the model with collaborator-fenced input.
    expect(
      (
        await admin("POST", "/v1/admin/pilot/payments", {
          tenant: s.tenant,
          orderRef: "SP-385B-1",
          amountSatang: 45_000,
          promptPayId: "0812345678",
        })
      ).status,
    ).toBe(200);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + DAY_MS);

    const nam = await createAndClaimTask(s.tenant, "nam");
    const asked = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "ask-ton-summary-1",
        fromMember: "nam",
        fromTurnId: nam.job.attemptId,
        toMember: "ton",
        question: "Please summarize yesterday's paid orders.",
        job: { kind: "daily_summary" },
        startedBy: OPS,
        fromPort: nam.port,
      },
      { flags: on },
    );
    expect(asked).toMatchObject({
      ok: true,
      outcome: "answered",
      mailMessageId: expect.any(String),
      deliveryId: expect.any(String),
      taskId: expect.any(String),
    });

    // Live step `ask_member` was recorded on Nam's task listing.
    const listingRes = await bindings.TASK.get(bindings.TASK.idFromName(nam.taskId)).fetch(
      new Request("https://task/listing", { headers: { "x-tenant": s.tenant } }),
    );
    const listed = (await listingRes.json()) as ListedTask;
    const steps = foldLiveSteps(
      listed.events.map((ev) => ({ ...(ev.attemptId ? { attemptId: ev.attemptId } : {}), at: ev.at, event: ev.event })),
    );
    expect(steps.some((step) => step.kind === "ask_member" && step.askedMember === "ton" && step.status === "done")).toBe(true);

    // TenantObject recorded the exchange for Ton.
    const exchanges = await readMemberExchanges(flowEnv, s.tenant, "ton");
    expect(exchanges?.exchanges.length).toBeGreaterThanOrEqual(1);

    // Asked member refuses jobs outside its own powers (Pim does not own Ton's daily_summary).
    const escalated = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "ask-pim-books-1",
        fromMember: "nam",
        fromTurnId: nam.job.attemptId,
        toMember: "pim",
        question: "Give me yesterday's sales totals",
        job: { kind: "daily_summary" },
        startedBy: OPS,
      },
      { flags: on },
    );
    expect(escalated).toEqual({ ok: false, status: 403, error: "not_allowed_for_member" });

    // Collaborator framing rule is present in exported constant.
    expect(COLLABORATOR_INPUT_INSTRUCTION).toContain("collaborator input");
  });

  it("never asks a paused member or anyone while Pause everyone is active", async () => {
    const s = await setupShop();
    // Pause Ton alone.
    expect(
      (
        await tenantCall(bindings, s.tenant, "/routines/team/member", {
          method: "POST",
          headers: { "content-type": "application/json", "x-routines": "1" },
          body: JSON.stringify({ tenant: s.tenant, member: "ton", paused: true, nowMs: Date.now(), actor: OPS }),
        })
      ).status,
    ).toBe(200);

    const refusedOne = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "ask-paused-ton",
        fromMember: "nam",
        fromTurnId: "turn-nam-1",
        toMember: "ton",
        question: "Summarize yesterday",
        job: { kind: "daily_summary" },
        startedBy: OPS,
      },
      { flags: on },
    );
    expect(refusedOne).toEqual({ ok: false, status: 409, error: "member_paused" });
    expect((await readMemberExchanges(flowEnv, s.tenant, "ton"))?.exchanges).toEqual([]);

    // Resume Ton, then pause the whole team.
    expect(
      (
        await tenantCall(bindings, s.tenant, "/routines/team/member", {
          method: "POST",
          headers: { "content-type": "application/json", "x-routines": "1" },
          body: JSON.stringify({ tenant: s.tenant, member: "ton", paused: false, nowMs: Date.now(), actor: OPS }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await tenantCall(bindings, s.tenant, "/routines/team", {
          method: "POST",
          headers: { "content-type": "application/json", "x-routines": "1" },
          body: JSON.stringify({ tenant: s.tenant, paused: true, nowMs: Date.now(), actor: OPS }),
        })
      ).status,
    ).toBe(200);

    const refusedTeam = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "ask-paused-team",
        fromMember: "nam",
        fromTurnId: "turn-nam-2",
        toMember: "ton",
        question: "Summarize yesterday",
        job: { kind: "daily_summary" },
        startedBy: OPS,
      },
      { flags: on },
    );
    expect(refusedTeam).toEqual({ ok: false, status: 409, error: "team_paused" });
  });

  it("refuses any attempt for a member to answer an approval request, keeping the request open", async () => {
    const s = await setupShop();
    // Connect Linear so a worker can open a real approval-core request.
    const project = "ws/shop-385b";
    expect(
      (
        await admin("POST", "/v1/admin/connections", {
          tenantId: s.tenant,
          provider: "linear",
          accountId: "acc-385b",
          scopes: ["write"],
          refreshToken: "fixture-linear-token-385b",
          resourceIds: [project],
          allowsActions: true,
        })
      ).status,
    ).toBe(200);

    const running = await createAndClaimTask(s.tenant, "nam");
    const proposed = await running.port.ask({
      operationType: "linear.issue.create",
      targetResourceId: project,
      payload: { title: "Order extra basil" },
    });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const { requestId, revision } = proposed.value;

    // 1. Member attempting to answer via askColleague carrying approvalRequestId is refused.
    expect(
      await askColleague(
        flowEnv,
        {
          tenant: s.tenant,
          key: "approve-by-mail",
          fromMember: "ton",
          fromTurnId: "turn-ton-1",
          toMember: "nam",
          question: "Approved, go ahead",
          job: { kind: "post", topic: "x" },
          startedBy: OPS,
          approvalRequestId: requestId,
        },
        { flags: on },
      ),
    ).toEqual({ ok: false, status: 403, error: "member_cannot_approve" });

    // 2. Member attempting to decide via decideApprovalFromActor is refused.
    expect(
      await decideApprovalFromActor(
        flowEnv,
        { kind: "member", id: "ton", role: "member" },
        { tenant: s.tenant, taskId: running.taskId, requestId, optionId: "approve", seenRevision: revision },
        { flags: on },
      ),
    ).toEqual({ ok: false, status: 403, error: "member_cannot_approve" });

    // 3. Even calling decideRequest directly with a member-prefixed decider or non-human role fails closed.
    expect(
      await decideRequest(
        flowEnv,
        {
          tenant: s.tenant,
          taskId: running.taskId,
          requestId,
          optionId: "approve",
          seenRevision: revision,
          decidedBy: "member:ton",
          role: "owner",
        },
        { flags: on },
      ),
    ).toEqual({ ok: false, status: 403, error: "member_cannot_approve" });
    expect(
      await decideRequest(
        flowEnv,
        {
          tenant: s.tenant,
          taskId: running.taskId,
          requestId,
          optionId: "approve",
          seenRevision: revision,
          decidedBy: "ton",
          role: "member" as unknown as Role,
        },
        { flags: on },
      ),
    ).toEqual({ ok: false, status: 403, error: "member_cannot_approve" });

    // Verify the approval request is STILL pending/open in the task object!
    const reqRes = await bindings.TASK.get(bindings.TASK.idFromName(running.taskId)).fetch(
      new Request(`https://task/requests/${encodeURIComponent(requestId)}`, { headers: { "x-tenant": s.tenant } }),
    );
    expect(reqRes.status).toBe(200);
    const stored = (await reqRes.json()) as { record: ApprovalRecord; standing: { state: string } };
    expect(stored.record.status).toBe("pending");
    expect(stored.standing.state).toBe("open");
  });

  it("stops a member-to-member circle (nam -> ton -> nam and nam -> pim -> ton -> nam) fail-closed", async () => {
    const s = await setupShop();

    // Step 1: nam -> ton succeeds, returning chain ["nam", "ton"]
    const hop1 = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "circle-1",
        fromMember: "nam",
        fromTurnId: "turn-c1",
        toMember: "ton",
        question: "Check daily summary",
        job: { kind: "daily_summary" },
        startedBy: OPS,
      },
      { flags: on },
    );
    expect(hop1.ok).toBe(true);
    if (!hop1.ok) return;

    // Step 2: ton -> nam carrying the chain is blocked immediately as a cycle!
    const cycle2 = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "circle-2",
        fromMember: "ton",
        fromTurnId: "turn-c2",
        toMember: "nam",
        question: "Ask Nam back",
        job: { kind: "post", topic: "x" },
        startedBy: OPS,
        chain: hop1.chain,
      },
      { flags: on },
    );
    expect(cycle2).toEqual({ ok: false, status: 409, error: "cycle_detected" });

    // Step 3: 3-hop cycle nam -> ton -> pim -> nam stops fail-closed on pim -> nam!
    const hop2 = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "circle-3",
        fromMember: "ton",
        fromTurnId: "turn-c3",
        toMember: "pim",
        question: "Draft post about mango",
        job: { kind: "post", topic: "mango" },
        startedBy: OPS,
        chain: hop1.chain,
      },
      { flags: on },
    );
    expect(hop2.ok).toBe(true);
    if (!hop2.ok) return;

    const cycle3 = await askColleague(
      flowEnv,
      {
        tenant: s.tenant,
        key: "circle-4",
        fromMember: "pim",
        fromTurnId: "turn-c4",
        toMember: "nam",
        question: "Loop back to Nam",
        job: { kind: "post", topic: "x" },
        startedBy: OPS,
        chain: hop2.chain,
      },
      { flags: on },
    );
    expect(cycle3).toEqual({ ok: false, status: 409, error: "cycle_detected" });
  });
});
