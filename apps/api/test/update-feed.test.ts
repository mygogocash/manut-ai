import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/index";
import { standInProvider } from "../src/model-provider";
import { PAUSED_REMINDER_MS, routineStateKey } from "../src/routine-store";
import { nightOf, nightReplyKey, type RoutineView } from "../src/routines";
import { tenantCall, tenantExport, tenantStub } from "../src/tenant-data";
import { dayCounts, MAX_POSTS, type UpdateDraft, type UpdatePost } from "../src/update-store";
import { runWorker } from "../src/workers";
import { tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  bindings,
  failingWhere,
  joinHelper,
  linkedOwner,
  setFlags,
  setupShop,
  shopConsents,
  signIn,
  stubLine,
  type Shop,
} from "./people-fixtures";

// Item 333a, in real workerd: Manut's update feed. Posts are derived from what the shop already records, kept per shop in
// its TenantObject (the newest MAX_POSTS), carried by the export and removed by every wipe, read newest first with a
// shop's session at `GET /v1/feed`, and shown to a helper only where the owner's switches let them see what the post is
// about. Each producer writes where its event is recorded, and a post that cannot be written never fails that event.

const enc = encodeURIComponent;
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const ON = async () => ({ officeCloud: true, officeExternalWrites: true });

beforeEach(async () => {
  expect((await setFlags({ officeInbound: true, officeCloud: true, officeExternalWrites: true })).status).toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Page = { posts: UpdatePost[]; next: string | null };

/// One post written as a producer in another object writes it.
async function post(tenant: string, draft: Record<string, unknown>, headers: Record<string, string> = { "x-updates": "1" }) {
  const response = await tenantCall(bindings, tenant, "/updates/post", { method: "POST",
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ tenant, ...draft }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const jobDone = (at: number, taskId = `worker-task-${crypto.randomUUID()}`): UpdateDraft =>
  ({ kind: "job.done", member: "ton", at, opens: { task: taskId }, params: { taskId } });

async function feed(headers: { authorization?: string }, query = "") {
  return asSession<Page>(headers, "GET", `/v1/feed${query}`);
}

async function exported(tenant: string): Promise<unknown[]> {
  const response = await tenantCall(bindings, tenant, `/updates/export?tenant=${enc(tenant)}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { posts: unknown[] }).posts;
}

/// A morning brief routine the owner makes, and a write to the shop's routines as its clock makes one.
async function briefRoutine(shop: Shop, owner: { authorization: string }) {
  const made = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
    { name: "Ton's morning numbers", action: "brief", trigger: { kind: "daily", at: "08:00" } });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const write = (path: string, body: Record<string, unknown>) => tenantCall(bindings, shop.tenant, path, { method: "POST",
    headers: { "content-type": "application/json", "x-routines": "1" }, body: JSON.stringify({ tenant: shop.tenant, ...body }) });
  return { routineId: made.body.routine.id, member: made.body.routine.member, write };
}

async function ownedShop(): Promise<{ shop: Shop; owner: { authorization: string } }> {
  const shop = await setupShop(`Feed shop ${crypto.randomUUID().slice(0, 8)}`);
  return { shop, owner: await tenantSession(shop.tenant) };
}

describe("the store", () => {
  it("keeps a post with counts, ids and times only, and refuses any other value", async () => {
    const { shop, owner } = await ownedShop();
    const at = Date.UTC(2026, 11, 5, 3, 0, 0);
    expect(await post(shop.tenant, jobDone(at, "worker-task-1"))).toEqual({ status: 200, body: { posted: true } });
    const read = await feed(owner);
    expect(read).toEqual({ status: 200, body: { posts: [{ id: expect.stringMatching(/^upd-/), kind: "job.done",
      member: "ton", at: new Date(at).toISOString(), opens: { task: "worker-task-1" }, params: { taskId: "worker-task-1" } }],
      next: null } });

    // Words never fit: no kind has a field for them, and an id or a code is never a sentence.
    for (const draft of [
      { ...jobDone(at), params: { taskId: "t-1", text: "Khun Nok asked where her parcel is" } },
      { ...jobDone(at), params: { taskId: "Khun Nok asked where" } },
      { kind: "job.failed", member: "ton", at, opens: { task: "t-1" }, params: { reason: "The customer said no" } },
      { kind: "night.replied", member: "nam", at, opens: { routine: "rt-1" }, params: { count: "three" } },
      { kind: "night.replied", member: "nam", at, opens: { routine: "rt-1" }, params: { count: 0, waiting: -1 } },
      { kind: "night.replied", member: "nam", at, opens: { routine: "rt-1" }, params: { count: 0, failed: "one" } },
      { kind: "budget.near", member: "manut", at, opens: { page: "budget" }, params: { percent: 180, month: "2026-12" } },
      { ...jobDone(at), kind: "message.said" },
      { ...jobDone(at), member: "Nok" },
      { ...jobDone(at), opens: { url: "https://example.com" } },
      { ...jobDone(at), title: "Answer Khun Nok" },
    ]) {
      expect([draft, (await post(shop.tenant, draft)).status]).toEqual([draft, 400]);
    }
    // Only the shop's own objects post, with their header.
    expect((await post(shop.tenant, jobDone(at), {})).status).toBe(403);
    expect((await feed(owner)).body.posts).toHaveLength(1);
  });

  it("keeps the newest posts only, reads them newest first a page at a time, and places a late one by its time", async () => {
    const { shop, owner } = await ownedShop();
    const start = Date.UTC(2026, 11, 1);
    for (let i = 0; i < MAX_POSTS + 5; i += 1) {
      expect((await post(shop.tenant, jobDone(start + i * 60_000, `worker-task-${i}`))).status).toBe(200);
    }
    expect(await exported(shop.tenant)).toHaveLength(MAX_POSTS);
    const first = await feed(owner, "?limit=100");
    expect(first.body.posts.map((one) => one.params.taskId)[0]).toBe(`worker-task-${MAX_POSTS + 4}`);
    expect(first.body.next).toBe(`${Date.parse(first.body.posts[99]!.at)}.${first.body.posts[99]!.id}`);
    const second = await feed(owner, `?limit=100&before=${first.body.next}`);
    expect(second.body.posts).toHaveLength(100);
    // The five oldest fell off: the feed's last post is the sixth ever written.
    expect(second.body.posts[99]!.params.taskId).toBe("worker-task-5");
    expect(second.body.next).toBeNull();
    // A post written late for an earlier moment sits where it happened, not on top.
    await post(shop.tenant, jobDone(start + 100 * 60_000 + 30_000, "worker-task-late"));
    const all = [...(await feed(owner, "?limit=100")).body.posts];
    expect(all[0]!.params.taskId).toBe(`worker-task-${MAX_POSTS + 4}`);
  });

  it("posts a once-key once, even after its post fell off, and counts a merge-key's posts on one line", async () => {
    const { shop, owner } = await ownedShop();
    const at = Date.UTC(2026, 11, 5, 15, 0, 0);
    const budget = { kind: "budget.near", member: "manut", at, opens: { page: "budget" }, params: { percent: 80,
      month: "2026-12" }, once: "budget:2026-12" };
    expect((await post(shop.tenant, budget)).body).toEqual({ posted: true });
    expect((await post(shop.tenant, { ...budget, at: at + 1 })).body).toEqual({ posted: false });
    const night = { kind: "night.replied", member: "nam", opens: { routine: "rt-a" }, params: { routineId: "rt-a", count: 1 },
      merge: `night:rt-a:${nightOf(at)}` };
    await post(shop.tenant, { ...night, at });
    await post(shop.tenant, { ...night, at: at + 60_000 });
    await post(shop.tenant, { ...night, at: at + 120_000 });
    const posts = (await feed(owner)).body.posts;
    expect(posts.map((one) => [one.kind, one.params])).toEqual([
      ["night.replied", { routineId: "rt-a", count: 3 }],
      ["budget.near", { percent: 80, month: "2026-12" }],
    ]);
    expect(posts[0]!.at).toBe(new Date(at + 120_000).toISOString());
    for (let i = 0; i < MAX_POSTS; i += 1) await post(shop.tenant, jobDone(at + 1_000_000 + i));
    expect((await post(shop.tenant, { ...budget, at: at + 2_000_000 })).body).toEqual({ posted: false });
  });

  it("places a counted post again by its newest time, and never by an older one recorded late", async () => {
    const { shop, owner } = await ownedShop();
    const at = Date.UTC(2026, 11, 5, 15, 0, 0);
    const night = { kind: "night.replied", member: "nam", opens: { routine: "rt-a" }, params: { routineId: "rt-a", count: 1 },
      merge: "night:rt-a:2026-12-05" };
    await post(shop.tenant, { ...night, at });
    await post(shop.tenant, jobDone(at + 120_000, "worker-task-later"));
    // A reply recorded after the job but from before it is counted where its night's post already stands.
    await post(shop.tenant, { ...night, at: at + 60_000 });
    let posts = (await feed(owner)).body.posts;
    expect(posts.map((one) => one.kind)).toEqual(["job.done", "night.replied"]);
    expect(posts[1]).toMatchObject({ at: new Date(at + 60_000).toISOString(), params: { count: 2 } });
    await post(shop.tenant, { ...night, at: at + 180_000 });
    await post(shop.tenant, { ...night, at: at + 150_000 });
    posts = (await feed(owner)).body.posts;
    expect(posts.map((one) => one.kind)).toEqual(["night.replied", "job.done"]);
    expect(posts[0]).toMatchObject({ at: new Date(at + 180_000).toISOString(), params: { count: 4 } });
  });

  it("counts a night's replies on a line for each Bangkok day, so a day's total never holds the other day's replies", async () => {
    const { shop, owner } = await ownedShop();
    // 21:00 to 08:00 Bangkok: a reply at 23:00 on 5 December and one at 00:30 on the 6th are one night but two days.
    const before = Date.UTC(2026, 11, 5, 16, 0, 0);
    const after = Date.UTC(2026, 11, 5, 17, 30, 0);
    expect(nightReplyKey("rt-a", before)).not.toBe(nightReplyKey("rt-a", after));
    expect(nightReplyKey("rt-a", before)).toBe(nightReplyKey("rt-a", before + 60_000));
    const night = (at: number) => ({ kind: "night.replied", member: "nam", opens: { routine: "rt-a" }, params: { routineId: "rt-a", count: 1 },
      merge: nightReplyKey("rt-a", at), at });
    await post(shop.tenant, night(before));
    await post(shop.tenant, night(after));
    const posts = (await feed(owner)).body.posts;
    expect(posts.map((one) => [one.at, one.params.count])).toEqual([[new Date(after).toISOString(), 1], [new Date(before).toISOString(), 1]]);
  });

  it("merges answered, waiting, failed and quiet-night counts on one night.replied line and counts only answers for daily summary", async () => {
    const { shop, owner } = await ownedShop();
    const at = Date.UTC(2026, 11, 5, 15, 0, 0);
    const merge = nightReplyKey("rt-night", at);
    const base = { kind: "night.replied", member: "nam", opens: { routine: "rt-night" }, merge };
    // Quiet night first (0 answered), then 2 answered, 1 waiting, and 1 failed merge into one morning note.
    expect((await post(shop.tenant, { ...base, at, params: { routineId: "rt-night", count: 0 } })).status).toBe(200);
    expect((await post(shop.tenant, { ...base, at: at + 60_000, params: { routineId: "rt-night", count: 0 } })).status).toBe(200);
    let posts = (await feed(owner)).body.posts;
    expect(posts.map((one) => [one.kind, one.params])).toEqual([["night.replied", { routineId: "rt-night", count: 0 }]]);
    // Quiet night alone contributes 0 to daily summary counts.
    expect(dayCounts(posts, at - 1000, at + 120_000)).toEqual({});

    expect((await post(shop.tenant, { ...base, at: at + 120_000, params: { routineId: "rt-night", count: 2 } })).status).toBe(200);
    expect((await post(shop.tenant, { ...base, at: at + 180_000, params: { routineId: "rt-night", count: 0, waiting: 1 } })).status).toBe(200);
    expect((await post(shop.tenant, { ...base, at: at + 240_000, params: { routineId: "rt-night", count: 0, failed: 1 } })).status).toBe(200);
    posts = (await feed(owner)).body.posts;
    expect(posts.map((one) => [one.kind, one.params])).toEqual([
      ["night.replied", { routineId: "rt-night", count: 2, waiting: 1, failed: 1 }],
    ]);
    expect(dayCounts(posts, at - 1000, at + 300_000)).toEqual({ "night.replied": 2 });
  });

  it("keeps a page's boundary where it was when a post above it moves, so the next page repeats and hides nothing", async () => {
    const { shop, owner } = await ownedShop();
    const at = Date.UTC(2026, 11, 5, 15, 0, 0);
    const night = { kind: "night.replied", member: "nam", opens: { routine: "rt-a" }, params: { routineId: "rt-a", count: 1 },
      merge: "night:rt-a:2026-12-05" };
    // Newest first: C, N (the counted night), B, A.
    await post(shop.tenant, jobDone(at, "worker-task-a"));
    await post(shop.tenant, jobDone(at + 60_000, "worker-task-b"));
    await post(shop.tenant, { ...night, at: at + 120_000 });
    await post(shop.tenant, jobDone(at + 180_000, "worker-task-c"));
    const first = await feed(owner, "?limit=2");
    expect(first.body.posts.map((one) => one.kind)).toEqual(["job.done", "night.replied"]);
    // Another reply moves the night's post above C before the second page is read.
    await post(shop.tenant, { ...night, at: at + 240_000 });
    const second = await feed(owner, `?limit=2&before=${first.body.next}`);
    expect(second.body.posts.map((one) => one.params.taskId)).toEqual(["worker-task-b", "worker-task-a"]);
  });

  it("hides no unread post that shares the boundary's time when the boundary post itself moves up", async () => {
    const { shop, owner } = await ownedShop();
    const at = Date.UTC(2026, 11, 5, 15, 0, 0);
    const night = { kind: "night.replied", member: "nam", opens: { routine: "rt-a" }, params: { routineId: "rt-a", count: 1 },
      merge: "night:rt-a:2026-12-05" };
    // Newest first: C (t+1), N (t), B (t), A (t-1); N and B share a time.
    await post(shop.tenant, jobDone(at - 60_000, "worker-task-a"));
    await post(shop.tenant, jobDone(at, "worker-task-b"));
    await post(shop.tenant, { ...night, at });
    await post(shop.tenant, jobDone(at + 60_000, "worker-task-c"));
    const first = await feed(owner, "?limit=2");
    expect(first.body.posts.map((one) => one.kind)).toEqual(["job.done", "night.replied"]);
    // Another reply moves N, the boundary post, above C: B was never shown and must still come next.
    await post(shop.tenant, { ...night, at: at + 120_000 });
    const second = await feed(owner, `?limit=2&before=${first.body.next}`);
    expect(second.body.posts.map((one) => one.params.taskId)).toEqual(["worker-task-b", "worker-task-a"]);
  });

  it("answers the export's updates read with a refusal, not an exception, when the record cannot be read", async () => {
    const { shop } = await ownedShop();
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      state.storage.kv.put(`updates:${enc(shop.tenant)}`, [null]);
    });
    const response = await tenantCall(bindings, shop.tenant, `/updates/export?tenant=${enc(shop.tenant)}`);
    expect(response.status).toBe(503);
    await response.body?.cancel();
  });

  it("keeps a once-key only when its post was written, so a post a broken record refused is tried again", async () => {
    const { shop, owner } = await ownedShop();
    const budget = { kind: "budget.near", member: "manut", at: Date.UTC(2026, 11, 5), opens: { page: "budget" },
      params: { percent: 80, month: "2026-12" }, once: "budget:2026-12" };
    const record = `updates:${enc(shop.tenant)}`;
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      state.storage.kv.put(record, [null]);
    });
    expect((await post(shop.tenant, budget)).body).toEqual({ posted: false });
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      expect(state.storage.kv.get(`updates-once:${enc(shop.tenant)}`)).toBeUndefined();
      state.storage.kv.delete(record);
    });
    expect((await post(shop.tenant, budget)).body).toEqual({ posted: true });
    expect((await feed(owner)).body.posts.map((one) => one.kind)).toEqual(["budget.near"]);
  });

  it("goes out with the shop's export and is gone after its wipe", async () => {
    const { shop } = await ownedShop();
    await post(shop.tenant, jobDone(Date.now(), "worker-task-x"));
    const wholeRes = await tenantExport(bindings, shop.tenant);
    expect(wholeRes.status).toBe(200);
    const whole = (await wholeRes.json()) as { updates: UpdatePost[] };
    expect(whole.updates).toEqual([expect.objectContaining({ kind: "job.done", params: { taskId: "worker-task-x" } })]);
    const wiped = await tenantCall(bindings, shop.tenant, "/tenant-wipe", { method: "POST",
      headers: { "content-type": "application/json", "x-wipe": "1" }, body: JSON.stringify({ tenant: shop.tenant }) });
    expect(wiped.status).toBe(200);
    expect(await exported(shop.tenant)).toEqual([]);
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "updates" })).keys()]).toEqual([]);
    });
  });
});

describe("GET /v1/feed", () => {
  it("shows a helper only the posts about what the owner lets them see", async () => {
    const shop = await setupShop(`Feed shop ${crypto.randomUUID().slice(0, 8)}`);
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const at = Date.now();
    await post(shop.tenant, jobDone(at, "worker-task-j"));
    await post(shop.tenant, { kind: "budget.near", member: "manut", at: at + 1, opens: { page: "budget" },
      params: { percent: 80, month: "2026-12" } });
    await post(shop.tenant, { kind: "routine.done", member: "pim", at: at + 2, opens: { routine: "rt-r" },
      params: { routineId: "rt-r" } });
    const kinds = async (headers: { authorization: string }) => (await feed(headers)).body.posts.map((one) => one.kind);
    // The owner reads everything, Mint's own sign-in included.
    expect(await kinds(owner.headers)).toEqual(["routine.done", "budget.near", "job.done", "device.new"]);
    expect(await kinds(mint.headers)).toEqual([]);
    const set = (access: "sales" | "chats", on: boolean) =>
      asSession(owner.headers, "POST", "/v1/people/access", { helperId: mint.id, access, on });
    expect((await set("chats", true)).status).toBe(200);
    expect(await kinds(mint.headers)).toEqual(["job.done"]);
    expect((await set("sales", true)).status).toBe(200);
    expect(await kinds(mint.headers)).toEqual(["budget.near", "job.done"]);
    // A routine and a helper's device are the owner's, whatever is set.
    expect((await set("chats", false)).status).toBe(200);
    expect(await kinds(mint.headers)).toEqual(["budget.near"]);
  });

  it("sends a helper who may see a night reply to the team's page, not to the owner-only routine", async () => {
    const shop = await setupShop(`Feed shop ${crypto.randomUUID().slice(0, 8)}`);
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    await post(shop.tenant, { kind: "night.replied", member: "nam", at: Date.now(), opens: { routine: "rt-a" },
      params: { routineId: "rt-a", count: 2 } });
    expect((await asSession(owner.headers, "POST", "/v1/people/access", { helperId: mint.id, access: "chats", on: true })).status).toBe(200);
    const opens = async (headers: { authorization: string }) =>
      (await feed(headers)).body.posts.filter((one) => one.kind === "night.replied").map((one) => one.opens);
    expect(await opens(mint.headers)).toEqual([{ page: "team" }]);
    expect(await opens(owner.headers)).toEqual([{ routine: "rt-a" }]);
  });

  it("refuses another method, a query beyond the page, no session, and a person's own sign-in", async () => {
    const { owner } = await ownedShop();
    for (const query of ["?tenant=x", "?shop=x", "?role=owner", "?limit=0", "?limit=101", "?limit=ten", "?before=a%20b",
      "?limit=5&limit=6", "?since=1"]) {
      expect([query, await feed(owner, query)]).toEqual([query, { status: 400, body: { error: "invalid_request" } }]);
    }
    expect((await asSession(owner, "POST", "/v1/feed", {})).status).toBe(405);
    expect((await feed({})).status).toBe(401);
    expect((await feed({ authorization: "Bearer test-key" })).status).toBe(401);
    const someone = await signIn();
    expect(await feed(someone.headers)).toEqual({ status: 404, body: { error: "not_found" } });
  });

  it("is answered 503 when the shop's object cannot read the feed, never an empty one", async () => {
    const { shop, owner } = await ownedShop();
    const broken = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/updates");
    const { callWith } = await import("./people-fixtures");
    expect(await callWith(broken, "/v1/feed", { headers: owner })).toEqual({ status: 503,
      body: { error: "updates_unavailable" } });
    expect(shop.tenant).toBeTruthy();
  });
});

describe("the producers", () => {
  it("posts a helper's new device to the owner, by ids, opening People", async () => {
    const shop = await setupShop(`Feed shop ${crypto.randomUUID().slice(0, 8)}`);
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    const devices = await asSession<{ devices: { id: string; helperId: string }[] }>(owner.headers, "GET", "/v1/people/devices");
    const [signedIn] = devices.body.devices;
    const posts = (await feed(owner.headers)).body.posts;
    expect(posts).toEqual([expect.objectContaining({ kind: "device.new", member: "manut", opens: { page: "people" },
      params: { helperId: mint.id, sessionId: signedIn!.id } })]);
    expect(JSON.stringify(posts)).not.toContain("Mint");
  });

  it("posts how a job ended, from its member, and never its draft", async () => {
    const { shop, owner } = await ownedShop();
    await shopConsents(shop.tenant);
    const done = await runWorker(flowEnv, { tenant: shop.tenant, member: "ton", job: { kind: "daily_summary" },
      startedBy: { kind: "system" } }, { flags: ON });
    expect(done).toMatchObject({ ok: true, outcome: "done" });
    const failing = { ...standInProvider(), complete: async () => { throw new Error("model down"); } };
    const failed = await runWorker(flowEnv, { tenant: shop.tenant, member: "pim", job: { kind: "post", topic: "New menu" },
      startedBy: { kind: "system" } }, { flags: ON, provider: failing });
    expect(failed).toMatchObject({ ok: true, outcome: "failed" });
    if (!done.ok || !failed.ok || done.outcome !== "done" || failed.outcome !== "failed") return;
    const posts = (await feed(owner)).body.posts;
    expect(posts.map((one) => [one.kind, one.member, one.opens])).toEqual([
      ["job.failed", "pim", { task: failed.taskId }],
      ["job.done", "ton", { task: done.taskId }],
    ]);
    expect(JSON.stringify(posts)).not.toContain(done.draft.text.slice(0, 20));
    expect(JSON.stringify(posts)).not.toContain("New menu");
  });

  it("never fails a job, a helper's sign-in or a routine's run when its post cannot be written", async () => {
    const { shop } = await ownedShop();
    await shopConsents(shop.tenant);
    // The shop's object refuses every post from outside, as one that is down would.
    const refusing = { ...failingWhere("TENANT", (request) => new URL(request.url).pathname === "/updates/post", true),
      MODEL_PROVIDER: "stand-in" } as typeof flowEnv;
    const run = await runWorker(refusing, { tenant: shop.tenant, member: "ton", job: { kind: "daily_summary" },
      startedBy: { kind: "system" } }, { flags: ON });
    expect(run).toMatchObject({ ok: true, outcome: "done" });
    // A record the store cannot read makes every post inside the object throw: the sign-in and the routine's run are
    // still made, and the feed says it cannot be read rather than that it is empty.
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      state.storage.kv.put(`updates:${enc(shop.tenant)}`, [null]);
    });
    const owner = await linkedOwner(shop);
    const mint = await joinHelper(shop, "Mint");
    expect(mint.id).toMatch(/^helper-/);
    const devices = await asSession<{ devices: unknown[] }>(owner.headers, "GET", "/v1/people/devices");
    expect(devices.body.devices).toHaveLength(1);
    const { routineId, write } = await briefRoutine(shop, owner.headers);
    const instant = Date.UTC(2026, 11, 5, 1, 0, 0);
    expect((await write("/routines/claim", { routineId, instant, late: false, gate: null, nowMs: instant })).status).toBe(200);
    const finished = await write("/routines/finish", { routineId, instant, status: "done", nowMs: instant + 1 });
    expect(finished.status).toBe(200);
    expect(await finished.json()).toMatchObject({ run: { status: "done" } });
    expect(await feed(owner.headers)).toEqual({ status: 503, body: { error: "updates_unavailable" } });
  });

  it("reminds the owner once of a team paused for over 24 hours, dated when the 24 hours were over", async () => {
    const { shop, owner } = await ownedShop();
    expect((await asSession(owner, "POST", "/v1/team/pause", {})).status).toBe(200);
    expect((await feed(owner)).body.posts).toEqual([]);
    // The pause began 25 hours ago, as the shop's record says it did.
    const since = Date.now() - PAUSED_REMINDER_MS - 3_600_000;
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      const key = routineStateKey(shop.tenant);
      const setup = state.storage.kv.get<{ team: Record<string, unknown> }>(key)!;
      state.storage.kv.put(key, { ...setup, team: { ...setup.team, since: new Date(since).toISOString() } });
    });
    const [reminder] = (await feed(owner)).body.posts;
    expect(reminder).toMatchObject({ kind: "team.paused_long", member: "manut", opens: { page: "team" },
      params: { hours: 25, since: new Date(since).toISOString() } });
    expect(Date.parse(reminder!.at) - since).toBe(PAUSED_REMINDER_MS);
    expect((await feed(owner)).body.posts).toHaveLength(1);
    // Resumed and paused again, the new pause is reminded of once more when its own 24 hours are over.
    expect((await asSession(owner, "POST", "/v1/team/resume", {})).status).toBe(200);
    expect((await asSession(owner, "POST", "/v1/team/pause", {})).status).toBe(200);
    expect((await feed(owner)).body.posts).toHaveLength(1);
  });

  it("still reminds once of a long pause that was resumed before anyone read the feed", async () => {
    const { shop, owner } = await ownedShop();
    expect((await asSession(owner, "POST", "/v1/team/pause", {})).status).toBe(200);
    const since = Date.now() - PAUSED_REMINDER_MS - 2 * 3_600_000;
    await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) => {
      const key = routineStateKey(shop.tenant);
      const setup = state.storage.kv.get<{ team: Record<string, unknown> }>(key)!;
      state.storage.kv.put(key, { ...setup, team: { ...setup.team, since: new Date(since).toISOString() } });
    });
    expect((await asSession(owner, "POST", "/v1/team/resume", {})).status).toBe(200);
    const posts = (await feed(owner)).body.posts;
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ kind: "team.paused_long", params: { hours: 26 } });
    expect(Date.parse(posts[0]!.at) - since).toBe(PAUSED_REMINDER_MS);
    // A short pause resumed says nothing.
    expect((await asSession(owner, "POST", "/v1/team/pause", {})).status).toBe(200);
    expect((await asSession(owner, "POST", "/v1/team/resume", {})).status).toBe(200);
    expect((await feed(owner)).body.posts).toHaveLength(1);
  });

  it("posts the month's crossing of 80% of its AI budget once", async () => {
    const { shop, owner } = await ownedShop();
    const meter = async (path: string, body: Record<string, unknown>) => {
      const response = await tenantCall(bindings, shop.tenant, path, { method: "POST",
        headers: { "content-type": "application/json", "x-model": "1" }, body: JSON.stringify({ tenant: shop.tenant, ...body }) });
      expect(response.status).toBe(200);
      return (await response.json()) as { callId: string };
    };
    const spend = async (millisatang: number) => {
      const nowMs = Date.now();
      const { callId } = await meter("/model/reserve", { model: "claude-sonnet-5-5", feature: "manut_chat", member: "manut", worstMillisatang: millisatang,
        defaultCapSatang: 20_000, nowMs });
      await meter("/model/settle", { callId, inputTokens: 1, outputTokens: 1, millisatang, nowMs });
    };
    await spend(15_000_000);
    expect((await feed(owner)).body.posts).toEqual([]);
    await spend(1_000_000);
    await spend(1_000_000);
    const posts = (await feed(owner)).body.posts;
    expect(posts).toEqual([expect.objectContaining({ kind: "budget.near", opens: { page: "budget" },
      params: { percent: 80, month: expect.stringMatching(/^\d{4}-\d{2}$/) } })]);
  });
});

describe("a routine's run", () => {
  it("posts a routine's end from its member by ids, and its job says nothing more", async () => {
    const { shop, owner } = await ownedShop();
    const { routineId, member, write } = await briefRoutine(shop, owner);
    const instant = Date.UTC(2026, 11, 5, 1, 0, 0);
    expect((await write("/routines/claim", { routineId, instant, late: false, gate: null, nowMs: instant })).status).toBe(200);
    expect((await write("/routines/finish", { routineId, instant, status: "failed", reason: "model_unavailable",
      nowMs: instant + 1 })).status).toBe(200);
    // A finish sent again changes nothing, and posts nothing again.
    expect((await write("/routines/finish", { routineId, instant, status: "failed", nowMs: instant + 2 })).status).toBe(200);
    const posts = (await feed(owner)).body.posts;
    expect(posts).toEqual([expect.objectContaining({ kind: "routine.failed", member,
      opens: { routine: routineId }, params: { routineId, reason: "model_unavailable" } })]);
    expect(JSON.stringify(posts)).not.toContain("morning numbers");
  });
});
