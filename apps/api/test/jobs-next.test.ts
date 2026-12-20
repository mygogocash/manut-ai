import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelAttempt, startAttempt, workerPort, type JobFlags } from "../src/job-flow";
import { JOBS_NEXT_PATH, jobsNextRoute } from "../src/jobs-next";
import { ProviderError, standInProvider, type ChatRequest, type ModelProvider } from "../src/model-provider";
import { MAX_NEXT_PRESSES, NEXT_HOLD_SECONDS, type AttemptJSON, type DraftJSON, type NextPressJSON } from "../src/task-object";
import { routineStateKey } from "../src/routine-store";
import { tenantCall, tenantStub } from "../src/tenant-data";
import { runWorker, type WorkerJob, type WorkerMember } from "../src/workers";
import { askBooks, decide, googleEnv, installGoogle, lastMonth, paidIn, readyShop, sendJson, world } from "./google-fixtures";
import {
  asSession,
  bindings,
  joinHelper,
  linkedOwner,
  setFlags,
  setupShop,
  shopConsents,
  signIn,
  taskStub,
  type Owner,
  type Shop,
} from "./people-fixtures";

// The owner's next step for a member's job that ended badly (item 237o2; docs/decisions/237o2-job-next-connected.md;
// docs/pilot-api.md, "The owner's next step for a job"), in real workerd against the real objects, with the gateway's stand-in
// model: `POST /v1/jobs/next` with exactly `{ taskId, act, pressId, attemptId }`. Try this step again runs the job again as a new
// attempt on the same task, Skip marks the failed attempt skipped and runs nothing, Start it again makes a new run on a new task
// and keeps the stopped one. Each press is taken once, a press on an older view is refused `moved`, and a send asks again with a
// new request whose earlier answer is never reused. The global fetch answers 599 to everything unless a test installs the fake
// Google, so a run that tried to send anything would fail.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as typeof bindings & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const off: JobFlags = async () => ({ officeCloud: false, officeExternalWrites: false });
const OPS = { kind: "operator", email: "ops@manut.test" } as const;

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/// Every outbound call refused, for the tests that run no Google.
function noOutbound(): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
}

type Owned = { shop: Shop; owner: Owner };

async function ownedShop(): Promise<Owned> {
  const shop = await setupShop();
  const owner = await linkedOwner(shop);
  await shopConsents(shop.tenant);
  return { shop, owner };
}

/// A provider whose every call fails, so a job ends failed before any draft is kept.
const failing: ModelProvider = { id: "failing", missing: null, async complete() {
  throw new ProviderError({ status: 503, code: "not_configured", retryable: false });
} };

/// A model provider that answers as the stand-in does and counts what it was sent.
function recording(): { requests: ChatRequest[]; provider: ModelProvider } {
  const requests: ChatRequest[] = [];
  const inner = standInProvider();
  return { requests, provider: { id: inner.id, missing: inner.missing, async complete(request) {
    requests.push(structuredClone(request));
    return inner.complete(request);
  } } };
}

/// A job the operator started and that failed at its model call. Answers its task.
async function failed(o: Owned, member: WorkerMember = "pim",
  job: WorkerJob = { kind: "post", topic: "the 12.12 jasmine gift set" }): Promise<string> {
  const run = await runWorker(flowEnv, { tenant: o.shop.tenant, member, job, startedBy: OPS }, { flags: on, provider: failing });
  if (!run.ok || run.outcome !== "failed") throw new Error("not_failed");
  return run.taskId;
}

/// A job that ran to a draft, and that the owner then stopped while it ran again. Answers its task.
async function stopped(o: Owned): Promise<string> {
  const run = await runWorker(flowEnv, { tenant: o.shop.tenant, member: "pim", job: { kind: "post", topic: "new menu" },
    startedBy: OPS }, { flags: on });
  if (!run.ok) throw new Error(run.error);
  const again = await startAttempt(flowEnv, { tenant: o.shop.tenant, taskId: run.taskId, executorId: "pim" }, { flags: on });
  if (!again.ok) throw new Error(again.error);
  const ended = await cancelAttempt(flowEnv, o.shop.tenant, run.taskId, again.job.attemptId, { kind: "owner", id: "o" });
  if (!ended.ok) throw new Error(ended.error);
  return run.taskId;
}

type Answer = { status: number; body: Record<string, unknown> };

