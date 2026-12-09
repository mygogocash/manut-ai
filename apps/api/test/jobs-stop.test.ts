import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startAttempt, workerPort, type JobFlags, type WorkerPort } from "../src/job-flow";
import type { AttemptJSON, TaskDocJSON } from "../src/task-object";
import { adminFetch } from "./authenticated-fixtures";
import {
  asSession,
  auditEntries,
  bindings,
  call,
  decide,
  joinHelper,
  linkedOwner,
  setFlags,
  setupShop,
  shopConsents,
  shopTask,
  signIn,
  storedRequest,
  stubLine,
  taskStub,
  type Owner,
  type Shop,
} from "./people-fixtures";

// The owner stopping a member's running job (item 238e; docs/connected-writes.md, 4; docs/pilot-api.md, "Stopping a
// job"), through the real Worker and objects in workerd: `POST /v1/jobs/stop` with exactly `{ taskId }` ends the task's
// newest live attempt through `cancelAttempt`, with the owner's linked account as actor. The worker's next call to its port
// answers `ended`, a request it asked closes superseded by approval-core's own rule, a draft after the stop is refused, a
// job waiting for the owner keeps its request open, a helper is refused, and another shop's task is not found. The global
// fetch answers 599 to everything but LINE, so a stop that tried to send anything would show, and none does.

const STOP = "/v1/jobs/stop";
const PROJECT = "ws/shop-stock";
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as typeof bindings & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });

let line: ReturnType<typeof stubLine>;

