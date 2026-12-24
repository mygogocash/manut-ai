import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { maxDailySatang, summaryRoute, SUMMARY_MAX_INPUT_TOKENS, SUMMARY_MAX_OUTPUT_TOKENS, summaryRequest, type SummaryOutcome }
  from "../src/daily-summary";
import { bangkokMonth, estimateInputTokens } from "../src/model-price";
import { ProviderError, type ChatRequest, type ModelProvider } from "../src/model-provider";
import { nextFire, summaryDay, type ScheduleObject } from "../src/schedule-object";
import { scheduleStub, tenantCall, tenantExport } from "../src/tenant-data";
import { MAX_SUMMARY_CHARS, UPDATE_KINDS, type UpdatePost } from "../src/update-store";
import { tenantSession } from "./authenticated-fixtures";
import { admin, asSession, auditEntries, bindings, joinHelper, setFlags, setupShop, stubLine, type Shop } from "./people-fixtures";

// Item 333b, in real workerd: Manut's daily summary. Off by default, and nothing runs or is spent while it is; on, the shop's
// schedule object runs it at most once a day at the owner's hour, through the model gateway chat uses, from the day's feed
// posts as counts; a budget at its limit, consent or Manut's AI switch off, a refused or failed call, or a day with no posts
// writes nothing and spends nothing more; the text is masked and capped; only the owner reads or sets the switch; and the
// export and every wipe cover its record.

const enc = encodeURIComponent;
const ZONE = "Asia/Bangkok";
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const DAY_MS = 24 * 3600 * 1000;
/// A GitHub token of the shape the app's one masker always hides.
const KEY = `ghp_${"A1b2C3d4E5".repeat(3)}abcdef`;

beforeEach(async () => {
  expect((await setFlags({ buddyChat: true, officeInbound: true, officeCloud: true, officeExternalWrites: true })).status)
    .toBe(200);
  stubLine((impl) => vi.spyOn(globalThis, "fetch").mockImplementation(impl));
});

afterEach(() => {
  vi.restoreAllMocks();
});

type View = { on: boolean; hour: number; minute: number; timeZone: string; language: string; updatedAt: string | null;
  maxDailySatang: number | null };

/// A provider that keeps every request and answers `answer`, or fails as the provider can.
function provider(answer: string | "fail" = "A calm day: the team finished two jobs."): { requests: ChatRequest[]; provider: ModelProvider } {
  const requests: ChatRequest[] = [];
  return { requests, provider: { id: "summary-test", missing: null, async complete(request) {
    requests.push(structuredClone(request));
    if (answer === "fail") throw new ProviderError({ status: 503, retryable: true, upstreamStatus: 529 });
    return { text: answer, stopReason: "end_turn", usage: { inputTokens: 300, outputTokens: 40 } };
  } } };
}

async function ownedShop(): Promise<{ shop: Shop; owner: { authorization: string } }> {
  const shop = await setupShop(`Summary shop ${crypto.randomUUID().slice(0, 8)}`);
  return { shop, owner: await tenantSession(shop.tenant) };
}

const read = (headers: { authorization?: string }) => asSession<View>(headers, "GET", "/v1/feed/summary");
const set = (headers: { authorization?: string }, body: unknown) => asSession<View>(headers, "POST", "/v1/feed/summary", body);

/// A job's end, posted to the feed at `at` as the job's run posts it.
async function jobDone(tenant: string, at: number): Promise<void> {
  const taskId = `worker-task-${crypto.randomUUID()}`;
  const response = await tenantCall(bindings, tenant, "/updates/post", { method: "POST",
    headers: { "content-type": "application/json", "x-updates": "1" },
    body: JSON.stringify({ tenant, kind: "job.done", member: "ton", at, opens: { task: taskId }, params: { taskId } }) });
  expect(await response.json()).toEqual({ posted: true });
}

/// Every post the shop keeps, newest first.
async function posts(tenant: string): Promise<UpdatePost[]> {
  const response = await tenantCall(bindings, tenant, `/updates/export?tenant=${enc(tenant)}`);
  return ((await response.json()) as { posts: UpdatePost[] }).posts;
}

/// The schedule object's sweep of the summary at `nowMs`, as its alarm runs it at the current time.
/// `pinned` also makes the run's own clock (the budget's month, a post's time) the sweep's, for a test about a month.
async function sweep(tenant: string, nowMs: number, model?: ModelProvider, pinned = false): Promise<SummaryOutcome | "missed" | null> {
  return runInDurableObject(scheduleStub(bindings, tenant), (instance: ScheduleObject) =>
    instance.summarySweep(nowMs, { ...(model ? { provider: model } : {}), ...(pinned ? { now: () => nowMs } : {}) }));
}

