import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildLiveStepStart,
  foldLiveSteps,
  type FoldLiveStepsEntry,
} from "../../../packages/agent-events/src/liveSteps";
import { beginDispatchAction } from "../src/broker-actions";
import { chatJobsRoute, jobTaskId } from "../src/chat-jobs";
import {
  cancelAttempt,
  decideRequest,
  dispatchApproved,
  endSilentAttempts,
  startAttempt,
  workerPort,
  type JobFlags,
} from "../src/job-flow";
import type { JobRunObject } from "../src/job-run-object";
import { JOBS_NEXT_PATH, jobsNextRoute } from "../src/jobs-next";
import { JOBS_REDO_PATH, jobsRedoRoute } from "../src/jobs-redo";
import { ProviderError, type ChatRequest, type ModelProvider } from "../src/model-provider";
import type { ListedTask } from "../src/task-listing";
import type { ActionProposalJSON, AttemptJSON } from "../src/task-object";
import { tenantCall } from "../src/tenant-data";
import { runWorker } from "../src/workers";
import { adminFetch } from "./authenticated-fixtures";
import {
  askingShop,
  begin,
  ended,
  finish,
  held,
  post,
  press,
  runsWith,
  scripted,
  tasksOf,
  usage,
  type Asking,
} from "./chat-jobs-fixtures";
import { asSession, auditEntries, bindings, taskStub } from "./people-fixtures";

// Missing recovery and fail-closed tests around jobs that stop half way:
// - app closed mid-job (request dropped while background work continues)
// - network gone mid-model call, mid-start response, or mid-keep response
// - server restarted (JobRunObject memory loss before alarm, duplicate alarm delivery,
//   TaskObject worker crash mid-step past lease, orphaned dispatching action > 5 min).

const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator", email: "ops@manut.test" } as const;
const LINEAR_PROJECT = "ws/halfway-issues";

beforeEach(begin);
afterEach(finish);

async function readListing(tenant: string, taskId: string): Promise<ListedTask> {
  const response = await taskStub(taskId).fetch(
    new Request("https://task/listing", { headers: { "x-tenant": tenant } }),
  );
  expect(response.status).toBe(200);
  return response.json<ListedTask>();
}

