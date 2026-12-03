// The iPhone app's Live Activity (item 242, docs/remote-access.md, "The Live Activity"): what the Mac tells the relay, and
// when.
//
// - What. Two counts, from the same states the phone's list shows (project.ts `chatState`): how many chats need the
//   person (an ask is open) and how many are working (and need nobody). Never a title, a step or anything a chat says;
//   the relay turns them into a status word and the two counts (apps/api/src/live-activity.ts).
// - To whom. Only while some paired phone gave this Mac Live Activity tokens (push.ts), and only to the relay
//   (link.ts `activity`), so a Mac whose phones never asked for the activity tells the relay nothing.
// - When (`LivePlan`). When the counts change, at most every `LIVE_GAP_MS`; while work goes on, again every
//   `LIVE_BEAT_MS` even with no change, so the activity's stale date (15 minutes, the relay's) moves on while the Mac is
//   there and runs out when it is not; once both counts are zero, once, which ends the activity, and then nothing until
//   they change. A phone that hands the Mac a new activity token is sent the counts at once (`force`), so an activity
//   started by push shows the counts of now as soon as its token comes.
// - Again (`refused`). Counts the relay did not take (`activity_limit`), or whose push did not go out
//   (`activity_failed`), count as not sent: nothing goes for `LIVE_RETRY_MS`, and then the counts of then go, so an end
//   that did not reach the phone is sent once more.
import { type ChatSource, chatState } from "./project";

/** The least time between two counts sent for a change. The relay allows 240 an hour (`RelayObject.activitiesPerHour`),
 *  and this keeps the Mac under it with the beat beside. */
export const LIVE_GAP_MS = 15_000;
/** How often the counts go again while work goes on, inside the relay's 15-minute stale date. */
export const LIVE_BEAT_MS = 10 * 60_000;
/** How long counts the relay refused wait before they go again: inside the stale date, so one refusal does not leave the
 *  activity out of date, and long enough that a relay whose hour is spent, or an APNs that is down, hears at most twelve
 *  an hour. */
export const LIVE_RETRY_MS = 5 * 60_000;
/** The relay's highest count, which the widget shows at most. */
export const MAX_LIVE_COUNT = 999;

export type LiveCounts = { readonly needsYou: number; readonly working: number };

/** The counts of the chats now, each chat in one of them at most, as its row's state says. */
export function liveCounts(chats: readonly ChatSource[]): LiveCounts {
  let needsYou = 0;
  let working = 0;
  for (const chat of chats) {
    const state = chatState(chat);
    if (state === "needs_you") needsYou++;
    else if (state === "working") working++;
  }
  return { needsYou: Math.min(needsYou, MAX_LIVE_COUNT), working: Math.min(working, MAX_LIVE_COUNT) };
}

const sameCounts = (a: LiveCounts, b: LiveCounts) => a.needsYou === b.needsYou && a.working === b.working;
const isDone = (counts: LiveCounts) => counts.needsYou === 0 && counts.working === 0;

/** What the plan says of the counts now: send them now, and when to ask again, in milliseconds from now (null for not
 *  until something changes). */
export type LiveDecision = { readonly send: boolean; readonly wait: number | null };

/** Which counts the Mac last sent the relay, and when. */
export class LivePlan {
  #sent: LiveCounts | null = null;
  #at = Number.NEGATIVE_INFINITY;
  #retryAt = Number.NEGATIVE_INFINITY;
  #forced = false;

  /** Whether to send `counts` at `now`. Counts never sent are sent at once, even when nothing works: an activity a
   *  phone still shows from before this Mac's restart then ends. A `force` holds until a send goes, so a new activity
   *  token that came while the relay was away still gets the counts of then once it is back, done or not. After a
   *  refusal nothing goes until its wait is over, a forced send included, since the relay would refuse that too. */
  consider(counts: LiveCounts, now: number, force = false): LiveDecision {
    if (force) this.#forced = true;
    if (now < this.#retryAt) return { send: false, wait: this.#retryAt - now };
    const since = now - this.#at;
    if (this.#forced || this.#sent === null) return { send: true, wait: null };
    if (!sameCounts(counts, this.#sent)) return since >= LIVE_GAP_MS ? { send: true, wait: null } : { send: false, wait: LIVE_GAP_MS - since };
    if (isDone(counts)) return { send: false, wait: null };
    return since >= LIVE_BEAT_MS ? { send: true, wait: null } : { send: false, wait: LIVE_BEAT_MS - since };
  }

  /** The relay took `counts` at `now`; the next beat is counted from here. */
  sent(counts: LiveCounts, now: number): void {
    this.#sent = counts;
    this.#at = now;
    this.#forced = false;
  }

  /** When the next look is due after a send: the beat while work goes on, none once it is done. */
  after(counts: LiveCounts): number | null {
    return isDone(counts) ? null : LIVE_BEAT_MS;
  }

  /** The relay refused the last counts, or their push did not go out, at `now`: they count as not sent, and the counts
   *  of then go `LIVE_RETRY_MS` on. */
  refused(now: number): void {
    this.#sent = null;
    this.#retryAt = now + LIVE_RETRY_MS;
  }

  /** Forgets what was sent, so the next counts go at once (the switch turned off and on). */
  reset(): void {
    this.#sent = null;
    this.#at = Number.NEGATIVE_INFINITY;
    this.#retryAt = Number.NEGATIVE_INFINITY;
    this.#forced = false;
  }
}