/// The summary's clock as the schedule object keeps it, or undefined.
async function clockOf(tenant: string): Promise<{ hour: number; minute: number; createdAt: string } | undefined> {
  return runInDurableObject(scheduleStub(bindings, tenant), async (_instance, state) => state.storage.get("sumclock"));
}

/// Moves the clock's making back ten days, so a test can run days before today as the clock would have.
async function clockMadeEarlier(tenant: string): Promise<void> {
  await runInDurableObject(scheduleStub(bindings, tenant), async (_instance, state) => {
    const clock = await state.storage.get<Record<string, unknown>>("sumclock");
    await state.storage.put("sumclock", { ...clock, createdAt: new Date(Date.now() - 10 * DAY_MS).toISOString() });
  });
}

/// The latest 08:00 in Bangkok at or before now: a moment the clock is due.
function lastEight(): number {
  return nextFire(8, 0, EVERY_DAY, ZONE, Date.now() - DAY_MS)!;
}

/// The owner turns the summary on, and the day before `instant` has a job's end in it.
async function summaryOn(instant = lastEight()): Promise<{ shop: Shop; owner: { authorization: string }; instant: number }> {
  const { shop, owner } = await ownedShop();
  expect((await set(owner, { on: true })).status).toBe(200);
  await clockMadeEarlier(shop.tenant);
  await jobDone(shop.tenant, summaryDay(ZONE, instant).fromMs + 3 * 3600 * 1000);
  return { shop, owner, instant };
}

