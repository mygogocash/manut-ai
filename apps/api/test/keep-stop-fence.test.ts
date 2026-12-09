import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelAttempt, startAttempt, workerPort, type JobFlags, type WorkerPort } from "../src/job-flow";
import { KEEP_FENCE_MS, KEEP_FENCE_TRIES } from "../src/made";
import type { AttemptJSON } from "../src/task-object";
import { tenantCall } from "../src/tenant-data";
import { asSession, bindings, linkedOwner, setFlags, setupShop, shopConsents, shopTask, taskStub, type Shop } from "./people-fixtures";

// A kept page or sheet never lands for an attempt the owner's Stop has ended (CodeRabbit on #929; made-store.ts, "The fence
// against Stop"; docs/decisions/crkeep-keep-stop-fence.md). The keep is checked by the attempt's heartbeat in the task object
// and written in the workspace's TenantObject, so Stop could land between the two. These tests hold one side at the store by
// hand, run the other to the end, and release the held one last: Stop first refuses the keep and keeps nothing; the keep
// first stands, Stop still ends the attempt, and a second delivery answers the same item. Then a lost answer, an attempt
// that ended some other way, and a store that does not answer Stop. The global fetch answers 599, so nothing leaves.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as typeof bindings & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OWNER = { kind: "system" } as const;
const made = { kind: "page" as const, name: "Opening hours", body: { format: "markdown" as const, text: "# Hours" } };

beforeEach(async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 })) as unknown as typeof fetch);
  expect((await setFlags({ officeCloud: true, officeExternalWrites: true })).status).toBe(200);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Job = { shop: Shop; owner: { authorization: string }; taskId: string; attemptId: string; port: WorkerPort };

async function runningJob(env: typeof flowEnv = flowEnv): Promise<Job> {
  const shop = await setupShop();
  const owner = (await linkedOwner(shop)).headers;
  await shopConsents(shop.tenant);
  const taskId = await shopTask(shop.tenant);
  const started = await startAttempt(flowEnv, { tenant: shop.tenant, taskId, executorId: "pim" }, { flags: on });
  if (!started.ok) throw new Error(`attempt_not_started_${started.error}`);
  return { shop, owner, taskId, attemptId: started.job.attemptId, port: workerPort(env, started.job, { flags: on }) };
}

/// The bindings with the workspace's store held at `path`: a call to it waits at the door until `release`, and `arrived`
/// resolves once one is there. Every other call goes straight through to the real object.
function holdingAt(path: string) {
  let release!: () => void;
  let reached!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const arrived = new Promise<void>((resolve) => { reached = resolve; });
  const env = withStore(async (request, forward) => {
    if (new URL(request.url).pathname === path) {
      reached();
      await released;
    }
    return forward(request);
  });
  return { env, arrived, release };
}

/// The bindings with every call to the workspace's store passed through `through`.
function withStore(through: (request: Request, forward: (request: Request) => Promise<Response>) => Promise<Response>):
  typeof flowEnv {
  const TENANT = {
    idFromName: (name: string) => bindings.TENANT.idFromName(name),
    get: (id: DurableObjectId) => {
      const stub = bindings.TENANT.get(id);
      return { fetch: (request: Request) => through(request, (r) => stub.fetch(r)) };
    },
  };
  return { ...flowEnv, TENANT } as unknown as typeof flowEnv;
}

async function attemptOf(taskId: string, attemptId: string): Promise<AttemptJSON> {
  return runInDurableObject(taskStub(taskId), async (_instance, state) =>
    (await state.storage.get<AttemptJSON>(`attempt:${attemptId}`))!);
}

const listed = async (headers: { authorization: string }) =>
  (await asSession<{ items: { id: string; name: string }[] }>(headers, "GET", "/v1/made")).body.items ?? [];

