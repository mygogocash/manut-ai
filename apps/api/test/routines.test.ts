import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { createRoutine, nextRun, type Routine, type Trigger } from "@manut/routine-rules";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/index";
import { routinesRoute, runRoutineOccurrence, type RoutineRun, type RoutinesView, type RoutineView, type TeamView } from "../src/routines";
import { CREATE_IDS_KEPT, PRESS_SKEW_MS, PRESS_TTL_MS, PRESSES_KEPT, RECENT_RUNS_LIMIT, routineTenantRoute, RUNS_KEPT } from "../src/routine-store";
import { latestRoutineInstant, type ScheduleJSON, type ScheduleObject } from "../src/schedule-object";
import type { ActionProposalJSON, DraftJSON } from "../src/task-object";
import { scheduleStub, tenantCall, tenantExport, tenantStub } from "../src/tenant-data";
import { tenantSession } from "./authenticated-fixtures";
import {
  admin,
  asSession,
  auditEntries,
  bindings,
  emailSignIn,
  joinHelper,
  setupShop,
  shopConsents,
  type Shop,
} from "./people-fixtures";

// Routines per shop (routines.ts, routine-store.ts) through the real Worker and objects in workerd: made through
// @manut/routine-rules, listed with their words and next run, paused, resumed and removed by an operator or by the
// shop's own session; run by the lifted schedule object (daily and weekly, through `toSchedule`) or by the routine
// timer beside it (monthly and window), one run per intended instant, missed past the grace, skipped while the routine
// or the team is paused; and each run only a worker's draft. The global fetch answers 599 for the whole file, so
// anything that tried to leave the Worker would fail the test that made it.

/// The gateway's stand-in model, as `MODEL_PROVIDER=stand-in` sets it for local runs.
const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const GRACE = 15 * MINUTE;
const enc = encodeURIComponent;

let outbound: ReturnType<typeof vi.fn>;