describe("the switch", () => {
  it("is off by default, at 08:00 in the shop's zone, and says the most a day can cost", async () => {
    const { shop, owner } = await ownedShop();
    const view = await read(owner);
    expect(view).toEqual({ status: 200, body: { on: false, hour: 8, minute: 0, timeZone: ZONE, language: "en", updatedAt: null,
      maxDailySatang: maxDailySatang(bindings) } });
    expect(view.body.maxDailySatang).toBeGreaterThan(0);
    expect(await clockOf(shop.tenant)).toBeUndefined();
  });

  it("keeps the owner's hour and language, and a clock at that hour while it is on", async () => {
    const { shop, owner } = await ownedShop();
    const on = await set(owner, { on: true, hour: 19, minute: 30, language: "ja" });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ on: true, hour: 19, minute: 30, language: "ja", timeZone: ZONE });
    expect((await read(owner)).body).toMatchObject({ on: true, hour: 19, minute: 30 });
    expect(await clockOf(shop.tenant)).toMatchObject({ hour: 19, minute: 30 });
    const off = await set(owner, { on: false });
    expect(off.body).toMatchObject({ on: false, hour: 19, minute: 30 });
    expect(await clockOf(shop.tenant)).toBeUndefined();
  });

  it("logs turning it on and off by the owner, once each, and no hour, language or word", async () => {
    const { shop, owner } = await ownedShop();
    const summaryLog = async () => (await auditEntries(shop.tenant)).filter((entry) => entry.action.startsWith("summary."));
    expect((await set(owner, { on: true, hour: 19, language: "ja" })).status).toBe(200);
    // The same value again, and an edit of the hour or language alone, change the switch's state not at all and write no entry.
    expect((await set(owner, { on: true })).status).toBe(200);
    expect((await set(owner, { hour: 20, language: "ko" })).status).toBe(200);
    expect((await set(owner, { on: false })).status).toBe(200);
    expect((await set(owner, { on: false })).status).toBe(200);
    const entries = await summaryLog();
    expect(entries.map((entry) => [entry.action, entry.outcome, entry.subject])).toEqual([
      ["summary.turned_off", "ok", {}],
      ["summary.turned_on", "ok", {}],
    ]);
    expect(entries.every((entry) => entry.actor.kind === "owner" && typeof entry.actor.id === "string")).toBe(true);
    // Only the fixed fields: nothing of the hour or the language the owner chose is in an entry.
    expect(entries.map((entry) => Object.keys(entry).sort())).toEqual(
      entries.map(() => ["action", "actor", "at", "id", "outcome", "subject"]));
    expect(JSON.stringify(entries.map((entry) => [entry.subject, entry.reason]))).not.toMatch(/"ja"|"ko"|19|20/);
  });

  it("logs nothing for a refused body or a helper, and takes no actor from the app", async () => {
    const { shop, owner } = await ownedShop();
    const helper = await joinHelper(shop);
    expect((await set(owner, { on: true, actor: { kind: "operator", email: null } })).status).toBe(400);
    expect((await set(helper.headers, { on: true })).status).toBe(403);
    expect((await set(owner, { on: true, hour: 24 })).status).toBe(400);
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action.startsWith("summary."))).toEqual([]);
    expect((await read(owner)).body.on).toBe(false);
  });

  it("refuses an actor the log cannot keep at the store, with the switch left as it was", async () => {
    const { shop, owner } = await ownedShop();
    const bad = await tenantCall(bindings, shop.tenant, "/summary", { method: "POST",
      headers: { "content-type": "application/json", "x-summary": "1" },
      body: JSON.stringify({ tenant: shop.tenant, on: true, actor: { kind: "owner", id: "has a space" } }) });
    expect(bad.status).toBe(400);
    expect((await read(owner)).body.on).toBe(false);
  });

  it("refuses a body that is not the switch's, before anything is written", async () => {
    const { owner } = await ownedShop();
    for (const body of [{}, { on: "yes" }, { on: true, hour: 24 }, { on: true, minute: 10 }, { on: true, language: "fr" },
      { on: true, timeZone: "Mars/Olympus" }, { on: true, tenant: "other" }, [true]]) {
      expect(await set(owner, body)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect((await read(owner)).body.on).toBe(false);
  });

  it("is the owner's alone: a helper can neither read nor set it, nor see a summary in the feed", async () => {
    const { shop, owner, instant } = await summaryOn();
    const helper = await joinHelper(shop);
    expect(await read(helper.headers)).toEqual({ status: 403, body: { error: "owner_only" } });
    expect(await set(helper.headers, { on: false })).toEqual({ status: 403, body: { error: "owner_only" } });
    expect((await read(owner)).body.on).toBe(true);
    expect(await sweep(shop.tenant, instant + 60_000, provider().provider)).toBe("posted");
    const helperFeed = await asSession<{ posts: UpdatePost[] }>(helper.headers, "GET", "/v1/feed");
    expect(helperFeed.body.posts.filter((post) => post.kind === "summary")).toEqual([]);
    const ownerFeed = await asSession<{ posts: UpdatePost[] }>(owner, "GET", "/v1/feed");
    expect(ownerFeed.body.posts.filter((post) => post.kind === "summary")).toHaveLength(1);
  });

  it("goes out with the shop's export, and is gone after its wipe, the clock with it", async () => {
    const { shop, owner } = await ownedShop();
    await set(owner, { on: true, hour: 7, minute: 45 });
    const wholeRes = await tenantExport(bindings, shop.tenant);
    expect(wholeRes.status).toBe(200);
    const whole = (await wholeRes.json()) as { dailySummary: View };
    expect(whole.dailySummary).toMatchObject({ on: true, hour: 7, minute: 45 });
    const wiped = await tenantCall(bindings, shop.tenant, "/tenant-wipe", { method: "POST",
      headers: { "content-type": "application/json", "x-wipe": "1" }, body: JSON.stringify({ tenant: shop.tenant }) });
    expect(wiped.status).toBe(200);
    const after = await tenantCall(bindings, shop.tenant, `/summary?tenant=${enc(shop.tenant)}`);
    expect(await after.json()).toMatchObject({ on: false, updatedAt: null });
    const clockWipe = await scheduleStub(bindings, shop.tenant).fetch(new Request("https://schedules/tenant-wipe", {
      method: "POST", headers: { "content-type": "application/json", "x-wipe": "1" }, body: JSON.stringify({ tenant: shop.tenant }) }));
    expect(clockWipe.status).toBe(200);
    expect(await clockOf(shop.tenant)).toBeUndefined();
  });

  it("is reached only through the Worker: the stores refuse a write without its header", async () => {
    const { shop } = await ownedShop();
    const tenantWrite = await tenantCall(bindings, shop.tenant, "/summary", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenant: shop.tenant, on: true, hour: 8, minute: 0, timeZone: ZONE, language: "en" }) });
    expect(tenantWrite.status).toBe(403);
    const clockWrite = await scheduleStub(bindings, shop.tenant).fetch(new Request("https://schedules/summary-clock", {
      method: "POST", headers: { "content-type": "application/json", "x-tenant": shop.tenant },
      body: JSON.stringify({ hour: 8, minute: 0, timeZone: ZONE }) }));
    expect(clockWrite.status).toBe(403);
  });
});

