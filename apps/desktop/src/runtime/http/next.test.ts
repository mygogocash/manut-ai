// The owner's next step for a job on Connected (item 237o2; docs/decisions/237o2-job-next-connected.md), over the fake API: a member's
// job lists what it offers (`next`), and `jobs.next` sends exactly `{ taskId, act, pressId, attemptId }` to `POST /v1/jobs/next` with the
// shop's own owner session, refuses here with nothing sent what the API would refuse for the job as read, says the API's refusals in
// words, and keeps a press whose answer was lost, sending it again exactly as it went, so the API answers what it did with it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { ShopCache } from "./cache";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { decodeNext } from "./next";
import { ApiSession } from "./session";
import {
  fakeApi,
  memoryCacheStore,
  memoryVault,
  ORIGIN,
  serveShops,
  SHOP_A,
  SHOP_B,
  shopToken,
  storedSession,
  T0,
  useMicrotaskCrypto,
  workerTaskJson,
  type ShopWorkJson,
} from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const NEXT = "/v1/jobs/next";
const PRESS = "11111111-2222-4333-8444-555555555555";

/** Pim's post, failed on the budget; Nam's reply, stopped by the owner; Ton's summary, done; a task that is no member's job. */
function work(over: Partial<ShopWorkJson> = {}): Partial<ShopWorkJson> {
  return {
    tasks: [
      workerTaskJson({ id: "worker-task-pim", member: "pim", job: "post", title: "A post", claimedAt: T0 + 60_000, outcome: "failed", reason: "budget", draft: null }),
      workerTaskJson({ id: "worker-task-nam", member: "nam", claimedAt: T0 + 90_000, outcome: "cancelled", draft: null }),
      workerTaskJson({ id: "worker-task-ton", member: "ton", job: "daily_summary", title: "Sales summary for 2026-11-22", claimedAt: T0 + 120_000 }),
      workerTaskJson({ id: "people-task-1", member: "pim", claimedAt: T0 + 130_000, outcome: "failed", reason: "budget", draft: null }),
    ],
    team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
    ...over,
  };
}

async function opened() {
  const api = fakeApi();
  serveShops(api, [SHOP_A, SHOP_B], {}, () => NOW, { [SHOP_A.id]: work(), [SHOP_B.id]: work() });
  const cache = new ShopCache(memoryCacheStore());
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const rt = new HttpRuntime(new HttpHost({ session, cache }));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, req };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);
const sent = (api: ReturnType<typeof fakeApi>) => api.calls.filter((c) => c.method === "POST" && c.path === NEXT).map((c) => [c.bearer, c.body]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what a job offers on Connected", () => {
  it("lists Try again and Skip for a failed member's job, Start it again for a stopped one, nothing for one done, and no road for any other task", async () => {
    const { req } = await opened();
    expect((await req("jobs.get", { job: "worker-task-pim" })).next).toEqual(["retry", "skip"]);
    expect((await req("jobs.get", { job: "worker-task-nam" })).next).toEqual(["restart"]);
    expect((await req("jobs.get", { job: "worker-task-ton" })).next).toEqual([]);
    expect(await req("jobs.get", { job: "people-task-1" })).not.toHaveProperty("next");
  });
});

