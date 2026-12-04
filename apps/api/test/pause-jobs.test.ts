import { adminFetch, trustedTaskPut } from "./authenticated-fixtures";
import { env } from "cloudflare:test";
import type { ApprovalRecord, Standing } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/index";
import type { AuditEntry } from "../src/audit-log";
import { decideRequest, startAttempt, workerPort, type Job, type JobFlags } from "../src/job-flow";
import { routineWrite } from "../src/routine-setup";
import type { ActionProposalJSON, AttemptJSON } from "../src/task-object";
import { tenantCall } from "../src/tenant-data";
import { STAND_IN_MODEL, StandInWorker, type Script } from "./stand-in-worker";

// Pause everyone stops a running job at its next safe point (item 239; docs/runtime-adapter.md, "Pause everyone's
// words"; docs/connected-writes.md, "Row 239"), in real workerd against the real objects. The rule under test: a pause
// ends a running attempt at the worker's next call to its port, and never cancels or answers a request waiting for the
// owner, and resuming starts nothing that was stopped or that waits on a request.
//
// The global fetch answers 599 for the whole file, so nothing here reaches a network: Linear is only ever the stub.

const bindings = env as unknown as Env;
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const VAULT_TOKEN = "linear-vault-token-for-the-pause";
const PROJECT = "ws/shop-issues";
const SCRIPT: Script = { issue: { projectId: PROJECT, title: "Late parcel", description: "Customer still waiting." } };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });

let counter = 0;
const fresh = (label: string) => `${label}-${Date.now()}-${counter++}`;

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

function linearStub() {
  const calls: unknown[] = [];
  const fetchImpl = async (_url: string, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body ?? "null")));
    return Response.json({ data: { issueCreate: { success: true, issue: { id: "lin-9", identifier: "SHOP-9",
      title: SCRIPT.issue.title, url: "https://linear.app/shop/issue/SHOP-9" } } } });
  };
  return { calls, fetchImpl };
}

type Shop = { tenant: string; taskId: string };

/// A shop with consent given, one task, and a Linear connection whose grant covers the project, as job-flow.test.ts has.
async function shop(): Promise<Shop> {
  const tenant = fresh("pause:shop");
  const taskId = fresh("pause-task");
  expect((await tenantCall(bindings, tenant, "/consent", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenant, cloudWork: true }) })).status).toBe(200);
  expect((await tenantCall(bindings, tenant, "/index", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenant, taskId }) })).status).toBe(200);
  expect((await trustedTaskPut(taskId, { id: taskId, title: "Late parcel", objective: "File an issue.", state: "draft",
    location: "cloud", funding: "cloudBYOK", criteria: [], updatedAt: new Date().toISOString() }, tenant)).status).toBe(200);
  const stored = await adminFetch("https://api.manut.test/v1/admin/connections", { method: "POST",
    headers: { authorization: "Bearer test-key", "content-type": "application/json" },
    body: JSON.stringify({ tenantId: tenant, provider: "linear", accountId: "workspace-shop", scopes: ["write"],
      refreshToken: VAULT_TOKEN, resourceIds: [PROJECT], allowsActions: true }) });
  expect(stored.status).toBe(200);
  return { tenant, taskId };
}

async function job(s: Shop): Promise<Job> {
  const started = await startAttempt(flowEnv, { tenant: s.tenant, taskId: s.taskId, executorId: "nam" }, { flags: on });
  if (!started.ok) throw new Error(`attempt_not_started_${started.error}`);
  return started.job;
}

/// Pause everyone, or resume, as the routes write it (routines.ts `pauseTeam`).
async function team(s: Shop, paused: boolean) {
  const response = await routineWrite(bindings, s.tenant, "/routines/team",
    { paused, nowMs: Date.now(), actor: { kind: "owner", id: "owner-phone-1" } });
  expect(response?.status).toBe(200);
}

function task(s: Shop) {
  return bindings.TASK.get(bindings.TASK.idFromName(s.taskId));
}

async function exported(s: Shop) {
  const response = await task(s).fetch(new Request("https://task/export", { headers: { "x-tenant": s.tenant } }));
  expect(response.status).toBe(200);
  return (await response.json()) as { attempts: AttemptJSON[]; actions: ActionProposalJSON[]; requests: ApprovalRecord[] };
}

async function request(s: Shop, requestId: string) {
  const response = await task(s).fetch(new Request(`https://task/requests/${requestId}`,
    { headers: { "x-tenant": s.tenant } }));
  expect(response.status).toBe(200);
  return (await response.json()) as { record: ApprovalRecord; standing: Standing };
}

async function audit(s: Shop) {
  const response = await tenantCall(bindings, s.tenant, `/audit?tenant=${encodeURIComponent(s.tenant)}&limit=200`);
  const { entries } = (await response.json()) as { entries: AuditEntry[] };
  return entries.reverse().map(({ id: _id, at: _at, ...said }) => said);
}

const owner = (s: Shop, requestId: string) => ({ tenant: s.tenant, taskId: s.taskId, requestId, optionId: "approve",
  seenRevision: 1, decidedBy: "owner-phone-1", role: "owner" as const });