async function callJobRoute(one: Asking, path: string, body: object, provider: ModelProvider) {
  const request = new Request(`https://api.manut.test${path}`, {
    method: "POST",
    headers: { ...one.headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const route = path === JOBS_REDO_PATH ? jobsRedoRoute : jobsNextRoute;
  const response = await route(request, new URL(request.url), bindings, { flags: on, provider });
  if (!response) throw new Error(`route did not handle ${path}`);
  return { status: response.status, body: await response.json<Record<string, unknown>>() };
}

async function connectLinear(tenant: string): Promise<string> {
  const res = await adminFetch("https://api.manut.test/v1/admin/connections", {
    method: "POST",
    headers: { authorization: "Bearer test-key", "content-type": "application/json" },
    body: JSON.stringify({
      tenantId: tenant,
      provider: "linear",
      accountId: "workspace-halfway",
      scopes: ["write"],
      refreshToken: "linear-fixture-token-halfway",
      resourceIds: [LINEAR_PROJECT],
      allowsActions: true,
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json<{ id: string }>()).id;
}

describe("jobs that stop half way: server restarted", () => {
  it("starts nothing late if JobRunObject restarts before its alarm fires, and ignores duplicate alarms", async () => {
    const one = await askingShop();
    const sent = press(one, "Write a post about our cold brew");
    const taskId = await jobTaskId(one.shop.tenant, sent.requestId);
    const runStub = bindings.JOB_RUN.get(bindings.JOB_RUN.idFromName(taskId));

    // 1. Simulate a DO restart/eviction where alarm wakes on a fresh instance with waiting === null.
    const emptyAlarmProvider = scripted("Should never run from an empty restarted alarm.");
    await runInDurableObject(runStub, async (instance: JobRunObject) => {
      instance.provider = emptyAlarmProvider;
      await instance.alarm();
    });
    expect(emptyAlarmProvider.asked).toEqual([]);
    expect(await tasksOf(one.shop.tenant)).toEqual([]);

    // 2. Normal start runs strictly once; delivering a second Cloudflare at-least-once alarm starts nothing extra.
    const writer = scripted("Fresh cold brew every morning!");
    await runsWith(sent, writer);
    const started = await post(one.headers, sent, scripted({ job: "post" }));
    expect(started.status).toBe(200);
    const finished = await ended(one.shop.tenant, taskId);
    expect(finished.attempts).toHaveLength(1);
    expect(finished.attempts[0]?.outcome).toBe("done");
    expect(writer.asked).toHaveLength(1);

    // Duplicate alarm delivery after completion must be a no-op (no second attempt, no second model call).
    await runInDurableObject(runStub, async (instance: JobRunObject) => {
      await instance.alarm();
    });
    const afterDupAlarm = await readListing(one.shop.tenant, taskId);
    expect(afterDupAlarm.attempts).toHaveLength(1);
    expect(writer.asked).toHaveLength(1);
  });

  it("folds an unclosed mid-step crash as stopped (never done), supersedes its ask immediately, and recovers on retry", async () => {
    const one = await askingShop();
    await connectLinear(one.shop.tenant);
    const taskId = `worker-task-${crypto.randomUUID()}`;
    const indexed = await tenantCall(bindings, one.shop.tenant, "/index", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenant: one.shop.tenant, taskId }),
    });
    expect(indexed.status).toBe(200);
    const created = await taskStub(taskId).fetch(
      new Request("https://task/", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-tenant": one.shop.tenant,
          "x-task-id": taskId,
          "x-route": "POST /v1/admin/workers/run",
          "x-create-only": "1",
        },
        body: JSON.stringify({
          id: taskId,
          title: "A post",
          objective: "Draft a post about rainy-day coffee, for the owner to read.",
          state: "draft",
          location: "cloud",
          funding: "cloudBYOK",
          criteria: [],
          updatedAt: new Date().toISOString(),
          tenantId: one.shop.tenant,
        }),
      }),
    );
    expect(created.status).toBe(200);

    const started = await startAttempt(
      bindings,
      { tenant: one.shop.tenant, taskId, executorId: "pim", startedBy: OPS },
      { flags: on },
    );
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const port = workerPort(bindings, started.job, { flags: on });

    // Worker reports start of call_model and opens an approval request, then dies without ever calling stepEnd or finish.
    const reported = await port.report([
      { type: "turnStarted" },
      buildLiveStepStart({
        stepId: "step:call_model",
        kind: "call_model",
        member: "pim",
        title: "Preparing the draft",
      }),
    ]);
    expect(reported.ok).toBe(true);
    const asked = await port.ask({
      operationType: "linear.issue.create",
      targetResourceId: LINEAR_PROJECT,
      payload: { title: "Check machine" },
    });
    expect(asked.ok).toBe(true);
    if (!asked.ok) return;

    // Simulate server crash: expire the active attempt's lease in DO storage without calling finish.
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const attempt = await state.storage.get<AttemptJSON>(`attempt:${started.job.attemptId}`);
      if (!attempt) throw new Error("missing attempt");
      await state.storage.put(`attempt:${started.job.attemptId}`, {
        ...attempt,
        leaseUntil: Math.floor(Date.now() / 1000) - 10,
      });
    });

    // 1. Live step folding NEVER shows the unclosed mid-step crash as done (liveness derived from expired leaseUntil).
    const listedBeforeSweep = await readListing(one.shop.tenant, taskId);
    const crashedAttempt = listedBeforeSweep.attempts[0]!;
    const nowMs = Date.now();
    const attemptStillLive =
      crashedAttempt.status === "active" &&
      crashedAttempt.leaseUntil * 1000 > nowMs &&
      crashedAttempt.deadline * 1000 > nowMs;
    expect(attemptStillLive).toBe(false);
    const entries: FoldLiveStepsEntry[] = listedBeforeSweep.events.map((ev) => ({
      ...(ev.attemptId ? { attemptId: ev.attemptId } : {}),
      at: ev.at,
      event: ev.event,
    }));
    const folded = foldLiveSteps(entries, {
      fallbackAttempt: {
        status: crashedAttempt.status,
        outcome: crashedAttempt.outcome ?? "",
        live: attemptStillLive,
      },
    });
    expect(folded).toEqual([
      expect.objectContaining({
        stepId: "step:call_model",
        kind: "call_model",
        status: "stopped",
        serviceConfirmedDone: false,
      }),
    ]);

    // 2. Even BEFORE sweep runs, approving the dead attempt's ask is immediately refused as superseded (attempt_ended).
    let outboundCalls = 0;
    const lateDecision = await decideRequest(
      bindings,
      {
        tenant: one.shop.tenant,
        taskId,
        requestId: asked.value.requestId,
        optionId: "approve",
        seenRevision: 1,
        decidedBy: one.accountId,
        role: "owner",
      },
      {
        flags: on,
        fetchImpl: async () => {
          outboundCalls += 1;
          return Response.json({ ok: true });
        },
      },
    );
    expect(lateDecision).toMatchObject({
      ok: true,
      result: { ok: false, refused: "superseded", reason: "attempt_ended" },
      action: "proposed",
    });
    expect(outboundCalls).toBe(0);

    // 3. Sweeping silent attempts records failed/silent + approval.superseded, and dead fence cannot write again.
    const swept = await endSilentAttempts(bindings, one.shop.tenant, taskId);
    expect(swept.ended).toEqual([started.job.attemptId]);
    const deadWrite = await port.draft({ member: "pim", job: "post", text: "Late ghost draft" });
    expect(deadWrite).toMatchObject({ ok: false, ended: true });

    const entriesAudit = await auditEntries(one.shop.tenant);
    expect(
      entriesAudit.some(
        (e) => e.action === "attempt.ended" && e.subject.attemptId === started.job.attemptId && e.reason === "silent",
      ),
    ).toBe(true);
    expect(
      entriesAudit.some(
        (e) =>
          e.action === "approval.superseded" &&
          e.subject.requestId === asked.value.requestId &&
          e.reason === "attempt_ended",
      ),
    ).toBe(true);

    // 4. Owner recovers cleanly with POST /v1/jobs/next (retry), creating attempt #2 on the same task.
    const retried = await callJobRoute(
      one,
      JOBS_NEXT_PATH,
      {
        taskId,
        act: "retry",
        pressId: `retry-${crypto.randomUUID().slice(0, 12)}`,
        attemptId: started.job.attemptId,
      },
      scripted("Rainy-day iced latte is back!"),
    );
    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ outcome: "done", taskId, already: false });
    const listedAfterRetry = await readListing(one.shop.tenant, taskId);
    expect(listedAfterRetry.attempts).toHaveLength(2);
    expect(listedAfterRetry.drafts[0]?.text).toBe("Rainy-day iced latte is back!");
  });

  it("handles a server crash mid-dispatch: refuses double begin in flight, settles unknown past 5 min, and blocks redo/next", async () => {
    const one = await askingShop();
    await connectLinear(one.shop.tenant);
    const taskId = `worker-task-${crypto.randomUUID()}`;
    expect(
      (
        await tenantCall(bindings, one.shop.tenant, "/index", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tenant: one.shop.tenant, taskId }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await taskStub(taskId).fetch(
          new Request("https://task/", {
            method: "PUT",
            headers: {
              "content-type": "application/json",
              "x-tenant": one.shop.tenant,
              "x-task-id": taskId,
              "x-route": "POST /v1/admin/workers/run",
              "x-create-only": "1",
            },
            body: JSON.stringify({
              id: taskId,
              title: "A post",
              objective: "Draft a post about promo, for the owner to read.",
              state: "draft",
              location: "cloud",
              funding: "cloudBYOK",
              criteria: [],
              updatedAt: new Date().toISOString(),
              tenantId: one.shop.tenant,
            }),
          }),
        )
      ).status,
    ).toBe(200);

    const started = await startAttempt(
      bindings,
      { tenant: one.shop.tenant, taskId, executorId: "pim", startedBy: OPS },
      { flags: on },
    );
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const port = workerPort(bindings, started.job, { flags: on });
    const asked = await port.ask({
      operationType: "linear.issue.create",
      targetResourceId: LINEAR_PROJECT,
      payload: { title: "Orphaned dispatch check" },
    });
    expect(asked.ok).toBe(true);
    if (!asked.ok) return;
    const actionId = asked.value.requestId;

    // Settle approval directly in TaskObject so action is `approved`, cancel the attempt (owner stopped),
    // then begin dispatch and simulate server crash before finishDispatchAction runs.
    const settleRes = await taskStub(taskId).fetch(
      new Request(`https://task/requests/${encodeURIComponent(actionId)}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant": one.shop.tenant },
        body: JSON.stringify({ optionId: "approve", seenRevision: 1, decidedBy: one.accountId, role: "owner" }),
      }),
    );
    expect(settleRes.status).toBe(200);
    const cancelled = await cancelAttempt(bindings, one.shop.tenant, taskId, started.job.attemptId, {
      kind: "owner",
      id: one.accountId,
    });
    expect(cancelled.ok).toBe(true);

    const begun = await beginDispatchAction(bindings, taskId, actionId, {
      tenant: one.shop.tenant,
      grantRevision: 1,
    });
    expect(begun.ok).toBe(true);

    // 1. Within 5 minutes: double begin refuses `dispatch_in_flight`, dispatchApproved sends nothing,
    //    redo refuses `running`, and jobs/next refuses `restart` (`not_offered`) while dispatching.
    let providerCalls = 0;
    const secondBegin = await beginDispatchAction(bindings, taskId, actionId, {
      tenant: one.shop.tenant,
      grantRevision: 1,
    });
    expect(secondBegin.ok).toBe(false);
    if (!secondBegin.ok) {
      expect(secondBegin.response.status).toBe(409);
      expect(await secondBegin.response.json()).toEqual({ error: "dispatch_in_flight" });
    }
    expect(
      await dispatchApproved(bindings, one.shop.tenant, taskId, actionId, {
        flags: on,
        fetchImpl: async () => {
          providerCalls += 1;
          return Response.json({ ok: true });
        },
      }),
    ).toBe("dispatching");
    expect(providerCalls).toBe(0);
    expect(
      await callJobRoute(one, JOBS_REDO_PATH, { taskId, note: "Try again" }, scripted("Should not run")),
    ).toEqual({ status: 409, body: { error: "running" } });
    expect(
      await callJobRoute(
        one,
        JOBS_NEXT_PATH,
        {
          taskId,
          act: "restart",
          pressId: `next-${crypto.randomUUID().slice(0, 12)}`,
          attemptId: started.job.attemptId,
        },
        scripted("Should not run"),
      ),
    ).toEqual({ status: 409, body: { error: "not_offered" } });

    // 2. Past 5 minutes: orphaned dispatching settles to `"unknown"` on read/dispatch (never retried blindly!).
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const action = await state.storage.get<ActionProposalJSON>(`action:${actionId}`);
      if (!action) throw new Error("missing action");
      await state.storage.put(`action:${actionId}`, {
        ...action,
        dispatch: { at: new Date(Date.now() - 6 * 60 * 1000).toISOString() },
      });
    });

    expect(
      await dispatchApproved(bindings, one.shop.tenant, taskId, actionId, {
        flags: on,
        fetchImpl: async () => {
          providerCalls += 1;
          return Response.json({ ok: true });
        },
      }),
    ).toBe("unknown");
    expect(providerCalls).toBe(0);

    // 3. Once `"unknown"`, both redo (`unconfirmed`) and next (`not_offered`) fail closed to prevent duplicate sends.
    expect(
      await callJobRoute(one, JOBS_REDO_PATH, { taskId, note: "Try again" }, scripted("Should not run")),
    ).toEqual({ status: 409, body: { error: "unconfirmed" } });
    expect(
      await callJobRoute(
        one,
        JOBS_NEXT_PATH,
        {
          taskId,
          act: "restart",
          pressId: `next-${crypto.randomUUID().slice(0, 12)}`,
          attemptId: started.job.attemptId,
        },
        scripted("Should not run"),
      ),
    ).toEqual({ status: 409, body: { error: "not_offered" } });
  });
});

describe("jobs that stop half way: network gone and app closed", () => {
  it("closes call_model as failed (never done) when the network drops mid-model call, and recovers cleanly on retry", async () => {
    const one = await askingShop();
    const failingProvider: ModelProvider = {
      id: "network-drop",
      missing: null,
      async complete(_request: ChatRequest) {
        throw new ProviderError("network connection reset mid-stream", true);
      },
    };
    const run = await runWorker(
      bindings,
      {
        tenant: one.shop.tenant,
        member: "pim",
        job: { kind: "post", topic: "weekend matcha special" },
        startedBy: OPS,
      },
      { flags: on, provider: failingProvider },
    );
    expect(run).toMatchObject({ ok: true, outcome: "failed", reason: "provider_error" });
    if (!run.ok) return;

    const listed = await readListing(one.shop.tenant, run.taskId);
    expect(listed.drafts).toEqual([]);
    const folded = foldLiveSteps(
      listed.events.map((ev) => ({
        ...(ev.attemptId ? { attemptId: ev.attemptId } : {}),
        at: ev.at,
        event: ev.event,
      })),
    );
    const modelStep = folded.find((s) => s.kind === "call_model");
    expect(modelStep).toMatchObject({
      status: "failed",
      serviceConfirmedDone: false,
      reason: "provider_error",
    });
    expect(folded.find((s) => s.kind === "save_draft")).toBeUndefined();

    // Retry on the same task completes cleanly once network returns.
    const retried = await callJobRoute(
      one,
      JOBS_NEXT_PATH,
      {
        taskId: run.taskId,
        act: "retry",
        pressId: `retry-${crypto.randomUUID().slice(0, 12)}`,
        attemptId: listed.attempts[0]!.id,
      },
      scripted("Weekend matcha special is live today!"),
    );
    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({ outcome: "done", taskId: run.taskId, already: false });
    const afterRetry = await readListing(one.shop.tenant, run.taskId);
    expect(afterRetry.attempts).toHaveLength(2);
    expect(afterRetry.drafts[0]?.text).toBe("Weekend matcha special is live today!");
  });

  it("finishes a chat-started job if the app closes and drops the response, and redelivery returns already without double-starting", async () => {
    const one = await askingShop();
    const sent = press(one, "Write a post about Friday croissants");
    const writer = scripted("Fresh butter croissants every Friday!");
    const taskId = await runsWith(sent, writer);
    const reader = held({ job: "post" });
    const handed: Promise<unknown>[] = [];

    // Caller drops the connection (app closes / network vanishes) before reading POST /v1/chat/jobs response.
    const req = new Request("https://api.manut.test/v1/chat/jobs", {
      method: "POST",
      headers: { ...one.headers, "content-type": "application/json" },
      body: JSON.stringify(sent),
    });
    void chatJobsRoute(
      req,
      new URL(req.url),
      bindings,
      async () => ({ buddyChat: true, chatJobs: true, officeCloud: true }),
      { provider: reader.provider, waitUntil: (work) => handed.push(work) },
    );
    await reader.reached;
    reader.release();
    await Promise.all(handed);

    // Job completed on the server even though the app closed before hearing the response.
    const doneJob = await ended(one.shop.tenant, taskId);
    expect(doneJob.attempts).toHaveLength(1);
    expect(doneJob.attempts[0]?.outcome).toBe("done");
    expect(doneJob.drafts[0]?.text).toBe("Fresh butter croissants every Friday!");

    // Reopened app / recovered network redelivers the SAME pressId: finds the existing job without starting or billing a second one.
    const secondReader = scripted({ job: "post" });
    const redelivered = await post(one.headers, sent, secondReader);
    expect(redelivered.status).toBe(200);
    expect(redelivered.body).toMatchObject({ taskId, already: true });
    expect(secondReader.asked).toEqual([]);
    expect(writer.asked).toHaveLength(1);
    expect(await tasksOf(one.shop.tenant)).toEqual([taskId]);
    const meter = await usage(one.shop.tenant);
    expect(meter.counts.ok).toBe(2); // 1 chat read + 1 worker draft call, never duplicated.
  });

  it("recovers through made_unknown -> keptMade when keepMade's response drops after commit, and preserves 1 Library item after crash", async () => {
    const one = await askingShop();
    const taskId = `worker-task-${crypto.randomUUID()}`;
    expect(
      (
        await tenantCall(bindings, one.shop.tenant, "/index", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tenant: one.shop.tenant, taskId }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await taskStub(taskId).fetch(
          new Request("https://task/", {
            method: "PUT",
            headers: {
              "content-type": "application/json",
              "x-tenant": one.shop.tenant,
              "x-task-id": taskId,
              "x-route": "POST /v1/admin/workers/run",
              "x-create-only": "1",
            },
            body: JSON.stringify({
              id: taskId,
              title: "A page",
              objective: "Write a page about menu, kept privately in the Library.",
              state: "draft",
              location: "cloud",
              funding: "cloudBYOK",
              criteria: [],
              updatedAt: new Date().toISOString(),
              tenantId: one.shop.tenant,
            }),
          }),
        )
      ).status,
    ).toBe(200);

    const started = await startAttempt(
      bindings,
      { tenant: one.shop.tenant, taskId, executorId: "pim", startedBy: OPS },
      { flags: on },
    );
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    // Inject a dropped response right after POST /made/keep commits in TenantObject, so port.keepMade hits
    // `made_unknown` and must recover by reading `/made/kept` instead of failing or duplicating.
    let droppedOnce = false;
    let keptReadCalls = 0;
    const dropKeepResponseEnv = {
      ...bindings,
      TENANT: {
        idFromName: (name: string) => bindings.TENANT.idFromName(name),
        get: (id: DurableObjectId) => {
          const stub = bindings.TENANT.get(id);
          return {
            fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
              const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
              if (url.pathname === "/made/kept") keptReadCalls += 1;
              const response = await stub.fetch(input, init);
              if (url.pathname === "/made/keep" && !droppedOnce) {
                droppedOnce = true;
                await response.body?.cancel().catch(() => undefined);
                throw new Error("fixture: response dropped after /made/keep committed");
              }
              return response;
            },
          };
        },
      } as unknown as DurableObjectNamespace,
    };

    const port = workerPort(dropKeepResponseEnv, started.job, { flags: on });
    const page = {
      kind: "page" as const,
      name: "Menu page",
      body: { format: "markdown" as const, text: "# Menu\n\nIced Latte 85 THB" },
    };

    // First call commits, drops response (`made_unknown`), automatically reads `/made/kept`, and recovers `{ item, again: true }`.
    const recovered = await port.keepMade(page);
    expect(droppedOnce).toBe(true);
    expect(keptReadCalls).toBe(1);
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.value.again).toBe(true);
    const keptId = recovered.value.item?.id;
    expect(keptId).toBeTruthy();

    // A second delivery on the same attempt is idempotent (`again: true`, identical item id).
    const second = await port.keepMade(page);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.again).toBe(true);
    expect(second.value.item?.id).toBe(keptId);

    // Worker then crashes before calling finish("done"); lease lapses and sweep marks attempt silent.
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const attempt = await state.storage.get<AttemptJSON>(`attempt:${started.job.attemptId}`);
      if (!attempt) throw new Error("missing attempt");
      await state.storage.put(`attempt:${started.job.attemptId}`, {
        ...attempt,
        leaseUntil: Math.floor(Date.now() / 1000) - 10,
      });
    });
    expect((await endSilentAttempts(bindings, one.shop.tenant, taskId)).ended).toEqual([started.job.attemptId]);

    // A late redelivery of keepMade AFTER the attempt ended reads `/made/kept` without writing and returns the same item.
    const lateAfterCrash = await port.keepMade(page);
    expect(lateAfterCrash.ok).toBe(true);
    if (!lateAfterCrash.ok) return;
    expect(lateAfterCrash.value.again).toBe(true);
    expect(lateAfterCrash.value.item?.id).toBe(keptId);
    expect(keptReadCalls).toBe(2);

    const library = await asSession<{ items: { id: string }[] }>(one.headers, "GET", "/v1/made");
    expect(library.status).toBe(200);
    expect(library.body.items).toHaveLength(1);
    expect(library.body.items[0]?.id).toBe(keptId);
  });
});
