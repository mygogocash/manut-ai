// The Customize page's routines on the connected runtime. For a shop the person owns, the team's routines come first, as
// `GET /v1/routines` says each (its timing in `@manut/routine-rules`' words, what it does, whether it asks first, its next
// run); the owner makes, pauses, resumes and removes them through the API's own routes (host.ts). Then the shop's other schedules, as the
// runtime already reads them from the API (shop.ts), shown as routines and never changed: no session may change a schedule.
// A schedule says when to run and what to ask the team to do, but not what kind of work that is or whether it asks first,
// so its row says `null` for both and the page shows nothing about them.
import { describeTrigger, type ActionKind, type Trigger } from "@manut/routine-rules";
import { t } from "../../i18n";
import { RECENT_RUNS_LIMIT, type RoutineLastRun, type RoutineRow, type RunProgress } from "../routines";
import { isAsk } from "./approvals";
import type { ShopSchedule, ShopSnapshot, ShopTask, TeamRoutine, TeamRun } from "./shop";

/** The kinds of work `@manut/routine-rules` knows, as its `ActionKind` names them. */
const ACTION_KINDS: readonly ActionKind[] = ["brief", "draft", "reply", "send", "pay", "delete"];

const two = (n: number) => String(n).padStart(2, "0");

/** When a schedule runs, as `@manut/routine-rules` writes a trigger. The API counts Sunday as 1 and a routine as 0 (the
 *  package's own `toSchedule` shifts the same way the other direction), and a schedule that names all seven days runs every
 *  day. null when it has no time of day or no day to run on. */
function triggerOf(s: ShopSchedule): Trigger | null {
  if (s.hour === null || s.minute === null || s.weekdays.length === 0) return null;
  const at = `${two(s.hour)}:${two(s.minute)}`;
  const days = [...new Set(s.weekdays.map((d) => d - 1))].sort((a, b) => a - b);
  return days.length === 7 ? { kind: "daily", at } : { kind: "weekly", weekdays: days, at };
}

/** The timing in words, or that it is not known. The package only describes a routine it accepts, so a schedule with no
 *  usable zone is "not known" as well; the stand-in routine built here is never kept, and says nothing about the work. */
function whenOf(s: ShopSchedule): string {
  const trigger = triggerOf(s);
  const words = trigger ? describeTrigger({ id: s.id, name: s.name, action: "draft", timeZone: s.timeZone, trigger, asksFirst: false }) : "";
  return words || t("rt.whenUnknown");
}

/** Context from the shop snapshot that enriches a team routine row with live team-pause, waiting-for-you and delivery-progress state (item 365). */
export interface RoutineRowContext {
  teamPaused?: boolean;
  waitingTasks?: ReadonlySet<string>;
  tasks?: readonly ShopTask[];
}

/** Derives partial delivery progress ("2 of 3 sent") for a run: uses what the API reported first, otherwise counts confirmed vs
 *  total actions on the run's task when some (but not all) actions succeeded. Never guesses from a single-action task. */
export function runProgressOf(run: TeamRun, tasks?: readonly ShopTask[]): RunProgress | null {
  if (run.progress && run.progress.total > 0 && run.progress.sent > 0 && run.progress.sent < run.progress.total) {
    return run.progress;
  }
  if (!run.taskId || !tasks) return null;
  const task = tasks.find((one) => one.id === run.taskId);
  if (!task || task.actions.length < 2) return null;
  const total = task.actions.length;
  const sent = task.actions.filter((a) => a.state === "confirmed").length;
  return sent > 0 && sent < total ? { sent, total } : null;
}

/** Whether any run of this routine currently has an open ask waiting for the owner in Needs you. */
export function routineWaitingForYou(r: TeamRoutine, waitingTasks?: ReadonlySet<string>): boolean {
  if (!waitingTasks || waitingTasks.size === 0) return false;
  if (r.lastRun && r.lastRun !== "unknown" && r.lastRun.taskId && waitingTasks.has(r.lastRun.taskId)) return true;
  return (r.recentRuns ?? []).some((run) => run.taskId !== null && waitingTasks.has(run.taskId));
}

/** A team routine as the Routines list shows it: the API's words, its next run, its last 10 runs and its honest live states.
 *  A kind of work this build does not know is `null`, so the page claims nothing about it. */
