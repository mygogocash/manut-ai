import { adminFetch, trustedTaskPut } from "./authenticated-fixtures";
import { env, runInDurableObject } from "cloudflare:test";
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
  return (await response.json()) as { attempts: AttemptJSON[]; actions: ActionProposalJSON[]; requests: ApprovalRecord[];
    drafts: unknown[] };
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

  it("lets a job waiting for the owner only read while paused: every step that acts is refused", async () => {
    const s = await shop();
    const linear = linearStub();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on, fetchImpl: linear.fetchImpl });
    const worker = new StandInWorker(port, SCRIPT);
    await worker.start();
    const requestId = worker.requestId!;
    const before = await request(s, requestId);

    await team(s, true);
    // Each step that would spend, ask, write or touch a site is refused, and none of them ends the attempt, since that
    // would supersede the request: a new request B is never opened to renew the wait.
    const paused = { ok: false, error: "team_paused" };
    expect(await port.callModel({ model: STAND_IN_MODEL, system: "s", messages: [{ role: "user", content: "hi" }],
      maxOutputTokens: 50 })).toEqual(paused);
    expect(await port.ask({ operationType: "linear.issue.create", targetResourceId: PROJECT,
      payload: { title: "Another" } })).toEqual(paused);
    expect(await port.askSubmit({} as never)).toEqual(paused);
    expect(await port.askBooks("2026-11")).toEqual(paused);
    expect(await port.draft({ member: "nam", job: "reply", text: "a reply" })).toEqual(paused);
    expect(await port.report([{ type: "turnStarted" }])).toEqual(paused);
    expect(await port.signIn("sign-in-1", "outpost-1")).toEqual(paused);
    expect(await port.signInBroken("sign-in-1")).toEqual(paused);
    expect(await port.browserStep({ kind: "read", outpostId: "outpost-1", url: "https://example.com" } as never))
      .toEqual(paused);
    // A write step carries out only what the owner approved, and this request is not approved.
    expect(await port.browserStep({ kind: "submit", outpostId: "outpost-1", requestId, revision: 1 } as never))
      .toEqual({ ok: false, error: "request_not_found" });
    // Reads go on.
    expect(await port.heartbeat()).toEqual({ ok: true, value: { leaseUntil: expect.any(Number) } });
    expect(await port.outcome(requestId)).toMatchObject({ ok: true, value: { standing: "open", action: "proposed" } });

    // The request is exactly as it was, the attempt still runs, nothing was sent and nothing more was asked.
    expect(await request(s, requestId)).toEqual(before);
    const after = await exported(s);
    expect(after.attempts).toEqual([expect.objectContaining({ id: j.attemptId, status: "active" })]);
    expect(after.requests).toEqual([expect.objectContaining({ status: "pending" })]);
    expect(after.actions).toHaveLength(1);
    expect(linear.calls).toHaveLength(0);
    expect((await audit(s)).filter((entry) => entry.action === "approval.requested")).toHaveLength(1);
  });

  it("does not let a request stored as pending after its expiry keep a paused job acting", async () => {
    const s = await shop();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on });
    const worker = new StandInWorker(port, SCRIPT);
    await worker.start();
    const requestId = worker.requestId!;
    // Past its time, but still written as pending, as a request nobody has read since it lapsed is.
    await runInDurableObject(task(s), async (_instance, state) => {
      const record = await state.storage.get<ApprovalRecord>(`request:${requestId}`);
      await state.storage.put(`request:${requestId}`,
        { ...record!, request: { ...record!.request, expiresAt: Date.now() - 1 } });
    });
    expect((await request(s, requestId)).record.status).toBe("pending");

    await team(s, true);
    // It still holds the attempt (ending it would write over the request), but it holds it only for reads.
    expect(await port.callModel({ model: STAND_IN_MODEL, system: "s", messages: [{ role: "user", content: "hi" }],
      maxOutputTokens: 50 })).toEqual({ ok: false, error: "team_paused" });
    expect(await port.ask({ operationType: "linear.issue.create", targetResourceId: PROJECT,
      payload: { title: "Another" } })).toEqual({ ok: false, error: "team_paused" });
    expect(await port.draft({ member: "nam", job: "reply", text: "a reply" })).toEqual({ ok: false, error: "team_paused" });
    const after = await exported(s);
    expect(after.requests).toEqual([expect.objectContaining({ status: "pending" })]);
    expect(after.actions).toHaveLength(1);
    expect(after.drafts).toEqual([]);
  });

  it("sends an action approved while paused once from the worker's read, then stops the job", async () => {
    const s = await shop();
    const linear = linearStub();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on, fetchImpl: linear.fetchImpl });
    const worker = new StandInWorker(port, SCRIPT);
    await worker.start();
    const requestId = worker.requestId!;

    await team(s, true);
    // The owner approves while paused, and the process that would have begun the send stops right after the decision
    // is recorded: the decision is written straight to the task object, and nothing is sent.
    const decided = await task(s).fetch(new Request(`https://task/requests/${requestId}/decision`, { method: "POST",
      headers: { "x-tenant": s.tenant, "content-type": "application/json" },
      body: JSON.stringify({ optionId: "approve", seenRevision: 1, decidedBy: "owner-phone-1", role: "owner" }) }));
    expect(decided.status).toBe(200);
    expect(linear.calls).toHaveLength(0);
    // Approved and not begun, it holds the attempt: anything new is still refused.
    expect(await port.draft({ member: "nam", job: "reply", text: "a reply" })).toEqual({ ok: false, error: "team_paused" });

    // The worker's read begins the send the owner approved, once.
    expect(await port.outcome(requestId)).toMatchObject({ ok: true, value: { approved: true, action: "confirmed" } });
    expect(linear.calls).toHaveLength(1);
    // Begun, nothing holds the attempt: its next step is its safe point.
    expect(await port.heartbeat()).toEqual({ ok: false, error: "team_paused", ended: true });
    expect(await port.outcome(requestId)).toEqual({ ok: false, error: "stale_attempt", ended: true });
    expect(linear.calls).toHaveLength(1);
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ id: j.attemptId, outcome: "cancelled",
      reason: "team_paused" })]);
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