beforeEach(async () => {
  line = stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Job = { shop: Shop; owner: Owner; taskId: string; attemptId: string; port: WorkerPort };

/// A pilot shop with its linked owner, consent to cloud work, a Linear connection a worker may ask to write through, and
/// one member's job running on a task of the shop's.
async function runningJob(): Promise<Job> {
  const shop = await setupShop();
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  const connected = await adminFetch("https://api.manut.test/v1/admin/connections", { method: "POST",
    headers: { authorization: "Bearer test-key", "content-type": "application/json" },
    body: JSON.stringify({ tenantId: shop.tenant, provider: "linear", accountId: "workspace-stop", scopes: ["write"],
      refreshToken: "linear-vault-token-stop", resourceIds: [PROJECT], allowsActions: true }) });
  expect(connected.status).toBe(200);
  const taskId = await shopTask(shop.tenant);
  const started = await startAttempt(flowEnv, { tenant: shop.tenant, taskId, executorId: "stand-in" }, { flags: on });
  if (!started.ok) throw new Error(`attempt_not_started_${started.error}`);
  return { shop, owner, taskId, attemptId: started.job.attemptId, port: workerPort(flowEnv, started.job, { flags: on }) };
}

async function asks(port: WorkerPort): Promise<string> {
  const asked = await port.ask({ operationType: "linear.issue.create", targetResourceId: PROJECT,
    payload: { title: "Restock jasmine gift sets" } });
  if (!asked.ok) throw new Error(`not_asked_${asked.error}`);
  return asked.value.requestId;
}

function stop(headers: { authorization?: string }, body: unknown) {
  return asSession<{ taskId?: string; attemptId?: string; superseded?: number; error?: string }>(headers, "POST", STOP,
    body);
}

async function taskExport(tenant: string, taskId: string) {
  const response = await taskStub(taskId).fetch(new Request("https://task/export", { headers: { "x-tenant": tenant } }));
  expect(response.status).toBe(200);
  return (await response.json()) as { task: TaskDocJSON; attempts: AttemptJSON[] };
}

describe("the owner stopping a running job", () => {
  it("ends the newest attempt as the owner, and the worker can do nothing more", async () => {
    const j = await runningJob();
    const before = (await taskExport(j.shop.tenant, j.taskId)).task;

    expect(await stop(j.owner.headers, { taskId: j.taskId })).toEqual({ status: 200,
      body: { taskId: j.taskId, attemptId: j.attemptId, superseded: 0, keep: "fenced" } });

    // The worker's next call to its port tells it the attempt has ended, so it stops there.
    expect(await j.port.heartbeat()).toEqual({ ok: false, error: "stale_attempt", ended: true });
    expect(await j.port.report([{ type: "turnStarted" }])).toEqual({ ok: false, error: "stale_attempt", ended: true });
    // A draft the model call already on its way would have made is refused.
    expect(await j.port.draft({ member: "nam", job: "reply", text: "Restocked tomorrow.",
      about: { messageId: "msg-0000001-000-0a1b2c3d" }, send: { answer: "draft_only", kind: "reply" } }))
      .toEqual({ ok: false, error: "stale_attempt", ended: true });

    const after = await taskExport(j.shop.tenant, j.taskId);
    expect(after.attempts).toEqual([expect.objectContaining({ id: j.attemptId, status: "done", outcome: "cancelled" })]);
    // The task itself stays as it was: the same state and revision, nothing settled, so the job can run again.
    expect(after.task).toMatchObject({ state: before.state, rev: before.rev });
    // The log names the owner's linked account.
    expect((await auditEntries(j.shop.tenant)).filter((entry) => entry.action === "attempt.ended")).toEqual([
      { id: expect.any(String), at: expect.any(String), actor: { kind: "owner", id: j.owner.accountId },
        action: "attempt.ended", subject: { taskId: j.taskId, attemptId: j.attemptId }, outcome: "cancelled" },
    ]);

    // A second stop finds nothing running.
    expect(await stop(j.owner.headers, { taskId: j.taskId })).toEqual({ status: 409, body: { error: "not_running" } });
    // Nothing left the API but the setup's own calls.
    expect(line.outbound()).toEqual([]);
  });

  it("closes a request the job asked as superseded, by approval-core's rule, and decides none", async () => {
    const j = await runningJob();
    const requestId = await asks(j.port);

    expect(await stop(j.owner.headers, { taskId: j.taskId })).toEqual({ status: 200,
      body: { taskId: j.taskId, attemptId: j.attemptId, superseded: 1, keep: "fenced" } });
    const stored = await storedRequest(j.shop.tenant, j.taskId, requestId);
    // The record was never decided: it stands superseded because the attempt that asked has ended.
    expect(stored.record.status).not.toBe("decided");
    expect(await decide(j.owner.headers, requestId, { optionId: "approve", seenRevision: 1 })).toMatchObject({
      status: 409, body: { error: "superseded", result: { refused: "superseded", reason: "attempt_ended" } } });
    const logged = (await auditEntries(j.shop.tenant)).filter((entry) => entry.action === "approval.superseded");
    expect(logged).toEqual([expect.objectContaining({ actor: { kind: "system" }, outcome: "superseded",
      reason: "attempt_ended", subject: { taskId: j.taskId, attemptId: j.attemptId, requestId, actionId: requestId } })]);
  });

  it("leaves a job waiting for the owner alone, its request open", async () => {
    const j = await runningJob();
    const requestId = await asks(j.port);
    expect(await j.port.waitForOwner()).toEqual({ ok: true, value: { outcome: "awaiting_owner" } });

    expect(await stop(j.owner.headers, { taskId: j.taskId })).toEqual({ status: 409, body: { error: "not_running" } });
    const stand = await taskStub(j.taskId).fetch(new Request(`https://task/requests/${requestId}`,
      { headers: { "x-tenant": j.shop.tenant } }));
    expect(((await stand.json()) as { standing: unknown }).standing).toEqual({ state: "open", reason: "waiting" });
    expect((await taskExport(j.shop.tenant, j.taskId)).attempts).toEqual([
      expect.objectContaining({ id: j.attemptId, outcome: "awaiting_owner" })]);
  });

  it("answers not_running for a task with no attempt, and for one whose worker went silent", async () => {
    const j = await runningJob();
    const idle = await shopTask(j.shop.tenant);
    expect(await stop(j.owner.headers, { taskId: idle })).toEqual({ status: 409, body: { error: "not_running" } });

    // Past the attempt's lease, its worker no longer holds the task, whether or not a sweep has run.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30 * 60 * 1000);
    expect(await stop(j.owner.headers, { taskId: j.taskId })).toEqual({ status: 409, body: { error: "not_running" } });
  });
});

describe("the task object's read of its newest attempt", () => {
  it("is the control plane's only, the task's own shop's only, and never shows the fence", async () => {
    const j = await runningJob();
    const read = (headers: Record<string, string>) =>
      taskStub(j.taskId).fetch(new Request("https://task/attempts/current", { headers }));
    expect((await read({ "x-tenant": j.shop.tenant })).status).toBe(403);
    expect((await read({ "x-control": "1" })).status).toBe(404);
    expect((await read({ "x-tenant": "job:another-shop", "x-control": "1" })).status).toBe(404);
    const own = await read({ "x-tenant": j.shop.tenant, "x-control": "1" });
    const body = (await own.json()) as { attempt: Record<string, unknown>; running: boolean };
    expect(body).toMatchObject({ attempt: { id: j.attemptId, status: "active" }, running: true });
    expect("fence" in body.attempt).toBe(false);
  });
});

describe("who may stop a job", () => {
  it("refuses a helper, and stops nothing", async () => {
    const j = await runningJob();
    const helper = await joinHelper(j.shop, "Mint");
    expect(await stop(helper.headers, { taskId: j.taskId })).toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await j.port.heartbeat()).ok).toBe(true);
  });

  it("finds no task of another shop, nor a task that is not there", async () => {
    const j = await runningJob();
    const other = await runningJob();
    expect(await stop(other.owner.headers, { taskId: j.taskId })).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await stop(j.owner.headers, { taskId: `missing-${crypto.randomUUID()}` }))
      .toEqual({ status: 404, body: { error: "not_found" } });
    expect((await j.port.heartbeat()).ok).toBe(true);
  });

  it("answers a person's own sign-in, which is no shop, not found, and no session unauthorized", async () => {
    const j = await runningJob();
    const person = await signIn();
    expect(await stop(person.headers, { taskId: j.taskId })).toEqual({ status: 404, body: { error: "not_found" } });
    expect((await stop({}, { taskId: j.taskId })).status).toBe(401);
    expect((await j.port.heartbeat()).ok).toBe(true);
  });

  it("takes exactly `{ taskId }` by POST, and the shop only from the session", async () => {
    const j = await runningJob();
    for (const body of [{}, { taskId: "" }, { taskId: 7 }, { taskId: "x".repeat(513) }, [j.taskId], j.taskId,
      { taskId: j.taskId, attemptId: j.attemptId }, { taskId: j.taskId, tenant: j.shop.tenant }]) {
      expect(await stop(j.owner.headers, body)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    const named = await call(`${STOP}?shop=${encodeURIComponent(j.shop.tenant)}`, { method: "POST",
      headers: { ...j.owner.headers, "content-type": "application/json" }, body: JSON.stringify({ taskId: j.taskId }) });
    expect(named.status).toBe(400);
    expect((await call(STOP, { headers: j.owner.headers })).status).toBe(404);
    expect((await j.port.heartbeat()).ok).toBe(true);
  });
});