describe("the daily run", () => {
  it("runs nothing and spends nothing while the switch is off", async () => {
    const { shop } = await ownedShop();
    await jobDone(shop.tenant, Date.now() - DAY_MS);
    const model = provider();
    expect(await sweep(shop.tenant, lastEight() + 60_000, model.provider)).toBeNull();
    expect(model.requests).toEqual([]);
    expect((await posts(shop.tenant)).map((post) => post.kind)).toEqual(["job.done"]);
  });

  it("makes no second call for a day when the owner moves the hour after its run", async () => {
    const { shop, owner, instant } = await summaryOn();
    const model = provider();
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBe("posted");
    const calls = model.requests.length;
    // The hour moves from 08:00 to 09:00 the same day: a new occurrence, but the same day it would summarise.
    expect((await set(owner, { on: true, hour: 9 })).status).toBe(200);
    expect(await sweep(shop.tenant, instant + 3_600_000 + 60_000, model.provider)).toBeNull();
    expect(model.requests.length).toBe(calls);
  });

  it("writes a new generation of the clock at every set, which a run removes only its own by", async () => {
    const { shop, owner } = await summaryOn();
    const before = await clockOf(shop.tenant);
    expect((await set(owner, { on: true, hour: 8 })).status).toBe(200);
    const after = await clockOf(shop.tenant) as { rev?: string };
    expect(after.rev).toBeDefined();
    expect(after.rev).not.toBe((before as { rev?: string }).rev);
  });

  /// The bindings with every call to a tenant's or a schedule object's stub passed through `around`, which may delay, replace or
  /// follow the real call, so a test can order two devices' requests as it needs.
  function viaHooks(around: { tenant?: (request: Request, call: () => Promise<Response>) => Promise<Response>;
    schedule?: (request: Request, call: () => Promise<Response>) => Promise<Response> }): typeof bindings {
    const wrap = (space: DurableObjectNamespace, hook: typeof around.tenant) => ({ idFromName: (id: string) => space.idFromName(id),
      get: (id: DurableObjectId) => {
        const stub = space.get(id);
        return { fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          return hook ? hook(request, () => stub.fetch(request)) : stub.fetch(request);
        } };
      } } as unknown as DurableObjectNamespace);
    return { ...bindings, TENANT: wrap(bindings.TENANT, around.tenant), SCHEDULES: wrap(bindings.SCHEDULES, around.schedule) };
  }

  const post = (owner: { authorization: string }, env: typeof bindings, body: unknown) =>
    summaryRoute(new Request("https://x/v1/feed/summary", { method: "POST", headers: { ...owner, "content-type": "application/json" },
      body: JSON.stringify(body) }), new URL("https://x/v1/feed/summary"), env);

  it("puts the clock back at the hour the switch still says when a change of hour could not be written", async () => {
    const { shop, owner } = await ownedShop();
    expect((await set(owner, { on: true, hour: 8 })).status).toBe(200);
    const failing = viaHooks({ tenant: async (request, call) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/summary") return new Response("no", { status: 500 });
      return call();
    } });
    expect((await post(owner, failing, { on: true, hour: 9 }))?.status).toBe(503);
    expect((await read(owner)).body.hour).toBe(8);
    expect((await clockOf(shop.tenant))?.hour).toBe(8);
  });

  it("puts the clock back at the stored hour when the write of a change of hour never answers", async () => {
    const { shop, owner } = await ownedShop();
    expect((await set(owner, { on: true, hour: 8 })).status).toBe(200);
    const dropped = viaHooks({ tenant: async (request, call) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/summary") throw new Error("connection lost");
      return call();
    } });
    expect((await post(owner, dropped, { on: true, hour: 9 }))?.status).toBe(503);
    expect((await read(owner)).body.hour).toBe(8);
    expect((await clockOf(shop.tenant))?.hour).toBe(8);
  });

  it("never answers a turn-on as on with no clock: it puts the switch back off and says it failed when the clock cannot be made twice", async () => {
    const { owner } = await ownedShop();
    let clocks = 0;
    const down = viaHooks({ schedule: async (request, call) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/summary-clock" && ++clocks >= 2) {
        throw new Error("connection lost");
      }
      return call();
    } });
    const answer = await post(owner, down, { on: true, hour: 9 });
    expect(answer?.status).toBe(503);
    expect(await answer!.json()).toEqual({ error: "summary_unavailable" });
    // The owner's app reads the switch again after a failed save: it is off, so what it shows is what runs.
    expect((await read(owner)).body.on).toBe(false);
  });

  it("gives every save a stamp strictly later than the one held, even for many saves inside one millisecond", async () => {
    const { shop } = await ownedShop();
    // The clock is held still, so every save really lands in the same millisecond: a stamp taken from the clock alone would repeat.
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-07T05:00:00.000Z"));
    const stamps: string[] = [];
    for (let i = 0; i < 8; i++) {
      const saved = await tenantCall(bindings, shop.tenant, "/summary", { method: "POST",
        headers: { "content-type": "application/json", "x-summary": "1" }, body: JSON.stringify({ tenant: shop.tenant, on: true, hour: i }) });
      expect(saved.status).toBe(200);
      stamps.push(((await saved.json()) as { updatedAt: string }).updatedAt);
    }
    for (let i = 1; i < stamps.length; i++) expect(Date.parse(stamps[i]!)).toBeGreaterThan(Date.parse(stamps[i - 1]!));
  });

  it("keeps a newer save that lands between the failed turn-on's read and its rollback write", async () => {
    const { owner, shop } = await ownedShop();
    let clocks = 0;
    let newer = false;
    const racing = viaHooks({
      schedule: async (request, call) => {
        if (request.method === "POST" && new URL(request.url).pathname === "/summary-clock" && ++clocks >= 2) {
          throw new Error("connection lost");
        }
        return call();
      },
      // Another device's save commits just before the rollback's write reaches the store, which is the window a read-then-write left open.
      tenant: async (request, call) => {
        if (request.method === "POST" && new URL(request.url).pathname === "/summary" && !newer && (await request.clone().text()).includes("ifUpdatedAt")) {
          newer = true;
          const saved = await tenantCall(bindings, shop.tenant, "/summary", { method: "POST",
            headers: { "content-type": "application/json", "x-summary": "1" }, body: JSON.stringify({ tenant: shop.tenant, on: true, hour: 10 }) });
          expect(saved.status).toBe(200);
        }
        return call();
      },
    });
    expect((await post(owner, racing, { on: true, hour: 9 }))?.status).toBe(503);
    expect(newer).toBe(true);
    // The rollback was refused by the store's compare, so the other device's save stands.
    expect((await read(owner)).body).toMatchObject({ on: true, hour: 10 });
  });

  it("answers a committed turn-on as kept when only the second clock request fails, the third making it", async () => {
    const { shop, owner } = await ownedShop();
    let clocks = 0;
    const flaky = viaHooks({ schedule: async (request, call) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/summary-clock" && ++clocks === 2) {
        throw new Error("connection lost");
      }
      return call();
    } });
    const answer = await post(owner, flaky, { on: true, hour: 9 });
    expect(answer?.status).toBe(200);
    expect(((await answer!.json()) as View).on).toBe(true);
    expect((await clockOf(shop.tenant))?.hour).toBe(9);
  });

  it("leaves the switch as the store holds it when only the hour is edited", async () => {
    const { owner } = await ownedShop();
    expect((await set(owner, { on: true })).status).toBe(200);
    // Another device turns it off; this one, which still shows it on, moves the hour without naming the switch.
    expect((await set(owner, { on: false })).status).toBe(200);
    const edited = await set(owner, { hour: 9, minute: 0 });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ on: false, hour: 9 });
    expect((await read(owner)).body.on).toBe(false);
  });

  it("keeps a turn-off another device finished after an hour-only edit read the switch, and its clock stays removed", async () => {
    const { shop, owner } = await ownedShop();
    expect((await set(owner, { on: true })).status).toBe(200);
    let turnedOff = false;
    // The edit has read the switch as on; the other device's turn-off completes before the edit's write reaches the store.
    const paused = viaHooks({ tenant: async (request, call) => {
      const answer = await call();
      if (request.method === "GET" && new URL(request.url).pathname === "/summary" && !turnedOff) {
        turnedOff = true;
        expect((await set(owner, { on: false })).status).toBe(200);
      }
      return answer;
    } });
    const answer = await post(owner, paused, { hour: 9, minute: 0 });
    expect(answer?.status).toBe(200);
    expect(((await answer!.json()) as View)).toMatchObject({ on: false, hour: 9 });
    expect((await read(owner)).body).toMatchObject({ on: false, hour: 9 });
    expect(await clockOf(shop.tenant)).toBeUndefined();
  });

  it("keeps a clock for a switch turned on while another device's turning it off removes the clock after its read", async () => {
    const { shop, owner } = await ownedShop();
    expect((await set(owner, { on: true })).status).toBe(200);
    let clockMade!: () => void;
    const firstClock = new Promise<void>((resolve) => { clockMade = resolve; });
    let offRead!: () => void;
    const offReadDone = new Promise<void>((resolve) => { offRead = resolve; });
    const device: { enabling: Promise<Response | null> | null } = { enabling: null };
    let removing = false;
    // Device two turns it on: its clock is made first, then it waits until device one has removed the clock and read the switch.
    const two = viaHooks({
      schedule: async (request, call) => {
        const answer = await call();
        if (request.method === "POST") clockMade();
        return answer;
      },
      tenant: async (request, call) => {
        if (request.method === "POST" && new URL(request.url).pathname === "/summary") await offReadDone;
        return call();
      },
    });
    // Device one turns it off: after its switch write, device two starts, and one's removal comes after two's clock.
    const one = viaHooks({
      schedule: async (request, call) => {
        if (request.method === "DELETE") {
          device.enabling = post(owner, two, { on: true });
          await firstClock;
          removing = true;
        }
        return call();
      },
      tenant: async (request, call) => {
        const answer = await call();
        if (request.method === "GET" && removing) offRead();
        return answer;
      },
    });
    expect((await post(owner, one, { on: false }))?.status).toBe(200);
    expect((await device.enabling)?.status).toBe(200);
    expect((await read(owner)).body.on).toBe(true);
    expect(await clockOf(shop.tenant)).toBeDefined();
  });

  it("keeps a day's claim after the occurrence records of thirty later hours are pruned", async () => {
    const { shop, owner, instant } = await summaryOn();
    const model = provider();
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBe("posted");
    // Moving the clock through later quarter hours makes an occurrence record each; none may take the day's claim with it.
    for (let slot = 1; slot <= 31; slot++) {
      expect((await set(owner, { on: true, hour: 8 + Math.floor(slot / 4) % 12, minute: (slot % 4) * 15 })).status).toBe(200);
      await sweep(shop.tenant, instant + slot * 15 * 60_000 + 60_000, model.provider);
    }
    expect(model.requests.length).toBe(1);
    const claims = await runInDurableObject(scheduleStub(bindings, shop.tenant), async (_instance, state) =>
      [...(await state.storage.list({ prefix: "socc:day:" })).keys()]);
    expect(claims.length).toBe(1);
  });

  it("makes a clock again for a switch another device turned on while this one turned it off", async () => {
    const { shop, owner } = await ownedShop();
    expect((await set(owner, { on: true })).status).toBe(200);
    // The first device's switch write is done and its clock removal is on the way when the second device turns it on.
    const racing = { ...bindings, SCHEDULES: { idFromName: (id: string) => bindings.SCHEDULES.idFromName(id),
      get: (id: DurableObjectId) => {
        const stub = bindings.SCHEDULES.get(id);
        return { fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          if (request.method === "DELETE") expect((await set(owner, { on: true })).status).toBe(200);
          return stub.fetch(request);
        } };
      } } as unknown as DurableObjectNamespace };
    const response = await summaryRoute(new Request("https://x/v1/feed/summary", { method: "POST",
      headers: { ...owner, "content-type": "application/json" }, body: JSON.stringify({ on: false }) }),
    new URL("https://x/v1/feed/summary"), racing);
    expect(response?.status).toBe(200);
    // The switch ends on, as the second device left it, and so does its clock.
    expect((await read(owner)).body.on).toBe(true);
    expect(await clockOf(shop.tenant)).toBeDefined();
  });

  it("writes no record back for a shop wiped while its model call was out", async () => {
    const { shop, instant } = await summaryOn();
    const model = provider();
    const wiping: ModelProvider = { ...model.provider, complete: async (request: ChatRequest) => {
      const wiped = await scheduleStub(bindings, shop.tenant).fetch(new Request("https://schedules/tenant-wipe", { method: "POST",
        headers: { "content-type": "application/json", "x-wipe": "1" }, body: JSON.stringify({ tenant: shop.tenant }) }));
      expect(wiped.status).toBe(200);
      return model.provider.complete(request);
    } } as ModelProvider;
    await sweep(shop.tenant, instant + 60_000, wiping);
    const left = await runInDurableObject(scheduleStub(bindings, shop.tenant), async (_i, state) => [...(await state.storage.list({ prefix: "socc:" })).keys()]);
    expect(left).toEqual([]);
  });

  it("keeps the day's claim when the owner turns the summary off while its model call is out", async () => {
    const { shop, owner, instant } = await summaryOn();
    const model = provider();
    const disabling: ModelProvider = { ...model.provider, complete: async (request: ChatRequest) => {
      expect((await set(owner, { on: false })).status).toBe(200);
      return model.provider.complete(request);
    } } as ModelProvider;
    await sweep(shop.tenant, instant + 60_000, disabling);
    expect(await clockOf(shop.tenant)).toBeUndefined();
    const claims = await runInDurableObject(scheduleStub(bindings, shop.tenant), async (_i, state) =>
      [...(await state.storage.list({ prefix: "socc:day:" })).keys()]);
    expect(claims).toEqual([`socc:day:${summaryDay(ZONE, instant).day}`]);
  });

  it("sweeps the summary again after the routines, so a run past the hour still attempts today's", async () => {
    const { shop, instant } = await summaryOn();
    const model = provider();
    const outcomes = await runInDurableObject(scheduleStub(bindings, shop.tenant), async (instance: ScheduleObject) => {
      const real = instance.summarySweep.bind(instance);
      let calls = 0;
      // The first sweep, at the alarm's start, finds nothing due yet; the second, before the alarm is armed, is when it is due.
      vi.spyOn(instance, "summarySweep").mockImplementation(async (_nowMs, options) =>
        ++calls === 1 ? null : real(instant + 60_000, { ...options, provider: model.provider }));
      await instance.alarm();
      return calls;
    });
    expect(outcomes).toBe(2);
    expect(model.requests.length).toBe(1);
  });

  it("makes exactly one call a day at the hour, from counts only, and posts one summary", async () => {
    const { shop, instant } = await summaryOn();
    const model = provider();
    expect(await sweep(shop.tenant, instant - 60_000, model.provider)).not.toBe("posted");
    const before = model.requests.length;
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBe("posted");
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBeNull();
    expect(await sweep(shop.tenant, instant + 10 * 60_000, model.provider)).toBeNull();
    expect(model.requests.length - before).toBe(1);
    const sent = model.requests.at(-1)!;
    expect(sent.maxOutputTokens).toBe(SUMMARY_MAX_OUTPUT_TOKENS);
    // The job's own id is in its post, and never in what the model is sent: only the count.
    const words = JSON.stringify(sent);
    expect(words).toContain("jobs the team finished: 1");
    expect(words).not.toContain("worker-task-");
    const day = summaryDay(ZONE, instant).day;
    const summaries = (await posts(shop.tenant)).filter((post) => post.kind === "summary");
    expect(summaries).toEqual([expect.objectContaining({ kind: "summary", member: "manut", params: { day },
      text: "A calm day: the team finished two jobs.", opens: { page: "team" } })]);
    const usage = await admin<{ counts: { ok: number }; calls: { feature: string }[] }>("GET",
      `/v1/admin/model/usage?tenant=${enc(shop.tenant)}`);
    expect(usage.body.counts.ok).toBe(1);
    // The summary names its feature to the gateway (item 304f).
    expect(usage.body.calls.map((call) => call.feature)).toEqual(["daily_summary"]);
  });

  it("writes nothing and calls nothing for a day with no posts", async () => {
    const { shop, owner } = await ownedShop();
    await set(owner, { on: true });
    await clockMadeEarlier(shop.tenant);
    const model = provider();
    expect(await sweep(shop.tenant, lastEight() + 60_000, model.provider)).toBe("no_posts");
    expect(model.requests).toEqual([]);
    expect(await posts(shop.tenant)).toEqual([]);
  });

  it("calls nothing with the budget at its limit, and says so once a month", async () => {
    // Two days of the same Bangkok month, both before today's run.
    const eight = lastEight();
    const k = [1, 2, 3].find((n) => bangkokMonth(eight - n * DAY_MS) === bangkokMonth(eight - (n + 1) * DAY_MS))!;
    const first = eight - (k + 1) * DAY_MS;
    const second = eight - k * DAY_MS;
    const { shop } = await summaryOn(first);
    await jobDone(shop.tenant, summaryDay(ZONE, second).fromMs + 3600 * 1000);
    expect((await admin("PUT", "/v1/admin/model/cap", { tenant: shop.tenant, capSatang: 0 })).status).toBe(200);
    const model = provider();
    expect(await sweep(shop.tenant, first + 60_000, model.provider, true)).toBe("budget");
    expect(await sweep(shop.tenant, second + 60_000, model.provider, true)).toBe("budget");
    expect(model.requests).toEqual([]);
    const skipped = (await posts(shop.tenant)).filter((post) => post.kind.startsWith("summary"));
    expect(skipped).toEqual([expect.objectContaining({ kind: "summary.skipped", params: { reason: "budget_used",
      month: bangkokMonth(first + 60_000) }, opens: { page: "budget" } })]);
    expect(skipped[0]).not.toHaveProperty("text");
    const usage = await admin<{ counts: Record<string, number> }>("GET", `/v1/admin/model/usage?tenant=${enc(shop.tenant)}`);
    expect(usage.body.counts).toEqual({ ok: 0, failed: 0, unreadable: 0, abandoned: 0, refused: 0 });
  });

  it("calls nothing without the shop's consent", async () => {
    const { shop, instant } = await summaryOn();
    expect((await tenantCall(bindings, shop.tenant, "/consent", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenant: shop.tenant, cloudWork: false }) })).status).toBe(200);
    const model = provider();
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBe("no_consent");
    expect(model.requests).toEqual([]);
  });

  it("calls nothing with Manut's AI switch off", async () => {
    const { shop, instant } = await summaryOn();
    expect((await setFlags({ buddyChat: false })).status).toBe(200);
    const model = provider();
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBe("ai_off");
    expect(model.requests).toEqual([]);
  });

  it("posts nothing when the call fails, and does not try the day again", async () => {
    const { shop, instant } = await summaryOn();
    const failing = provider("fail");
    expect(await sweep(shop.tenant, instant + 60_000, failing.provider)).toBe("failed");
    expect(failing.requests).toHaveLength(1);
    const working = provider();
    expect(await sweep(shop.tenant, instant + 2 * 60_000, working.provider)).toBeNull();
    expect(working.requests).toEqual([]);
    expect((await posts(shop.tenant)).filter((post) => post.kind.startsWith("summary"))).toEqual([]);
  });

  it("masks the summary's words and caps their length", async () => {
    const { shop, instant } = await summaryOn();
    const model = provider(`Your key ${KEY} came up. ${"All good. ".repeat(200)}`);
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBe("posted");
    const [summary] = (await posts(shop.tenant)).filter((post) => post.kind === "summary");
    expect(summary!.text).not.toContain(KEY);
    expect(summary!.text).toContain("Your key");
    expect([...summary!.text!].length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
  });

  it("stops at the next run once turned off, even when the clock was not told", async () => {
    const { shop, owner, instant } = await summaryOn();
    // The switch is written off as the route writes it, and the clock is left behind.
    const off = await tenantCall(bindings, shop.tenant, "/summary", { method: "POST",
      headers: { "content-type": "application/json", "x-summary": "1" },
      body: JSON.stringify({ tenant: shop.tenant, on: false, hour: 8, minute: 0, timeZone: ZONE, language: "en" }) });
    expect(off.status).toBe(200);
    expect(await clockOf(shop.tenant)).toBeDefined();
    const model = provider();
    expect(await sweep(shop.tenant, instant + 60_000, model.provider)).toBe("off");
    expect(model.requests).toEqual([]);
    expect(await clockOf(shop.tenant)).toBeUndefined();
    expect((await read(owner)).body.on).toBe(false);
  });

  it("records a day it woke too late for as missed, and calls nothing", async () => {
    const { shop, instant } = await summaryOn();
    const model = provider();
    expect(await sweep(shop.tenant, instant + 20 * 60_000, model.provider)).toBe("missed");
    expect(model.requests).toEqual([]);
  });
});