beforeEach(() => {
  outbound = vi.fn(async () => Response.json({ error: "unexpected_outbound_call" }, { status: 599 }));
  vi.spyOn(globalThis, "fetch").mockImplementation(outbound as unknown as typeof fetch);
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Refusal = { error: string };

const list = (tenant: string) => admin<RoutinesView>("GET", `/v1/admin/routines?tenant=${enc(tenant)}`);
const make = (tenant: string, input: Record<string, unknown>) =>
  admin<{ routine: RoutineView } & Partial<Refusal>>("POST", "/v1/admin/routines", { tenant, ...input });
const change = (tenant: string, verb: "pause" | "resume" | "remove", routineId: string) =>
  admin<{ routine?: RoutineView; removed?: string } & Partial<Refusal>>("POST", `/v1/admin/routines/${verb}`,
    { tenant, routineId });
const team = (tenant: string, verb: "pause" | "resume") =>
  admin<{ team: TeamView } & Partial<Refusal>>("POST", `/v1/admin/team/${verb}`, { tenant });

/// A routine an operator made, which must have been accepted.
async function made(tenant: string, input: Record<string, unknown>): Promise<RoutineView> {
  const answer = await make(tenant, input);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.routine;
}

/// A pilot shop with its LINE connection and, unless told otherwise, the owner's consent to cloud work.
async function shop(options: { consent?: boolean } = {}): Promise<Shop> {
  const created = await setupShop(`Routine shop ${crypto.randomUUID().slice(0, 8)}`);
  if (options.consent !== false) await shopConsents(created.tenant);
  return created;
}

/// Every run recorded for a routine, newest first, as the shop's object keeps them.
async function runsOf(tenant: string, routineId: string): Promise<RoutineRun[]> {
  const response = await tenantCall(bindings, tenant, `/routines/runs?tenant=${enc(tenant)}&routineId=${enc(routineId)}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { runs: RoutineRun[] }).runs;
}

/// The tasks the shop's index holds: every job a run started is indexed before it is created.
async function taskIds(tenant: string): Promise<string[]> {
  const response = await tenantCall(bindings, tenant, `/index?tenant=${enc(tenant)}`);
  return ((await response.json()) as { taskIds: string[] }).taskIds;
}

type TaskExport = { actions: ActionProposalJSON[]; requests: unknown[]; drafts: DraftJSON[] };

async function taskExport(tenant: string, taskId: string): Promise<TaskExport> {
  const response = await bindings.TASK.get(bindings.TASK.idFromName(taskId)).fetch(new Request("https://task/export",
    { headers: { "x-tenant": tenant } }));
  expect(response.status).toBe(200);
  return (await response.json()) as TaskExport;
}

/// The wall clock in Bangkok five minutes before `ms` (never before the top of its hour, so it stays on the same day),
/// as a routine's "HH:MM", and that day's weekday, Sunday 0.
function bangkokJustBefore(ms: number): { at: string; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Bangkok", hour: "numeric", minute: "numeric",
    weekday: "short", hourCycle: "h23" }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const minute = Math.max(0, Number(get("minute")) - 5);
  return {
    at: `${get("hour").padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
  };
}

/// "HH:MM" in Bangkok at `ms`.
function bangkokAt(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23" }).format(new Date(ms));
}

/// The day of the month in Bangkok at `ms`, as a monthly routine may name it (28 at most).
function bangkokDayOfMonth(ms: number): number {
  return Math.min(28, Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Bangkok", day: "numeric" })
    .format(new Date(ms))));
}

/// The routine-rules routine a view describes, for working out its instants as the clocks do.
function rulesOf(view: RoutineView): Routine {
  const built = createRoutine({ id: view.id, name: view.name, action: view.action, timeZone: view.timeZone,
    trigger: view.trigger, asksFirst: view.asksFirst });
  if (!built.ok) throw new Error(built.reason);
  return built.routine;
}

/// The schedule object's alarm, as Cloudflare would run it: daily and weekly routines are its schedules.
async function fireSchedules(tenant: string): Promise<void> {
  await runDurableObjectAlarm(scheduleStub(bindings, tenant));
}

/// The routine timer's sweep at a chosen moment, as the alarm runs it at `Date.now()`.
async function sweepAt(tenant: string, nowMs: number): Promise<void> {
  await runInDurableObject(scheduleStub(bindings, tenant), async (instance: ScheduleObject) => {
    await instance.routineSweep(nowMs);
  });
}

/// What the tenant's schedule object holds for a routine: its schedule (daily, weekly) or its timer (monthly, window).
async function clockOf(tenant: string, routineId: string): Promise<{ schedule?: ScheduleJSON; timer?: unknown }> {
  let found: { schedule?: ScheduleJSON; timer?: unknown } = {};
  await runInDurableObject(scheduleStub(bindings, tenant), async (_instance, state) => {
    const schedule = await state.storage.get<ScheduleJSON>(`sched:${routineId}`);
    const timer = await state.storage.get(`rclock:${routineId}`);
    found = { ...(schedule ? { schedule } : {}), ...(timer ? { timer } : {}) };
  });
  return found;
}

describe("making, reading and changing routines", () => {
  it("makes a routine through routine-rules and lists it with its words and next run", async () => {
    const s = await shop();
    const before = Date.now();
    const routine = await made(s.tenant, { name: "  Morning brief  ", action: "brief",
      trigger: { kind: "daily", at: "08:00" } });
    const after = Date.now();
    expect(routine).toMatchObject({ name: "Morning brief", action: "brief", timeZone: "Asia/Bangkok", asksFirst: false,
      member: "ton", when: "Every day at 08:00", paused: false, lastRun: null });
    expect(routine.id).toMatch(/^rt-[0-9a-z-]+$/);
    // The next run is routine-rules' own answer for the moment the route read the clock.
    const expected = [before, after].map((now) => new Date(nextRun(rulesOf(routine), now)!).toISOString());
    expect(expected).toContain(routine.next);

    const read = await list(s.tenant);
    expect(read.status).toBe(200);
    expect(read.body.team).toEqual({ paused: false, since: null, members: ["nam", "pim", "ton"],
      names: {}, faceRevs: {}, jobs: "safe_point" });
    expect(read.body.routines.map((r) => r.id)).toEqual([routine.id]);
    expect(read.body.routines[0]).toMatchObject({ when: "Every day at 08:00", paused: false, next: routine.next });
    // A daily routine runs on the lifted schedule object, through `toSchedule`.
    const clock = await clockOf(s.tenant, routine.id);
    expect(clock.schedule).toMatchObject({ id: routine.id, routineId: routine.id, hour: 8, minute: 0,
      weekdays: [1, 2, 3, 4, 5, 6, 7], timeZone: "Asia/Bangkok", enabled: true });
  });

  it("makes a routine that would reply, send, pay or delete only as one that asks first", async () => {
    const s = await shop();
    const cases: { action: string; member?: string }[] = [
      { action: "reply", member: "nam" }, { action: "send" }, { action: "pay" }, { action: "delete" },
    ];
    for (const { action, member } of cases) {
      const base = { name: `Routine that ${action}s`, action, trigger: { kind: "daily", at: "09:00" },
        ...(member ? { member } : {}) };
      const refused = await make(s.tenant, { ...base, asksFirst: false });
      expect(refused.status).toBe(400);
      expect(refused.body).toEqual({ error: "must_ask_first" });
      expect((await made(s.tenant, base)).asksFirst).toBe(true);
      expect((await made(s.tenant, { ...base, asksFirst: true })).asksFirst).toBe(true);
    }
    // A brief or a draft only the owner sees may run without asking, or ask if the owner wants it to.
    expect((await made(s.tenant, { name: "Brief", action: "brief", trigger: { kind: "daily", at: "07:00" },
      asksFirst: false })).asksFirst).toBe(false);
    expect((await made(s.tenant, { name: "Post", action: "draft", member: "pim",
      trigger: { kind: "weekly", weekdays: [5], at: "10:00" }, asksFirst: true })).asksFirst).toBe(true);
    // Nothing refused was kept, and nothing refused was logged.
    const kept = (await list(s.tenant)).body.routines;
    expect(kept).toHaveLength(10);
    expect(kept.every((r) => r.asksFirst || r.action === "brief")).toBe(true);
    const created = (await auditEntries(s.tenant)).filter((entry) => entry.action === "routine.created");
    expect(created).toHaveLength(10);
  });

  it("refuses what routine-rules refuses, and a member whose work the routine is not", async () => {
    const s = await shop();
    const daily = { kind: "daily", at: "08:00" };
    const cases: [Record<string, unknown>, string][] = [
      [{ name: "", action: "brief", trigger: daily }, "invalid_name"],
      [{ name: "x".repeat(81), action: "brief", trigger: daily }, "invalid_name"],
      [{ name: "Post", action: "post", trigger: daily }, "invalid_action"],
      [{ name: "Brief", action: "brief", trigger: daily, timeZone: "Moon/Olympus" }, "invalid_time_zone"],
      [{ name: "Brief", action: "brief", trigger: { kind: "hourly" } }, "invalid_trigger"],
      [{ name: "Brief", action: "brief", trigger: { kind: "daily", at: "8:00" } }, "invalid_time"],
      [{ name: "Brief", action: "brief", trigger: { kind: "weekly", weekdays: [7], at: "08:00" } }, "invalid_weekdays"],
      [{ name: "Brief", action: "brief", trigger: { kind: "monthly", day: 29, at: "08:00" } }, "invalid_day"],
      [{ name: "Brief", action: "brief", trigger: { kind: "window", from: "09:00", to: "09:00" } }, "invalid_window"],
      [{ name: "Restock", action: "draft", trigger: { kind: "stockBelow", threshold: 0 } }, "invalid_threshold"],
      [{ name: "Brief", action: "brief", trigger: daily, member: "kit" }, "unknown_member"],
      [{ name: "Brief", action: "brief", trigger: daily, member: "nam" }, "wrong_member"],
      [{ name: "Reply", action: "reply", trigger: daily, member: "pim" }, "wrong_member"],
      [{ name: "Pay", action: "pay", trigger: daily, member: "pim" }, "wrong_member"],
    ];
    for (const [input, error] of cases) {
      const answer = await make(s.tenant, input);
      expect(answer.status, `${JSON.stringify(input)}`).toBe(400);
      expect(answer.body).toEqual({ error });
    }
    expect((await list(s.tenant)).body.routines).toEqual([]);
    expect((await make("pilot:not-a-shop", { name: "Brief", action: "brief", trigger: daily })).body)
      .toEqual({ error: "shop_not_found" });
    expect((await make("", { name: "Brief", action: "brief", trigger: daily })).body).toEqual({ error: "tenant_required" });
  });

  it("pauses and resumes a routine once each, and removing it takes its clock away", async () => {
    const s = await shop();
    const routine = await made(s.tenant, { name: "Last-day books", action: "send",
      trigger: { kind: "monthly", day: "last", at: "18:00" } });
    expect(await clockOf(s.tenant, routine.id)).toEqual({ timer: expect.anything() });

    const paused = await change(s.tenant, "pause", routine.id);
    expect(paused.status).toBe(200);
    expect(paused.body.routine).toMatchObject({ id: routine.id, paused: true, next: null });
    // Pausing a paused routine changes nothing, and logs nothing.
    expect((await change(s.tenant, "pause", routine.id)).body.routine).toMatchObject({ paused: true });
    // A resume carrying a stale pauseRev (from before the repeated pause) fails closed 409 changed without reactivating.
    const staleResume = await tenantCall(bindings, s.tenant, "/routines/resume", {
      method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant: s.tenant, routineId: routine.id, expectedPauseRev: 1, actor: { kind: "system" } }),
    });
    expect(staleResume.status).toBe(409);
    expect(await staleResume.json()).toEqual({ error: "changed" });
    const resumed = await change(s.tenant, "resume", routine.id);
    expect(resumed.body.routine).toMatchObject({ paused: false, next: routine.next });
    expect((await change(s.tenant, "resume", routine.id)).body.routine).toMatchObject({ paused: false });
    const actions = (await auditEntries(s.tenant)).map((entry) => entry.action).filter((a) => a.startsWith("routine."));
    expect(actions).toEqual(["routine.resumed", "routine.paused", "routine.created"]);

    const removed = await change(s.tenant, "remove", routine.id);
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ removed: routine.id });
    expect((await list(s.tenant)).body.routines).toEqual([]);
    expect(await clockOf(s.tenant, routine.id)).toEqual({});
    for (const verb of ["pause", "resume", "remove"] as const) {
      expect((await change(s.tenant, verb, routine.id)).body).toEqual({ error: "not_found" });
    }
    expect((await change(s.tenant, "pause", "")).body).toEqual({ error: "invalid_request" });
  });

  it("keeps a routine's schedule out of reach of the public schedule routes", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } });
    const id = created.body.routine.id;
    // Listed with the shop's schedules, as its own data, and marked as the routine's.
    const listed = await asSession<{ schedules: ScheduleJSON[] }>(owner, "GET", "/v1/schedules");
    expect(listed.body.schedules.find((schedule) => schedule.id === id)).toMatchObject({ routineId: id, hour: 8 });
    // Saved over, it would mint plain tasks in the routine's place; deleted, the routine would stop without a word.
    expect(await asSession(owner, "POST", "/v1/schedules", { id, name: "Something else", prompt: "Do something else.",
      hour: 9, minute: 0, weekdays: [1, 2, 3, 4, 5, 6, 7], timeZone: "Asia/Bangkok", hasSchedulingConsent: true }))
      .toEqual({ status: 409, body: { error: "routine_schedule" } });
    expect(await asSession(owner, "DELETE", `/v1/schedules/${id}`))
      .toEqual({ status: 409, body: { error: "routine_schedule" } });
    expect((await clockOf(tenant, id)).schedule).toMatchObject({ routineId: id, hour: 8, revision: 1 });
  });

  it("goes with its shop: the export carries the routines and their runs, and deletion takes them and their clocks",
    async () => {
      const created = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops",
        { name: "Short-lived shop", ownerName: "Fon" });
      const tenant = created.body.tenant;
      const monthly = await made(tenant, { name: "Month end", action: "brief",
        trigger: { kind: "monthly", day: 1, at: "09:00" } });
      await made(tenant, { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } });
      await sweepAt(tenant, nextRun(rulesOf(monthly), Date.now())! + GRACE + MINUTE);
      expect(await runsOf(tenant, monthly.id)).toHaveLength(1);
      const exportedRes = await tenantExport(bindings, tenant);
      expect(exportedRes.status).toBe(200);
      const exported = (await exportedRes.json()) as { routines: { routines: unknown[]; runs: unknown[] } };
      expect(exported.routines.routines).toHaveLength(2);
      expect(exported.routines.runs).toEqual([expect.objectContaining({ routineId: monthly.id, status: "missed" })]);

      // A shop that never went live is deleted at once, and nothing of its routines is left.
      expect((await admin("POST", "/v1/admin/pilot/deletions", { tenant, confirmName: "Short-lived shop" })).status)
        .toBe(200);
      await runInDurableObject(scheduleStub(bindings, tenant), async (_instance, state) => {
        expect([...(await state.storage.list()).keys()]).toEqual([]);
        expect(await state.storage.getAlarm()).toBeNull();
      });
      await runInDurableObject(bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`)), async (_instance, state) => {
        const left = [...(await state.storage.list()).keys()]
          .filter((key) => key.startsWith("routines:") || key.startsWith("routine-run:"));
        expect(left).toEqual([]);
      });
    });

  it("keeps a stock routine and says it waits for a stock feed", async () => {
    const s = await shop();
    const routine = await made(s.tenant, { name: "Tell me and draft a restock order", action: "draft",
      trigger: { kind: "stockBelow", threshold: 5 } });
    expect(routine).toMatchObject({ when: "When stock drops under 5", next: null, waitsFor: "stock_feed",
      member: "ton", asksFirst: false });
    // There is no stock feed yet, so nothing can tell it when to run: it has no clock.
    expect(await clockOf(s.tenant, routine.id)).toEqual({});
  });

  it("lets the shop's own session read and change its own routines, and nobody else", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Weekly growth brief", action: "brief", trigger: { kind: "weekly", weekdays: [1], at: "08:00" } });
    expect(created.status).toBe(200);
    const id = created.body.routine.id;
    expect(created.body.routine.when).toBe("Every Monday at 08:00");
    const read = await asSession<RoutinesView>(owner, "GET", "/v1/routines");
    expect(read.status).toBe(200);
    expect(read.body.routines.map((r) => r.id)).toEqual([id]);
    expect((await asSession(owner, "POST", "/v1/routines/pause", { routineId: id })).body)
      .toMatchObject({ routine: { paused: true } });
    expect((await asSession(owner, "POST", "/v1/team/pause", {})).body).toMatchObject({ team: { paused: true } });
    expect((await asSession(owner, "POST", "/v1/team/resume", {})).body).toMatchObject({ team: { paused: false } });
    const logged = (await auditEntries(tenant)).find((entry) => entry.action === "routine.created");
    expect(logged).toMatchObject({ actor: { kind: "owner", id: "owner-session" }, subject: { routineId: id } });

    // Another shop's session finds nothing by that id, and changes nothing.
    const other = await tenantSession((await shop()).tenant);
    expect((await asSession(other, "POST", "/v1/routines/resume", { routineId: id })).body).toEqual({ error: "not_found" });
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines[0]).toMatchObject({ paused: true });
    // No session, or the operator key where a session belongs: nobody.
    expect((await asSession({}, "GET", "/v1/routines")).status).toBe(401);
    expect((await asSession({ authorization: "Bearer test-key" }, "GET", "/v1/routines")).status).toBe(401);
    // A helper decides what the owner lets them, but the team's routines stay the owner's.
    const s = await shop();
    const helper = await joinHelper(s);
    for (const [method, path] of [["GET", "/v1/routines"], ["POST", "/v1/routines"], ["POST", "/v1/team/pause"]]) {
      const answer = await asSession(helper.headers, method!, path!, method === "POST" ? {} : undefined);
      expect(answer.status).toBe(403);
      expect(answer.body).toEqual({ error: "owner_only" });
    }
  });

  it("answers a person's own sign-in not_found, and sets no clock for its tenant, which is no shop", async () => {
    // The review (24 Nov 2026): a stranger signed in by email was the owner of their own tenant here, and could set
    // routine clocks that fire, and fail, for good.
    const person = await emailSignIn(`routine-stranger-${crypto.randomUUID()}@example.org`);
    const routine = { name: "Every minute", action: "brief", trigger: { kind: "daily", at: "08:00" } };
    for (const [method, path, body] of [["GET", "/v1/routines", undefined], ["POST", "/v1/routines", routine],
      ["POST", "/v1/routines/pause", { routineId: "routine-x" }], ["POST", "/v1/routines/resume", { routineId: "routine-x" }],
      ["POST", "/v1/routines/removal", { routineId: "rt-x", name: "Every minute" }],
      ["POST", "/v1/routines/removal/decision", { approval: "a1", seenRevision: 1, approve: true }],
      ["POST", "/v1/routines/remove", { routineId: "rt-x", approval: "a1" }], ["POST", "/v1/team/pause", {}],
      ["POST", "/v1/team/resume", {}]] as const) {
      expect([path, await asSession(person.headers, method, path, body)]).toEqual([path,
        { status: 404, body: { error: "not_found" } }]);
    }
    await runInDurableObject(scheduleStub(bindings, person.tenant), async (_instance, state) => {
      expect([...(await state.storage.list()).keys()]).toEqual([]);
      expect(await state.storage.getAlarm()).toBeNull();
    });
    // A body that names a shop is still refused as one, before the shop is read.
    expect(await asSession(person.headers, "POST", "/v1/routines", { ...routine, tenant: "pilot:x" })).toEqual({
      status: 400, body: { error: "invalid_request" } });
  });
});

describe("running routines", () => {
  it("runs a daily and a weekly routine on the schedule object at their instant, once", async () => {
    const s = await shop();
    const { at, weekday } = bangkokJustBefore(Date.now());
    const daily = await made(s.tenant, { name: "Morning brief", action: "brief", trigger: { kind: "daily", at } });
    const weekly = await made(s.tenant, { name: "Weekly brief", action: "brief",
      trigger: { kind: "weekly", weekdays: [weekday], at } });
    expect((await clockOf(s.tenant, weekly.id)).schedule).toMatchObject({ routineId: weekly.id,
      weekdays: [weekday + 1] });

    await fireSchedules(s.tenant);
    for (const routine of [daily, weekly]) {
      const runs = await runsOf(s.tenant, routine.id);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ routineId: routine.id, status: "done", member: "ton" });
      // Ton's brief: a draft of yesterday's sales, which with none recorded calls no model.
      const exported = await taskExport(s.tenant, runs[0]!.taskId!);
      expect(exported.drafts).toHaveLength(1);
      expect(exported.drafts[0]).toMatchObject({ member: "ton", job: "daily_summary" });
      expect(exported.drafts[0]!.text).toMatch(/^No sales were recorded on \d{4}-\d{2}-\d{2}\.$/);
    }
    const tasks = await taskIds(s.tenant);

    // A duplicate alarm finds the occurrence already claimed, and so does the runner asked again directly.
    await fireSchedules(s.tenant);
    const instant = Date.parse((await runsOf(s.tenant, daily.id))[0]!.instant);
    expect(await runRoutineOccurrence(flowEnv, { tenant: s.tenant, routineId: daily.id, instant, late: false }))
      .toMatchObject({ status: "done" });
    for (const routine of [daily, weekly]) expect(await runsOf(s.tenant, routine.id)).toHaveLength(1);
    expect(await taskIds(s.tenant)).toEqual(tasks);
    expect((await list(s.tenant)).body.routines.find((r) => r.id === daily.id)?.lastRun)
      .toMatchObject({ status: "done", instant: new Date(instant).toISOString() });
  });

  it("runs a monthly and a window routine on the routine timer at their instant, once", async () => {
    // Instants well away from now, so the one before each is far outside the grace whenever the suite runs. Each has a
    // shop of its own: a sweep runs every clock the shop has, and sweeping ahead to one routine's instant would also
    // find the other's earlier one, and rightly record it missed.
    const now = Date.now();
    const triggers = [
      { kind: "monthly", day: bangkokDayOfMonth(now + 10 * DAY), at: "18:00" },
      { kind: "window", from: bangkokAt(now + 2 * HOUR), to: bangkokAt(now + 3 * HOUR) },
    ];
    for (const trigger of triggers) {
      const s = await shop();
      const routine = await made(s.tenant, { name: `A ${trigger.kind} brief`, action: "brief", trigger });
      expect((await clockOf(s.tenant, routine.id)).timer).toBeDefined();
      const instant = nextRun(rulesOf(routine), Date.now())!;
      expect(routine.next).toBe(new Date(instant).toISOString());
      // A minute before its instant nothing is due; a minute after, it runs, and sweeping again changes nothing.
      await sweepAt(s.tenant, instant - MINUTE);
      expect(await runsOf(s.tenant, routine.id)).toEqual([]);
      await sweepAt(s.tenant, instant + MINUTE);
      await sweepAt(s.tenant, instant + 2 * MINUTE);
      const runs = await runsOf(s.tenant, routine.id);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ status: "done", instant: new Date(instant).toISOString(), member: "ton" });
    }
  });

  it("records a late alarm past the grace as missed and does not run it", async () => {
    const s = await shop();
    // The timer: monthly, swept twenty minutes after its instant.
    const monthly = await made(s.tenant, { name: "Month end", action: "brief",
      trigger: { kind: "monthly", day: 1, at: "09:00" } });
    const instant = nextRun(rulesOf(monthly), Date.now())!;
    await sweepAt(s.tenant, instant + GRACE + 5 * MINUTE);
    expect(await runsOf(s.tenant, monthly.id)).toEqual([
      expect.objectContaining({ status: "missed", instant: new Date(instant).toISOString() }),
    ]);
    expect((await runsOf(s.tenant, monthly.id))[0]!.taskId).toBeUndefined();

    // The schedule object: a daily routine whose clock was made two hours ago, an hour after its instant.
    const daily = await made(s.tenant, { name: "Hour-old brief", action: "brief",
      trigger: { kind: "daily", at: bangkokAt(Date.now() - 60 * MINUTE) } });
    await runInDurableObject(scheduleStub(bindings, s.tenant), async (_instance, state) => {
      const schedule = await state.storage.get<ScheduleJSON>(`sched:${daily.id}`);
      await state.storage.put(`sched:${daily.id}`, { ...schedule!,
        createdAt: new Date(Date.now() - 120 * MINUTE).toISOString() });
    });
    await fireSchedules(s.tenant);
    const runs = await runsOf(s.tenant, daily.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "missed" });
    expect(await taskIds(s.tenant)).toEqual([]);
    const ran = (await auditEntries(s.tenant)).filter((entry) => entry.action === "routine.ran");
    expect(ran.map((entry) => entry.outcome)).toEqual(["missed", "missed"]);
  });

  it("skips a paused routine's run and says so", async () => {
    const s = await shop();
    const routine = await made(s.tenant, { name: "Morning brief", action: "brief",
      trigger: { kind: "daily", at: bangkokJustBefore(Date.now()).at } });
    await change(s.tenant, "pause", routine.id);
    await fireSchedules(s.tenant);
    const runs = await runsOf(s.tenant, routine.id);
    expect(runs).toEqual([expect.objectContaining({ status: "skipped", reason: "routine_paused" })]);
    expect(await taskIds(s.tenant)).toEqual([]);
    expect((await auditEntries(s.tenant)).find((entry) => entry.action === "routine.ran"))
      .toMatchObject({ actor: { kind: "system" }, subject: { routineId: routine.id }, outcome: "skipped",
        reason: "routine_paused" });
  });

  it("skips every routine's run while the team is paused, says so, and runs again once it is resumed", async () => {
    const s = await shop();
    const routine = await made(s.tenant, { name: "Month end", action: "brief",
      trigger: { kind: "monthly", day: "last", at: "18:00" } });
    const paused = await team(s.tenant, "pause");
    expect(paused.status).toBe(200);
    expect(paused.body.team).toMatchObject({ paused: true, members: ["nam", "pim", "ton"] });
    expect(Date.parse(paused.body.team.since!)).toBeGreaterThan(0);
    // While everyone is paused, no routine has a next run.
    expect((await list(s.tenant)).body.routines[0]).toMatchObject({ paused: false, next: null });

    const first = nextRun(rulesOf(routine), Date.now())!;
    await sweepAt(s.tenant, first + MINUTE);
    expect(await runsOf(s.tenant, routine.id)).toEqual([
      expect.objectContaining({ status: "skipped", reason: "team_paused" }),
    ]);
    expect(await taskIds(s.tenant)).toEqual([]);

    expect((await team(s.tenant, "resume")).body.team).toEqual({ paused: false, since: null,
      members: ["nam", "pim", "ton"], names: {}, faceRevs: {}, jobs: "safe_point" });
    const second = nextRun(rulesOf(routine), first)!;
    await sweepAt(s.tenant, second + MINUTE);
    expect((await runsOf(s.tenant, routine.id)).map((run) => run.status)).toEqual(["done", "skipped"]);
    const actions = (await auditEntries(s.tenant)).map((entry) => entry.action);
    expect(actions).toContain("team.paused");
    expect(actions).toContain("team.resumed");
  });

  it("skips only the paused member's runs while one member is paused alone, and runs them again once resumed", async () => {
    // The redesign's "Pause or remove one member": the owner's own session pauses Ton, the hold Pause everyone puts on the
    // whole team (routine-store.ts, `heldFor`), for Ton alone.
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const tons = await made(s.tenant, { name: "Month end", action: "brief", member: "ton",
      trigger: { kind: "monthly", day: "last", at: "18:00" } });
    const pims = await made(s.tenant, { name: "Month end post", action: "draft", member: "pim",
      trigger: { kind: "monthly", day: "last", at: "18:00" } });
    const pause = (verb: "pause" | "resume", member: unknown) =>
      asSession<{ team: TeamView } & Partial<Refusal>>(owner, "POST", `/v1/team/member/${verb}`, { member });

    const paused = await pause("pause", "ton");
    expect(paused.status).toBe(200);
    expect(paused.body.team).toMatchObject({ paused: false, since: null, members: ["nam", "pim", "ton"] });
    const since = paused.body.team.pausedMembers?.ton;
    expect(Date.parse(since!)).toBeGreaterThan(0);
    expect(Object.keys(paused.body.team.pausedMembers!)).toEqual(["ton"]);
    // Pausing again changes nothing and keeps when it began. A later read, from storage, says the same.
    expect((await pause("pause", "ton")).body.team.pausedMembers).toEqual({ ton: since });
    const read = await asSession<RoutinesView>(owner, "GET", "/v1/routines");
    expect(read.body.team.pausedMembers).toEqual({ ton: since });
    // Ton's routine has no next run; Pim's still has one.
    const view = (id: string) => read.body.routines.find((routine) => routine.id === id)!;
    expect(view(tons.id)).toMatchObject({ paused: false, next: null });
    expect(view(pims.id).next).not.toBeNull();

    const first = nextRun(rulesOf(tons), Date.now())!;
    await sweepAt(s.tenant, first + MINUTE);
    expect(await runsOf(s.tenant, tons.id)).toEqual([
      expect.objectContaining({ status: "skipped", reason: "member_paused" }),
    ]);
    // Pim's run was claimed and its job started (Pim's post may fail here, where the global fetch answers 599), so it was
    // not held.
    const pimRuns = await runsOf(s.tenant, pims.id);
    expect(pimRuns).toHaveLength(1);
    expect(pimRuns[0]!.status).not.toBe("skipped");

    // Pause everyone over a member paused alone says the wider pause; resuming everyone leaves Ton paused.
    await team(s.tenant, "pause");
    expect((await team(s.tenant, "resume")).body.team.pausedMembers).toEqual({ ton: since });

    const resumed = await pause("resume", "ton");
    expect(resumed.body.team).toEqual({ paused: false, since: null, members: ["nam", "pim", "ton"], names: {}, faceRevs: {}, jobs: "safe_point" });
    expect((await pause("resume", "ton")).status).toBe(200);
    const second = nextRun(rulesOf(tons), first)!;
    await sweepAt(s.tenant, second + MINUTE);
    expect((await runsOf(s.tenant, tons.id)).map((run) => run.status)).toEqual(["done", "skipped"]);

    // One entry for each change, newest first, naming the member by its id, by the owner.
    const changes = (await auditEntries(s.tenant)).filter((entry) => entry.action.startsWith("team.member_"));
    expect(changes.map((entry) => [entry.action, entry.subject])).toEqual([
      ["team.member_resumed", { memberId: "ton" }], ["team.member_paused", { memberId: "ton" }]]);
    expect(changes[1]).toMatchObject({ actor: { kind: "owner" } });
  });

  it("lets only the owner pause one member, of the members on the team, with exactly the member named", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    for (const member of ["kit", "buddy", "NAM", "", 1, null]) {
      expect((await asSession(owner, "POST", "/v1/team/member/pause", { member })).status, JSON.stringify(member)).toBe(400);
    }
    expect((await asSession(owner, "POST", "/v1/team/member/pause", { member: "nam", extra: 1 })).status).toBe(400);
    expect((await asSession(owner, "POST", "/v1/team/member/pause", { member: "nam", paused: false })).status).toBe(400);
    const helper = await joinHelper(s);
    for (const verb of ["pause", "resume"]) {
      expect(await asSession(helper.headers, "POST", `/v1/team/member/${verb}`, { member: "nam" }))
        .toEqual({ status: 403, body: { error: "owner_only" } });
    }
    // There is no operator route: pausing one member is the owner's call.
    expect((await admin("POST", "/v1/admin/team/member/pause", { tenant: s.tenant, member: "nam" })).status).toBe(404);
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.team.pausedMembers).toBeUndefined();
    expect((await auditEntries(s.tenant)).filter((entry) => entry.action.startsWith("team.member_"))).toEqual([]);
  });

  it("skips a run the owner has not consented to, and says why", async () => {
    const s = await shop({ consent: false });
    const routine = await made(s.tenant, { name: "Morning brief", action: "brief",
      trigger: { kind: "daily", at: bangkokJustBefore(Date.now()).at } });
    await fireSchedules(s.tenant);
    expect(await runsOf(s.tenant, routine.id)).toEqual([
      expect.objectContaining({ status: "skipped", reason: "consent_required" }),
    ]);
    expect(await taskIds(s.tenant)).toEqual([]);
  });

  it("only ever drafts: Ton's brief, Pim's post and Nam's reply, with nothing sent or asked", async () => {
    const s = await shop();
    const customer = await tenantCall(bindings, s.tenant, "/pilot/messages", { method: "POST",
      headers: { "content-type": "application/json", "x-pilot": "1" },
      body: JSON.stringify({ tenant: s.tenant, connectionId: s.connectionId,
        events: [{ webhookEventId: crypto.randomUUID(), lineUserId: `U${"7".repeat(32)}`, text: "Is my parcel out?" }] }) });
    expect(customer.status).toBe(200);
    const routines = [
      await made(s.tenant, { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } }),
      await made(s.tenant, { name: "New arrivals", action: "draft", member: "pim",
        trigger: { kind: "weekly", weekdays: [5], at: "10:00" } }),
      await made(s.tenant, { name: "Answer order questions", action: "reply",
        trigger: { kind: "window", from: "21:00", to: "08:00" } }),
    ];
    expect(routines.map((r) => r.member)).toEqual(["ton", "pim", "nam"]);
    expect(routines[2]!.asksFirst).toBe(true);
    const instant = Math.floor(Date.now() / 1000) * 1000;
    for (const routine of routines) {
      const outcome = await runRoutineOccurrence(flowEnv, { tenant: s.tenant, routineId: routine.id, instant, late: false });
      expect(outcome, routine.name).toMatchObject({ status: "done" });
      const [run] = await runsOf(s.tenant, routine.id);
      const exported = await taskExport(s.tenant, run!.taskId!);
      expect(exported.drafts).toHaveLength(1);
      expect(exported.drafts[0]!.member).toBe(routine.member);
      // A draft only: no exact action was proposed and no approval request opened.
      expect(exported.actions).toEqual([]);
      expect(exported.requests).toEqual([]);
    }
    const [reply] = await runsOf(s.tenant, routines[2]!.id);
    expect((await taskExport(s.tenant, reply!.taskId!)).drafts[0]).toMatchObject({ job: "reply",
      send: { answer: "draft_only", kind: "reply" } });
    // Nothing left the Worker.
    expect(outbound).not.toHaveBeenCalled();
  });

  it("says a reply routine with no customer message to answer has nothing to do", async () => {
    const s = await shop();
    const routine = await made(s.tenant, { name: "Answer order questions", action: "reply",
      trigger: { kind: "daily", at: "21:00" } });
    const outcome = await runRoutineOccurrence(flowEnv, { tenant: s.tenant, routineId: routine.id,
      instant: Date.now(), late: false });
    expect(outcome).toMatchObject({ status: "skipped", reason: "nothing_to_answer" });
    expect(await taskIds(s.tenant)).toEqual([]);
  });

  it("writes down a claimed run whose job broke as failed, and never runs it again", async () => {
    const s = await shop();
    const routine = await made(s.tenant, { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } });
    // The switches read well for the gate, then cannot be read once the job has started.
    let reads = 0;
    const flaky = async () => {
      reads += 1;
      if (reads > 1) throw new Error("switches unreadable");
      return { officeCloud: true, officeRoutines: true, officeExternalWrites: true };
    };
    const occurrence = { tenant: s.tenant, routineId: routine.id, instant: Date.now(), late: false };
    expect(await runRoutineOccurrence(flowEnv, occurrence, { flags: flaky }))
      .toMatchObject({ status: "failed", reason: "job_error" });
    expect(await runRoutineOccurrence(flowEnv, occurrence)).toMatchObject({ status: "failed", reason: "job_error" });
    expect(await runsOf(s.tenant, routine.id)).toEqual([expect.objectContaining({ status: "failed", reason: "job_error" })]);
  });

  it("drops the clock of a routine that is gone", async () => {
    const s = await shop();
    const routine = await made(s.tenant, { name: "Month end", action: "brief",
      trigger: { kind: "monthly", day: 15, at: "09:00" } });
    // The routine's record goes, as the operator's remove would take it, but its timer is left behind.
    const removed = await tenantCall(bindings, s.tenant, "/routines/remove", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant: s.tenant, routineId: routine.id, actor: { kind: "operator", email: null } }) });
    expect(removed.status).toBe(200);
    expect((await clockOf(s.tenant, routine.id)).timer).toBeDefined();
    await sweepAt(s.tenant, nextRun(rulesOf(routine), Date.now())! + MINUTE);
    expect(await clockOf(s.tenant, routine.id)).toEqual({});
    expect(await runsOf(s.tenant, routine.id)).toEqual([]);
  });
});

describe("the audit log", () => {
  it("records each change and each run by id, never by a routine's words", async () => {
    const s = await shop();
    const name = "Count the jasmine candles 7781";
    const routine = await made(s.tenant, { name, action: "brief",
      trigger: { kind: "daily", at: bangkokJustBefore(Date.now()).at } });
    await change(s.tenant, "pause", routine.id);
    await fireSchedules(s.tenant);
    await change(s.tenant, "resume", routine.id);
    await team(s.tenant, "pause");
    await team(s.tenant, "resume");
    await change(s.tenant, "remove", routine.id);
    const entries = await auditEntries(s.tenant);
    const routineEntries = entries.filter((entry) => entry.action.startsWith("routine."));
    expect(routineEntries.map((entry) => entry.action)).toEqual(["routine.removed", "routine.resumed", "routine.ran",
      "routine.paused", "routine.created"]);
    for (const entry of routineEntries) expect(entry.subject).toEqual({ routineId: routine.id });
    expect(JSON.stringify(entries)).not.toContain("jasmine");
    expect(JSON.stringify(entries)).not.toContain(name);
  });
});

describe("the routine timer's instants", () => {
  const routineOf = (trigger: Trigger): Routine => {
    const built = createRoutine({ id: "rt-test", name: "Test", action: "brief", trigger });
    if (!built.ok) throw new Error(built.reason);
    return built.routine;
  };
  // 30 November 2026 is the last day of the month; 18:00 in Bangkok is 11:00 UTC.
  const lastDay = routineOf({ kind: "monthly", day: "last", at: "18:00" });
  const slot = Date.UTC(2026, 10, 30, 11, 0);

  it("finds the latest instant at or before now, back to a month ago", () => {
    expect(latestRoutineInstant(lastDay, slot + 5 * MINUTE, Date.UTC(2026, 0, 1))).toBe(slot);
    expect(latestRoutineInstant(lastDay, slot, Date.UTC(2026, 0, 1))).toBe(slot);
    expect(latestRoutineInstant(lastDay, slot - 1, Date.UTC(2026, 0, 1))).toBe(Date.UTC(2026, 9, 31, 11, 0));
    // A window starts at its first minute: 21:00 in Bangkok is 14:00 UTC.
    const night = routineOf({ kind: "window", from: "21:00", to: "08:00" });
    expect(latestRoutineInstant(night, Date.UTC(2026, 10, 23, 14, 3), Date.UTC(2026, 0, 1)))
      .toBe(Date.UTC(2026, 10, 23, 14, 0));
  });

  it("catches a slot a new clock just missed once, and never opens with older misses", () => {
    // Made five minutes after the slot: the slot is still inside the grace, so it is due.
    expect(latestRoutineInstant(lastDay, slot + 6 * MINUTE, slot + 5 * MINUTE)).toBe(slot);
    // Made an hour after it: nothing is due until the next one.
    expect(latestRoutineInstant(lastDay, slot + 61 * MINUTE, slot + 60 * MINUTE)).toBeNull();
    // A stock routine waits for an event and has no instants at all.
    expect(latestRoutineInstant(routineOf({ kind: "stockBelow", threshold: 5 }), slot, 0)).toBeNull();
  });
});

describe("the owner's Run it again (item 237t)", () => {
  it("runs the routine now for its owner, once per press, and its run is the list's last run", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } });
    const id = created.body.routine.id;
    expect(created.body.routine.lastRun).toBeNull();
    const at = Date.now();
    const ran = await asSession<{ run: RoutineRun }>(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-1", pressedAt: at });
    expect(ran.status, JSON.stringify(ran.body)).toBe(200);
    expect(ran.body.run).toMatchObject({ routineId: id, status: "done", member: "ton", press: "press-1" });
    const taskId = ran.body.run.taskId!;
    expect((await taskExport(tenant, taskId)).drafts).toHaveLength(1);

    // The same press again, as a retry after a lost answer, answers the same run and starts no second job.
    const again = await asSession<{ run: RoutineRun }>(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-1", pressedAt: at });
    expect(again).toEqual({ status: 200, body: { run: expect.objectContaining({ taskId, press: "press-1" }) } });
    // A retry that reaches the store seconds later, at another instant, is still the same press: it finds the run the
    // press started, and claims no second one.
    const later = await tenantCall(bindings, tenant, "/routines/claim", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant, routineId: id, instant: Date.now() + 5_000, late: false, gate: null, nowMs: Date.now(),
        press: "press-1", pressedAt: at }) });
    expect(await later.json()).toMatchObject({ outcome: "recorded", run: { taskId, press: "press-1" } });
    expect(await runsOf(tenant, id)).toHaveLength(1);
    expect(await taskIds(tenant)).toEqual([taskId]);
    const listed = await asSession<RoutinesView>(owner, "GET", "/v1/routines");
    expect(listed.body.routines[0]!.lastRun).toMatchObject({ status: "done", taskId });
  });

  it("refuses a second press while the routine's run is still running, and writes nothing", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    // A run a clock claimed and has not finished, as a job in progress leaves it.
    const claimed = await tenantCall(bindings, tenant, "/routines/claim", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant, routineId: id, instant: Date.now() - MINUTE, late: false, gate: null, nowMs: Date.now() }) });
    expect(((await claimed.json()) as ClaimOutcome).outcome).toBe("claimed");
    expect(await asSession(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-2", pressedAt: Date.now() }))
      .toEqual({ status: 409, body: { error: "running" } });
    expect(await runsOf(tenant, id)).toHaveLength(1);
  });

  it("leaves no press clock behind for a press on a routine that does not exist", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    expect(await asSession(owner, "POST", "/v1/routines/run", { routineId: "rt-missing-1", press: "press-x", pressedAt: Date.now() }))
      .toEqual({ status: 404, body: { error: "not_found" } });
    await runInDurableObject(bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`)), async (_instance, state) => {
      expect([...(await state.storage.list()).keys()].filter((key) => key.startsWith("routine-pressclock:"))).toEqual([]);
    });
  });

  it("answers a retried press `already_pressed` after 30 newer runs have pushed its run out of the list", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    const at = Date.now();
    const first = await asSession<{ run: RoutineRun }>(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-old", pressedAt: at });
    expect(first.status).toBe(200);
    const taskId = first.body.run.taskId;
    const claim = (instant: number) => tenantCall(bindings, tenant, "/routines/claim", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant, routineId: id, instant, late: false, gate: "switch_off", nowMs: Date.now() }) });
    for (let i = 1; i <= 30; i += 1) await claim(Date.now() + i * 2000 * 1000);
    expect((await runsOf(tenant, id)).some((run) => run.press === "press-old")).toBe(false);
    const tasks = await taskIds(tenant);
    expect(await asSession(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-old", pressedAt: at }))
      .toEqual({ status: 409, body: { error: "already_pressed" } });
    expect(await taskIds(tenant)).toEqual(tasks);
    expect(taskId).toBeDefined();
  });

  it("still holds a press for a run claimed 29 minutes ago", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    const claim = (instant: number, nowMs: number) => tenantCall(bindings, tenant, "/routines/claim", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant, routineId: id, instant, late: false, gate: null, nowMs }) });
    // Claimed 29 minutes ago: still held. Claimed 31 minutes ago: its finish was lost, so its outcome is unknown.
    expect(((await (await claim(Date.now() - 29 * MINUTE, Date.now() - 29 * MINUTE)).json()) as ClaimOutcome).outcome)
      .toBe("claimed");
    expect(await asSession(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-held", pressedAt: Date.now() }))
      .toEqual({ status: 409, body: { error: "running" } });
  });

  it("does not hold a press for a run whose finish write was lost 31 minutes ago", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    const lost = Date.now() - 31 * MINUTE;
    const claimed = await tenantCall(bindings, tenant, "/routines/claim", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant, routineId: id, instant: lost, late: false, gate: null, nowMs: lost }) });
    expect(((await claimed.json()) as ClaimOutcome).outcome).toBe("claimed");
    const pressed = await asSession<{ run: { status: string } }>(owner, "POST", "/v1/routines/run",
      { routineId: id, press: "press-after-lost", pressedAt: Date.now() });
    expect(pressed.status).toBe(200);
    expect(await runsOf(tenant, id)).toHaveLength(2);
  });

  it("writes a run's ending again when the first finish write is lost, without running the job again", async () => {
    const s = await shop();
    const id = (await made(s.tenant, { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).id;
    // A shop object that drops the first /routines/finish it is sent, as a connection lost after the job ended does.
    let dropped = 0;
    const flaky = { ...flowEnv, TENANT: { ...flowEnv.TENANT,
      idFromName: (name: string) => flowEnv.TENANT.idFromName(name),
      get: (stubId: DurableObjectId) => {
        const stub = flowEnv.TENANT.get(stubId);
        return { fetch: (request: Request) => {
          if (request.url.endsWith("/routines/finish") && dropped === 0) {
            dropped += 1;
            return Promise.reject(new Error("connection lost"));
          }
          return stub.fetch(request);
        } } as unknown as DurableObjectStub;
      } } } as unknown as typeof flowEnv;
    const instant = Date.now() - MINUTE;
    const outcome = await runRoutineOccurrence(flaky, { tenant: s.tenant, routineId: id, instant, late: false });
    expect(dropped).toBe(1);
    expect(outcome).toMatchObject({ status: "done" });
    const runs = await runsOf(s.tenant, id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "done" });
    expect(await taskIds(s.tenant)).toHaveLength(1);
  });

  it("still refuses a press while an older run is running under a newer skipped clock run", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    const claim = (instant: number, gate: string | null) => tenantCall(bindings, tenant, "/routines/claim", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant, routineId: id, instant, late: false, gate, nowMs: Date.now() }) });
    expect(((await (await claim(Date.now() - 5 * MINUTE, null)).json()) as ClaimOutcome).outcome).toBe("claimed");
    expect(((await (await claim(Date.now() - 2 * MINUTE, "switch_off")).json()) as ClaimOutcome).outcome).toBe("settled");
    expect(await asSession(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-9", pressedAt: Date.now() }))
      .toEqual({ status: 409, body: { error: "running" } });
    expect(await runsOf(tenant, id)).toHaveLength(2);
  });

  it("refuses a paused routine with its reason and writes no run", async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    await asSession(owner, "POST", "/v1/routines/pause", { routineId: id });
    expect(await asSession(owner, "POST", "/v1/routines/run", { routineId: id, press: "press-3", pressedAt: Date.now() }))
      .toEqual({ status: 409, body: { error: "routine_paused" } });
    expect(await runsOf(tenant, id)).toEqual([]);
    expect(await taskIds(tenant)).toEqual([]);
  });

  it("takes exactly a routine and a press, and refuses a helper, another shop and a routine that is gone", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    const at = Date.now();
    for (const body of [{ routineId: id }, { press: "p" }, { routineId: id, pressedAt: at }, { routineId: id, press: "", pressedAt: at },
      { routineId: id, press: "a b", pressedAt: at }, { routineId: id, press: "x".repeat(65), pressedAt: at },
      { routineId: id, press: "p", pressedAt: at, member: "nam" }, { routineId: "nope", press: "p", pressedAt: at },
      { routineId: id, press: "p", pressedAt: String(at) }, { routineId: id, press: "p", pressedAt: 0 },
      { routineId: id, press: "p", pressedAt: -1 }, { routineId: id, press: "p", pressedAt: at + 0.5 },
      { routineId: id, press: "p", pressedAt: null }]) {
      expect([body, await asSession(owner, "POST", "/v1/routines/run", body)])
        .toEqual([body, { status: 400, body: { error: "invalid_request" } }]);
    }
    // A client from before presses carried a time is told to update, and nothing runs.
    expect(await asSession(owner, "POST", "/v1/routines/run", { routineId: id, press: "old-client" }))
      .toEqual({ status: 400, body: { error: "update_required" } });
    // The press id's limit is 64 characters, and 64 is taken.
    expect((await asSession(owner, "POST", "/v1/routines/run", { routineId: id, press: "x".repeat(64), pressedAt: Date.now() })).status).toBe(200);
    const helper = await joinHelper(s);
    expect(await asSession(helper.headers, "POST", "/v1/routines/run", { routineId: id, press: "helper-press", pressedAt: Date.now() }))
      .toEqual({ status: 403, body: { error: "owner_only" } });
    const other = await tenantSession((await shop()).tenant);
    expect(await asSession(other, "POST", "/v1/routines/run", { routineId: id, press: "other-press", pressedAt: Date.now() }))
      .toEqual({ status: 404, body: { error: "not_found" } });
    expect((await runsOf(s.tenant, id)).map((run) => run.press)).toEqual(["x".repeat(64)]);
  });
});