/// The route as the Worker calls it, with a provider and switches of the test's own.
async function next(headers: { authorization?: string }, body: unknown,
  options: { provider?: ModelProvider; flags?: JobFlags } = {}): Promise<Answer> {
  const request = new Request(`https://api.manut.test${JOBS_NEXT_PATH}`, { method: "POST",
    headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
  const response = await jobsNextRoute(request, new URL(request.url), flowEnv,
    { flags: options.flags ?? on, ...(options.provider ? { provider: options.provider } : {}) });
  if (!response) throw new Error("not_routed");
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function taskExport(tenant: string, taskId: string) {
  const response = await taskStub(taskId).fetch(new Request("https://task/export", { headers: { "x-tenant": tenant } }));
  expect(response.status).toBe(200);
  return (await response.json()) as { attempts: AttemptJSON[]; drafts: DraftJSON[]; requests: { request: { id: string } }[] };
}

/// The task's newest claim, as the owner's screen would name it.
async function newest(tenant: string, taskId: string): Promise<string> {
  const response = await taskStub(taskId).fetch(new Request("https://task/attempts/current",
    { headers: { "x-tenant": tenant, "x-control": "1" } }));
  return ((await response.json()) as { attempt: { id: string } }).attempt.id;
}

async function indexed(o: Owned): Promise<string[]> {
  const response = await tenantCall(bindings, o.shop.tenant, `/index?tenant=${encodeURIComponent(o.shop.tenant)}`);
  return ((await response.json()) as { taskIds: string[] }).taskIds;
}

/// The task object's own next-step calls, as the route makes them.
async function taskNext(tenant: string, taskId: string, path: string, body?: unknown): Promise<Answer> {
  const response = await taskStub(taskId).fetch(new Request(`https://task${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "x-tenant": tenant, "x-control": "1", "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const press = () => crypto.randomUUID();

describe("Try this step again", () => {
  it("runs a failed job again as a new attempt on the same task, once however often the press arrives", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const model = recording();
    const body = { taskId, act: "retry", pressId: press(), attemptId };

    const answer = await next(o.owner.headers, body, { provider: model.provider });
    expect(answer).toEqual({ status: 200, body: { taskId, member: "pim", outcome: "done", already: false,
      draft: expect.objectContaining({ member: "pim", job: "post" }) } });
    expect(model.requests).toHaveLength(1);
    const exported = await taskExport(o.shop.tenant, taskId);
    expect(exported.attempts.map((attempt) => attempt.outcome).sort()).toEqual(["done", "failed"]);
    expect(await indexed(o)).toEqual([taskId]);

    // The same press again, as a lost answer's retry sends it: the job it showed, and nothing runs.
    expect(await next(o.owner.headers, body, { provider: model.provider }))
      .toEqual({ status: 200, body: { taskId, already: true } });
    expect(model.requests).toHaveLength(1);
    expect((await taskExport(o.shop.tenant, taskId)).attempts).toHaveLength(2);
    // A new press on the old view: the job moved since.
    expect(await next(o.owner.headers, { ...body, pressId: press() }, { provider: model.provider }))
      .toEqual({ status: 409, body: { error: "moved" } });
    expect(model.requests).toHaveLength(1);
  });

  it("asks the owner again for a send, with a new request, and never reuses an answer given in the failed attempt", async () => {
    installGoogle();
    const { shop, owner } = await readyShop();
    const month = lastMonth();
    await paidIn(shop, month, [{ orderRef: "SP-1", amountSatang: 12_900 }]);
    const asked = await askBooks(owner, month);
    expect(asked.body.outcome).toBe("asked");
    const taskId = asked.body.taskId;
    const first = asked.body.requestId!;
    // Ton's next attempt failed, so the job ended failed and the request of the earlier attempt no longer binds.
    const again = await startAttempt(googleEnv as never, { tenant: shop.tenant, taskId, executorId: "ton" }, { flags: on });
    if (!again.ok) throw new Error(again.error);
    expect((await workerPort(googleEnv as never, again.job, { flags: on }).finish("failed", "sheet_busy")).ok).toBe(true);

    const pressId = press();
    const retry = { taskId, act: "retry", pressId, attemptId: again.job.attemptId };
    const retried = await sendJson(JOBS_NEXT_PATH, { method: "POST", headers: owner.headers, body: retry });
    expect(retried, JSON.stringify(retried)).toMatchObject({ status: 200, body: { taskId, member: "ton", outcome: "asked", already: false,
      kind: "command" } });
    const second = retried.body.requestId as string;
    expect(second).not.toBe(first);
    // Nothing went: the retry only asked.
    expect(world.google.appends()).toHaveLength(0);
    // The first request cannot be approved now, and approving it sends nothing.
    const late = await decide(owner.headers, first);
    expect(late.body.action).not.toBe("confirmed");
    expect(world.google.appends()).toHaveLength(0);
    // Only the owner's yes to the new request sends it, once.
    expect((await decide(owner.headers, second)).body.action).toBe("confirmed");
    expect(world.google.appends()).toHaveLength(1);
    expect(await sendJson(JOBS_NEXT_PATH, { method: "POST", headers: owner.headers, body: retry }))
      .toEqual({ status: 200, body: { taskId, already: true } });
    expect(world.google.appends()).toHaveLength(1);
  });

  it("claims only while the attempt pressed on is still the newest, checked in the claim itself", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const pressId = press();
    expect((await taskNext(o.shop.tenant, taskId, "/next", { pressId, act: "retry", attemptId })).status).toBe(200);
    // Another claim lands between the press and its run's claim: the run's claim is refused, and starts nothing.
    expect((await startAttempt(flowEnv, { tenant: o.shop.tenant, taskId, executorId: "pim" }, { flags: on })).ok).toBe(true);
    const late = await startAttempt(flowEnv, { tenant: o.shop.tenant, taskId, executorId: "pim",
      after: { attemptId, press: pressId } }, { flags: on });
    expect(late).toMatchObject({ ok: false, status: 409, error: "moved" });
    expect((await taskExport(o.shop.tenant, taskId)).attempts).toHaveLength(2);
    // Its press never started, so it is let go.
    expect(await taskNext(o.shop.tenant, taskId, "/next/forget", { pressId })).toEqual({ status: 200, body: { forgot: true } });
  });

  it("lets two deliveries of one press claim once, and the second learns the press started", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const pressId = press();
    expect((await taskNext(o.shop.tenant, taskId, "/next", { pressId, act: "retry", attemptId })).status).toBe(200);
    const claim = () => startAttempt(flowEnv, { tenant: o.shop.tenant, taskId, executorId: "pim",
      after: { attemptId, press: pressId } }, { flags: on });
    const [one, two] = await Promise.all([claim(), claim()]);
    expect([one.ok, two.ok].sort()).toEqual([false, true]);
    expect(await taskNext(o.shop.tenant, taskId, "/next/forget", { pressId }))
      .toEqual({ status: 409, body: { error: "started" } });
    expect((await taskNext(o.shop.tenant, taskId, `/next/${pressId}`)).body.press).toMatchObject({ act: "retry", attemptId,
      claimed: expect.any(String) });
  });

  it("holds the attempt for the press that took it, and no longer once its run never claimed in time", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const first = press();
    expect((await taskNext(o.shop.tenant, taskId, "/next", { pressId: first, act: "retry", attemptId })).status).toBe(200);
    expect(await taskNext(o.shop.tenant, taskId, "/next", { pressId: press(), act: "skip", attemptId }))
      .toEqual({ status: 409, body: { error: "moved" } });
    // The first press's route stopped before it claimed: past the hold, a new press may take the attempt.
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const attempt = (await state.storage.get<AttemptJSON>(`attempt:${attemptId}`))!;
      await state.storage.put(`attempt:${attemptId}`, { ...attempt,
        nextPress: { id: first, at: Date.now() / 1000 - NEXT_HOLD_SECONDS - 1 } });
    });
    expect((await taskNext(o.shop.tenant, taskId, "/next", { pressId: press(), act: "skip", attemptId })).status).toBe(200);
    // And the stale press can no longer start a run.
    const late = await startAttempt(flowEnv, { tenant: o.shop.tenant, taskId, executorId: "pim",
      after: { attemptId, press: first } }, { flags: on });
    expect(late).toMatchObject({ ok: false, error: "moved" });
  });
});

describe("Skip", () => {
  it("marks the failed attempt skipped and runs nothing, once, and the job then offers nothing more", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const model = recording();
    const body = { taskId, act: "skip", pressId: press(), attemptId };
    expect(await next(o.owner.headers, body, { provider: model.provider }))
      .toEqual({ status: 200, body: { taskId, already: false } });
    expect(model.requests).toHaveLength(0);
    const [attempt] = (await taskExport(o.shop.tenant, taskId)).attempts;
    expect(attempt).toMatchObject({ outcome: "failed", skippedAt: expect.any(Number) });
    expect(await next(o.owner.headers, body)).toEqual({ status: 200, body: { taskId, already: true } });
    // The press is read before the pause: one already done answers what it did, even while everyone is paused.
    await tenantCall(bindings, o.shop.tenant, "/routines/team", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant: o.shop.tenant, paused: true, nowMs: Date.now(), actor: OPS }) });
    expect(await next(o.owner.headers, body)).toEqual({ status: 200, body: { taskId, already: true } });
    expect(await next(o.owner.headers, { ...body, pressId: press() })).toEqual({ status: 409, body: { error: "team_paused" } });
    await tenantCall(bindings, o.shop.tenant, "/routines/team", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant: o.shop.tenant, paused: false, nowMs: Date.now(), actor: OPS }) });
    // A press on the view from before the Skip: the job moved.
    expect(await next(o.owner.headers, { ...body, act: "retry", pressId: press() }))
      .toEqual({ status: 409, body: { error: "moved" } });
    expect(model.requests).toHaveLength(0);
    expect((await taskExport(o.shop.tenant, taskId)).attempts).toHaveLength(1);
  });

  it("is listed for the lists as skipped, while a reader from before it still reads the run as failed", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    expect((await next(o.owner.headers, { taskId, act: "skip", pressId: press(), attemptId })).status).toBe(200);
    const response = await taskStub(taskId).fetch(new Request("https://task/listing", { headers: { "x-tenant": o.shop.tenant } }));
    const listed = (await response.json()) as { attempts: Record<string, unknown>[] };
    expect(listed.attempts).toEqual([{ id: attemptId, executorId: "pim", status: "done", outcome: "failed",
      reason: "provider_error", finishedAt: expect.any(Number), deadline: expect.any(Number), leaseUntil: expect.any(Number),
      skippedAt: expect.any(Number) }]);
  });
});

describe("Start it again", () => {
  it("makes a new run on a new task and keeps the stopped one as it was, once however often the press arrives", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await stopped(o);
    const before = await taskExport(o.shop.tenant, taskId);
    const attemptId = await newest(o.shop.tenant, taskId);
    const model = recording();
    const body = { taskId, act: "restart", pressId: press(), attemptId };

    const answer = await next(o.owner.headers, body, { provider: model.provider });
    expect(answer).toMatchObject({ status: 200, body: { member: "pim", outcome: "done", already: false } });
    const fresh = answer.body.taskId as string;
    expect(fresh).toMatch(/^worker-task-[0-9a-f-]{36}$/);
    expect(fresh).not.toBe(taskId);
    expect(await indexed(o)).toEqual([taskId, fresh]);
    expect(model.requests[0]!.messages).toEqual([{ role: "user", content: "Draft a post about: new menu" }]);
    expect((await taskExport(o.shop.tenant, taskId)).attempts).toEqual(before.attempts);

    expect(await next(o.owner.headers, body, { provider: model.provider }))
      .toEqual({ status: 200, body: { taskId: fresh, already: true } });
    expect(model.requests).toHaveLength(1);
    expect(await indexed(o)).toEqual([taskId, fresh]);
  });

  it("keeps the newest presses only, the oldest forgotten past the limit", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await stopped(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const ids = Array.from({ length: MAX_NEXT_PRESSES + 1 }, (_, i) => `press-${String(i).padStart(4, "0")}`);
    for (const pressId of ids) {
      expect((await taskNext(o.shop.tenant, taskId, "/next", { pressId, act: "restart", attemptId,
        job: `worker-task-${crypto.randomUUID()}` })).status).toBe(200);
    }
    expect((await taskNext(o.shop.tenant, taskId, `/next/${ids[0]}`)).body).toEqual({ press: null });
    expect(((await taskNext(o.shop.tenant, taskId, `/next/${ids[1]}`)).body.press as NextPressJSON).act).toBe("restart");
    expect(((await taskNext(o.shop.tenant, taskId, `/next/${ids.at(-1)}`)).body.press as NextPressJSON).act).toBe("restart");
  });
});

describe("what a stopped or unanswered job offers", () => {
  it.each(["retry", "skip", "restart"])("refuses %s without claiming a press when a send is unknown", async (act) => {
    noOutbound();
    const o = await ownedShop();
    const taskId = act === "restart" ? await stopped(o) : await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    await runInDurableObject(taskStub(taskId), async (_i, state) => {
      await state.storage.put("action:act-1", {
        id: "act-1", taskId, state: "unknown", operationType: "x", targetResourceId: "t", recipients: [], payload: {},
        proposedAt: new Date().toISOString(), approvedAt: null, approvedBy: "", dispatchedAt: null,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    });
    const pressId = press();
    expect(await next(o.owner.headers, { taskId, act, pressId, attemptId }))
      .toEqual({ status: 409, body: { error: "not_offered" } });
    expect((await taskNext(o.shop.tenant, taskId, `/next/${pressId}`)).body).toEqual({ press: null });
    expect(await indexed(o)).toEqual([taskId]);
  });

  it("offers no restart while a send is dispatching, and reads an approval that ran out unanswered as expired", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await stopped(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const action = (state: string, expiresAt: string) => ({ id: "act-1", state, expiresAt });
    const put = (a: Record<string, unknown> | null) => runInDurableObject(taskStub(taskId), async (_i, state) => {
      for (const [key] of await state.storage.list({ prefix: "action:" })) await state.storage.delete(key);
      if (a) await state.storage.put(`action:${a.id}`, { operationType: "x", targetResourceId: "t", recipients: [], payload: {},
        proposedAt: new Date(Date.now() - 1000).toISOString(), approvedAt: null, approvedBy: "", dispatchedAt: null,
        taskId, ...a });
    });
    const press1 = () => ({ taskId, act: "restart", pressId: press(), attemptId });
    await put(action("dispatching", new Date(Date.now() + 3_600_000).toISOString()));
    expect(await next(o.owner.headers, press1())).toEqual({ status: 409, body: { error: "not_offered" } });
    await put(null);
    // Stopped while waiting, with the one request run out unanswered: stored `proposed` still, but past its time.
    await runInDurableObject(taskStub(taskId), async (_i, state) => {
      const key = `attempt:${attemptId}`;
      const attempt = (await state.storage.get<Record<string, unknown>>(key))!;
      await state.storage.put(key, { ...attempt, outcome: "awaiting_owner" });
    });
    await put(action("proposed", new Date(Date.now() - 1000).toISOString()));
    expect((await next(o.owner.headers, press1())).status).toBe(200);
  });
});

describe("what is refused, with nothing done", () => {
  it("refuses an act the job does not offer, and a view the job moved past", async () => {
    noOutbound();
    const o = await ownedShop();
    const failedTask = await failed(o);
    const failedAttempt = await newest(o.shop.tenant, failedTask);
    expect(await next(o.owner.headers, { taskId: failedTask, act: "restart", pressId: press(), attemptId: failedAttempt }))
      .toEqual({ status: 409, body: { error: "not_offered" } });
    expect(await next(o.owner.headers, { taskId: failedTask, act: "retry", pressId: press(), attemptId: crypto.randomUUID() }))
      .toEqual({ status: 409, body: { error: "moved" } });
    const stoppedTask = await stopped(o);
    const stoppedAttempt = await newest(o.shop.tenant, stoppedTask);
    for (const act of ["retry", "skip"]) {
      expect(await next(o.owner.headers, { taskId: stoppedTask, act, pressId: press(), attemptId: stoppedAttempt }))
        .toEqual({ status: 409, body: { error: "not_offered" } });
    }
    // A job that is running offers nothing.
    expect((await startAttempt(flowEnv, { tenant: o.shop.tenant, taskId: failedTask, executorId: "pim" }, { flags: on })).ok)
      .toBe(true);
    const running = await newest(o.shop.tenant, failedTask);
    expect(await next(o.owner.headers, { taskId: failedTask, act: "skip", pressId: press(), attemptId: running }))
      .toEqual({ status: 409, body: { error: "not_offered" } });
    expect((await taskExport(o.shop.tenant, failedTask)).attempts).toHaveLength(2);
  });

  it("starts nothing while the team is paused, for a member left off, or with cloud work switched off, and takes no press", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const pressId = press();
    const team = (paused: boolean) => tenantCall(bindings, o.shop.tenant, "/routines/team", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant: o.shop.tenant, paused, nowMs: Date.now(), actor: OPS }) });
    expect((await team(true)).status).toBe(200);
    for (const act of ["retry", "skip"]) {
      expect(await next(o.owner.headers, { taskId, act, pressId, attemptId }))
        .toEqual({ status: 409, body: { error: "team_paused" } });
    }
    expect((await team(false)).status).toBe(200);
    expect(await next(o.owner.headers, { taskId, act: "retry", pressId, attemptId }, { flags: off }))
      .toEqual({ status: 403, body: { error: "feature_disabled", feature: "officeCloud" } });
    await runInDurableObject(tenantStub(bindings, o.shop.tenant), async (_instance, state) => {
      await state.storage.put(routineStateKey(o.shop.tenant), { team: { paused: false, since: null, members: ["nam"] },
        routines: [], questions: [] });
    });
    expect(await next(o.owner.headers, { taskId, act: "retry", pressId, attemptId }))
      .toEqual({ status: 409, body: { error: "member_off" } });
    expect((await taskExport(o.shop.tenant, taskId)).attempts).toHaveLength(1);
    expect((await taskNext(o.shop.tenant, taskId, `/next/${pressId}`)).body).toEqual({ press: null });
  });

  it("lets go of a press whose run was refused before it claimed, so the same press is a new try", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const body = { taskId, act: "retry", pressId: press(), attemptId };
    // Consent is withdrawn between the route's checks and the run's claim: the run starts nothing.
    let reads = 0;
    const flipping: JobFlags = async () => ({ officeCloud: (reads += 1) === 1, officeExternalWrites: true });
    expect(await next(o.owner.headers, body, { flags: flipping }))
      .toEqual({ status: 403, body: { error: "feature_disabled", feature: "officeCloud" } });
    expect((await taskNext(o.shop.tenant, taskId, `/next/${body.pressId}`)).body).toEqual({ press: null });
    expect((await next(o.owner.headers, body)).body).toMatchObject({ outcome: "done", already: false });
  });

  it("refuses a helper, finds no task of another workspace, and answers a person's own sign-in not found", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const body = { taskId, act: "skip", pressId: press(), attemptId };
    const helper = await joinHelper(o.shop, "Mint");
    expect(await next(helper.headers, body)).toEqual({ status: 403, body: { error: "owner_only" } });
    const other = await ownedShop();
    expect(await next(other.owner.headers, body)).toEqual({ status: 404, body: { error: "not_found" } });
    expect(await next(o.owner.headers, { ...body, taskId: `worker-task-${crypto.randomUUID()}` }))
      .toEqual({ status: 404, body: { error: "not_found" } });
    const person = await signIn();
    expect(await next(person.headers, body)).toEqual({ status: 404, body: { error: "not_found" } });
    // The task object refuses another shop too, at every next-step call.
    expect((await taskNext(other.shop.tenant, taskId, "/next", { pressId: press(), act: "skip", attemptId })).status).toBe(404);
    expect((await taskNext(other.shop.tenant, taskId, `/next/${body.pressId}`)).status).toBe(404);
    expect((await taskExport(o.shop.tenant, taskId)).attempts[0]!.skippedAt).toBeUndefined();
  });

  it("takes exactly `{ taskId, act, pressId, attemptId }` by POST through the Worker", async () => {
    noOutbound();
    const o = await ownedShop();
    const taskId = await failed(o);
    const attemptId = await newest(o.shop.tenant, taskId);
    const good = { taskId, act: "skip", pressId: press(), attemptId };
    for (const body of [{}, { ...good, act: "redo" }, { ...good, pressId: "short" }, { ...good, pressId: "x".repeat(65) },
      { ...good, pressId: "has space in it" }, { ...good, attemptId: "" }, { ...good, attemptId: "a".repeat(129) },
      { ...good, taskId: "" }, { ...good, member: "nam" }, { ...good, tenant: o.shop.tenant }, [good]]) {
      expect(await asSession(o.owner.headers, "POST", JOBS_NEXT_PATH, body), JSON.stringify(body))
        .toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect((await asSession({}, "POST", JOBS_NEXT_PATH, good)).status).toBe(401);
    expect(await asSession(o.owner.headers, "POST", JOBS_NEXT_PATH, good)).toEqual({ status: 200,
      body: { taskId, already: false } });
  });
});