describe("the call's size", () => {
  it("never sends more than the input the daily cost is worked out from", () => {
    const counts = Object.fromEntries(UPDATE_KINDS.filter((kind) => !kind.startsWith("summary")).map((kind) => [kind, 999_999_999]));
    for (const language of ["en", "ja", "ko", "zh", "th"] as const) {
      expect(estimateInputTokens(summaryRequest(counts, "2026-12-04", language))).toBeLessThanOrEqual(SUMMARY_MAX_INPUT_TOKENS);
    }
  });

  it("tells a day in the shop's zone, from its midnight to the next", () => {
    const instant = Date.UTC(2026, 11, 5, 1, 0, 0); // 08:00 on 5 December in Bangkok
    expect(summaryDay(ZONE, instant)).toEqual({ fromMs: Date.UTC(2026, 11, 3, 17, 0, 0), toMs: Date.UTC(2026, 11, 4, 17, 0, 0),
      day: "2026-12-04" });
  });

  it("labels the day it names when the zone's clock change skips local midnight", () => {
    // Santiago went from 23:59 on 5 September 2026 to 01:00 on the 6th: 08:00 on the 6th summarises the 5th, which ends at 01:00.
    const instant = Date.UTC(2026, 8, 6, 11, 0, 0);
    expect(summaryDay("America/Santiago", instant)).toEqual({ fromMs: Date.UTC(2026, 8, 5, 4, 0, 0), toMs: Date.UTC(2026, 8, 6, 4, 0, 0),
      day: "2026-09-05" });
  });
});