export function teamRoutineRow(r: TeamRoutine, ctx?: RoutineRowContext): RoutineRow {
  const pausedWithEveryone = !r.paused && (ctx?.teamPaused !== undefined ? ctx.teamPaused : r.pausedWithEveryone === true);
  const lastRun = r.lastRun === undefined ? "unknown" : lastRunRow(r.lastRun, ctx?.tasks);
  const recentRuns =
    r.recentRuns !== undefined
      ? r.recentRuns.slice(0, RECENT_RUNS_LIMIT).map((one) => lastRunRow(one, ctx?.tasks) as RoutineLastRun)
      : lastRun === null
        ? []
        : lastRun === "unknown"
          ? undefined
          : [lastRun];
  return {
    id: r.id,
    name: r.name || t("rt.untitled"),
    when: r.when || t("rt.whenUnknown"),
    action: ACTION_KINDS.find((kind) => kind === r.action) ?? null,
    asksFirst: r.asksFirst,
    enabled: !r.paused,
    next: !r.paused && !pausedWithEveryone && r.next !== null ? r.next / 1000 : null,
    timeZone: r.timeZone,
    removable: true,
    nightReplies: r.allowance && { from: r.allowance.from, to: r.allowance.to, timeZone: r.allowance.timeZone, since: r.allowance.grantedAt / 1000 },
    nightRepliesAllowable: r.allowable,
    nightWindow: r.allowable ? windowOf(r.trigger) : null,
    lastRun,
    ...(recentRuns !== undefined ? { recentRuns } : {}),
    member: r.member || null,
    pausedReason: r.paused && r.pausedReason ? r.pausedReason : null,
    pausedWithEveryone,
    waitingForYou: routineWaitingForYou(r, ctx?.waitingTasks),
    allowanceOffer: r.allowanceOffer,
    ...(r.createId ? { createId: r.createId } : {}),
  };
}

/** A run as the protocol says one, in seconds, from the API's in ms; null and "unknown" kept as they are, since they mean different
 *  things on the page (never ran, and could not be read). */
export function lastRunRow(run: TeamRun | null | "unknown", tasks?: readonly ShopTask[]): RoutineLastRun | null | "unknown" {
  if (run === null || run === "unknown") return run;
  const progress = runProgressOf(run, tasks);
  return { status: run.status, at: run.instant / 1000, reason: run.reason, job: run.taskId, ...(progress ? { progress } : {}) };
}

/** The two times of a window trigger as the API sent it, or null for any other shape: the page then offers no switch whose words it
 *  could not complete. */
function windowOf(trigger: unknown): { from: string; to: string } | null {
  const w = trigger as { kind?: unknown; from?: unknown; to?: unknown } | null;
  return w && w.kind === "window" && typeof w.from === "string" && typeof w.to === "string" ? { from: w.from, to: w.to } : null;
}

/** The team's routines, in the order they were made, then every other schedule of the shop as a routine, in the order the
 *  API sent them. The API's next run is exact, and a routine or schedule that is switched off has none, whatever the API
 *  still names. */
export function shopRoutines(snapshot: ShopSnapshot): RoutineRow[] {
  const ctx: RoutineRowContext = {
    teamPaused: snapshot.team?.paused === true,
    waitingTasks: new Set(snapshot.approvals.filter(isAsk).map((a) => a.taskId)),
    tasks: snapshot.tasks,
  };
  return [...(snapshot.routines ?? []).map((r) => teamRoutineRow(r, ctx)), ...scheduleRows(snapshot)];
}

function scheduleRows(snapshot: ShopSnapshot): RoutineRow[] {
  return snapshot.schedules.map((s) => ({
    id: s.id,
    name: s.name || t("rt.untitled"),
    when: whenOf(s),
    action: null,
    asksFirst: null,
    enabled: s.enabled,
    next: s.enabled && s.nextFire !== null ? s.nextFire / 1000 : null,
    timeZone: s.timeZone,
    // no session may change a schedule, so the owner is not offered to remove one
    removable: false,
    // a schedule says nothing of replies, so no switch is offered for it
    nightReplies: null,
    nightRepliesAllowable: false,
    nightWindow: null,
    allowanceOffer: false,
  }));
}
