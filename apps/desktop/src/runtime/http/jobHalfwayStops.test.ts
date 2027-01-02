// Missing desktop recovery tests around a job that stops half way:
// - app closed mid-step -> reopened offline from sealed cache -> reconnected to live API
// - app closed before server crashed mid-step -> reopened folding unclosed live step as stopped (never done) -> recovered once via jobs.next
// - network drops after POST /v1/approvals/:id/decision reaches server -> app closes and reopens cleanly reconciled without double-sending
// - network drops after POST /v1/jobs/stop reaches server -> reconnect reconciles cancelled job without duplicate Stop POST.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildLiveStepEnd, buildLiveStepStart } from "../../../../../packages/agent-events/src/liveSteps";
import { settleApproval } from "../../chat/cards/respond";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { createStore, selectAsks, type ApprovalItem, type Store } from "../../state/store";
import { ShopCache } from "./cache";
import { HttpHost, POLL_MS } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  ORIGIN,
  SHOP_A,
  SHOP_B,
  T0,
  actionJson,
  approvalJson,
  fakeApi,
  iso,
  memoryCacheStore,
  memoryVault,
  replyDetail,
  serveShop,
  serveShops,
  shopToken,
  storedSession,
  taskJson,
  useMicrotaskCrypto,
  workerTaskJson,
  type FakeApi,
} from "./testkit";

const NOW = T0 + 600_000;
const TASK_ID = "worker-task-halfway-1111-2222-3333-444444444444";
const ATTEMPT_ID = "attempt-halfway-1";
const REQUEST_ID = "action-halfway-reply-1";
const DRAFTED_TEXT = "Yes, we are open until 20:00 today.";

function liveStepStartEvent(stepId: string, kind: "check_permissions" | "call_model", title: string, atMs: number) {
  return {
    kind: "agent",
    at: iso(atMs),
    via: `attempt:events:${ATTEMPT_ID}`,
    attemptId: ATTEMPT_ID,
    event: buildLiveStepStart({
      stepId,
      kind,
      member: "pim",
      title,
      startedAt: iso(atMs),
    }),
  };
}

function liveStepEndEvent(
  stepId: string,
  kind: "check_permissions" | "call_model",
  title: string,
  status: "done" | "failed",
  atMs: number,
) {
  return {
    kind: "agent",
    at: iso(atMs),
    via: `attempt:events:${ATTEMPT_ID}`,
    attemptId: ATTEMPT_ID,
    event: buildLiveStepEnd({
      stepId,
      kind,
      member: "pim",
      title,
      status,
      endedAt: iso(atMs),
    }),
  };
}

function runningMidStepTask() {
  const claimAt = T0 + 500_000;
  return taskJson({
    task: {
      id: TASK_ID,
      title: "A post about matcha",
      objective: "Write a post about matcha",
      state: "draft",
      createdAt: iso(claimAt - 2_000),
      updatedAt: iso(claimAt + 10_000),
    },
    events: [
      { kind: "created", at: iso(claimAt - 2_000), via: "POST /v1/chat/jobs" },
      { kind: "updated", at: iso(claimAt), via: `attempt:claim:${ATTEMPT_ID}` },
      liveStepStartEvent("step:permissions", "check_permissions", "Checking permissions", claimAt + 1_000),
      liveStepEndEvent("step:permissions", "check_permissions", "Checked permissions", "done", claimAt + 2_000),
      liveStepStartEvent("step:call_model", "call_model", "Preparing the draft", claimAt + 3_000),
    ],
    attempts: [
      {
        id: ATTEMPT_ID,
        executorId: "pim",
        status: "active",
        deadline: Math.floor((NOW + 900_000) / 1000),
        leaseUntil: Math.floor((NOW + 240_000) / 1000),
      },
    ],
    actions: [],
    drafts: [],
  });
}