describe("Pause everyone and a running job", () => {
  it("stops a running job at its next call to its port, and nothing it does after that goes through", async () => {
    const s = await shop();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on });
    expect(await port.report([{ type: "turnStarted" }])).toEqual({ ok: true, value: { stored: 1 } });

    await team(s, true);
    // The model call it was about to make is its next safe point: the attempt ends there, and no model is called.
    expect(await port.callModel({ model: STAND_IN_MODEL, system: "s", messages: [{ role: "user", content: "hi" }],
      maxOutputTokens: 50 })).toEqual({ ok: false, error: "team_paused", ended: true });
    // Ended is ended: no draft, no ask, no report, whatever the worker tries next.
    expect(await port.draft({ member: "nam", job: "reply", text: "a reply" }))
      .toEqual({ ok: false, error: "stale_attempt", ended: true });
    expect(await port.ask({ operationType: "linear.issue.create", targetResourceId: PROJECT, payload: { title: "t" } }))
      .toEqual({ ok: false, error: "stale_attempt", ended: true });
    expect(await port.heartbeat()).toEqual({ ok: false, error: "stale_attempt", ended: true });

    const after = await exported(s);
    expect(after.attempts).toEqual([expect.objectContaining({ id: j.attemptId, status: "done", outcome: "cancelled",
      reason: "team_paused" })]);
    expect(after.requests).toEqual([]);
    expect((await audit(s)).filter((entry) => entry.action === "attempt.ended")).toEqual([
      { actor: { kind: "system" }, action: "attempt.ended", subject: { taskId: s.taskId, attemptId: j.attemptId },
        outcome: "cancelled", reason: "team_paused" },
    ]);
  });

  it("never cancels or answers a request waiting for the owner, and stops the job once it is settled", async () => {
    const s = await shop();
    const linear = linearStub();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on, fetchImpl: linear.fetchImpl });
    const worker = new StandInWorker(port, SCRIPT);
    expect(await worker.start()).toEqual({ asked: true, requestId: expect.any(String) });
    const requestId = worker.requestId!;

    await team(s, true);
    // The worker reads how its request stands while everyone is paused: the read goes through, the request is still
    // open, and the attempt still runs, since ending it would supersede the request.
    expect(await worker.resume()).toEqual({ waiting: "decision" });
    expect(await port.heartbeat()).toEqual({ ok: true, value: { leaseUntil: expect.any(Number) } });
    expect((await request(s, requestId)).record.status).toBe("pending");
    expect((await request(s, requestId)).standing).toEqual({ state: "open", reason: "waiting" });
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ id: j.attemptId, status: "active" })]);
    expect(linear.calls).toHaveLength(0);
    expect((await audit(s)).some((entry) => entry.action === "approval.superseded")).toBe(false);

    // The owner's own decision is theirs to make while paused, and it sends once, as it always does.
    expect(await decideRequest(flowEnv, owner(s, requestId), { flags: on, fetchImpl: linear.fetchImpl }))
      .toMatchObject({ ok: true, action: "confirmed" });
    expect(linear.calls).toHaveLength(1);

    // Settled, nothing waits any more, so the worker's next call is its safe point.
    expect(await port.outcome(requestId)).toEqual({ ok: false, error: "team_paused", ended: true });
    const after = await exported(s);
    expect(after.attempts).toEqual([expect.objectContaining({ outcome: "cancelled", reason: "team_paused" })]);
    expect(after.requests).toEqual([expect.objectContaining({ status: "decided" })]);
    expect(linear.calls).toHaveLength(1);
  });

  it("keeps a job that stopped to wait for the owner waiting, and resuming runs nothing", async () => {
    const s = await shop();
    const linear = linearStub();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on, fetchImpl: linear.fetchImpl });
    const worker = new StandInWorker(port, SCRIPT);
    await worker.start();
    await team(s, true);
    // Waiting for the owner ends the attempt the worker's own way, which keeps its request open.
    expect(await port.waitForOwner()).toEqual({ ok: true, value: { outcome: "awaiting_owner" } });
    expect((await request(s, worker.requestId!)).record.status).toBe("pending");

    await team(s, false);
    // Resuming wrote the team and nothing else: no attempt was started, the request still waits, nothing was sent.
    const after = await exported(s);
    expect(after.attempts).toEqual([expect.objectContaining({ id: j.attemptId, outcome: "awaiting_owner" })]);
    expect(after.requests).toEqual([expect.objectContaining({ status: "pending" })]);
    expect(linear.calls).toHaveLength(0);
    expect((await audit(s)).filter((entry) => entry.action === "attempt.started")).toHaveLength(1);
  });

  it("starts no attempt while paused, and a job it stopped stays stopped after Resume everyone", async () => {
    const s = await shop();
    const j = await job(s);
    await team(s, true);
    expect(await startAttempt(flowEnv, { tenant: s.tenant, taskId: s.taskId, executorId: "pim" }, { flags: on }))
      .toEqual({ ok: false, status: 409, error: "team_paused" });
    expect(await workerPort(flowEnv, j, { flags: on }).heartbeat())
      .toEqual({ ok: false, error: "team_paused", ended: true });

    await team(s, false);
    // The stopped attempt stays ended: its worker's next call is refused as an ended attempt's, not let through again.
    expect(await workerPort(flowEnv, j, { flags: on }).heartbeat())
      .toEqual({ ok: false, error: "stale_attempt", ended: true });
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ id: j.attemptId, outcome: "cancelled" })]);
  });

  it("lets a pause's end through only as a cancellation", async () => {
    const s = await shop();
    const j = await job(s);
    for (const body of [{ outcome: "failed", unlessWaiting: true }, { outcome: "cancelled", unlessWaiting: false },
      { outcome: "cancelled", unlessWaiting: "yes" }]) {
      const response = await task(s).fetch(new Request(`https://task/attempts/${j.attemptId}/end`, { method: "POST",
        headers: { "x-tenant": s.tenant, "x-control": "1", "content-type": "application/json" },
        body: JSON.stringify(body) }));
      expect(response.status).toBe(400);
    }
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ status: "active" })]);
  });
});