describe("a press of Run it again expires, and an expired press never starts again (crpress)", () => {
  type Answer = { status: number; body: { outcome?: string; error?: string; run?: RoutineRun } };
  /// A routine, and the store's own claim and finish for it, with the clock in the test's hands: `nowMs` is the store's now.
  const setup = async () => {
    const tenant = (await shop()).tenant;
    const owner = await tenantSession(tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine.id;
    const call = async (path: string, body: Record<string, unknown>): Promise<Answer> => {
      const response = await tenantCall(bindings, tenant, path, { method: "POST",
        headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant, routineId: id, ...body }) });
      return { status: response.status, body: await response.json() };
    };
    /// One device's press reaching the store at `nowMs`, and its job's finish when the claim started one, as a job that
    /// ended leaves it. Each press is its own second, so no two share a run key.
    const press = async (pressId: string, pressedAt: number, nowMs: number): Promise<Answer> => {
      const claimed = await call("/routines/claim", { instant: nowMs, late: false, gate: null, nowMs, press: pressId, pressedAt });
      if (claimed.body.outcome === "claimed") {
        await call("/routines/finish", { instant: nowMs, status: "done", nowMs });
      }
      return claimed;
    };
    return { tenant, owner, id, press, call };
  };
  // Whole seconds, so the run keys (which are by the second) never collide with the press times.
  const T0 = Math.floor(Date.now() / 1000) * 1000;

  it("refuses device A's retry after device B's 200 later presses, and never starts a second job", async () => {
    const { tenant, id, press } = await setup();
    // Device A presses, and its answer is lost: it keeps the id and the time.
    expect((await press("press-a", T0, T0)).body.outcome).toBe("claimed");
    // Device B presses again and again. A's record and B's first 199 fill the routine's 200 records inside their time, so
    // B's 200th is refused rather than pushing A's record out.
    for (let i = 1; i < PRESSES_KEPT; i += 1) {
      const answer = await press(`press-b-${i}`, T0 + i * 1000, T0 + i * 1000);
      expect([i, answer.body.outcome]).toEqual([i, "claimed"]);
    }
    expect(await press("press-b-last", T0 + PRESSES_KEPT * 1000, T0 + PRESSES_KEPT * 1000))
      .toEqual({ status: 429, body: { error: "too_many_presses" } });
    // A's run has left the 30 kept runs, but its press record has not.
    expect((await runsOf(tenant, id)).some((run) => run.press === "press-a")).toBe(false);
    const runs = (await runsOf(tenant, id)).length;
    // Inside its time, up to exactly PRESS_TTL_MS: the same press, never a new one.
    expect(await press("press-a", T0, T0 + (PRESSES_KEPT + 1) * 1000)).toEqual({ status: 409, body: { error: "already_pressed" } });
    expect(await press("press-a", T0, T0 + PRESS_TTL_MS)).toEqual({ status: 409, body: { error: "already_pressed" } });
    // One millisecond past its time: expired, refused before admission.
    expect(await press("press-a", T0, T0 + PRESS_TTL_MS + 1)).toEqual({ status: 409, body: { error: "press_expired" } });
    expect((await runsOf(tenant, id)).length).toBe(runs);
    // Once A's and B's first presses have expired, B presses again: the expired records went and the new press is taken.
    expect((await press("press-b-new", T0 + PRESS_TTL_MS + 1500, T0 + PRESS_TTL_MS + 1500)).body.outcome).toBe("claimed");
    // And A's id, retried now, is still refused: expired, never taken as new.
    expect(await press("press-a", T0, T0 + PRESS_TTL_MS + 2000)).toEqual({ status: 409, body: { error: "press_expired" } });
  });

  it("refuses a delayed claim sampled before a later claim pruned its press, and starts no second job", async () => {
    const { tenant, id, press } = await setup();
    expect((await press("press-p", T0, T0)).body.outcome).toBe("claimed");
    for (let i = 1; i < PRESSES_KEPT; i += 1) await press(`fill-${i}`, T0 + i * 1000, T0 + i * 1000);
    expect((await runsOf(tenant, id)).some((run) => run.press === "press-p")).toBe(false);
    // Claim B reaches the store with a time past P's expiry, admits a new press and prunes P's record.
    expect((await press("press-q", T0 + PRESS_TTL_MS + 5000, T0 + PRESS_TTL_MS + 5000)).body.outcome).toBe("claimed");
    const runs = (await runsOf(tenant, id)).length;
    // Claim A was sampled a second before P expired and arrives after the prune: it is judged at B's time, so it is
    // refused, never taken as a new press.
    expect(await press("press-p", T0, T0 + PRESS_TTL_MS - 1000)).toEqual({ status: 409, body: { error: "press_expired" } });
    expect((await runsOf(tenant, id)).length).toBe(runs);
  });

  it("refuses the same id with another time, and writes nothing", async () => {
    const { tenant, id, press } = await setup();
    expect((await press("press-1", T0, T0)).body.outcome).toBe("claimed");
    for (const other of [T0 + 1, T0 - 1]) {
      expect(await press("press-1", other, T0 + 5000)).toEqual({ status: 409, body: { error: "press_mismatch" } });
    }
    // Its own time still answers its run.
    expect((await press("press-1", T0, T0 + 6000)).body).toMatchObject({ outcome: "recorded", run: { press: "press-1" } });
    expect(await runsOf(tenant, id)).toHaveLength(1);
  });

  it("takes a press exactly PRESS_TTL_MS old and refuses one a millisecond older", async () => {
    const { tenant, id, press } = await setup();
    const now = T0 + 10_000;
    expect(await press("too-old", now - PRESS_TTL_MS - 1, now)).toEqual({ status: 409, body: { error: "press_expired" } });
    expect(await runsOf(tenant, id)).toEqual([]);
    expect((await press("just-in-time", now - PRESS_TTL_MS, now)).body.outcome).toBe("claimed");
  });

  it("takes a press dated PRESS_SKEW_MS ahead and refuses one a millisecond further", async () => {
    const { tenant, id, press } = await setup();
    const now = T0 + 20_000;
    expect(await press("too-far", now + PRESS_SKEW_MS + 1, now)).toEqual({ status: 409, body: { error: "press_clock" } });
    expect(await runsOf(tenant, id)).toEqual([]);
    expect((await press("fast-clock", now + PRESS_SKEW_MS, now)).body.outcome).toBe("claimed");
    // A record dated ahead is kept until its own time is over: a retry just inside it is still the same press.
    expect((await press("fast-clock", now + PRESS_SKEW_MS, now + PRESS_SKEW_MS + PRESS_TTL_MS)).body)
      .toMatchObject({ outcome: "recorded", run: { press: "fast-clock" } });
    expect(await press("fast-clock", now + PRESS_SKEW_MS, now + PRESS_SKEW_MS + PRESS_TTL_MS + 1))
      .toEqual({ status: 409, body: { error: "press_expired" } });
  });

  it("refuses an expired press through the owner's route, and a press with no time at the store", async () => {
    const { owner, id, call } = await setup();
    expect(await asSession(owner, "POST", "/v1/routines/run",
      { routineId: id, press: "stale", pressedAt: Date.now() - PRESS_TTL_MS - MINUTE }))
      .toEqual({ status: 409, body: { error: "press_expired" } });
    // The store takes a press only with its time, and a time only with a press.
    const now = Date.now();
    expect(await call("/routines/claim", { instant: now, late: false, gate: null, nowMs: now, press: "no-time" }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await call("/routines/claim", { instant: now, late: false, gate: null, nowMs: now, pressedAt: now }))
      .toEqual({ status: 400, body: { error: "invalid_request" } });
  });
});

