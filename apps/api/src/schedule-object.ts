import { DurableObject } from "cloudflare:workers";
import { checkRoutine, nextRun, toSchedule, type Routine } from "@manut/routine-rules";
import { readJsonBody } from "./body";
import { runDailySummary, type SummaryDay, type SummaryEnv, type SummaryOptions, type SummaryOutcome } from "./daily-summary";
import { isHour, isMinute, isTimeZone } from "./summary-store";
import { runRoutineOccurrence, type OccurrenceOutcome, type RoutineEnv } from "./routines";
import { errorCode } from "./log-safe";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_DRAFT_TOKENS = 16;

export type ScheduleJSON = {
  id: string;
  tenant: string;
  roleId: string;
  name: string;
  prompt: string;
  hour: number;
  minute: number;
  weekdays: number[];
  timeZone: string;
  skillId?: string;
  skillVersion?: number;
  instructionRevision?: string;
  funding: "localProvider" | "cloudBYOK" | "managedAI";
  enabled: boolean;
  hasSchedulingConsent: boolean;
  revision: number;
  nextFire: number;
  lastOccurrence?: string;
  createdAt: string;
  /// Set on the clock of a daily or weekly routine (routines.ts): its id is the routine's, and a firing runs the
  /// routine (a worker's job through the job flow) instead of minting a plain cloud task. Only the routine routes write
  /// such a schedule, through `/routine-clocks`; the public schedule routes cannot save over it or delete it.
  routineId?: string;
  /// Per-clock reference set of in-flight draft-resume tokens (`draftTokens === undefined` means a permanent/active
  /// clock that conditional cleanup never deletes). A conditional `DELETE /routine-clocks/:id?ifOwnerToken=T` removes
  /// only `T` and deletes the clock only when the set becomes empty. Stripped by `publicSchedule`.
  draftTokens?: string[];
};

type OccurrenceJSON = {
  occurrenceId: string;
  scheduleId: string;
  tenant?: string;
  taskId?: string;
  /// A routine's run that started and failed is `failed`; the rest are as they are for any schedule.
  status: "created" | "missed" | "skipped" | "blocked" | "failed";
  at: string;
};

/// The clock of a monthly or window routine, which `ScheduleJSON` cannot express: the routine as routine-rules has it,
/// timed by its `nextRun`, with the same rules as a schedule's (one run per intended instant, missed past the grace).
/// Stored as `rclock:${routineId}`, its runs as `rocc:${occurrenceId}`.
type RoutineClock = { routine: Routine; tenant: string; createdAt: string; draftTokens?: string[] };

/// The daily summary's clock (daily-summary.ts): when the owner wants it, in the shop's zone. One a tenant, stored as
/// `sumclock`, its days as `socc:${occurrenceId}`.
/// `rev` is new at every write of the clock, so a run that read the clock can later remove only that very clock.
type SummaryClock = { tenant: string; hour: number; minute: number; timeZone: string; createdAt: string; rev?: string };
const SUMMARY_CLOCK = "sumclock";
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

/// The day before a summary's instant, in the shop's zone: from the start of its calendar day to the start of the next (DST
/// included), and its date as `YYYY-MM-DD`. The start of a day is the first moment whose local date is that day, so a zone whose
/// clock change skips local midnight (Santiago on 6 September 2026) still labels the day it names and never reaches into the one
/// before it.
export function summaryDay(timeZone: string, instant: number): SummaryDay {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dateOf = (ms: number): string => {
    const parts = format.formatToParts(new Date(ms));
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  };
  // Local midnight is within 14 hours either side of the date's own UTC midnight, so the first moment of the date is found in
  // that window, by halving, since the local date never goes back as the instant goes forward.
  const startOf = (date: string): number => {
    let low = Date.parse(`${date}T00:00:00Z`) - 15 * 3600 * 1000;
    let high = low + 30 * 3600 * 1000;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (dateOf(middle) >= date) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  const today = dateOf(instant);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 24 * 3600 * 1000).toISOString().slice(0, 10);
  return { fromMs: startOf(yesterday), toMs: startOf(today), day: yesterday };
}

/// A month and a day: how far back the routine timer looks for its latest instant, so a monthly routine still finds
/// its own after a long silence (the alarm only ever runs the latest; older ones are not caught up).
const ROUTINE_LOOKBACK_MS = 32 * 24 * 3600 * 1000;

/// Grace after an occurrence instant inside which a late alarm still fires.
/// Past it, the run is recorded missed rather than executed late.
const OCCURRENCE_GRACE_MS = 15 * 60 * 1000;

/// One logical occurrence per schedule revision and intended instant — never
/// the timestamp of a late alarm. Duplicate alarm delivery claims the same
/// id and finds the work already done.
export function occurrenceID(scheduleId: string, instantMs: number, revision: number): string {
  return `${scheduleId.toLowerCase()}-${Math.floor(instantMs / 1000)}-${revision}`;
}

function wallParts(timeZone: string, atMs: number): { weekday: number; hour: number; minute: number } {
  // One formatter per zone: the sweep calls this per 15-minute slot scanned,
  // and constructing Intl.DateTimeFormat dominates that cost.
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    });
    // Bound ICU formatter memory across distinct time zones while keeping active zones hot.
    if (formatterCache.size >= MAX_FORMATTER_CACHE) {
      const oldest = formatterCache.keys().next().value;
      if (oldest !== undefined) formatterCache.delete(oldest);
    }
    formatterCache.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(new Date(atMs));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")) + 1;
  return { weekday, hour: Number(get("hour")), minute: Number(get("minute")) };
}

const SCAN_DAYS = 16;

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const MAX_FORMATTER_CACHE = 64;