// The redesign's "Pause or remove one member": the owner pausing one member is Pause everyone's hold for that member alone
// (routine-store.ts `pauseHold`), so its running job stops at the same safe point, its waiting request is neither cancelled
// nor answered, and nothing new starts for it, while another member's job goes on.
describe("Pausing one member and a running job", () => {
  async function member(s: Shop, name: string, paused: boolean) {
    const response = await routineWrite(bindings, s.tenant, "/routines/team/member",
      { member: name, paused, nowMs: Date.now(), actor: { kind: "owner", id: "owner-phone-1" } });
    expect(response?.status).toBe(200);
  }

  it("stops that member's running job at its next safe point, and leaves another member's job running", async () => {
    const s = await shop();
    const nams = await job(s);
    // Pim's job is in a shop of its own with Nam paused there too, so its attempt is the only one on its task.
    const s2 = await shop();
    const pims = await startAttempt(flowEnv, { tenant: s2.tenant, taskId: s2.taskId, executorId: "pim" }, { flags: on });
    if (!pims.ok) throw new Error(pims.error);

    await member(s, "nam", true);
    await member(s2, "nam", true);
    expect(await workerPort(flowEnv, nams, { flags: on }).callModel({ model: STAND_IN_MODEL, system: "s",
      messages: [{ role: "user", content: "hi" }], maxOutputTokens: 50 })).toEqual({ ok: false, error: "member_paused", ended: true });
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ id: nams.attemptId, outcome: "cancelled",
      reason: "member_paused" })]);
    // Pim is not paused: its job's next step goes through.
    expect(await workerPort(flowEnv, pims.job, { flags: on }).heartbeat()).toEqual({ ok: true, value: { leaseUntil: expect.any(Number) } });
    // Nothing new starts for Nam while paused, and it starts again once Nam is resumed.
    expect(await startAttempt(flowEnv, { tenant: s.tenant, taskId: s.taskId, executorId: "nam" }, { flags: on }))
      .toEqual({ ok: false, status: 409, error: "member_paused" });
    await member(s, "nam", false);
    expect((await startAttempt(flowEnv, { tenant: s.tenant, taskId: s.taskId, executorId: "nam" }, { flags: on })).ok).toBe(true);
  });

  it("never cancels or answers the member's request waiting for the owner, which the owner still decides", async () => {
    const s = await shop();
    const linear = linearStub();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on, fetchImpl: linear.fetchImpl });
    const worker = new StandInWorker(port, SCRIPT);
    expect(await worker.start()).toEqual({ asked: true, requestId: expect.any(String) });
    const requestId = worker.requestId!;

    await member(s, "nam", true);
    expect(await worker.resume()).toEqual({ waiting: "decision" });
    expect((await request(s, requestId)).record.status).toBe("pending");
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ id: j.attemptId, status: "active" })]);
    // A step that acts is refused while the member is held, as under Pause everyone, and names the member's pause.
    expect(await port.draft({ member: "nam", job: "reply", text: "a reply" })).toEqual({ ok: false, error: "member_paused" });
    expect((await audit(s)).some((entry) => entry.action === "approval.superseded")).toBe(false);

    expect(await decideRequest(flowEnv, owner(s, requestId), { flags: on, fetchImpl: linear.fetchImpl }))
      .toMatchObject({ ok: true, action: "confirmed" });
    expect(linear.calls).toHaveLength(1);
    expect(await port.outcome(requestId)).toEqual({ ok: false, error: "member_paused", ended: true });
  });
});