describe("item 365: last 10 runs, pause everyone state, progress and disabling on member removal", () => {
  it("exposes at most RECENT_RUNS_LIMIT (10) newest runs while keeping RUNS_KEPT (30) in storage", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } });
    const id = created.body.routine.id;
    expect(created.body.routine.recentRuns).toEqual([]);
    const emptyRuns = await asSession<{ routineId: string; runs: RoutineRun[] }>(owner, "GET",
      `/v1/routines/runs?routineId=${enc(id)}`);
    expect(emptyRuns).toEqual({ status: 200, body: { routineId: id, runs: [] } });

    const baseMs = Math.floor(Date.now() / 1000) * 1000 - 40 * MINUTE;
    const recordRun = async (i: number) => {
      const instant = baseMs + i * 2000;
      const claimed = await tenantCall(bindings, s.tenant, "/routines/claim", { method: "POST",
        headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant: s.tenant, routineId: id, instant, late: false, gate: "routines_off", nowMs: instant }) });
      expect(claimed.status).toBe(200);
    };

    // Exactly 10 runs: all 10 exposed newest first.
    for (let i = 1; i <= RECENT_RUNS_LIMIT; i += 1) await recordRun(i);
    const atTen = await asSession<RoutinesView>(owner, "GET", "/v1/routines");
    expect(atTen.body.routines[0]!.recentRuns).toHaveLength(RECENT_RUNS_LIMIT);
    expect(atTen.body.routines[0]!.recentRuns[0]!.instant).toBe(new Date(baseMs + RECENT_RUNS_LIMIT * 2000).toISOString());

    // Limit + 1 (11 runs): view and /v1/routines/runs cap at 10 while storage keeps 11.
    await recordRun(RECENT_RUNS_LIMIT + 1);
    expect(await runsOf(s.tenant, id)).toHaveLength(RECENT_RUNS_LIMIT + 1);
    const atEleven = await asSession<RoutinesView>(owner, "GET", "/v1/routines");
    expect(atEleven.body.routines[0]!.recentRuns).toHaveLength(RECENT_RUNS_LIMIT);
    expect(atEleven.body.routines[0]!.recentRuns[0]!.instant).toBe(new Date(baseMs + (RECENT_RUNS_LIMIT + 1) * 2000).toISOString());
    expect(atEleven.body.routines[0]!.recentRuns.at(-1)!.instant).toBe(new Date(baseMs + 2 * 2000).toISOString());

    // Storage limit + 1 (31 runs): storage caps at 30 while view and /v1/routines/runs expose newest 10.
    for (let i = RECENT_RUNS_LIMIT + 2; i <= RUNS_KEPT + 1; i += 1) await recordRun(i);
    expect(await runsOf(s.tenant, id)).toHaveLength(RUNS_KEPT);
    const atThirtyOne = await asSession<{ routineId: string; runs: RoutineRun[] }>(owner, "GET",
      `/v1/routines/runs?routineId=${enc(id)}`);
    expect(atThirtyOne.status).toBe(200);
    expect(atThirtyOne.body.runs).toHaveLength(RECENT_RUNS_LIMIT);
    expect(atThirtyOne.body.runs[0]!.instant).toBe(new Date(baseMs + (RUNS_KEPT + 1) * 2000).toISOString());
    expect(atThirtyOne.body.runs.at(-1)!.instant).toBe(new Date(baseMs + (RUNS_KEPT + 1 - RECENT_RUNS_LIMIT + 1) * 2000).toISOString());

    // Route guards: bad id, unknown id, other shop, helper, invalid internal limit.
    expect(await asSession(owner, "GET", "/v1/routines/runs?routineId=bad")).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await asSession(owner, "GET", "/v1/routines/runs?routineId=rt-0000-none")).toEqual({ status: 404, body: { error: "not_found" } });
    const helper = await joinHelper(s);
    expect(await asSession(helper.headers, "GET", `/v1/routines/runs?routineId=${enc(id)}`))
      .toEqual({ status: 403, body: { error: "owner_only" } });
    const otherOwner = await tenantSession((await shop()).tenant);
    expect(await asSession(otherOwner, "GET", `/v1/routines/runs?routineId=${enc(id)}`))
      .toEqual({ status: 404, body: { error: "not_found" } });
    for (const badLimit of ["0", "-1", String(RUNS_KEPT + 1), "abc"]) {
      const bad = await tenantCall(bindings, s.tenant,
        `/routines/runs?tenant=${enc(s.tenant)}&routineId=${enc(id)}&limit=${enc(badLimit)}`);
      expect([badLimit, bad.status]).toEqual([badLimit, 400]);
    }
  });

  it("reports pausedWithEveryone for enabled routines while team is paused, never for manually paused ones", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const active = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } })).body.routine;
    const manualOff = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Weekly post", action: "draft", member: "pim", trigger: { kind: "daily", at: "09:00" } })).body.routine;
    await asSession(owner, "POST", "/v1/routines/pause", { routineId: manualOff.id });

    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines
      .map((r) => [r.id, r.paused, r.pausedWithEveryone, r.next !== null])).toEqual([
      [active.id, false, false, true],
      [manualOff.id, true, false, false],
    ]);

    expect((await asSession(owner, "POST", "/v1/team/pause", {})).status).toBe(200);
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines
      .map((r) => [r.id, r.paused, r.pausedWithEveryone, r.next])).toEqual([
      [active.id, false, true, null],
      [manualOff.id, true, false, null],
    ]);

    expect((await asSession(owner, "POST", "/v1/team/resume", {})).status).toBe(200);
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines
      .map((r) => [r.id, r.paused, r.pausedWithEveryone, r.next !== null])).toEqual([
      [active.id, false, false, true],
      [manualOff.id, true, false, false],
    ]);
  });

  it("records and validates partial run progress on finish", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const id = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Payment reminders", action: "send", trigger: { kind: "daily", at: "10:00" } })).body.routine.id;
    const instant = Math.floor(Date.now() / 1000) * 1000 - MINUTE;
    const claimed = await tenantCall(bindings, s.tenant, "/routines/claim", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant: s.tenant, routineId: id, instant, late: false, gate: null, nowMs: instant }) });
    expect(((await claimed.json()) as ClaimOutcome).outcome).toBe("claimed");

    for (const bad of [{ sent: -1, total: 3 }, { sent: 4, total: 3 }, { sent: 0, total: 0 }, { sent: 1.5, total: 3 },
      { sent: 1, total: 3, extra: 1 }, "2/3", null]) {
      const refused = await tenantCall(bindings, s.tenant, "/routines/finish", { method: "POST",
        headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant: s.tenant, routineId: id, instant, status: "done", progress: bad, nowMs: instant + 5000 }) });
      expect([bad, refused.status]).toEqual([bad, 400]);
    }

    const finished = await tenantCall(bindings, s.tenant, "/routines/finish", { method: "POST",
      headers: { "content-type": "application/json", "x-routines": "1" },
      body: JSON.stringify({ tenant: s.tenant, routineId: id, instant, status: "done", progress: { sent: 2, total: 3 }, nowMs: instant + 5000 }) });
    expect(finished.status).toBe(200);
    const listed = await asSession<RoutinesView>(owner, "GET", "/v1/routines");
    expect(listed.body.routines[0]!.lastRun).toMatchObject({ status: "done", progress: { sent: 2, total: 3 } });
    expect(listed.body.routines[0]!.recentRuns[0]).toMatchObject({ status: "done", progress: { sent: 2, total: 3 } });
  });

  it("turns off a removed member's enabled routines with reason, keeps others intact, and refuses resume until re-added", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const tonOn = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", member: "ton", trigger: { kind: "daily", at: "08:00" } })).body.routine;
    const tonOff = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Weekly recap", action: "brief", member: "ton", trigger: { kind: "daily", at: "09:00" } })).body.routine;
    await asSession(owner, "POST", "/v1/routines/pause", { routineId: tonOff.id });
    const pimOn = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Daily post", action: "draft", member: "pim", trigger: { kind: "daily", at: "10:00" } })).body.routine;

    // Remove Ton through the shared removal approval.
    const ask = (await asSession<{ request: { id: string; revision: number } }>(owner, "POST", "/v1/team/removal", { member: "ton" })).body.request;
    expect((await asSession(owner, "POST", "/v1/team/removal/decision", { approval: ask.id, seenRevision: ask.revision, approve: true })).status).toBe(200);
    expect((await asSession(owner, "POST", "/v1/team/remove", { member: "ton", approval: ask.id })).status).toBe(200);

    const afterRemove = (await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines;
    expect(afterRemove.find((r) => r.id === tonOn.id)).toMatchObject({ paused: true, pausedReason: "member_removed", next: null });
    expect(afterRemove.find((r) => r.id === tonOff.id)).toMatchObject({ paused: true, next: null });
    expect(afterRemove.find((r) => r.id === tonOff.id)!.pausedReason).toBeUndefined();
    expect(afterRemove.find((r) => r.id === pimOn.id)).toMatchObject({ paused: false });
    expect(afterRemove.find((r) => r.id === pimOn.id)!.next).not.toBeNull();

    // Audit log recorded the automatic pause with reason member_removed for tonOn only.
    const autoPaused = (await auditEntries(s.tenant)).filter((e) => e.action === "routine.paused" && e.reason === "member_removed");
    expect(autoPaused.map((e) => e.subject)).toEqual([{ routineId: tonOn.id }]);

    // Resuming Ton's routine while Ton is still off the team is refused 409 member_off and keeps pausedReason.
    expect(await asSession(owner, "POST", "/v1/routines/resume", { routineId: tonOn.id }))
      .toEqual({ status: 409, body: { error: "member_off" } });
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines.find((r) => r.id === tonOn.id))
      .toMatchObject({ paused: true, pausedReason: "member_removed" });

    // Re-adding Ton leaves the routine safely off until the owner switches it back on, which clears pausedReason.
    expect((await asSession(owner, "POST", "/v1/team/add", { member: "ton" })).status).toBe(200);
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines.find((r) => r.id === tonOn.id))
      .toMatchObject({ paused: true, pausedReason: "member_removed" });
    const resumed = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines/resume", { routineId: tonOn.id });
    expect(resumed.status).toBe(200);
    expect(resumed.body.routine).toMatchObject({ paused: false });
    expect(resumed.body.routine.pausedReason).toBeUndefined();
    expect(resumed.body.routine.next).not.toBeNull();
  });

  it("rolls back routine disabling atomically when member removal hits a storage failure", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const tonOn = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines",
      { name: "Morning brief", action: "brief", member: "ton", trigger: { kind: "daily", at: "08:00" } })).body.routine;
    const ask = (await asSession<{ request: { id: string; revision: number } }>(owner, "POST", "/v1/team/removal", { member: "ton" })).body.request;
    expect((await asSession(owner, "POST", "/v1/team/removal/decision", { approval: ask.id, seenRevision: ask.revision, approve: true })).status).toBe(200);

    await runInDurableObject(tenantStub(bindings, s.tenant), async (_instance, state) => {
      const storage = { kv: state.storage.kv, transactionSync: (fn: () => unknown) => state.storage.transactionSync(() => {
        fn(); throw new Error("fixture storage failure");
      }) } as unknown as DurableObjectStorage;
      const url = new URL("https://tenant/routines/team/remove");
      const request = new Request(url, { method: "POST", headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant: s.tenant, member: "ton", approval: ask.id, owner: "owner-session", actor: { kind: "owner" } }) });
      await expect(routineTenantRoute(storage, request, url)).rejects.toThrow("fixture storage failure");
    });

    const afterFail = await asSession<RoutinesView>(owner, "GET", "/v1/routines");
    expect(afterFail.body.team.members).toContain("ton");
    expect(afterFail.body.routines.find((r) => r.id === tonOn.id)).toMatchObject({ paused: false });
    expect(afterFail.body.routines.find((r) => r.id === tonOn.id)!.pausedReason).toBeUndefined();
  });

  it("serves GET /v1/routines/runs from a single Durable Object read without a second /routines/runs round-trip", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Morning brief",
      action: "brief",
      trigger: { kind: "daily", at: "08:00" },
    });
    const id = created.body.routine.id;
    const base = Math.floor(Date.now() / 1000) * 1000 - 15 * MINUTE;
    for (let i = 0; i < 12; i += 1) {
      const instant = base + i * MINUTE;
      await tenantCall(bindings, s.tenant, "/routines/claim", {
        method: "POST",
        headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant: s.tenant, routineId: id, instant, late: false, gate: null, nowMs: instant }),
      });
      await tenantCall(bindings, s.tenant, "/routines/finish", {
        method: "POST",
        headers: { "content-type": "application/json", "x-routines": "1" },
        body: JSON.stringify({ tenant: s.tenant, routineId: id, instant, status: "done", nowMs: instant + 1000 }),
      });
    }

    const routinePaths: string[] = [];
    const wrappedTenant = {
      idFromName: (name: string) => bindings.TENANT.idFromName(name),
      get: (doId: DurableObjectId) => {
        const stub = bindings.TENANT.get(doId);
        return new Proxy(stub, {
          get(target, prop, receiver) {
            if (prop === "fetch") {
              return (input: RequestInfo | URL, init?: RequestInit) => {
                const reqUrl = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL(input.url);
                if (reqUrl.pathname.startsWith("/routines")) routinePaths.push(reqUrl.pathname);
                return target.fetch(input as never, init);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
      },
    } as unknown as DurableObjectNamespace;

    const url = new URL(`https://api.example.test/v1/routines/runs?routineId=${enc(id)}`);
    const req = new Request(url, { method: "GET", headers: owner });
    const res = await routinesRoute(req, url, { ...bindings, TENANT: wrappedTenant } as unknown as Env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
    expect(res!.status).toBe(200);
    const body = (await res!.json()) as { routineId: string; runs: RoutineRun[] };
    expect(body.routineId).toBe(id);
    expect(body.runs).toHaveLength(RECENT_RUNS_LIMIT);
    expect(routinePaths).toEqual(["/routines"]);
  });
});

describe("draft routines and idempotent createId (#1126)", () => {
  it("stores a draft paused with pausedReason 'draft', next null, and writes zero clocks", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Reply to late invoices",
      action: "reply",
      member: "nam",
      timeZone: "Asia/Bangkok",
      trigger: { kind: "daily", at: "09:00" },
      draft: true,
      createId: "draft-cid-1",
    });
    expect(created.status).toBe(200);
    expect(created.body.routine).toMatchObject({
      name: "Reply to late invoices",
      action: "reply",
      member: "nam",
      timeZone: "Asia/Bangkok",
      asksFirst: true,
      paused: true,
      pausedReason: "draft",
      next: null,
    });
    expect(await clockOf(s.tenant, created.body.routine.id)).toEqual({});
    await runInDurableObject(scheduleStub(bindings, s.tenant), async (_instance, state) => {
      expect([...(await state.storage.list()).keys()]).toEqual([]);
      expect(await state.storage.getAlarm()).toBeNull();
    });
  });

  it("resuming a draft writes its clock, clears pausedReason, and sets next", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Morning brief draft",
      action: "brief",
      member: "ton",
      timeZone: "Asia/Bangkok",
      trigger: { kind: "daily", at: "08:00" },
      draft: true,
    });
    expect(created.status).toBe(200);
    const id = created.body.routine.id;
    expect(await clockOf(s.tenant, id)).toEqual({});

    const resumed = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines/resume", { routineId: id });
    expect(resumed.status).toBe(200);
    expect(resumed.body.routine).toMatchObject({ id, paused: false });
    expect(resumed.body.routine.pausedReason).toBeUndefined();
    expect(resumed.body.routine.next).not.toBeNull();
    expect((await clockOf(s.tenant, id)).schedule).toMatchObject({ routineId: id, hour: 8, minute: 0 });
  });

  it("replays the same createId with the same body once, refuses a different body 409, and evicts the oldest after 32", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const payload = {
      name: "Daily draft 1",
      action: "brief",
      member: "ton",
      timeZone: "Asia/Bangkok",
      trigger: { kind: "daily", at: "08:00" },
      draft: true,
      createId: "cid-1",
    };
    const first = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", payload);
    expect(first.status).toBe(200);
    const replay = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", payload);
    expect(replay.status).toBe(200);
    expect(replay.body.routine.id).toBe(first.body.routine.id);
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines).toHaveLength(1);
    const createdAudits = (await auditEntries(s.tenant)).filter((e) => e.action === "routine.created");
    expect(createdAudits).toHaveLength(1);

    // Reusing the same createId with a different body is refused 409 create_id_reused.
    const conflict = await asSession(owner, "POST", "/v1/routines", { ...payload, name: "Changed name" });
    expect(conflict).toEqual({ status: 409, body: { error: "create_id_reused" } });

    // Create ids 2..33 (32 more): the 33rd unique id evicts cid-1 while keeping cid-2..cid-33.
    expect(CREATE_IDS_KEPT).toBe(32);
    for (let i = 2; i <= CREATE_IDS_KEPT + 1; i++) {
      const next = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
        ...payload,
        name: `Daily draft ${i}`,
        createId: `cid-${i}`,
      });
      expect(next.status, `cid-${i}`).toBe(200);
    }
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines).toHaveLength(33);

    // cid-2 is still inside the 32-id window, so reusing it with a different body is still 409 create_id_reused.
    expect(await asSession(owner, "POST", "/v1/routines", { ...payload, name: "Conflict on cid-2", createId: "cid-2" }))
      .toEqual({ status: 409, body: { error: "create_id_reused" } });
    // cid-1 was evicted when cid-33 was recorded, so reusing cid-1 creates a new routine instead of 409.
    const afterEvict = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      ...payload,
      name: "Reused after eviction",
      createId: "cid-1",
    });
    expect(afterEvict.status).toBe(200);
    expect(afterEvict.body.routine.id).not.toBe(first.body.routine.id);
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines).toHaveLength(34);
  });

  it("refuses draft: false, draft: 'yes', invalid createId, or extra approval key with 400 and writes nothing", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const base = { name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } };
    for (const bad of [
      { ...base, draft: false },
      { ...base, draft: "yes" },
      { ...base, draft: null },
      { ...base, draft: true, approval: "ap-1" },
      { ...base, draft: true, createId: "bad id with spaces" },
    ]) {
      expect(await asSession(owner, "POST", "/v1/routines", bad), JSON.stringify(bad))
        .toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines).toEqual([]);
    await runInDurableObject(scheduleStub(bindings, s.tenant), async (_instance, state) => {
      expect([...(await state.storage.list()).keys()]).toEqual([]);
    });
  });

  it("refuses resuming a draft whose member was removed with 409 member_off and writes no clock", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const draft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Ton draft",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "08:00" },
      draft: true,
    })).body.routine;

    // Remove Ton through the shared removal approval.
    const ask = (await asSession<{ request: { id: string; revision: number } }>(owner, "POST", "/v1/team/removal", { member: "ton" })).body.request;
    expect((await asSession(owner, "POST", "/v1/team/removal/decision", { approval: ask.id, seenRevision: ask.revision, approve: true })).status).toBe(200);
    expect((await asSession(owner, "POST", "/v1/team/remove", { member: "ton", approval: ask.id })).status).toBe(200);

    expect(await asSession(owner, "POST", "/v1/routines/resume", { routineId: draft.id }))
      .toEqual({ status: 409, body: { error: "member_off" } });
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines.find((r) => r.id === draft.id))
      .toMatchObject({ paused: true, pausedReason: "draft", next: null });
    expect(await clockOf(s.tenant, draft.id)).toEqual({});
  });

  it("refuses resuming a draft with 503 clock_unavailable when SCHEDULES fails, leaving the draft paused with no clock", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const draft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Clock outage draft",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "08:00" },
      draft: true,
    })).body.routine;
    expect(await clockOf(s.tenant, draft.id)).toEqual({});

    const failingSchedules = {
      ...bindings,
      SCHEDULES: {
        idFromName: (id: string) => bindings.SCHEDULES.idFromName(id),
        get: () => ({
          fetch: async () => new Response("down", { status: 500 }),
        }),
      } as unknown as DurableObjectNamespace,
    };
    const response = await routinesRoute(
      new Request("https://api.test/v1/routines/resume", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ routineId: draft.id }),
      }),
      new URL("https://api.test/v1/routines/resume"),
      failingSchedules,
      {} as ExecutionContext,
    );
    expect(response?.status).toBe(503);
    expect(await response?.json()).toEqual({ error: "clock_unavailable" });
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines.find((r) => r.id === draft.id))
      .toMatchObject({ id: draft.id, paused: true, pausedReason: "draft", next: null });
    expect(await clockOf(s.tenant, draft.id)).toEqual({});
  });

  it("replays a non-draft createId during a clock outage without writing an orphan clock, and refuses conflicts 409", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const payload = {
      name: "Active daily brief",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "08:00" },
      createId: "active-cid-1",
    };
    const created = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", payload);
    expect(created.status).toBe(200);

    const scheduleCalls: string[] = [];
    const failingSchedules = {
      ...bindings,
      SCHEDULES: {
        idFromName: (id: string) => bindings.SCHEDULES.idFromName(id),
        get: () => ({
          fetch: async (input: RequestInfo | URL) => {
            scheduleCalls.push(String(input));
            return new Response("down", { status: 500 });
          },
        }),
      } as unknown as DurableObjectNamespace,
    };
    const replay = await routinesRoute(
      new Request("https://api.test/v1/routines", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
      new URL("https://api.test/v1/routines"),
      failingSchedules,
      {} as ExecutionContext,
    );
    expect(replay?.status).toBe(200);
    expect(((await replay?.json()) as { routine: RoutineView }).routine.id).toBe(created.body.routine.id);
    expect(scheduleCalls).toEqual([]);

    const conflict = await routinesRoute(
      new Request("https://api.test/v1/routines", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ ...payload, name: "Different active name" }),
      }),
      new URL("https://api.test/v1/routines"),
      failingSchedules,
      {} as ExecutionContext,
    );
    expect(conflict?.status).toBe(409);
    expect(await conflict?.json()).toEqual({ error: "create_id_reused" });
    expect(scheduleCalls).toEqual([]);
  });

  it("stores SHA-256 digests rather than plain names in the createId ledger, refuses 409 after deletion, and wipes on tenant deletion", async () => {
    const createdShop = await admin<{ tenant: string }>("POST", "/v1/admin/pilot/shops", {
      name: "Wipe Ledger Shop",
      ownerName: "Fon",
    });
    const tenant = createdShop.body.tenant;
    const secretName = "UniquePrivateRoutineTitle-9876";
    const payload = {
      tenant,
      name: secretName,
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "08:00" },
      draft: true,
      createId: "cid-digest-1",
    };
    const madeDraft = await admin<{ routine: RoutineView }>("POST", "/v1/admin/routines", payload);
    expect(madeDraft.status).toBe(200);

    // Ledger stores SHA-256 hex digest, never the plain routine name.
    await runInDurableObject(tenantStub(bindings, tenant), async (_instance, state) => {
      const entries = [...(await state.storage.list<{ id: string; routineId: string; fingerprint: string }[]>({ prefix: "routine-create-ids:" }))];
      expect(entries).toHaveLength(1);
      const records = entries[0]![1];
      expect(records).toHaveLength(1);
      expect(records[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(records)).not.toContain(secretName);
    });

    // Deleting the routine and replaying the same createId + body returns 409 create_id_reused.
    expect((await change(tenant, "remove", madeDraft.body.routine.id)).status).toBe(200);
    expect(await admin("POST", "/v1/admin/routines", payload))
      .toEqual({ status: 409, body: { error: "create_id_reused" } });

    // Deleting the shop wipes the createId ledger completely.
    expect((await admin("POST", "/v1/admin/pilot/deletions", { tenant, confirmName: "Wipe Ledger Shop" })).status).toBe(200);
    await runInDurableObject(tenantStub(bindings, tenant), async (_instance, state) => {
      expect([...(await state.storage.list({ prefix: "routine-create-ids:" })).keys()]).toEqual([]);
    });
  });

  it("never deletes the clock when resume store reply is lost or a concurrent resume succeeded, but cleans up on confirmed refusal while still a draft", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);

    // 1. Lost reply after store committed resume: clock MUST be kept.
    const d1 = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Lost reply resume draft",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "08:00" },
      draft: true,
    })).body.routine;
    const lostReplyEnv = {
      ...bindings,
      TENANT: {
        idFromName: (id: string) => bindings.TENANT.idFromName(id),
        get: (id: DurableObjectId) => {
          const real = bindings.TENANT.get(id);
          return {
            fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
              const res = await real.fetch(input, init);
              const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (u.includes("/routines/resume")) {
                await res.body?.cancel();
                throw new Error("network reply lost after commit");
              }
              return res;
            },
          };
        },
      } as unknown as DurableObjectNamespace,
    };
    const lostRes = await routinesRoute(
      new Request("https://api.test/v1/routines/resume", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ routineId: d1.id }),
      }),
      new URL("https://api.test/v1/routines/resume"),
      lostReplyEnv,
      {} as ExecutionContext,
    );
    expect(lostRes?.status).toBe(503);
    expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines.find((r) => r.id === d1.id))
      .toMatchObject({ id: d1.id, paused: false });
    expect((await clockOf(s.tenant, d1.id)).schedule).toMatchObject({ routineId: d1.id });

    // 2. Concurrent resume enabled the routine before a 500 error's cleanup runs: clock MUST be kept.
    const d2 = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Concurrent resume draft",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "08:30" },
      draft: true,
    })).body.routine;
    const concurrentEnv = {
      ...bindings,
      TENANT: {
        idFromName: (id: string) => bindings.TENANT.idFromName(id),
        get: (id: DurableObjectId) => {
          const real = bindings.TENANT.get(id);
          return {
            fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
              const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (u.includes("/routines/resume")) {
                // Commit the resume in real storage, then return a 500 error to this caller.
                const okRes = await real.fetch(input, init);
                await okRes.body?.cancel();
                return new Response(JSON.stringify({ error: "boom" }), { status: 500 });
              }
              return real.fetch(input, init);
            },
          };
        },
      } as unknown as DurableObjectNamespace,
    };
    const concRes = await routinesRoute(
      new Request("https://api.test/v1/routines/resume", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ routineId: d2.id }),
      }),
      new URL("https://api.test/v1/routines/resume"),
      concurrentEnv,
      {} as ExecutionContext,
    );
    expect(concRes?.status).toBe(503);
    expect((await clockOf(s.tenant, d2.id)).schedule).toMatchObject({ routineId: d2.id });

    // 3. Confirmed refusal while routine is still a paused draft: freshly written clock IS cleaned up.
    const d3 = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Refused resume draft",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "09:00" },
      draft: true,
    })).body.routine;
    const refusedEnv = {
      ...bindings,
      TENANT: {
        idFromName: (id: string) => bindings.TENANT.idFromName(id),
        get: (id: DurableObjectId) => {
          const real = bindings.TENANT.get(id);
          return {
            fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
              const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (u.includes("/routines/resume")) {
                return new Response(JSON.stringify({ error: "member_off" }), {
                  status: 409,
                  headers: { "content-type": "application/json" },
                });
              }
              return real.fetch(input, init);
            },
          };
        },
      } as unknown as DurableObjectNamespace,
    };
    const refRes = await routinesRoute(
      new Request("https://api.test/v1/routines/resume", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ routineId: d3.id }),
      }),
      new URL("https://api.test/v1/routines/resume"),
      refusedEnv,
      {} as ExecutionContext,
    );
    expect(refRes?.status).toBe(409);
    expect(await clockOf(s.tenant, d3.id)).toEqual({});
  });

  it("removes the unused candidate clock when a concurrent create with createId becomes a replay", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);
    const payload = {
      name: "Concurrent active routine",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "08:00" },
      createId: "race-cid-1",
    };
    const winner = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", payload)).body.routine;
    expect((await clockOf(s.tenant, winner.id)).schedule).toMatchObject({ routineId: winner.id });

    // Simulate a concurrent request racing past GET /routines/create-id before the winner committed, so it writes a
    // candidate clock and then receives the winner's routine as a replay from POST /routines/create.
    const racingEnv = {
      ...bindings,
      TENANT: {
        idFromName: (id: string) => bindings.TENANT.idFromName(id),
        get: (id: DurableObjectId) => {
          const real = bindings.TENANT.get(id);
          return {
            fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
              const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (u.includes("/routines/create-id")) {
                return new Response(JSON.stringify({ found: false }), {
                  status: 200,
                  headers: { "content-type": "application/json" },
                });
              }
              return real.fetch(input, init);
            },
          };
        },
      } as unknown as DurableObjectNamespace,
    };
    const raced = await routinesRoute(
      new Request("https://api.test/v1/routines", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
      new URL("https://api.test/v1/routines"),
      racingEnv,
      {} as ExecutionContext,
    );
    expect(raced?.status).toBe(200);
    expect(((await raced?.json()) as { routine: RoutineView }).routine.id).toBe(winner.id);
    // Only the winning routine's clock remains in schedule storage; the losing candidate clock was removed.
    const allSchedules = await runInDurableObject(scheduleStub(bindings, s.tenant), async (_instance, state) =>
      [...(await state.storage.list({ prefix: "sched:" })).keys()],
    );
    expect(allSchedules).toEqual([`sched:${winner.id}`]);
  });

  it("preserves an active routine's clock via ifOwnerToken when a second resume interleaves between draft read and removeClock, while non-interleaved failure still cleans up its own draft clock", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);

    // 1. Exact interleaving on a daily draft (sched:) AND a monthly draft (rclock:):
    //    Attempt 1 fails -> reads still-draft -> pauses right before DELETE /routine-clocks/:id
    //    -> Attempt 2 resumes (writes new ownerToken + flips paused: false)
    //    -> Attempt 1's conditional DELETE runs -> active clock MUST survive.
    for (const [label, trigger] of [
      ["daily", { kind: "daily" as const, at: "08:00" }],
      ["monthly", { kind: "monthly" as const, day: 15, at: "08:00" }],
    ] as const) {
      const draft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
        name: `Interleaved ${label} draft`,
        action: "brief",
        member: "ton",
        trigger,
        draft: true,
      })).body.routine;

      let onDeleteReached: () => void = () => {};
      const deleteReached = new Promise<void>((resolve) => {
        onDeleteReached = resolve;
      });
      let releaseDelete: () => void = () => {};
      const deleteGate = new Promise<void>((resolve) => {
        releaseDelete = resolve;
      });

      const attempt1Env = {
        ...bindings,
        TENANT: {
          idFromName: (id: string) => bindings.TENANT.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.TENANT.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
                if (u.includes("/routines/resume")) {
                  return new Response(JSON.stringify({ error: "member_off" }), {
                    status: 409,
                    headers: { "content-type": "application/json" },
                  });
                }
                return real.fetch(input, init);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
        SCHEDULES: {
          idFromName: (id: string) => bindings.SCHEDULES.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.SCHEDULES.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const req = input instanceof Request ? input : new Request(input, init);
                if (req.method === "DELETE" && req.url.includes(`/routine-clocks/${draft.id}`)) {
                  onDeleteReached();
                  await deleteGate;
                }
                return real.fetch(req);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      };

      const attempt1Promise = routinesRoute(
        new Request("https://api.test/v1/routines/resume", {
          method: "POST",
          headers: { ...owner, "content-type": "application/json" },
          body: JSON.stringify({ routineId: draft.id }),
        }),
        new URL("https://api.test/v1/routines/resume"),
        attempt1Env,
        {} as ExecutionContext,
      );

      // Wait until Attempt 1 has read the still-draft state and paused right before DELETE /routine-clocks/:id.
      await deleteReached;

      // Attempt 2 now succeeds against the real bindings, overwriting ownerToken and enabling the routine.
      const attempt2 = await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines/resume", { routineId: draft.id });
      expect(attempt2.status).toBe(200);
      expect(attempt2.body.routine.paused).toBe(false);

      // Release Attempt 1's stale conditional DELETE: it MUST NOT delete Attempt 2's active clock!
      releaseDelete();
      const attempt1Res = await attempt1Promise;
      expect(attempt1Res?.status).toBe(409);

      const clock = await clockOf(s.tenant, draft.id);
      if (label === "daily") {
        expect(clock.schedule).toMatchObject({ routineId: draft.id });
        // Public schedule reads must never leak internal draftTokens.
        const publicList = await asSession<{ schedules: Record<string, unknown>[] }>(owner, "GET", "/v1/schedules");
        const listed = publicList.body.schedules.find((entry) => entry.id === draft.id);
        expect(listed).toBeDefined();
        expect(listed).not.toHaveProperty("draftTokens");
        expect(listed).not.toHaveProperty("ownerToken");
      } else {
        expect(clock.timer).toMatchObject({ tenant: s.tenant });
      }
    }

    // 2. Non-interleaved failure: Attempt 1's conditional DELETE with matching ownerToken DOES remove its own orphaned clock.
    const orphanDraft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Orphaned cleanup draft",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "09:15" },
      draft: true,
    })).body.routine;
    const refusedOnlyEnv = {
      ...bindings,
      TENANT: {
        idFromName: (id: string) => bindings.TENANT.idFromName(id),
        get: (id: DurableObjectId) => {
          const real = bindings.TENANT.get(id);
          return {
            fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
              const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
              if (u.includes("/routines/resume")) {
                return new Response(JSON.stringify({ error: "member_off" }), {
                  status: 409,
                  headers: { "content-type": "application/json" },
                });
              }
              return real.fetch(input, init);
            },
          };
        },
      } as unknown as DurableObjectNamespace,
    };
    const res = await routinesRoute(
      new Request("https://api.test/v1/routines/resume", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ routineId: orphanDraft.id }),
      }),
      new URL("https://api.test/v1/routines/resume"),
      refusedOnlyEnv,
      {} as ExecutionContext,
    );
    expect(res?.status).toBe(409);
    expect(await clockOf(s.tenant, orphanDraft.id)).toEqual({});
  });

  it("keeps the clock via draftTokens reference set when Resume A pauses before commit while Resume B fails and cleans up, deletes on double failure, and returns createId on RoutineView", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);

    // 1. CodeRabbit's exact A-waits / B-fails-and-cleans-up / A-commits ordering (daily sched: and monthly rclock:).
    for (const [label, trigger] of [
      ["daily", { kind: "daily" as const, at: "08:00" }],
      ["monthly", { kind: "monthly" as const, day: 18, at: "08:00" }],
    ] as const) {
      const createId = `cid-refset-${label}`;
      const madeDraft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
        name: `Refset ${label} draft`,
        action: "brief",
        member: "ton",
        trigger,
        draft: true,
        createId,
      })).body.routine;
      // Owner RoutineView carries exact createId for client reconciliation.
      expect(madeDraft.createId).toBe(createId);
      expect((await asSession<RoutinesView>(owner, "GET", "/v1/routines")).body.routines.find((r) => r.id === madeDraft.id)?.createId)
        .toBe(createId);

      let onAReachedCommit: () => void = () => {};
      const aReachedCommit = new Promise<void>((resolve) => {
        onAReachedCommit = resolve;
      });
      let releaseACommit: () => void = () => {};
      const aCommitGate = new Promise<void>((resolve) => {
        releaseACommit = resolve;
      });

      const envA = {
        ...bindings,
        TENANT: {
          idFromName: (id: string) => bindings.TENANT.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.TENANT.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
                if (u.includes("/routines/resume")) {
                  onAReachedCommit();
                  await aCommitGate;
                }
                return real.fetch(input, init);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      };

      const envB = {
        ...bindings,
        TENANT: {
          idFromName: (id: string) => bindings.TENANT.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.TENANT.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
                if (u.includes("/routines/resume")) {
                  return new Response(JSON.stringify({ error: "member_off" }), {
                    status: 409,
                    headers: { "content-type": "application/json" },
                  });
                }
                return real.fetch(input, init);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      };

      // Resume A writes its clock ([A]) and pauses right before committing in TenantObject.
      const promiseA = routinesRoute(
        new Request("https://api.test/v1/routines/resume", {
          method: "POST",
          headers: { ...owner, "content-type": "application/json" },
          body: JSON.stringify({ routineId: madeDraft.id }),
        }),
        new URL("https://api.test/v1/routines/resume"),
        envA,
        {} as ExecutionContext,
      );
      await aReachedCommit;

      // Resume B appends its token ([A, B]), fails, reads still-draft, and calls removeClock({ ifOwnerToken: B }).
      const resB = await routinesRoute(
        new Request("https://api.test/v1/routines/resume", {
          method: "POST",
          headers: { ...owner, "content-type": "application/json" },
          body: JSON.stringify({ routineId: madeDraft.id }),
        }),
        new URL("https://api.test/v1/routines/resume"),
        envB,
        {} as ExecutionContext,
      );
      expect(resB?.status).toBe(409);

      // Resume A now commits: its token A kept the clock alive, so the active routine MUST still have its clock!
      releaseACommit();
      const resA = await promiseA;
      expect(resA?.status).toBe(200);
      expect(((await resA?.json()) as { routine: RoutineView }).routine.paused).toBe(false);

      const clock = await clockOf(s.tenant, madeDraft.id);
      if (label === "daily") expect(clock.schedule).toMatchObject({ routineId: madeDraft.id });
      else expect(clock.timer).toMatchObject({ tenant: s.tenant });
    }

    // 2. Double-failure cleanup: both Resume A and Resume B write, both fail, and once both clean up the clock IS deleted.
    const doubleFailDraft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
      name: "Double failure draft",
      action: "brief",
      member: "ton",
      trigger: { kind: "daily", at: "10:00" },
      draft: true,
    })).body.routine;

    let onAFailPause: () => void = () => {};
    const aFailPaused = new Promise<void>((resolve) => {
      onAFailPause = resolve;
    });
    let releaseAFail: () => void = () => {};
    const aFailGate = new Promise<void>((resolve) => {
      releaseAFail = resolve;
    });

    const failingEnv = (gate?: boolean) =>
      ({
        ...bindings,
        TENANT: {
          idFromName: (id: string) => bindings.TENANT.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.TENANT.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
                if (u.includes("/routines/resume")) {
                  if (gate) {
                    onAFailPause();
                    await aFailGate;
                  }
                  return new Response(JSON.stringify({ error: "member_off" }), {
                    status: 409,
                    headers: { "content-type": "application/json" },
                  });
                }
                return real.fetch(input, init);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      }) as typeof bindings;

    const failA = routinesRoute(
      new Request("https://api.test/v1/routines/resume", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ routineId: doubleFailDraft.id }),
      }),
      new URL("https://api.test/v1/routines/resume"),
      failingEnv(true),
      {} as ExecutionContext,
    );
    await aFailPaused;

    // B writes [A, B], fails, removes B -> clock still held by A.
    const failB = await routinesRoute(
      new Request("https://api.test/v1/routines/resume", {
        method: "POST",
        headers: { ...owner, "content-type": "application/json" },
        body: JSON.stringify({ routineId: doubleFailDraft.id }),
      }),
      new URL("https://api.test/v1/routines/resume"),
      failingEnv(false),
      {} as ExecutionContext,
    );
    expect(failB?.status).toBe(409);
    expect((await clockOf(s.tenant, doubleFailDraft.id)).schedule).toMatchObject({ routineId: doubleFailDraft.id });

    // Now A also fails and removes A -> draftTokens becomes empty -> clock IS deleted.
    releaseAFail();
    expect((await failA)?.status).toBe(409);
    expect(await clockOf(s.tenant, doubleFailDraft.id)).toEqual({});
  });

  it("preserves Resume A's active clock when Resume B persists its token then loses the clock-write response and cleans up after A commits", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);

    for (const [label, trigger] of [
      ["daily", { kind: "daily" as const, at: "08:00" }],
      ["monthly", { kind: "monthly" as const, day: 20, at: "08:00" }],
    ] as const) {
      const draft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
        name: `Lost clock-write ${label} draft`,
        action: "brief",
        member: "ton",
        trigger,
        draft: true,
      })).body.routine;

      let onAReachedCommit: () => void = () => {};
      const aReachedCommit = new Promise<void>((resolve) => {
        onAReachedCommit = resolve;
      });
      let releaseACommit: () => void = () => {};
      const aCommitGate = new Promise<void>((resolve) => {
        releaseACommit = resolve;
      });

      const envA = {
        ...bindings,
        TENANT: {
          idFromName: (id: string) => bindings.TENANT.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.TENANT.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
                if (u.includes("/routines/resume")) {
                  onAReachedCommit();
                  await aCommitGate;
                }
                return real.fetch(input, init);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      };

      let onBDeleteReached: () => void = () => {};
      const bDeleteReached = new Promise<void>((resolve) => {
        onBDeleteReached = resolve;
      });
      let releaseBDelete: () => void = () => {};
      const bDeleteGate = new Promise<void>((resolve) => {
        releaseBDelete = resolve;
      });

      const envB = {
        ...bindings,
        SCHEDULES: {
          idFromName: (id: string) => bindings.SCHEDULES.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.SCHEDULES.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const req = input instanceof Request ? input : new Request(input, init);
                if (req.method === "POST" && req.url.includes("/routine-clocks")) {
                  // Persist B's token inside ScheduleObject, then lose the response so ensureClocks returns false.
                  const persisted = await real.fetch(req);
                  await persisted.body?.cancel();
                  return new Response("lost after persist", { status: 500 });
                }
                if (req.method === "DELETE" && req.url.includes(`/routine-clocks/${draft.id}`)) {
                  // Pause B between B's draft read and B's conditional removeClock.
                  onBDeleteReached();
                  await bDeleteGate;
                }
                return real.fetch(req);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      };

      // 1. Resume A writes its clock ([A]) and holds before committing the store resume.
      const promiseA = routinesRoute(
        new Request("https://api.test/v1/routines/resume", {
          method: "POST",
          headers: { ...owner, "content-type": "application/json" },
          body: JSON.stringify({ routineId: draft.id }),
        }),
        new URL("https://api.test/v1/routines/resume"),
        envA,
        {} as ExecutionContext,
      );
      await aReachedCommit;

      // 2. Resume B persists its token ([A, B]), loses the clock-write response, reads still-draft, and pauses at removeClock.
      const promiseB = routinesRoute(
        new Request("https://api.test/v1/routines/resume", {
          method: "POST",
          headers: { ...owner, "content-type": "application/json" },
          body: JSON.stringify({ routineId: draft.id }),
        }),
        new URL("https://api.test/v1/routines/resume"),
        envB,
        {} as ExecutionContext,
      );
      await bDeleteReached;

      // 3. Resume A commits its store activation while B is paused before conditional removeClock.
      releaseACommit();
      const resA = await promiseA;
      expect(resA?.status).toBe(200);
      expect(((await resA?.json()) as { routine: RoutineView }).routine.paused).toBe(false);

      // 4. Release B's cleanup: B returns 503 clock_unavailable and removes only B's token, preserving A's active clock.
      releaseBDelete();
      const resB = await promiseB;
      expect(resB?.status).toBe(503);
      expect(await resB?.json()).toEqual({ error: "clock_unavailable" });

      const clock = await clockOf(s.tenant, draft.id);
      if (label === "daily") expect(clock.schedule).toMatchObject({ routineId: draft.id });
      else expect(clock.timer).toMatchObject({ tenant: s.tenant });
    }
  });

  it("preserves Resume A's active clock when Resume B persists its token, loses the clock-write response, and finishes cleanup BEFORE Resume A commits", async () => {
    const s = await shop();
    const owner = await tenantSession(s.tenant);

    for (const [label, trigger] of [
      ["daily", { kind: "daily" as const, at: "08:00" }],
      ["monthly", { kind: "monthly" as const, day: 21, at: "08:00" }],
    ] as const) {
      const draft = (await asSession<{ routine: RoutineView }>(owner, "POST", "/v1/routines", {
        name: `Lost clock-write B-before-A ${label} draft`,
        action: "brief",
        member: "ton",
        trigger,
        draft: true,
      })).body.routine;

      let onAReachedCommit: () => void = () => {};
      const aReachedCommit = new Promise<void>((resolve) => {
        onAReachedCommit = resolve;
      });
      let releaseACommit: () => void = () => {};
      const aCommitGate = new Promise<void>((resolve) => {
        releaseACommit = resolve;
      });

      const envA = {
        ...bindings,
        TENANT: {
          idFromName: (id: string) => bindings.TENANT.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.TENANT.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
                if (u.includes("/routines/resume")) {
                  onAReachedCommit();
                  await aCommitGate;
                }
                return real.fetch(input, init);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      };

      const envB = {
        ...bindings,
        SCHEDULES: {
          idFromName: (id: string) => bindings.SCHEDULES.idFromName(id),
          get: (id: DurableObjectId) => {
            const real = bindings.SCHEDULES.get(id);
            return {
              fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const req = input instanceof Request ? input : new Request(input, init);
                if (req.method === "POST" && req.url.includes("/routine-clocks")) {
                  // Persist B's token inside ScheduleObject, then lose the response so ensureClocks returns false.
                  const persisted = await real.fetch(req);
                  await persisted.body?.cancel();
                  return new Response("lost after persist", { status: 500 });
                }
                return real.fetch(req);
              },
            };
          },
        } as unknown as DurableObjectNamespace,
      };

      // 1. Resume A writes its clock ([A]) and holds before committing the store resume.
      const promiseA = routinesRoute(
        new Request("https://api.test/v1/routines/resume", {
          method: "POST",
          headers: { ...owner, "content-type": "application/json" },
          body: JSON.stringify({ routineId: draft.id }),
        }),
        new URL("https://api.test/v1/routines/resume"),
        envA,
        {} as ExecutionContext,
      );
      await aReachedCommit;

      // 2. While A is still paused before committing, B persists [A, B], loses the clock-write response, reads
      //    still-draft, and COMPLETES its conditional removeClock (returning 503 clock_unavailable).
      const resB = await routinesRoute(
        new Request("https://api.test/v1/routines/resume", {
          method: "POST",
          headers: { ...owner, "content-type": "application/json" },
          body: JSON.stringify({ routineId: draft.id }),
        }),
        new URL("https://api.test/v1/routines/resume"),
        envB,
        {} as ExecutionContext,
      );
      expect(resB?.status).toBe(503);
      expect(await resB?.json()).toEqual({ error: "clock_unavailable" });

      // 3. Resume A now commits its store activation (200, paused: false); A's active clock MUST still exist.
      releaseACommit();
      const resA = await promiseA;
      expect(resA?.status).toBe(200);
      expect(((await resA?.json()) as { routine: RoutineView }).routine.paused).toBe(false);

      const clock = await clockOf(s.tenant, draft.id);
      if (label === "daily") expect(clock.schedule).toMatchObject({ routineId: draft.id });
      else expect(clock.timer).toMatchObject({ tenant: s.tenant });
    }
  });
});

type ClaimOutcome = { outcome: string };