describe("what a job offers when its log or actions are not simple", () => {
  const action = (state: string, expiresAt: number) => ({ id: "a1", taskId: "worker-task-nam", operationType: "line.message.push", targetResourceId: "t", recipients: [],
    payload: {}, state, proposedAt: T0, expiresAt, approvedAt: null, approvedBy: "", dispatchedAt: null });
  const offered = async (task: Record<string, unknown>) => {
    const api = fakeApi();
    serveShops(api, [SHOP_A, SHOP_B], {}, () => NOW, { [SHOP_A.id]: { ...work(), tasks: [task as never] }, [SHOP_B.id]: work() });
    const cache = new ShopCache(memoryCacheStore());
    const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
    const rt = new HttpRuntime(new HttpHost({ session, cache }));
    await rt.connect();
    return (await (rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>)("jobs.get", { job: "worker-task-nam" })).next;
  };

  it("offers no Start it again while a send is dispatching, and reads an approval past its time as expired", async () => {
    const stopped = workerTaskJson({ id: "worker-task-nam", member: "nam", claimedAt: T0 + 90_000, outcome: "cancelled", draft: null });
    expect(await offered({ ...stopped, actions: [action("dispatching", NOW + 3_600_000)] })).toEqual([]);
    const waiting = workerTaskJson({ id: "worker-task-nam", member: "nam", claimedAt: T0 + 90_000, outcome: "awaiting_owner", draft: null });
    expect(await offered({ ...waiting, actions: [action("proposed", NOW + 3_600_000)] })).toEqual([]);
    expect(await offered({ ...waiting, actions: [action("proposed", NOW - 1_000)] })).toEqual(["restart"]);
  });

  it("takes the attempt whose claim the log still holds as the newest, not one whose claim was compacted away", async () => {
    const newer = workerTaskJson({ id: "worker-task-nam", member: "nam", claimedAt: T0 + 90_000, outcome: "cancelled", draft: null });
    const older = workerTaskJson({ id: "worker-task-nam", member: "nam", claimedAt: T0 + 30_000, outcome: "failed", reason: "budget", draft: null });
    const old = { ...older.attempts[0], id: "old-attempt" };
    // The log kept only the newer attempt's claim; the older attempt's entry is gone and its deadline is later.
    const task = { ...newer, attempts: [newer.attempts[0], { ...old, deadline: newer.attempts[0].deadline + 1_000 }] };
    expect(await offered(task)).toEqual(["restart"]);
  });
});