function crashedMidStepTask() {
  const claimAt = T0 + 500_000;
  return taskJson({
    task: {
      id: TASK_ID,
      title: "A post about matcha",
      objective: "Write a post about matcha",
      state: "draft",
      createdAt: iso(claimAt - 2_000),
      updatedAt: iso(NOW + 60_000),
    },
    events: [
      { kind: "created", at: iso(claimAt - 2_000), via: "POST /v1/chat/jobs" },
      { kind: "updated", at: iso(claimAt), via: `attempt:claim:${ATTEMPT_ID}` },
      liveStepStartEvent("step:permissions", "check_permissions", "Checking permissions", claimAt + 1_000),
      liveStepEndEvent("step:permissions", "check_permissions", "Checked permissions", "done", claimAt + 2_000),
      liveStepStartEvent("step:call_model", "call_model", "Preparing the draft", claimAt + 3_000),
    ],
    attempts: [
      {
        id: ATTEMPT_ID,
        executorId: "pim",
        status: "done",
        outcome: "failed",
        reason: "silent",
        finishedAt: Math.floor((NOW + 60_000) / 1000),
        deadline: Math.floor((NOW + 900_000) / 1000),
        leaseUntil: Math.floor((NOW + 30_000) / 1000),
      },
    ],
    actions: [],
    drafts: [],
  });
}

function completedTask() {
  const claimAt = T0 + 500_000;
  return taskJson({
    task: {
      id: TASK_ID,
      title: "A post about matcha",
      objective: "Write a post about matcha",
      state: "draft",
      createdAt: iso(claimAt - 2_000),
      updatedAt: iso(NOW + 30_000),
    },
    events: [
      { kind: "created", at: iso(claimAt - 2_000), via: "POST /v1/chat/jobs" },
      { kind: "updated", at: iso(claimAt), via: `attempt:claim:${ATTEMPT_ID}` },
      liveStepStartEvent("step:permissions", "check_permissions", "Checking permissions", claimAt + 1_000),
      liveStepEndEvent("step:permissions", "check_permissions", "Checked permissions", "done", claimAt + 2_000),
      liveStepStartEvent("step:call_model", "call_model", "Preparing the draft", claimAt + 3_000),
      liveStepEndEvent("step:call_model", "call_model", "Prepared the draft", "done", NOW + 25_000),
    ],
    attempts: [
      {
        id: ATTEMPT_ID,
        executorId: "pim",
        status: "done",
        outcome: "done",
        finishedAt: Math.floor((NOW + 30_000) / 1000),
        deadline: Math.floor((NOW + 900_000) / 1000),
        leaseUntil: Math.floor((NOW + 240_000) / 1000),
      },
    ],
    actions: [],
    drafts: [
      {
        attemptId: ATTEMPT_ID,
        member: "pim",
        job: "post",
        text: "Ceremonial matcha is back on tap!",
        at: iso(NOW + 28_000),
      },
    ],
  });
}

function openReplyApproval() {
  return approvalJson({
    id: REQUEST_ID,
    taskId: TASK_ID,
    kind: "reply",
    revision: 1,
    attemptId: ATTEMPT_ID,
    detail: {
      ...replyDetail(REQUEST_ID, DRAFTED_TEXT),
      recipient: "Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      payloadHash: "b".repeat(64),
    },
  });
}

async function settled() {
  for (let i = 0; i < 10; i += 1) await vi.advanceTimersByTimeAsync(5);
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);
const asks = (store: Store) => selectAsks(store.getState()).map((a) => a.item as ApprovalItem);

function goOffline(api: FakeApi) {
  api
    .on("GET", "/v1/tasks", "offline")
    .on("GET", "/v1/approvals", "offline")
    .on("GET", "/v1/schedules", "offline")
    .on("GET", "/v1/inbound/attention", "offline")
    .on("GET", "/v1/routines", "offline");
}

const runtimes: HttpRuntime[] = [];
function track(rt: HttpRuntime): HttpRuntime {
  runtimes.push(rt);
  return rt;
}

