import { APPROVAL_LINK_TTL_MS, type ReplyAction, type RoutineRun, type RoutinesView } from "../../api";

/// How a shop is doing, from what the console can read about its team: whether the team is paused, and how many of its routines'
/// newest runs failed. It is only ever said from a read that answered. A shop whose read has not come back, or could not be
/// read, is `checking`, and never `ok`: a console that guessed a healthy shop would hide the one that is not.
export type Health =
  | { kind: "checking" }
  | { kind: "paused"; since: string | null }
  | { kind: "failed"; count: number }
  | { kind: "ok" };

/// A routine whose newest run failed, with that run.
export type FailedRun = { routineId: string; name: string; run: RoutineRun };

/// A time as milliseconds, or 0 for text that is not a time, so a comparison never sorts on NaN.
function msOf(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/// The routines whose newest run failed, newest first. It is the fact the Routines page shows with a Failed tag, so the two pages
/// agree; a run that failed and was followed by a later one is no longer the newest and is not counted.
export function failedRunsOf(view: RoutinesView): FailedRun[] {
  return view.routines
    .flatMap((routine): FailedRun[] =>
      routine.lastRun?.status === "failed" ? [{ routineId: routine.id, name: routine.name, run: routine.lastRun }] : [])
    .sort((a, b) => msOf(b.run.at) - msOf(a.run.at));
}

/// A paused team is said before failures: it is the state an operator set, and nothing new starts in it whatever failed before.
export function healthOf(view: RoutinesView | null): Health {
  if (view === null) return { kind: "checking" };
  if (view.team.paused) return { kind: "paused", since: view.team.since };
  const count = failedRunsOf(view).length;
  return count > 0 ? { kind: "failed", count } : { kind: "ok" };
}

/// What telling whether a reply waits needs of it: its state and when it was proposed.
type Waits = Pick<ReplyAction, "state" | "proposedAt">;

/// When a reply's approval link stops working: 24 hours after the reply was proposed (`APPROVAL_LINK_TTL_MS`), as an ISO time. The
/// API sets its own time a moment before it records the reply as proposed, so this can be that moment late, never early.
export function linkEndsAt(proposedAt: string): string {
  return new Date(Date.parse(proposedAt) + APPROVAL_LINK_TTL_MS).toISOString();
}

/// The replies waiting for their owner, oldest first, so the one nearest the end of its link is at the top. Waiting is the state the
/// API answered (`proposed`), which it tells by its own clock at the read (a proposed reply whose link has run out reads `expired`). The
/// page's clock does not second-guess it: a browser whose clock is wrong would hide a reply that waits, or keep one that does not, and
/// a reply whose link ran out while the page was open is refused by the API if its card is sent (`reply_not_waiting`), which the row
/// then says. They are the very objects given, so a row drawn from one can tell a newer read of it by its being another object.
export function waitingRepliesOf<T extends Waits>(replies: readonly T[]): T[] {
  return replies.filter((reply) => reply.state === "proposed").sort((a, b) => msOf(a.proposedAt) - msOf(b.proposedAt));
}

/// The replies waiting for their owner: how many, and how long the oldest has waited, the same replies `waitingRepliesOf` lists. Only
/// the state and the time are read; a reply's words never reach this function, so nothing the console draws from it can hold one.
export function waitingOf(replies: readonly Waits[], now: number): { count: number; oldestMs: number | null } {
  const waiting = waitingRepliesOf(replies);
  if (waiting.length === 0) return { count: 0, oldestMs: null };
  return { count: waiting.length, oldestMs: Math.max(0, now - msOf(waiting[0]!.proposedAt)) };
}

/// How long, as the canvas writes it: "under 1 min", "40 min", "5 h", "3 d".
export function ageText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "under 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}