describe("the owner's Stop and a keep, interleaved by hand", () => {
  it("Stop between the heartbeat and the keep: the keep is refused, nothing lands, and a retry is refused too", async () => {
    const held = holdingAt("/made/keep");
    const j = await runningJob(held.env);
    // The keep passes its heartbeat and waits at the store's door.
    const keeping = j.port.keepMade(made);
    await held.arrived;
    // The owner's Stop runs to the end while it waits.
    const stopped = await asSession<{ keep?: string; attemptId?: string }>(j.owner, "POST", "/v1/jobs/stop",
      { taskId: j.taskId });
    expect(stopped).toEqual({ status: 200, body: { taskId: j.taskId, attemptId: j.attemptId, superseded: 0, keep: "fenced" } });
    // The late keep reaches the store last.
    held.release();
    expect(await keeping).toEqual({ ok: false, error: "stopped_before_kept", ended: true });
    expect(await listed(j.owner)).toEqual([]);
    // A second delivery of that keep is refused the same way, and keeps nothing either.
    expect(await j.port.keepMade(made)).toEqual({ ok: false, error: "stopped_before_kept", ended: true });
    expect(await listed(j.owner)).toEqual([]);
    expect(await attemptOf(j.taskId, j.attemptId)).toMatchObject({ status: "done", outcome: "cancelled" });
  });

  it("the keep before Stop: it stands, Stop still ends the attempt, and a second delivery answers the same item", async () => {
    const j = await runningJob();
    const held = holdingAt("/made/fence");
    // Stop starts first and waits at the store's door with its fence.
    const stopping = cancelAttempt(held.env, j.shop.tenant, j.taskId, j.attemptId, OWNER);
    await held.arrived;
    const kept = await j.port.keepMade(made);
    if (!kept.ok || !kept.value.item) throw new Error("keep refused");
    expect(kept.value.again).toBe(false);
    // Stop's fence arrives last, finds the keep and leaves it, and ends the attempt all the same.
    held.release();
    expect(await stopping).toMatchObject({ ok: true, keep: "kept", attempt: { id: j.attemptId, outcome: "cancelled" } });
    expect(await j.port.heartbeat()).toEqual({ ok: false, error: "stale_attempt", ended: true });
    // The attempt has ended, and a retry of its keep answers the item it kept, never a second one.
    expect(await j.port.keepMade({ ...made, name: "Something else" }))
      .toEqual({ ok: true, value: { item: kept.value.item, again: true } });
    expect((await listed(j.owner)).map((item) => item.id)).toEqual([kept.value.item.id]);
  });
});

describe("a lost answer, and an attempt that ended some other way", () => {
  it("a keep whose answer was lost is read again, and a retry after Stop answers the same item", async () => {
    let lose = true;
    const env = withStore(async (request, forward) => {
      const answer = await forward(request);
      // The keep lands in the store, and its answer never comes back.
      if (lose && new URL(request.url).pathname === "/made/keep") throw new Error("connection reset");
      return answer;
    });
    const j = await runningJob(env);
    const first = await j.port.keepMade(made);
    if (!first.ok || !first.value.item) throw new Error("keep not read again");
    expect(first.value.again).toBe(true);
    lose = false;
    expect((await asSession(j.owner, "POST", "/v1/jobs/stop", { taskId: j.taskId })).body).toMatchObject({ keep: "kept" });
    expect(await j.port.keepMade(made)).toEqual({ ok: true, value: { item: first.value.item, again: true } });
    expect(await listed(j.owner)).toHaveLength(1);
  });

  it("a keep whose answer and read are both lost is unknown, never refused, and a retry finds what landed", async () => {
    let lose = true;
    const env = withStore(async (request, forward) => {
      const path = new URL(request.url).pathname;
      if (lose && path === "/made/kept") throw new Error("connection reset");
      const answer = await forward(request);
      if (lose && path === "/made/keep") throw new Error("connection reset");
      return answer;
    });
    const j = await runningJob(env);
    expect(await j.port.keepMade(made)).toEqual({ ok: false, error: "made_unknown" });
    lose = false;
    const again = await j.port.keepMade(made);
    expect(again).toMatchObject({ ok: true, value: { again: true, item: { name: "Opening hours" } } });
    expect(await listed(j.owner)).toHaveLength(1);
  });

  it("an attempt whose lease lapsed, or that settled, keeps nothing, and its refusal says it ended", async () => {
    const lapsed = await runningJob();
    await runInDurableObject(taskStub(lapsed.taskId), async (_instance, state) => {
      const record = await state.storage.get<AttemptJSON>(`attempt:${lapsed.attemptId}`);
      await state.storage.put(`attempt:${lapsed.attemptId}`, { ...record, leaseUntil: Date.now() / 1000 - 1 });
    });
    expect(await lapsed.port.keepMade(made)).toEqual({ ok: false, error: "lease_expired", ended: true });
    expect(await listed(lapsed.owner)).toEqual([]);

    const settled = await runningJob();
    expect((await settled.port.finish("failed", "empty_draft")).ok).toBe(true);
    expect(await settled.port.keepMade(made)).toEqual({ ok: false, error: "stale_attempt", ended: true });
    expect(await listed(settled.owner)).toEqual([]);
  });
});