function serveTasksDirect(api: FakeApi, tasks: unknown[], onlyBearer?: string) {
  api.on("GET", "/v1/tasks", (req) => {
    if (onlyBearer !== undefined && req.bearer !== onlyBearer) {
      return { status: 200, json: { tasks: [], next: null } };
    }
    return { status: 200, json: { tasks: [...tasks].reverse(), next: null } };
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});

afterEach(() => {
  while (runtimes.length > 0) runtimes.pop()?.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("desktop recovery when a job stops half way (app closed / network gone)", () => {
  it("keeps a running mid-step job honest across app close -> offline reopen -> reconnect without queueing offline writes", async () => {
    const cacheStore = memoryCacheStore();
    const vault = memoryVault(storedSession(NOW));
    const api = serveShop(fakeApi(), {
      tasks: [runningMidStepTask()],
      approvals: [],
    });
    serveTasksDirect(api, [runningMidStepTask()]);

    // 1. First app session observes the job running mid-step (call_model open, not done) and seals its cache.
    const cache1 = new ShopCache(cacheStore);
    const session1 = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, onEnd: () => cache1.clear() });
    const host1 = new HttpHost({ session: session1, cache: cache1, now: () => Date.now() });
    const rt1 = track(new HttpRuntime(host1));
    await rt1.connect();
    await settled();

    const midFlight = await rt1.request("jobs.get", { job: TASK_ID });
    expect(midFlight.trace.find((s) => s.live?.kind === "call_model")).toMatchObject({
      result: "running",
      confirmedDone: false,
      live: { kind: "call_model", status: "running" },
    });

    // App closes while the job is still running on the server.
    rt1.close();

    // 2. App reopens while network is gone: loads the sealed cache honestly (never claims done) and refuses writes.
    goOffline(api);
    const cache2 = new ShopCache(cacheStore);
    const session2 = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, onEnd: () => cache2.clear() });
    const host2 = new HttpHost({ session: session2, cache: cache2, now: () => Date.now() });
    const rt2 = track(new HttpRuntime(host2));
    await rt2.connect();
    await settled();

    // Sealed offline cache strips raw events and falls back to the active attempt trace (`result: "running"`),
    // never fabricating `pass` / `confirmedDone: true` or a completed draft.
    expect(host2.link).toBe("offline");
    expect(host2.cache).toEqual({ kind: "showing", at: expect.any(Number) });
    const cachedJob = await rt2.request("jobs.get", { job: TASK_ID });
    expect(cachedJob.trace.length).toBeGreaterThan(0);
    expect(cachedJob.trace[0]?.result).toBe("running");
    expect(cachedJob.trace.every((s) => s.result !== "pass" && s.confirmedDone !== true)).toBe(true);
    expect(cachedJob.draft).toBeUndefined();

    // Offline stop must fail closed and send zero POST /v1/jobs/stop requests.
    const stopErr = await refusal(rt2.request("jobs.stop", { job: TASK_ID }));
    expect(stopErr).toMatchObject({ code: "offline", message: t("rt.offline") });
    expect(api.to("POST", "/v1/jobs/stop")).toEqual([]);

    // 3. Network returns after the server finished the job while the app was closed -> reconciles cleanly to done.
    serveShop(api, { tasks: [completedTask()], approvals: [] });
    serveTasksDirect(api, [completedTask()]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();

    expect(host2.link).toBe("open");
    expect(host2.cache).toEqual({ kind: "none" });

    const recovered = await rt2.request("jobs.get", { job: TASK_ID });
    expect(recovered.trace.find((s) => s.live?.kind === "call_model")).toMatchObject({
      result: "pass",
      confirmedDone: true,
      live: { kind: "call_model", status: "done" },
    });
    expect(recovered.draft).toBe("Ceremonial matcha is back on tap!");
    expect(api.to("POST", "/v1/jobs/stop")).toEqual([]);
    rt2.close();
  });

  it("folds a server mid-step crash observed after app reopen as stopped (never done) and recovers once via jobs.next", async () => {
    const cacheStore = memoryCacheStore();
    const vault = memoryVault(storedSession(NOW));
    const api = fakeApi();
    serveShops(api, [SHOP_A, SHOP_B], {}, () => Date.now(), {
      [SHOP_A.id]: {
        tasks: [runningMidStepTask()],
        team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
      },
      [SHOP_B.id]: {
        tasks: [],
        team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
      },
    });
    const ownerA = shopToken(SHOP_A.id, "owner");
    serveTasksDirect(api, [runningMidStepTask()], ownerA);

    // First session observes running mid-step, then closes.
    const cache1 = new ShopCache(cacheStore);
    const session1 = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, onEnd: () => cache1.clear() });
    const rt1 = track(new HttpRuntime(new HttpHost({ session: session1, cache: cache1, now: () => Date.now() })));
    await rt1.connect();
    await settled();
    rt1.close();

    // Server dies mid-step before app reopens (call_model never ended; attempt ended failed/silent).
    vi.setSystemTime(NOW + 90_000);
    serveShops(api, [SHOP_A, SHOP_B], {}, () => Date.now(), {
      [SHOP_A.id]: {
        tasks: [crashedMidStepTask()],
        team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
      },
      [SHOP_B.id]: {
        tasks: [],
        team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
      },
    });
    serveTasksDirect(api, [crashedMidStepTask()], ownerA);

    const cache2 = new ShopCache(cacheStore);
    const session2 = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, onEnd: () => cache2.clear() });
    const rt2 = track(new HttpRuntime(new HttpHost({ session: session2, cache: cache2, now: () => Date.now() })));
    await rt2.connect();
    await settled();

    const crashed = await rt2.request("jobs.get", { job: TASK_ID });
    expect(crashed.trace.find((s) => s.live?.kind === "call_model")).toMatchObject({
      result: "stopped",
      confirmedDone: false,
      live: { kind: "call_model", status: "stopped" },
    });
    expect(crashed.next).toEqual(["retry", "skip"]);

    // Owner presses retry once: POST /v1/jobs/next fires once and reconciles the completed job.
    api.on("POST", "/v1/jobs/next", () => {
      serveShops(api, [SHOP_A, SHOP_B], {}, () => Date.now(), {
        [SHOP_A.id]: {
          tasks: [completedTask()],
          team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
        },
        [SHOP_B.id]: {
          tasks: [],
          team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
        },
      });
      serveTasksDirect(api, [completedTask()], ownerA);
      return { status: 200, json: { taskId: TASK_ID, outcome: "done", already: false } };
    });

    const nextResult = await rt2.request("jobs.next", {
      job: TASK_ID,
      act: "retry",
      id: "11111111-2222-4333-8444-555555555555",
      at: crashed.at,
    });
    expect(nextResult).toMatchObject({ job: TASK_ID, already: false });
    expect(api.to("POST", "/v1/jobs/next")).toHaveLength(1);
    const afterRetry = await rt2.request("jobs.get", { job: TASK_ID });
    expect(afterRetry.trace.find((s) => s.live?.kind === "call_model")).toMatchObject({
      result: "pass",
      confirmedDone: true,
      live: { kind: "call_model", status: "done" },
    });
    expect(afterRetry.draft).toBe("Ceremonial matcha is back on tap!");
    expect(afterRetry.next).toEqual([]);
    rt2.close();
  });

  it("never double-sends an approval when the network drops after the server settled it and the app closes and reopens", async () => {
    const cacheStore = memoryCacheStore();
    const vault = memoryVault(storedSession(NOW));
    const api = serveShop(fakeApi(), {
      tasks: [
        taskJson({
          task: { id: TASK_ID, title: "A reply to a customer", objective: "Answer customer", state: "draft" },
          actions: [
            actionJson({
              id: REQUEST_ID,
              operationType: "line.message.push",
              targetResourceId: "U55555555555555555555555555555555",
              payload: { text: DRAFTED_TEXT },
              recipients: ["Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
              state: "proposed",
            }),
          ],
        }),
      ],
      approvals: [openReplyApproval()],
    });

    const cache1 = new ShopCache(cacheStore);
    const session1 = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, onEnd: () => cache1.clear() });
    const host1 = new HttpHost({ session: session1, cache: cache1, now: () => Date.now() });
    const rt1 = track(new HttpRuntime(host1));
    const store1 = createStore(rt1, { firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
    await store1.actions.init();
    await settled();

    const [card] = asks(store1);
    if (!card) throw new Error("expected an open approval card");

    // Decision reaches server (which settles and confirms it), then the network drops (`offline`) before the response returns.
    const decisionPath = `/v1/approvals/${REQUEST_ID}/decision`;
    api.on("POST", decisionPath, () => {
      serveShop(api, {
        tasks: [
          taskJson({
            task: { id: TASK_ID, title: "A reply to a customer", objective: "Answer customer", state: "draft" },
            actions: [
              actionJson({
                id: REQUEST_ID,
                operationType: "line.message.push",
                targetResourceId: "U55555555555555555555555555555555",
                payload: { text: DRAFTED_TEXT },
                recipients: ["Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
                state: "confirmed",
              }),
            ],
          }),
        ],
        approvals: [],
      });
      return "offline";
    });

    const words = await settleApproval(store1, "buddy", card, "once");
    expect(words).toBe(t("rt.ask.noReply"));
    expect(api.to("POST", decisionPath)).toHaveLength(1);
    // Card is NEVER marked resolved locally without a server confirmation.
    const beforeClose = store1
      .getState()
      .chats.buddy?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === `${REQUEST_ID}@1`);
    expect(beforeClose?.resolved).toBeUndefined();

    // App closes right after the dropped response, then reopens once network is back.
    rt1.close();
    const cache2 = new ShopCache(cacheStore);
    const session2 = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, onEnd: () => cache2.clear() });
    const rt2 = track(new HttpRuntime(new HttpHost({ session: session2, cache: cache2, now: () => Date.now() })));
    const store2 = createStore(rt2, { firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
    await store2.actions.init();
    await settled();

    // Reopened app reconciles cleanly: card is gone from Needs you, and ZERO duplicate decision POST was sent.
    expect(asks(store2)).toEqual([]);
    expect(api.to("POST", decisionPath)).toHaveLength(1);
    rt2.close();
  });

  it("reconciles a Stop whose response dropped over the network without resending Stop", async () => {
    const cacheStore = memoryCacheStore();
    const vault = memoryVault(storedSession(NOW));
    const api = fakeApi();
    const runningWorker = workerTaskJson({
      id: TASK_ID,
      member: "pim",
      job: "post",
      title: "A post about matcha",
      claimedAt: NOW - 30_000,
      status: "active",
      outcome: undefined,
      draft: null,
    });
    const cancelledWorker = workerTaskJson({
      id: TASK_ID,
      member: "pim",
      job: "post",
      title: "A post about matcha",
      claimedAt: NOW - 30_000,
      outcome: "cancelled",
      draft: null,
    });
    serveShops(api, [SHOP_A, SHOP_B], {}, () => Date.now(), {
      [SHOP_A.id]: {
        tasks: [runningWorker],
        team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
      },
      [SHOP_B.id]: {
        tasks: [],
        team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
      },
    });

    const cache = new ShopCache(cacheStore);
    const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, onEnd: () => cache.clear() });
    const rt = track(new HttpRuntime(new HttpHost({ session, cache, now: () => Date.now() })));
    await rt.connect();
    await settled();

    // Stop reaches server (cancelling the job), then the connection drops before the response arrives.
    api.on("POST", "/v1/jobs/stop", () => {
      serveShops(api, [SHOP_A, SHOP_B], {}, () => Date.now(), {
        [SHOP_A.id]: {
          tasks: [cancelledWorker],
          team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
        },
        [SHOP_B.id]: {
          tasks: [],
          team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
        },
      });
      return "offline";
    });

    const err = await refusal(rt.request("jobs.stop", { job: TASK_ID }));
    expect(err).toMatchObject({ code: "offline" });
    expect(api.to("POST", "/v1/jobs/stop")).toHaveLength(1);

    // Next refresh reconciles cancelled state + offers Start it again without resending Stop.
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await settled();
    const after = await rt.request("jobs.get", { job: TASK_ID });
    expect(after.next).toEqual(["restart"]);
    expect(api.to("POST", "/v1/jobs/stop")).toHaveLength(1);
    rt.close();
  });
});