describe("pressing one", () => {
  it("sends exactly { taskId, act, pressId, attemptId } with the shop's own session, reads the shop again, and answers the job to show", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-pim" });
    api.on("POST", NEXT, { status: 200, json: { taskId: "worker-task-pim", member: "pim", outcome: "done", already: false } });
    const reads = api.to("GET", "/v1/tasks").length;
    expect(await req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at })).toEqual({ job: "worker-task-pim", already: false });
    expect(sent(api)).toEqual([[OWNER_A, { taskId: "worker-task-pim", act: "retry", pressId: PRESS, attemptId: "worker-task-pim-attempt" }]]);
    expect(api.to("GET", "/v1/tasks").length).toBeGreaterThan(reads);
  });

  it("answers a restart's new run, and a press the API already took", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-nam" });
    api.on("POST", NEXT, { status: 200, json: { taskId: "worker-task-new", already: true } });
    expect(await req("jobs.next", { job: job.id, act: "restart", id: PRESS, at: job.at })).toEqual({ job: "worker-task-new", already: true });
  });

  it("refuses here, sending nothing, a view the read moved past, an act not offered, a task not in the read, a bad press, and a helper", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-pim" });
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at - 1 }))).toEqual({ code: "moved", message: t("job.next.moved") });
    expect(await refusal(req("jobs.next", { job: job.id, act: "restart", id: PRESS, at: job.at }))).toEqual({ code: "not_offered", message: t("job.next.notOffered") });
    const other = await req("jobs.get", { job: "people-task-1" });
    expect(await refusal(req("jobs.next", { job: other.id, act: "retry", id: PRESS, at: other.at }))).toEqual({ code: "not_offered", message: t("job.next.notOffered") });
    expect(await refusal(req("jobs.next", { job: "worker-task-none", act: "retry", id: PRESS, at: job.at }))).toMatchObject({ code: "not_found" });
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: "short", at: job.at }))).toMatchObject({ code: "bad_request" });
    expect(await refusal(req("jobs.next", { job: job.id, act: "redo", id: PRESS, at: job.at }))).toMatchObject({ code: "bad_request" });
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at }))).toMatchObject({ code: "owner_only" });
    expect(sent(api)).toEqual([]);
  });

  it("says the API's refusals in words, and a refusal ends the press: the same id is checked against the read again", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-pim" });
    for (const [status, code, words] of [
      [409, "moved", t("job.next.moved")],
      [409, "not_offered", t("job.next.notOffered")],
      [409, "not_redoable", t("job.next.notRedoable")],
      [409, "team_paused", t("job.redo.paused")],
      [409, "member_paused", t("job.redo.memberPaused")],
      [403, "feature_disabled", t("job.redo.switchedOff")],
    ] as const) {
      api.on("POST", NEXT, { status, json: { error: code } });
      expect(await refusal(req("jobs.next", { job: job.id, act: "skip", id: PRESS, at: job.at })), code).toEqual({ code, message: words });
    }
    expect(sent(api)).toHaveLength(6);
    expect(await refusal(req("jobs.next", { job: job.id, act: "skip", id: PRESS, at: job.at - 1 }))).toMatchObject({ code: "moved" });
    expect(sent(api)).toHaveLength(6);
  });

  it("keeps a press whose connection dropped (offline) as unknown, and a reopened screen's new id still sends the first press", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-nam" });
    api.on("POST", NEXT, "offline");
    expect(await refusal(req("jobs.next", { job: job.id, act: "restart", id: PRESS, at: job.at }))).toEqual({ code: "unknown", message: t("job.next.unknown") });
    // The canvas was closed and opened again, so it makes a new id; the host sends the press it kept, with the first id.
    const REOPENED = "99999999-2222-4333-8444-555555555555";
    api.on("POST", NEXT, { status: 200, json: { taskId: "worker-task-new", already: true } });
    expect(await req("jobs.next", { job: job.id, act: "restart", id: REOPENED, at: job.at })).toEqual({ job: "worker-task-new", already: true });
    const bodies = sent(api).map(([, body]) => body as { pressId: string });
    expect(bodies).toHaveLength(2);
    expect(bodies.map((b) => b.pressId)).toEqual([PRESS, PRESS]);
  });

  it("keeps a press whose answer was lost, says it could not confirm, and sends it again as it went, even once the read moved", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-pim" });
    api.on("POST", NEXT, { status: 503, json: { error: "next_unconfirmed" } });
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at }))).toEqual({ code: "unknown", message: t("job.next.unknown") });
    // An answer that cannot be read is no confirmation either.
    api.on("POST", NEXT, { status: 200, json: { outcome: "done" } });
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at }))).toEqual({ code: "unknown", message: t("job.next.unknown") });
    // The screen presses again with its old view; the read may have moved since. It goes as it first went, and the API says it took it.
    api.on("POST", NEXT, { status: 200, json: { taskId: "worker-task-pim", already: true } });
    expect(await req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at - 5 })).toEqual({ job: "worker-task-pim", already: true });
    const bodies = sent(api).map(([, body]) => body);
    expect(bodies).toHaveLength(3);
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    // Answered, the press is let go: the same id is a new press, checked against the read.
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at - 5 }))).toMatchObject({ code: "moved" });
    expect(sent(api)).toHaveLength(3);
  });

  it("lets a late reply of an earlier press leave the newer press kept for the same job (rule 1)", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-pim" });
    const Q = "aaaaaaaa-2222-4333-8444-555555555555";
    const settle = async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); };
    const done = { status: 200, json: { taskId: "worker-task-pim", already: false } } as const;
    // The canvas was reopened, so two calls share press P and are both in flight; a later press Q follows once P's first reply
    // has let P go, and Q's answer is lost.
    api.on("POST", NEXT, done, done, "offline", done);
    const holdFirst = api.hold("POST", NEXT, (r) => (r.body as { pressId: string }).pressId === PRESS);
    const holdSecond = api.hold("POST", NEXT, (r) => (r.body as { pressId: string }).pressId === PRESS);
    const first = req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at });
    await settle();
    const second = req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at });
    await settle();
    holdFirst.release();
    await first;
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: Q, at: job.at }))).toMatchObject({ code: "unknown" });
    // P's second reply arrives late. It must not delete Q.
    holdSecond.release();
    await second;
    // The screen presses again with a new id: Q is the press that goes, exactly as it went.
    await req("jobs.next", { job: job.id, act: "retry", id: "bbbbbbbb-2222-4333-8444-555555555555", at: job.at });
    const ids = sent(api).map(([, body]) => (body as { pressId: string }).pressId);
    expect(ids).toEqual([PRESS, PRESS, Q, Q]);
  });

  it("answers offline, sending nothing, while only a kept read of the shop is shown", async () => {
    const { api, req } = await opened();
    const job = await req("jobs.get", { job: "worker-task-pim" });
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await refusal(req("jobs.next", { job: job.id, act: "retry", id: PRESS, at: job.at }))).toEqual({ code: "offline", message: t("rt.offline") });
    expect(sent(api)).toEqual([]);
  });
});

describe("the answer", () => {
  it("reads the job to show and whether it was done before, and nothing that is not one", () => {
    expect(decodeNext({ taskId: "worker-task-1", already: false, outcome: "done" })).toEqual({ job: "worker-task-1", already: false });
    for (const json of [null, {}, { taskId: "", already: false }, { taskId: "t" }, { taskId: "t", already: "no" }, "t"]) expect(decodeNext(json)).toBeNull();
  });
});