describe("Stop when the store does not answer, and the fence itself", () => {
  it("a store that never answers is given up on after its limit, and Stop ends the attempt anyway", async () => {
    const j = await runningJob();
    let calls = 0;
    const silent = withStore(async (request, forward) => {
      if (new URL(request.url).pathname !== "/made/fence") return forward(request);
      calls += 1;
      return new Promise<Response>(() => {});
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stopping = cancelAttempt(silent, j.shop.tenant, j.taskId, j.attemptId, OWNER);
    // One wait short of the limit leaves Stop still waiting on the second call.
    await vi.advanceTimersByTimeAsync(KEEP_FENCE_MS * KEEP_FENCE_TRIES - 1);
    expect(calls).toBe(KEEP_FENCE_TRIES);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    expect(await stopping).toMatchObject({ ok: true, keep: "unknown", attempt: { outcome: "cancelled" } });
    expect(calls).toBe(KEEP_FENCE_TRIES);
  });

  it("fences once: a second fence changes nothing, a keep after it is refused, and a fence after a keep finds it", async () => {
    const shop = await setupShop();
    const call = (path: string, body: Record<string, unknown>) => tenantCall(bindings, shop.tenant, path, { method: "POST",
      headers: { "content-type": "application/json", "x-made": "1" }, body: JSON.stringify({ tenant: shop.tenant, ...body }) });
    const keep = { member: "pim", taskId: "t1", kind: "page", name: "Hours", body: made.body };

    expect(await (await call("/made/fence", { attemptId: "a1" })).json()).toEqual({ fenced: true });
    expect(await (await call("/made/fence", { attemptId: "a1" })).json()).toEqual({ fenced: true });
    const refused = await call("/made/keep", { ...keep, attemptId: "a1" });
    expect([refused.status, await refused.json()]).toEqual([409, { error: "stopped_before_kept" }]);
    const read = await call("/made/kept", { attemptId: "a1" });
    expect([read.status, await read.json()]).toEqual([409, { error: "stopped_before_kept" }]);

    const landed = (await (await call("/made/keep", { ...keep, attemptId: "a2" })).json()) as { item: { id: string } };
    expect(await (await call("/made/fence", { attemptId: "a2" })).json()).toEqual({ fenced: false, madeId: landed.item.id });
    expect(await (await call("/made/kept", { attemptId: "a2" })).json()).toMatchObject({ again: true, item: { id: landed.item.id } });

    const none = await call("/made/kept", { attemptId: "a3" });
    expect([none.status, await none.json()]).toEqual([404, { error: "not_kept" }]);
    const bad = await call("/made/fence", { attemptId: "a/../b" });
    expect(bad.status).toBe(400);
  });
});