/// Next instant after `fromMs` whose wall-clock time in `timeZone` matches
/// hour:minute on an enabled weekday. Nonexistent DST times never match and
/// are skipped; a time a fall-back repeats runs at its first occurrence only,
/// so a daily run is not minted twice that night.
export function nextFire(
  hour: number,
  minute: number,
  weekdays: number[],
  timeZone: string,
  fromMs: number,
): number | null {
  // Full scan in 15-minute steps: UTC-anchored days start on the previous
  // local evening, so no early exit on wall time is valid. DST gaps simply
  // never match. A repeated time's second copy is recognised by the same
  // wall time having occurred shortly before, and skipped.
  //
  // Sixteen days, not eight: a weekly run in the week a DST gap swallows its
  // wall time is fourteen days out, and a fall-back week stretches the next
  // one past eight. Either used to return null, and fireDue stopped re-arming.
  //
  // Every IANA zone's offset is a whole number of quarter hours (a test
  // guards this), so a grid anchored at `minute % 15` past UTC midnight lands
  // on the target minute exactly in any of them. Raw offsets that are not,
  // such as "+05:07", never match and save() refuses them. Matching a window
  // around the target instead missed minutes 56-59 outright (their window
  // crossed into the next hour) and could hand back an instant before
  // `fromMs`, arming a past alarm.
  const days = new Set(weekdays);
  const start = new Date(fromMs);
  start.setUTCHours(0, minute % 15, 0, 0);
  for (let offset = 0; offset < SCAN_DAYS; offset++) {
    for (let slot = 0; slot < 24 * 4; slot++) {
      const candidate = start.getTime() + offset * 24 * 3600 * 1000 + slot * 15 * 60 * 1000;
      if (candidate <= fromMs) continue;
      const wall = wallParts(timeZone, candidate);
      if (!days.has(wall.weekday)) continue;
      if (wall.hour !== hour || wall.minute !== minute) continue;
      if (repeatsEarlierWallTime(timeZone, candidate, wall)) continue;
      return candidate;
    }
  }
  return null;
}

/// Whether the same wall time already occurred within the last few hours,
/// which makes `atMs` the second copy of a time a fall-back repeats. Every
/// fall-back in use shifts by 30, 60 or (Antarctica/Troll) 120 minutes.
function repeatsEarlierWallTime(
  timeZone: string,
  atMs: number,
  wall: { weekday: number; hour: number; minute: number },
): boolean {
  for (const shift of [30, 60, 120]) {
    const earlier = wallParts(timeZone, atMs - shift * 60 * 1000);
    if (earlier.weekday === wall.weekday && earlier.hour === wall.hour && earlier.minute === wall.minute) {
      return true;
    }
  }
  return false;
}

type ScheduleEnv = {
  TASK: DurableObjectNamespace;
  AUTH: DurableObjectNamespace;
  TENANT: DurableObjectNamespace;
};