// Item 359b (docs/decisions/359-team-pages.md): removing one member holds that member in `pauseHold` as `member_off`,
// so a running job of theirs stops at its next safe point (`outcome: "cancelled", reason: "member_off"`), other members
// and non-roster executors keep running, a pending request waiting for item 373's withdrawal is never overwritten with
// `attempt_ended`, and an already-approved action before removal finishes its one-use send without stranding.
describe("Removing one member and a running job (item 359b)", () => {
  async function remove(s: Shop, name: string) {
    const ownerAuth = { owner: "owner-session" };
    const actor = { kind: "owner", id: "owner-session" };
    const opened = await routineWrite(bindings, s.tenant, "/routines/team/removal",
      { member: name, shopName: "Pause Shop", ...ownerAuth });
    expect(opened?.status).toBe(200);
    const { request: approval } = (await opened!.json()) as { request: { id: string; revision: number } };
    const decided = await routineWrite(bindings, s.tenant, "/routines/team/removal/decision",
      { approval: approval.id, seenRevision: approval.revision, approve: true, ...ownerAuth });
    expect(decided?.status).toBe(200);
    const response = await routineWrite(bindings, s.tenant, "/routines/team/remove",
      { member: name, approval: approval.id, ...ownerAuth, actor });
    expect(response?.status).toBe(200);
  }

  async function add(s: Shop, name: string) {
    const response = await routineWrite(bindings, s.tenant, "/routines/team/add",
      { member: name, actor: { kind: "owner", id: "owner-session" } });
    expect(response?.status).toBe(200);
  }

  it("stops the removed member's running job at its next safe point, leaves another member and non-roster executor running, and blocks new starts until re-added", async () => {
    const s = await shop();
    const nams = await job(s);
    const s2 = await shop();
    const pims = await startAttempt(flowEnv, { tenant: s2.tenant, taskId: s2.taskId, executorId: "pim" }, { flags: on });
    if (!pims.ok) throw new Error(pims.error);
    const s3 = await shop();
    const standIn = await startAttempt(flowEnv, { tenant: s3.tenant, taskId: s3.taskId, executorId: "stand-in" }, { flags: on });
    if (!standIn.ok) throw new Error(standIn.error);

    await remove(s, "nam");
    await remove(s2, "nam");
    await remove(s3, "nam");

    expect(await workerPort(flowEnv, nams, { flags: on }).callModel({ model: STAND_IN_MODEL, system: "s",
      messages: [{ role: "user", content: "hi" }], maxOutputTokens: 50 })).toEqual({ ok: false, error: "member_off", ended: true });
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ id: nams.attemptId, outcome: "cancelled",
      reason: "member_off" })]);
    expect(await audit(s)).toContainEqual(expect.objectContaining({ action: "attempt.ended",
      subject: { taskId: s.taskId, attemptId: nams.attemptId }, outcome: "cancelled", reason: "member_off" }));

    // Pim and a non-roster executor are unaffected by Nam's removal.
    expect(await workerPort(flowEnv, pims.job, { flags: on }).heartbeat()).toEqual({ ok: true, value: { leaseUntil: expect.any(Number) } });
    expect(await workerPort(flowEnv, standIn.job, { flags: on }).heartbeat()).toEqual({ ok: true, value: { leaseUntil: expect.any(Number) } });

    // Starting a new attempt for Nam is refused with 409 member_off until Nam is added back.
    expect(await startAttempt(flowEnv, { tenant: s.tenant, taskId: s.taskId, executorId: "nam" }, { flags: on }))
      .toEqual({ ok: false, status: 409, error: "member_off" });
    await add(s, "nam");
    expect((await startAttempt(flowEnv, { tenant: s.tenant, taskId: s.taskId, executorId: "nam" }, { flags: on })).ok).toBe(true);
  });

  it("refuses acting steps while a request still waits before withdrawal, and never strands an already-approved action", async () => {
    const s = await shop();
    const linear = linearStub();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on, fetchImpl: linear.fetchImpl });
    const worker = new StandInWorker(port, SCRIPT);
    expect(await worker.start()).toEqual({ asked: true, requestId: expect.any(String) });
    const requestId = worker.requestId!;

    // Owner approves the request just before removal, without the dispatch having begun yet.
    const decided = await task(s).fetch(new Request(`https://task/requests/${requestId}/decision`, { method: "POST",
      headers: { "x-tenant": s.tenant, "content-type": "application/json" },
      body: JSON.stringify({ optionId: "approve", seenRevision: 1, decidedBy: "owner-phone-1", role: "owner" }) }));
    expect(decided.status).toBe(200);
    expect(linear.calls).toHaveLength(0);

    await remove(s, "nam");

    // Acting steps are refused as member_off without stranding the approved action.
    expect(await port.draft({ member: "nam", job: "reply", text: "a reply" })).toEqual({ ok: false, error: "member_off" });
    // Reading outcome completes the already-approved one-use send, then the very next step ends the attempt as member_off.
    expect(await port.outcome(requestId)).toMatchObject({ ok: true, value: { approved: true, action: "confirmed" } });
    expect(linear.calls).toHaveLength(1);
    expect(await port.heartbeat()).toEqual({ ok: false, error: "member_off", ended: true });
    expect((await exported(s)).attempts).toEqual([expect.objectContaining({ id: j.attemptId, outcome: "cancelled",
      reason: "member_off" })]);
  });

  it("refuses acting steps with member_off before item 373's sweep reaches a pending request without overwriting it as attempt_ended", async () => {
    const s = await shop();
    const linear = linearStub();
    const j = await job(s);
    const port = workerPort(flowEnv, j, { flags: on, fetchImpl: linear.fetchImpl });
    const worker = new StandInWorker(port, SCRIPT);
    expect(await worker.start()).toEqual({ asked: true, requestId: expect.any(String) });
    const requestId = worker.requestId!;

    await remove(s, "nam");
    // Before withdrawal runs, acting steps are refused as member_off and the request is NOT overwritten as attempt_ended.
    expect(await port.draft({ member: "nam", job: "reply", text: "a reply" })).toEqual({ ok: false, error: "member_off" });
    expect((await request(s, requestId)).record.status).toBe("pending");
    expect((await audit(s)).some((entry) => entry.action === "approval.superseded")).toBe(false);
  });
});
