// How the thread says a turn ended before its answer was whole (the flow's "Watch a turn run, queue, stop", item 324). A turn the
// person stopped says so in one quiet line, and says what had already gone out; a turn that failed halfway says why, with one way
// forward. This file only finds those turns and the words they get; Timeline draws them. It never sends or approves anything: Try
// again hands the person's last message back to the very send a typed message takes (regenerate.ts), so an approval it leads to
// is asked as ever.
import type { TimelineItem } from "../../state/store";
import { t } from "../../i18n";

export interface TurnEnd {
  kind: "stopped" | "failed";
  /** Asks the person allowed while the turn ran. Every path that sends, posts, pays or deletes goes through one, so these are the
   *  actions that had gone out before the stop: Stop finishes a send already approved and starts nothing after it. */
  allowed: number;
  /** A failure's own words, when the runtime gave any. */
  why?: string;
  /** Some of the answer's words were kept (the row above carries the mark). */
  kept: boolean;
  /** A failed turn that is the chat's last and kept none of its words: the person's message, to send again as it stands. Absent when
   *  it cannot be (it carried files, failed to send, or was held), and when words were kept, since the answer row above then offers
   *  the same Try again and two of them would be one too many. A stopped turn gets none here for the same reason, or because the
   *  person stopped it and asked for nothing more. */
  retry?: string;
}

/** The person's message, when it can be sent again as it stands (the same tests regenerate.ts holds it to), else undefined. */
function repeatText(it: TimelineItem): string | undefined {
  if (it.kind !== "user") return undefined;
  return it.error || it.wait || it.held || it.steered || it.steerUnknown || it.files?.length || !it.text.trim() ? undefined : it.text;
}

/** A message the person typed while a turn ran and that waits for a later one (held in manut, queued or dropped), or a steer that got no
 *  answer. It is put in the list the moment it is typed, so it sits among the running turn's rows, but it starts no turn of its own. */
const waiting = (it: TimelineItem) => it.kind === "user" && !!(it.held || it.wait || it.steered || it.steerUnknown);

/** Each finished turn that was stopped or failed, by the id of the last row of that turn, where its line goes. A turn's rows are
 *  those after its activity row up to the person's next message or the next turn, not counting a message that only waits: the asks
 *  and the words after one were still this turn's. The line goes after the last of them that is not the person's own. */
export function turnEnds(items: readonly TimelineItem[]): Map<string, TurnEnd> {
  const out = new Map<string, TurnEnd>();
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (a.kind !== "activity") continue;
    const outcome = a.turn.outcome;
    if (outcome !== "interrupted" && outcome !== "error") continue;
    let j = i + 1;
    while (j < items.length && items[j].kind !== "activity" && !(items[j].kind === "user" && !waiting(items[j]))) j += 1;
    let allowed = 0;
    let kept = false;
    // the turn's own last row: the activity row itself when nothing but the person's waiting messages follows it
    let end = i;
    for (let k = i + 1; k < j; k++) {
      const it = items[k];
      if (it.kind === "user") continue;
      end = k;
      if (it.kind === "approval" && it.resolved && it.resolved !== "deny" && !it.expired) allowed += 1;
      if (it.kind === "assistant" && it.partial) kept = true;
    }
    const why = a.turn.error?.trim();
    // A turn cut short that carries a reason of its own was not stopped by the person: the connection went (state/reducer.ts, the `conn`
    // case ends what ran as interrupted with "Connection lost"). The app cannot say what the runtime did meanwhile, so it must not say
    // "You stopped this turn. Nothing was sent."; it reads as a turn that did not finish, with its reason.
    const failed = outcome === "error" || !!why;
    // the chat's last turn: nothing of the person's, waiting or not, and no turn, comes after it
    const last = !items.slice(i + 1).some((it) => it.kind === "user" || it.kind === "activity");
    let retry: string | undefined;
    // Only a turn that failed outright can be sent again from here: one that was lost from view may still be running, and a second
    // send would start another.
    if (outcome === "error" && last && !kept) {
      for (let p = i - 1; p >= 0; p--) {
        if (items[p].kind !== "user") continue;
        retry = repeatText(items[p]);
        break;
      }
    }
    out.set(items[end].id, { kind: failed ? "failed" : "stopped", allowed, kept, ...(why ? { why } : {}), ...(retry ? { retry } : {}) });
  }
  return out;
}

/** What a thread has told a screen reader of how its turns ended: the chat it is for, whether that chat's history had arrived when it
 *  last looked, and the turns already said or already history. */
export interface Heard {
  chat: string;
  loaded: boolean;
  ids: ReadonlySet<string>;
}

/** The start for a chat as it opens: every ending in the rows already there is history. */
export const startHeard = (chat: string, loaded: boolean, ends: ReadonlyMap<string, TurnEnd>): Heard => ({ chat, loaded, ids: new Set(ends.keys()) });

/** Looks at a thread's endings once more: which are to be said now, and what has been heard. A turn that ended before the person came
 *  is history, and so is one in the history that arrives after they came (`loaded`), so those are marked as heard and not said; nothing
 *  is said while the history is still being read. Only an ending that comes while the person is here is said, and once. */
export function hearEnds(heard: Heard, chat: string, loaded: boolean, ends: ReadonlyMap<string, TurnEnd>): { heard: Heard; say: TurnEnd[] } {
  const base = heard.chat === chat ? heard : startHeard(chat, loaded, ends);
  const ids = new Set(base.ids);
  const say: TurnEnd[] = [];
  if (loaded && !base.loaded) {
    for (const id of ends.keys()) ids.add(id);
  } else if (loaded) {
    for (const [id, end] of ends) {
      if (ids.has(id)) continue;
      ids.add(id);
      say.push(end);
    }
  }
  return { heard: { chat, loaded, ids }, say };
}

/** What the line says. A member's chat says "Nothing was sent" when nothing was; a coding chat's agent can also change files and
 *  run commands in modes that never ask, so there the line says only what the asks show. */
export function endWords(e: TurnEnd, member: boolean): string {
  if (e.kind === "stopped") {
    if (e.allowed > 0) return t(e.allowed === 1 ? "ans.stopSent1" : "ans.stopSent", { n: e.allowed });
    return t(member ? "ans.stopNone" : "ans.stopPlain");
  }
  if (e.kept) return e.why ? t("ans.failHalf", { why: e.why }) : t("ans.failHalfPlain");
  return e.why ? t("ans.failNone", { why: e.why }) : t("ans.failNonePlain");
}