/// Durable recurrence for one schedule: alarms wake it, occurrence ids make
/// duplicate delivery harmless, and each firing mints at most one cloud
/// task. Overlap skips while the previous task is still unsettled; missed
/// instants past grace record as missed instead of running late.
export class ScheduleObject extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    // Earlier builds armed the one alarm per schedule and deleted it whenever a
    // disabled schedule was saved, leaving enabled schedules dormant. Waking
    // with no alarm re-arms, so those start running again on the first request
    // after deploy instead of waiting for someone to save a schedule.
    // not awaited, as a constructor cannot: the runtime holds every request until it is done, and a throw resets the object
    void ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) === null) await this.rearm();
    });
  }

  private get scheduleEnv(): ScheduleEnv {
    return this.env as unknown as ScheduleEnv;
  }
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/schedules") {
      return this.save(request);
    }
    if (request.method === "GET" && url.pathname === "/schedules") {
      return this.list(request);
    }
    const match = url.pathname.match(/^\/schedules\/([^/]+)$/);
    if (match && request.method === "GET") {
      const id = match[1];
      if (!id) return Response.json({ error: "invalid_request" }, { status: 400 });
      return this.read(request, id);
    }
    if (match && request.method === "DELETE") {
      const id = match[1];
      if (!id) return Response.json({ error: "invalid_request" }, { status: 400 });
      return this.remove(request, id);
    }
    if (request.method === "POST" && url.pathname === "/tenant-wipe") {
      return this.tenantWipe(request);
    }
    // Routines' clocks (routines.ts), behind the Worker's `x-routine` header, which no public route forwards.
    if (request.method === "POST" && url.pathname === "/routine-clocks") {
      return this.saveRoutineClocks(request);
    }
    // The daily summary's clock (daily-summary.ts), behind the Worker's `x-summary` header, which no public route forwards.
    if (url.pathname === "/summary-clock" && (request.method === "POST" || request.method === "DELETE")) {
      return this.summaryClock(request);
    }
    const clock = url.pathname.match(/^\/routine-clocks\/([^/]+)$/);
    if (clock && request.method === "DELETE") {
      return this.removeRoutineClock(request, decodeURIComponent(clock[1] ?? ""));
    }
    return new Response("Method Not Allowed", { status: 405 });
  }

  override async alarm(): Promise<void> {
    // The daily summary keeps its own switches (the owner's, Manut's AI switch, consent and the budget), which its run reads
    // itself, so it runs before the routines' kill switches below and is never held by them.
    // A run is claimed before it starts, so a day is never tried twice and there is nothing to retry.
    try {
      await this.summarySweep(Date.now());
    } catch (error) {
      console.error("summary clock failed", errorCode(error));
    }
    // Kill switches: while routines are explicitly disabled, or cloud work is,
    // nothing fires, but the alarm stays armed so re-enabling resumes without
    // a manual re-save. An absent flag defers to the environment default (as
    // in index.ts).
    const flags = await this.routineFlags().catch(() => null);
    if (flags && (flags.officeRoutines === false || flags.officeCloud === false)) {
      await this.rearm();
      return;
    }
    // Live consent is checked once per sweep: revoking cloud consent stops
    // future firings even though stored schedules still carry their
    // creation-time hasSchedulingConsent flag. (One tenant per object, so the
    // sweep reads consent for the object owner's tenant only.)
    let needsRetry = false;
    const schedules = await this.ctx.storage.list<ScheduleJSON>({ prefix: "sched:" });
    // A shop whose only routines are monthly or window ones has timers and no schedules; either names its tenant.
    const owner = [...schedules.values()].find((schedule) => schedule.tenant)?.tenant ??
      [...(await this.ctx.storage.list<RoutineClock>({ prefix: "rclock:" })).values()].find((clock) => clock.tenant)?.tenant;
    const consent = owner ? await this.liveConsent(owner).catch(() => false) : false;
    for (const [, schedule] of schedules) {
      try {
        if (!schedule.enabled || !schedule.hasSchedulingConsent) continue;
        if (!consent) continue;
        await this.fireDue(schedule);
      } catch (error) {
        // One schedule's failure never stops the sweep, and the error is
        // logged instead of swallowed (its code, never its free text):
        // unclaimed occurrences are retried below while still inside the
        // grace window.
        console.error("schedule alarm failed", schedule.id, errorCode(error));
        needsRetry = true;
      }
    }
    // The routine timer runs under the same switches and the same consent as the schedules above.
    if (consent && (await this.routineSweep(Date.now()))) needsRetry = true;
    // Routine work can run past the summary's hour. Swept once more before the alarm is armed, a summary still inside its grace
    // window is attempted today, where rearm would otherwise pick tomorrow's hour and leave today's neither run nor recorded.
    // The occurrence and the day claim keep this from making a second call.
    try {
      await this.summarySweep(Date.now());
    } catch (error) {
      console.error("summary clock failed", errorCode(error));
    }
    const soonest = await this.rearm();
    if (needsRetry) {
      const retryAt = Date.now() + 60_000;
      if (soonest === null || retryAt < soonest) {
        await this.ctx.storage.setAlarm(retryAt);
      }
    }
  }

  /// One tenant's schedules live in this object, and a Durable Object has a
  /// single alarm, so it is always set to the soonest run across all enabled
  /// schedules of that tenant. Arming it per schedule let the last one
  /// written win: earlier runs of the others woke nobody and were later
  /// recorded missed, and saving any disabled schedule deleted the alarm for
  /// everyone.
  private async rearm(): Promise<number | null> {
    const now = Date.now();
    let soonest: number | null = null;
    for (const [, schedule] of await this.ctx.storage.list<ScheduleJSON>({ prefix: "sched:" })) {
      if (!schedule.enabled || !schedule.hasSchedulingConsent) continue;
      const next = nextFire(schedule.hour, schedule.minute, schedule.weekdays, schedule.timeZone, now);
      if (next !== null && (soonest === null || next < soonest)) soonest = next;
    }
    for (const [, clock] of await this.ctx.storage.list<RoutineClock>({ prefix: "rclock:" })) {
      const next = nextRun(clock.routine, now);
      if (next !== null && (soonest === null || next < soonest)) soonest = next;
    }
    const summary = await this.ctx.storage.get<SummaryClock>(SUMMARY_CLOCK);
    if (summary) {
      const next = nextFire(summary.hour, summary.minute, EVERY_DAY, summary.timeZone, now);
      if (next !== null && (soonest === null || next < soonest)) soonest = next;
    }
    if (soonest === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(soonest);
    return soonest;
  }

  private tenantOf(request: Request): string {
    return request.headers.get("x-tenant") ?? "";
  }

  /// Same existence-hiding rule as tasks: a set tenant mismatching a set
  /// header is invisible; either side empty passes through.
  private foreign(tenant: string, request: Request): boolean {
    const header = this.tenantOf(request);
    return !!tenant && !!header && tenant !== header;
  }

  private async save(request: Request): Promise<Response> {
    const parsed = await readJsonBody<Record<string, unknown>>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    const text = (value: unknown, max: number): string | null =>
      typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
    const id = typeof body.id === "string" && body.id ? body.id : crypto.randomUUID();
    const tenant = this.tenantOf(request);
    if (!tenant) return Response.json({ error: "tenant_required" }, { status: 400 });
    const hour = body.hour as number;
    const minute = body.minute as number;
    const weekdays = Array.isArray(body.weekdays) ? body.weekdays : [];
    const timeZone = typeof body.timeZone === "string" ? body.timeZone : "";
    const prompt = text(body.prompt, 4000);
    const name = text(body.name, 128) ?? "Automation";
    const roleId = text(body.roleId, 128) ?? "";
    if (
      !Number.isInteger(hour) || hour < 0 || hour > 23 ||
      !Number.isInteger(minute) || minute < 0 || minute > 59 ||
      weekdays.length === 0 ||
      !weekdays.every((day): day is number => Number.isInteger(day) && (day as number) >= 1 && (day as number) <= 7) ||
      !prompt
    ) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    try {
      Intl.DateTimeFormat("en-US", { timeZone });
    } catch {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const prior = await this.ctx.storage.get<ScheduleJSON>(`sched:${id}`);
    if (prior && this.foreign(prior.tenant, request)) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    // A routine's clock changes with its routine only: saved over here, it would mint plain tasks in its place.
    if (prior?.routineId) return Response.json({ error: "routine_schedule" }, { status: 409 });
    const revision = (prior?.revision ?? 0) + 1;
    const next = nextFire(hour, minute, weekdays, timeZone, Date.now());
    // A zone the quarter-hour grid can never match, such as the raw offset
    // "+05:07" that Intl accepts, would store a schedule that never runs.
    if (next === null) return Response.json({ error: "invalid_request" }, { status: 400 });
    const schedule: ScheduleJSON = {
      id,
      tenant,
      roleId,
      name,
      prompt,
      hour,
      minute,
      weekdays: [...new Set(weekdays as number[])].sort((a, b) => a - b),
      timeZone,
      ...(typeof body.skillId === "string" ? { skillId: body.skillId } : {}),
      ...(Number.isInteger(body.skillVersion) ? { skillVersion: body.skillVersion as number } : {}),
      ...(typeof body.instructionRevision === "string" ? { instructionRevision: body.instructionRevision as string } : {}),
      funding: body.funding === "localProvider" || body.funding === "managedAI" ? body.funding : "cloudBYOK",
      enabled: body.enabled !== false,
      hasSchedulingConsent: body.hasSchedulingConsent === true,
      revision,
      nextFire: next,
      ...(prior?.lastOccurrence ? { lastOccurrence: prior.lastOccurrence } : {}),
      createdAt: prior?.createdAt ?? new Date().toISOString(),
    };
    await this.ctx.storage.put(`sched:${id}`, schedule);
    await this.rearm();
    return Response.json(schedule);
  }

  private async list(request: Request): Promise<Response> {
    const tenant = this.tenantOf(request);
    if (!tenant) return Response.json({ error: "tenant_required" }, { status: 400 });
    const schedules: ScheduleJSON[] = [];
    for (const [, schedule] of await this.ctx.storage.list<ScheduleJSON>({ prefix: "sched:" })) {
      if (schedule.tenant === tenant) schedules.push(publicSchedule(schedule));
    }
    return Response.json({ schedules });
  }

  private async read(request: Request, id: string): Promise<Response> {
    const schedule = await this.ctx.storage.get<ScheduleJSON>(`sched:${id}`);
    if (!schedule || this.foreign(schedule.tenant, request)) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    // Occurrence keys embed the lowercased schedule id, so one prefixed
    // listing replaces the old full-store scan plus filter.
    const occurrences: OccurrenceJSON[] = [];
    for (const [, entry] of await this.ctx.storage.list<OccurrenceJSON>({
      prefix: `occ:${id.toLowerCase()}-`,
    })) {
      occurrences.push(entry);
    }
    occurrences.sort((a, b) => (a.at < b.at ? 1 : -1));
    return Response.json({
      schedule: publicSchedule(schedule),
      next: nextOccurrences(schedule, 3),
      occurrences: occurrences.slice(0, 5),
    });
  }

  private async remove(request: Request, id: string): Promise<Response> {
    const schedule = await this.ctx.storage.get<ScheduleJSON>(`sched:${id}`);
    if (!schedule || this.foreign(schedule.tenant, request)) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    // A routine's clock goes when its routine is removed (routines.ts), never on its own.
    if (schedule.routineId) return Response.json({ error: "routine_schedule" }, { status: 409 });
    await this.ctx.storage.delete(`sched:${id}`);
    // Occurrence records stay as the audit trail; re-arming leaves the
    // deleted schedule out, so the alarm never fires for it again.
    await this.rearm();
    return Response.json({ removed: true });
  }

  private async fireDue(schedule: ScheduleJSON): Promise<void> {
    const now = Date.now();
    // Re-arming happens once, after the sweep, in `alarm()`.
    if (!schedule.enabled || !schedule.hasSchedulingConsent) return;
    // The latest due instant, if any. Past grace it records missed instead
    // of executing late.
    const instant = latestDueInstant(
      schedule.hour,
      schedule.minute,
      schedule.weekdays,
      schedule.timeZone,
      now,
      Date.parse(schedule.createdAt),
    );
    if (instant === null) return;
    const occurrenceId = occurrenceID(schedule.id, instant, schedule.revision);
    if (await this.ctx.storage.get(`occ:${occurrenceId}`)) return;
    if (schedule.routineId) {
      // A routine's run: the routine's own records decide skipped, missed or run, and claim the instant once
      // whatever this schedule's revision (routine-store.ts). Nothing is claimed when the shop's object cannot be
      // reached, so the sweep's retry comes back for it inside the grace, and after it the run is recorded missed.
      const outcome = await this.runRoutine(schedule.tenant, schedule.routineId, instant, now - instant > OCCURRENCE_GRACE_MS);
      if (outcome.status === "unavailable") throw new Error("routine_unavailable");
      if (outcome.status === "gone") {
        await this.ctx.storage.delete(`sched:${schedule.id}`);
        return;
      }
      await this.ctx.storage.put(`occ:${occurrenceId}`, routineOccurrence(occurrenceId, schedule.id, schedule.tenant, outcome));
      await this.pruneOccurrences(schedule.id);
      return;
    }
    if (now - instant > OCCURRENCE_GRACE_MS) {
      await this.ctx.storage.put(`occ:${occurrenceId}`, {
        occurrenceId,
        scheduleId: schedule.id,
        tenant: schedule.tenant,
        status: "missed",
        at: new Date().toISOString(),
      });
      return;
    }
    if (schedule.lastOccurrence) {
      const prior = await this.ctx.storage.get<OccurrenceJSON>(`occ:${schedule.lastOccurrence}`);
      if (prior?.taskId && prior.status === "created") {
        const state = await this.taskState(prior.taskId, schedule.tenant);
        if (state && state !== "completed" && state !== "cancelled" && state !== "failed") {
          await this.ctx.storage.put(`occ:${occurrenceId}`, {
            occurrenceId,
            scheduleId: schedule.id,
            tenant: schedule.tenant,
            status: "skipped",
            at: new Date().toISOString(),
          });
          return;
        }
      }
    }
    // The task id derives from the occurrence id, so a retried mint lands
    // on the same record: create-only answers 409 for the duplicate, the
    // index call is idempotent, and exactly one occurrence is ever claimed.
    const taskId = await deterministicTaskId(occurrenceId);
    const taskStub = this.scheduleEnv.TASK.get(this.scheduleEnv.TASK.idFromName(taskId));
    const created = await taskStub.fetch(
      new Request("https://task/", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-task-id": taskId,
          "x-tenant": schedule.tenant,
          "x-create-only": "1",
        },
        body: JSON.stringify({
          id: taskId,
          title: schedule.name,
          objective: schedule.prompt,
          state: "queued",
          location: "cloud",
          funding: schedule.funding,
          criteria: [],
          updatedAt: new Date().toISOString(),
          tenantId: schedule.tenant,
        }),
      }),
    );
    await created.body?.cancel().catch(() => undefined);
    // A failed mint claims nothing: the next alarm retries the same id. A
    // 404 is the one failure that retrying can never clear: the
    // deterministic task id is held by another tenant (a squat), and the
    // create-only PUT answers not_found for a foreign task. Recording the
    // occurrence as blocked stops the alarm from waking forever on it, and
    // nothing is deleted or rewritten: the squatter's task stays theirs.
    if (created.status === 404) {
      await this.ctx.storage.put(`occ:${occurrenceId}`, {
        occurrenceId,
        scheduleId: schedule.id,
        tenant: schedule.tenant,
        taskId,
        status: "blocked",
        at: new Date().toISOString(),
      });
      return;
    }
    if (!created.ok && created.status !== 409) {
      return;
    }
    // Index before claiming: export and tenant deletion find every task the
    // alarms mint, and a failed index leaves the occurrence unclaimed so a
    // later alarm adopts the existing task instead of orphaning one.
    const indexed = await this.scheduleEnv.TENANT.get(
      this.scheduleEnv.TENANT.idFromName(`t:${schedule.tenant || "operator"}`),
    ).fetch(
      new Request("https://tenant/index", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenant: schedule.tenant, taskId }),
      }),
    );
    await indexed.body?.cancel().catch(() => undefined);
    if (!indexed.ok) return;
    // The mint and index above await other objects: a concurrent save or
    // delete may have landed meanwhile. Re-read and only touch the schedule
    // when it is still the revision we fired for — otherwise a disabled
    // schedule flips back on, or a deleted one comes back. Spreading the
    // fresh copy also preserves field edits made during the flight.
    const fresh = await this.ctx.storage.get<ScheduleJSON>(`sched:${schedule.id}`);
    if (!fresh || fresh.revision !== schedule.revision || !fresh.enabled) return;
    await this.ctx.storage.put({
      [`occ:${occurrenceId}`]: {
        occurrenceId,
        scheduleId: schedule.id,
        tenant: schedule.tenant,
        taskId,
        status: "created",
        at: new Date().toISOString(),
      },
      [`sched:${schedule.id}`]: { ...fresh, lastOccurrence: occurrenceId },
    });
    await this.pruneOccurrences(schedule.id);
  }

  /// Keeps each schedule's occurrence history bounded: the read path shows
  /// only the latest few, so anything past the cap is audit residue. Scoped
  /// by key prefix to the one schedule, never a full-store scan. A routine
  /// timer's runs are kept the same way under `rocc:`.
  private async pruneOccurrences(scheduleId: string, keep = 30, prefix = "occ:"): Promise<void> {
    const entries: { key: string; at: string }[] = [];
    for (const [key, entry] of await this.ctx.storage.list<OccurrenceJSON>({
      prefix: `${prefix}${scheduleId.toLowerCase()}-`,
    })) {
      entries.push({ key, at: entry.at });
    }
    if (entries.length <= keep) return;
    entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    for (const stale of entries.slice(0, entries.length - keep)) {
      await this.ctx.storage.delete(stale.key);
    }
  }

  /// Live cloud-work consent for a tenant, read from its TenantObject. An explicit
  /// opt-out stops firing even though the stored schedule still carries its
  /// creation-time hasSchedulingConsent flag. Tenants with no consent record
  /// at all (operator/dev paths, which never write one) fall back to the
  /// stored flag — session tenants always have a record because schedule
  /// creation requires consent first. Unreadable means no firing, without
  /// claiming, so a later alarm retries the same occurrence id.
  private async liveConsent(tenant: string): Promise<boolean> {
    const stub = this.scheduleEnv.TENANT.get(this.scheduleEnv.TENANT.idFromName(`t:${tenant || "operator"}`));
    const response = await stub.fetch(
      new Request(`https://tenant/consent?tenant=${encodeURIComponent(tenant)}`),
    );
    if (!response.ok) return false;
    const record = (await response.json()) as { cloudWork?: boolean; updatedAt?: string };
    if (typeof record.updatedAt !== "string") return true;
    return record.cloudWork === true;
  }

  private async routineFlags(): Promise<{ officeRoutines?: boolean; officeCloud?: boolean } | null> {
    const response = await this.scheduleEnv.AUTH.get(this.scheduleEnv.AUTH.idFromName("auth")).fetch(
      new Request("https://auth/flags"),
    );
    if (!response.ok) return null;
    return (await response.json()) as { officeRoutines?: boolean };
  }

  /// Tenant deletion, worker-orchestrated. The object IS the tenant's (M4
  /// phase 3: addressed `t:${tenant}`), so wiping is deleting every schedule
  /// and occurrence record, then disarming. No tenant matching — the Worker
  /// chose this object by tenant, and `foreign()` still guards reads.
  private async tenantWipe(request: Request): Promise<Response> {
    if (request.headers.get("x-wipe") !== "1") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await readJsonBody<{ tenant?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const body = parsed.value;
    if (typeof body.tenant !== "string" || !body.tenant) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    // Routine timers count as schedules and their runs as occurrences: the tenant's clocks all go.
    let schedulesWiped = 0;
    for (const prefix of ["sched:", "rclock:", SUMMARY_CLOCK]) {
      for (const [key] of await this.ctx.storage.list({ prefix })) {
        await this.ctx.storage.delete(key);
        schedulesWiped++;
      }
    }
    let occurrencesWiped = 0;
    for (const prefix of ["occ:", "rocc:", "socc:"]) {
      for (const [key] of await this.ctx.storage.list({ prefix })) {
        await this.ctx.storage.delete(key);
        occurrencesWiped++;
      }
    }
    await this.rearm();
    return Response.json({ schedulesWiped, occurrencesWiped });
  }

  /// `POST /routine-clocks` `{ tenant, routines, ownerToken? }`, routine-rules routines: a clock for each, a schedule
  /// for a daily or weekly one through `toSchedule` and a timer for a monthly or window one. A clock written without
  /// `ownerToken` is permanent (`draftTokens: undefined`); a clock written with `ownerToken: T` appends `T` into its
  /// `draftTokens` reference set (keeping already-permanent clocks permanent, and promoting to permanent if the set
  /// would exceed `MAX_DRAFT_TOKENS`).
  private async saveRoutineClocks(request: Request): Promise<Response> {
    if (request.headers.get("x-routine") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const tenant = this.tenantOf(request);
    if (!tenant) return Response.json({ error: "tenant_required" }, { status: 400 });
    const parsed = await readJsonBody<{ routines?: unknown; ownerToken?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const routines = parsed.value.routines;
    if (!Array.isArray(routines) || routines.length > 64 || !routines.every((routine) =>
      checkRoutine(routine) === null && /^rt-[0-9a-z-]{1,64}$/.test((routine as Routine).id) &&
      (routine as Routine).trigger.kind !== "stockBelow")) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const rawToken = parsed.value.ownerToken;
    if (rawToken !== undefined && (typeof rawToken !== "string" || !/^[a-zA-Z0-9._-]{1,128}$/.test(rawToken))) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const ownerToken = rawToken;
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const writes: Record<string, ScheduleJSON | RoutineClock> = {};
    for (const routine of routines as Routine[]) {
      const shape = toSchedule(routine);
      if (shape) {
        const prior = await this.ctx.storage.get<ScheduleJSON>(`sched:${routine.id}`);
        if (prior) {
          if (prior.tenant !== tenant || !prior.routineId) return Response.json({ error: "conflict" }, { status: 409 });
          const nextTokens = nextDraftTokens(prior.draftTokens, ownerToken, true);
          if (nextTokens === undefined) {
            if (prior.draftTokens !== undefined) {
              const { draftTokens: _cleared, ...rest } = prior;
              writes[`sched:${routine.id}`] = rest;
            }
          } else if (
            prior.draftTokens === undefined ||
            nextTokens.length !== prior.draftTokens.length ||
            nextTokens.some((token, idx) => token !== prior.draftTokens![idx])
          ) {
            writes[`sched:${routine.id}`] = { ...prior, draftTokens: nextTokens };
          }
          continue;
        }
        const next = nextFire(shape.hour, shape.minute, shape.weekdays, shape.timeZone, now);
        // A zone the quarter-hour grid can never match would keep a clock that never runs, as save() refuses.
        if (next === null) return Response.json({ error: "invalid_request" }, { status: 400 });
        const draftTokens = nextDraftTokens(undefined, ownerToken, false);
        writes[`sched:${routine.id}`] = {
          id: routine.id,
          tenant,
          roleId: "",
          name: routine.name,
          prompt: routine.name,
          hour: shape.hour,
          minute: shape.minute,
          weekdays: shape.weekdays,
          timeZone: shape.timeZone,
          funding: "cloudBYOK",
          enabled: true,
          // Consent is read live at every sweep and again by the run itself.
          hasSchedulingConsent: true,
          revision: 1,
          nextFire: next,
          createdAt,
          routineId: routine.id,
          ...(draftTokens !== undefined ? { draftTokens } : {}),
        };
      } else {
        const priorClock = await this.ctx.storage.get<RoutineClock>(`rclock:${routine.id}`);
        if (priorClock) {
          if (priorClock.tenant !== tenant) return Response.json({ error: "conflict" }, { status: 409 });
          const nextTokens = nextDraftTokens(priorClock.draftTokens, ownerToken, true);
          if (nextTokens === undefined) {
            if (priorClock.draftTokens !== undefined) {
              const { draftTokens: _cleared, ...rest } = priorClock;
              writes[`rclock:${routine.id}`] = rest;
            }
          } else if (
            priorClock.draftTokens === undefined ||
            nextTokens.length !== priorClock.draftTokens.length ||
            nextTokens.some((token, idx) => token !== priorClock.draftTokens![idx])
          ) {
            writes[`rclock:${routine.id}`] = { ...priorClock, draftTokens: nextTokens };
          }
        } else {
          const draftTokens = nextDraftTokens(undefined, ownerToken, false);
          writes[`rclock:${routine.id}`] = {
            routine,
            tenant,
            createdAt,
            ...(draftTokens !== undefined ? { draftTokens } : {}),
          };
        }
      }
    }
    if (Object.keys(writes).length > 0) await this.ctx.storage.put(writes);
    await this.rearm();
    return Response.json({ ok: true });
  }

  /// `DELETE /routine-clocks/{routineId}` (optional `?ifOwnerToken=...`): removes the routine's schedule or timer.
  /// Without `ifOwnerToken`, deletes unconditionally (routine removal). With `ifOwnerToken=T`, removes only `T` from
  /// `draftTokens` atomically inside this DO and deletes the clock only if `draftTokens` becomes empty (permanent clocks
  /// with `draftTokens === undefined` are untouched). Its occurrence records stay until tenant wipe.
  private async removeRoutineClock(request: Request, routineId: string): Promise<Response> {
    if (request.headers.get("x-routine") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const url = new URL(request.url);
    const hasFilter = url.searchParams.has("ifOwnerToken");
    const ifOwnerToken = url.searchParams.get("ifOwnerToken");
    if (hasFilter && (!ifOwnerToken || !/^[a-zA-Z0-9._-]{1,128}$/.test(ifOwnerToken))) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const tenant = this.tenantOf(request);
    let removed = false;
    const schedule = await this.ctx.storage.get<ScheduleJSON>(`sched:${routineId}`);
    if (schedule?.routineId && !this.foreign(schedule.tenant, request)) {
      if (!hasFilter) {
        await this.ctx.storage.delete(`sched:${routineId}`);
        removed = true;
      } else if (schedule.draftTokens !== undefined) {
        const remaining = schedule.draftTokens.filter((token) => token !== ifOwnerToken);
        if (remaining.length === 0) {
          await this.ctx.storage.delete(`sched:${routineId}`);
          removed = true;
        } else if (remaining.length !== schedule.draftTokens.length) {
          await this.ctx.storage.put(`sched:${routineId}`, { ...schedule, draftTokens: remaining });
        }
      }
    }
    const clock = await this.ctx.storage.get<RoutineClock>(`rclock:${routineId}`);
    if (clock && clock.tenant === tenant) {
      if (!hasFilter) {
        await this.ctx.storage.delete(`rclock:${routineId}`);
        removed = true;
      } else if (clock.draftTokens !== undefined) {
        const remaining = clock.draftTokens.filter((token) => token !== ifOwnerToken);
        if (remaining.length === 0) {
          await this.ctx.storage.delete(`rclock:${routineId}`);
          removed = true;
        } else if (remaining.length !== clock.draftTokens.length) {
          await this.ctx.storage.put(`rclock:${routineId}`, { ...clock, draftTokens: remaining });
        }
      }
    }
    if (removed) await this.rearm();
    return Response.json({ removed });
  }

  /// The routine timer's sweep at `nowMs`: each monthly or window routine's latest instant, run once, recorded missed
  /// past the grace, as `fireDue` does for a schedule. The alarm calls it with the current time; a test can choose the
  /// moment. Answers whether something should be tried again soon (a run whose shop could not be reached).
  async routineSweep(nowMs: number): Promise<boolean> {
    let needsRetry = false;
    for (const [key, clock] of await this.ctx.storage.list<RoutineClock>({ prefix: "rclock:" })) {
      try {
        const instant = latestRoutineInstant(clock.routine, nowMs, Date.parse(clock.createdAt));
        if (instant === null) continue;
        const occurrenceId = occurrenceID(clock.routine.id, instant, 1);
        if (await this.ctx.storage.get(`rocc:${occurrenceId}`)) continue;
        const outcome = await this.runRoutine(clock.tenant, clock.routine.id, instant, nowMs - instant > OCCURRENCE_GRACE_MS);
        if (outcome.status === "unavailable") {
          needsRetry = true;
          continue;
        }
        if (outcome.status === "gone") {
          await this.ctx.storage.delete(key);
          continue;
        }
        await this.ctx.storage.put(`rocc:${occurrenceId}`,
          routineOccurrence(occurrenceId, clock.routine.id, clock.tenant, outcome));
        await this.pruneOccurrences(clock.routine.id, 30, "rocc:");
      } catch (error) {
        // As for a schedule: one routine's failure never stops the sweep, and the error is logged with the routine's
        // id and nothing else.
        console.error("routine timer failed", clock.routine.id, errorCode(error));
        needsRetry = true;
      }
    }
    return needsRetry;
  }

  /// `POST /summary-clock` `{ hour, minute, timeZone }`: the daily summary's clock, set or moved; `DELETE /summary-clock`: gone.
  /// One a tenant, the object's own. The switch itself is the TenantObject's (summary-store.ts), which every run reads again.
  private async summaryClock(request: Request): Promise<Response> {
    if (request.headers.get("x-summary") !== "1") return Response.json({ error: "forbidden" }, { status: 403 });
    const tenant = this.tenantOf(request);
    if (!tenant) return Response.json({ error: "tenant_required" }, { status: 400 });
    if (request.method === "DELETE") {
      await this.ctx.storage.delete(SUMMARY_CLOCK);
      await this.rearm();
      return Response.json({ removed: true });
    }
    const parsed = await readJsonBody<{ hour?: unknown; minute?: unknown; timeZone?: unknown }>(request, MAX_BODY_BYTES);
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
    const { hour, minute, timeZone } = parsed.value;
    if (!isHour(hour) || !isMinute(minute) || !isTimeZone(timeZone) || nextFire(hour, minute, EVERY_DAY, timeZone, Date.now()) === null) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const prior = await this.ctx.storage.get<SummaryClock>(SUMMARY_CLOCK);
    // A clock moved keeps when it was first made, so a new hour later the same day can still catch its slot once, and never
    // reaches back before the owner turned it on.
    await this.ctx.storage.put(SUMMARY_CLOCK,
      { tenant, hour, minute, timeZone, createdAt: prior?.createdAt ?? new Date().toISOString(),
        rev: crypto.randomUUID() } satisfies SummaryClock);
    await this.rearm();
    return Response.json({ ok: true });
  }

  /// The daily summary's sweep at `nowMs`: its latest instant, run once. The occurrence is claimed before the run starts, so a
  /// second alarm, a duplicate delivery or a run that failed part way never makes a second call for the same day. Past the grace
  /// the day is recorded missed and nothing runs. A run that finds the switch off removes the clock. The alarm calls it with the
  /// current time; a test can choose the moment and the gateway's provider.
  async summarySweep(nowMs: number, options: SummaryOptions = {}): Promise<SummaryOutcome | "missed" | null> {
    const clock = await this.ctx.storage.get<SummaryClock>(SUMMARY_CLOCK);
    if (!clock) return null;
    const instant = latestDueInstant(clock.hour, clock.minute, EVERY_DAY, clock.timeZone, nowMs, Date.parse(clock.createdAt));
    if (instant === null) return null;
    const key = `socc:${occurrenceID("summary", instant, 1)}`;
    if (await this.ctx.storage.get(key)) return null;
    const late = nowMs - instant > OCCURRENCE_GRACE_MS;
    await this.ctx.storage.put(key, { status: late ? "missed" : "claimed", at: new Date(nowMs).toISOString() });
    await this.pruneSummaryOccurrences();
    if (late) return "missed";
    // One call a summary day, however the clock moved: a new hour is a new occurrence, but the day it summarises is the same, so
    // a day already claimed is never run again. The claim stays after every outcome (no posts, over budget, a failure), as the
    // occurrence's does, so a failed day is not retried by moving the hour.
    const day = summaryDay(clock.timeZone, instant);
    const dayKey = `socc:day:${day.day}`;
    if (await this.ctx.storage.get(dayKey)) return null;
    await this.ctx.storage.put(dayKey, { status: "claimed", at: new Date(nowMs).toISOString() });
    const outcome = await runDailySummary(this.env as unknown as SummaryEnv, clock.tenant, day, options);
    // A shop wiped while the model call was out has no clock any more: its records stay gone rather than being written back.
    if (!(await this.ctx.storage.get(SUMMARY_CLOCK))) {
      // Only a run that found the switch off made no call, so only it releases the day; any other may have spent the budget,
      // and an owner who turns the summary on again must not get a second call for the same day.
      if (outcome === "off") await this.ctx.storage.delete([key, dayKey]);
      return outcome;
    }
    await this.ctx.storage.put(key, { status: outcome, at: new Date().toISOString() });
    if (outcome === "off") {
      // A run that found the switch off spent nothing, so it does not hold the day: turning the summary on again later the same
      // day can still catch it.
      await this.ctx.storage.delete(dayKey);
      // Only the clock this run read: an enable that wrote a new one while the switch was being read keeps it.
      const now = await this.ctx.storage.get<SummaryClock>(SUMMARY_CLOCK);
      if (now?.rev === clock.rev) await this.ctx.storage.delete(SUMMARY_CLOCK);
      await this.rearm();
    }
    return outcome;
  }

  /// The newest 30 occurrence records, as a schedule keeps its newest 30, and the newest 60 day claims apart from them: a claim
  /// pruned with the occurrences would let an owner who moves the hour often get a second model call for a day already run.
  /// A claim's key is its date, so the newest are the last in key order.
  private async pruneSummaryOccurrences(): Promise<void> {
    const all = await this.ctx.storage.list<{ at: string }>({ prefix: "socc:" });
    const claims = [...all.keys()].filter((key) => key.startsWith("socc:day:")).sort();
    const records = [...all.entries()].filter(([key]) => !key.startsWith("socc:day:"));
    const oldest = records.length > 30
      ? records.sort((a, b) => a[1].at.localeCompare(b[1].at)).slice(0, records.length - 30).map(([key]) => key) : [];
    const oldClaims = claims.length > 60 ? claims.slice(0, claims.length - 60) : [];
    if (oldest.length + oldClaims.length > 0) await this.ctx.storage.delete([...oldest, ...oldClaims]);
  }

  private runRoutine(tenant: string, routineId: string, instant: number, late: boolean): Promise<OccurrenceOutcome> {
    return runRoutineOccurrence(this.env as unknown as RoutineEnv, { tenant, routineId, instant, late });
  }

  private async taskState(taskId: string, tenant: string): Promise<string | null> {
    const stub = this.scheduleEnv.TASK.get(this.scheduleEnv.TASK.idFromName(taskId));
    const response = await stub.fetch(new Request("https://task/", { headers: { "x-tenant": tenant } }));
    if (!response.ok) return null;
    const doc = (await response.json()) as { state?: string };
    return typeof doc.state === "string" ? doc.state : null;
  }
}

/// Deterministic task id per occurrence, so retries converge instead of
/// multiplying tasks. Exported because the squat test must be able to hold
/// the same id the alarm would mint, which any outside party can compute;
/// that is exactly the attack the "blocked" recording answers.
export async function deterministicTaskId(occurrenceId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`task:${occurrenceId}`));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/// The latest occurrence instant at or before now, looking back up to 8
/// days (weekly schedules still resolve) but never before one catch-up
/// window ahead of creation: a fresh schedule catches a just-missed slot
/// once, and never opens with ancient misses.
export function latestDueInstant(
  hour: number,
  minute: number,
  weekdays: number[],
  timeZone: string,
  nowMs: number,
  createdAtMs: number,
  catchUpMs: number = OCCURRENCE_GRACE_MS,
): number | null {
  let instant: number | null = null;
  let cursor = Math.max(nowMs - 8 * 24 * 3600 * 1000, createdAtMs - catchUpMs);
  for (let i = 0; i < 10; i++) {
    const candidate = nextFire(hour, minute, weekdays, timeZone, cursor);
    if (candidate === null || candidate > nowMs) break;
    instant = candidate;
    cursor = candidate + 1000;
  }
  return instant;
}
/// The next few occurrence instants, for the enablement preview. Purely
/// derived; the alarm owns actual firing.
function nextOccurrences(schedule: ScheduleJSON, count: number): number[] {
  const instants: number[] = [];
  let from = Date.now();
  for (let i = 0; i < count; i++) {
    const next = nextFire(schedule.hour, schedule.minute, schedule.weekdays, schedule.timeZone, from);
    if (next === null) break;
    instants.push(next);
    from = next + 1000;
  }
  return instants;
}

function nextDraftTokens(
  priorTokens: readonly string[] | undefined,
  ownerToken: string | undefined,
  hadPrior: boolean,
): string[] | undefined {
  if (ownerToken === undefined) return undefined;
  if (!hadPrior) return [ownerToken];
  if (priorTokens === undefined) return undefined;
  if (priorTokens.includes(ownerToken)) return [...priorTokens];
  if (priorTokens.length >= MAX_DRAFT_TOKENS) return undefined;
  return [...priorTokens, ownerToken];
}

function publicSchedule(schedule: ScheduleJSON): ScheduleJSON {
  if (schedule.draftTokens === undefined) return schedule;
  const { draftTokens: _internal, ...rest } = schedule;
  return rest;
}

/// The latest instant at or before `nowMs` a monthly or window routine was meant to start (a window starts at its
/// first minute), by routine-rules' `nextRun`. Like `latestDueInstant`, it looks back a month and a day but never
/// before one grace window ahead of when the clock was made, so a new routine catches a slot it just missed once and
/// never opens with old misses. Null when nothing is due, and for a stock routine, which has no instants.
export function latestRoutineInstant(routine: Routine, nowMs: number, createdAtMs: number): number | null {
  // `nextRun` answers strictly after its moment, so start a millisecond before the earliest instant allowed.
  let cursor = Math.max(nowMs - ROUTINE_LOOKBACK_MS, createdAtMs - OCCURRENCE_GRACE_MS) - 1;
  let instant: number | null = null;
  // A window routine starts once a day: 33 instants fit in the look-back, so 40 steps always reach now.
  for (let i = 0; i < 40; i++) {
    const next = nextRun(routine, cursor);
    if (next === null || next > nowMs) break;
    instant = next;
    cursor = next;
  }
  return instant;
}

/// A routine's run as its clock records the occurrence: a job started (`created`, with its task), a job that started
/// and failed, or a run that was skipped or missed.
function routineOccurrence(occurrenceId: string, scheduleId: string, tenant: string, outcome: OccurrenceOutcome):
  OccurrenceJSON {
  const status: OccurrenceJSON["status"] = outcome.status === "missed" ? "missed" : outcome.status === "skipped" ? "skipped"
    : outcome.status === "failed" ? "failed" : "created";
  const taskId = "taskId" in outcome ? outcome.taskId : undefined;
  return { occurrenceId, scheduleId, tenant, status, at: new Date().toISOString(), ...(taskId ? { taskId } : {}) };
}
