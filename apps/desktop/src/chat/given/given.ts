// What the line in a chat with Manut says of a job that was given to a member of the team there (item 383c3a; docs/design/team-first, step 4),
// apart from how it is drawn (GivenLine.tsx) and where it is read (useGiven.tsx). The chat keeps which job and whom it was given to, and
// nothing of how it went (docs/pilot-api.md, "In a chat with Manut"), so this reads the job as the runtime lists it now, and says no more than
// that:
//
// - A job nobody can see just now (no connection, a server in trouble, a list that could not be read) is not said to go on. How one ended
//   stays said, since that no longer changes by itself.
// - A job the list does not have is getting started only while the line is new. An old one is past the end of the list, and the line then
//   says who was asked, which is all that is known.
// - "Nothing was sent" is said only where the runtime is certain of it (`JobRow.unsent`).
import type { FaceState } from "@manut/faces";
import type { BackgroundStopStatus } from "../../canvas/stopQueue";
import type { Key } from "../../i18n";
import { BUDDY } from "../../lib/lead";
import type { JobRow, JobStage } from "../../runtime/mission";
import type { GivenItem } from "../../state/store";

/** How long after a request was given out its job may be missing from the list and still be on its way there: the start of one goes on for up to
 *  half a minute (docs/pilot-api.md, `POST /v1/chat/jobs`), and the runtime may answer from a read that is some seconds old. */
export const STARTING_MS = 120_000;
/** How long a job that goes on is read again every few seconds. Past it the runtime's own read, about once a minute, says how it went. */
export const WATCHED_MS = 600_000;
/** How soon after an answer the list is read again while a job of the chat's goes on, as the canvas does for the job it shows. */
export const GIVEN_REREAD_MS = 5_000;

/** The stages in which a job moves by itself: someone works on it, or a yes of the person's is being carried out. */
type Moving = "working" | "approved";
type AtRest = Exclude<JobStage, Moving>;
const moves = (stage: JobStage): stage is Moving => stage === "working" || stage === "approved";

/** Where the line's button leads: the work beside the chat, what waits for the person, the draft, or how it went. */
export type GivenWay = "watch" | "look" | "draft" | "steps" | "why";

export interface GivenNow {
  /** who does it, or did */
  readonly who: string;
  /** the sentence, which may name {who} */
  readonly say: Key;
  /** the mark before it: work under way, something that needs the person, or something that went wrong */
  readonly dot: "run" | "ask" | "bad" | null;
  /** the member's face beside it; null shows it at rest, with nothing said of what they do */
  readonly face: FaceState | null;
  /** since when it goes on, in ms, for the clock */
  readonly since: number | null;
  /** how long it took, in seconds */
  readonly took: number | null;
  readonly way: GivenWay | null;
  /** it goes on, so a person who may stop the team's jobs is offered Stop */
  readonly stops: boolean;
  /** How the job stands, for what is said aloud (`hearGiven`): it goes on, or the stage it rests in. Null while that is not known, and for a
   *  Stop whose answer the list does not show yet, which the person who pressed it is told of where they pressed it. */
  readonly mark: "goes" | AtRest | null;
}

type Line = Pick<GivenItem, "member" | "ts">;

const isNew = (line: Line, nowMs: number): boolean => nowMs - line.ts * 1000 < STARTING_MS;

/** What is said of a job at rest, by its stage. A stopped one is said apart, by whether anything went out. */
const REST: Record<Exclude<AtRest, "cancelled">, Pick<GivenNow, "say" | "dot" | "face" | "way">> = {
  proposed: { say: "given.asks", dot: "ask", face: "ask", way: "look" },
  paused: { say: "canvas.tag.paused", dot: null, face: "paused", way: "steps" },
  drafted: { say: "given.drafted", dot: null, face: "done", way: "draft" },
  checked: { say: "given.done", dot: null, face: "done", way: "steps" },
  sent: { say: "job.step.sent", dot: null, face: "done", way: "steps" },
  partly: { say: "job.step.partly", dot: null, face: "idle", way: "steps" },
  failed: { say: "given.failed", dot: "bad", face: "idle", way: "why" },
  unconfirmed: { say: "given.unconfirmed", dot: "ask", face: "idle", way: "steps" },
};

/** What the line says now, or null when there is nothing to say but who was asked. `row` is the job as the list has it, `unseen` that the list
 *  cannot be told for how things are now, and `answered` how a Stop was answered that the list does not show yet. */
export function givenNow(o: { line: Line; row: JobRow | undefined; unseen: boolean; answered: "stopped" | "already" | null; nowMs: number }): GivenNow | null {
  const { line, row } = o;
  // The runtime lists a job under Manut until a run of it has begun, and Manut does none of the work itself.
  const begun = row !== undefined && row.bot !== BUDDY;
  const none = { who: begun ? row.bot : line.member, since: null, took: null, stops: false, mark: null };
  // A job whose finished runs older than 30 days were pruned on the service (item 383h): show plain status copy with no clock or Stop.
  if (row?.historyPruned) {
    return { ...none, say: "given.pruned", dot: null, face: null, way: null };
  }
  if (!row || moves(row.stage)) {
    if (row ? row.older : !isNew(line, o.nowMs)) return null;
    const way = row ? "watch" : null;
    const stops = row?.stage === "working";
    if (o.answered) return { ...none, say: o.answered === "already" ? "job.stopAlready" : "canvas.tag.stopped", dot: null, face: "idle", way: "steps" };
    if (o.unseen) return { ...none, say: "given.lost", dot: null, face: null, way, stops };
    return { ...none, say: begun ? "given.working" : "canvas.starting", dot: "run", face: "work", since: begun ? row.at * 1000 : null, way, stops, mark: "goes" };
  }
  const { stage } = row;
  // Read by Show older, it is told as it stood then: whether it still waits or is held is not known.
  if (row.older && (stage === "proposed" || stage === "paused")) return null;
  const took = stage === "proposed" || stage === "paused" ? null : (row.tookSeconds ?? null);
  if (stage === "cancelled") return { ...none, say: row.unsent ? "given.stopped" : "canvas.tag.stopped", dot: null, face: "idle", way: "steps", took, mark: stage };
  return { ...none, ...REST[stage], took, mark: stage };
}

/** Whether the list is worth reading again in a moment for this line: its job goes on, or has yet to be listed. `failed` is that the newest
 *  read of the list failed: the line then says that the work cannot be seen, which only another read takes back, however long it goes on. */
export function worthReading(line: Line, row: JobRow | undefined, failed: boolean, nowMs: number): boolean {
  if (!row) return isNew(line, nowMs);
  if (row.historyPruned) return false;
  return !row.older && moves(row.stage) && (failed || nowMs - row.at * 1000 < WATCHED_MS);
}

/** How a Stop of the person's stands until it is answered: on its way, kept until the app reaches its runtime again, waiting for its second
 *  try or in it, or refused twice. */
export type StopNow = { readonly kind: "going" | "kept" | "retrying" } | { readonly kind: "failed"; readonly error: string };

/** The Stop of one job, from what the app keeps of it (canvas/stopQueue.ts). */
export function stopNow(o: { kept: boolean; going: boolean; status: BackgroundStopStatus | null }): StopNow | null {
  if (o.kept) return { kind: "kept" };
  if (o.status?.kind === "retrying") return { kind: "retrying" };
  if (o.going) return { kind: "going" };
  return o.status?.kind === "error" ? { kind: "failed", error: o.status.message } : null;
}

/** What there is to hear of one line now. `fresh` is a line that came as the answer to a message sent since the app was started
 *  (`GivenItem.fresh`). `quiet` is a line whose job is open in the canvas, which tells of its Stop itself. */
export interface GivenTold {
  readonly id: string;
  readonly fresh: boolean;
  readonly mark: GivenNow["mark"];
  readonly stop: StopNow["kind"] | null;
  readonly quiet: boolean;
}

/** What a chat's lines have told a screen reader: the chat, whether its lines have been looked at yet, and for each line the last that was known
 *  of its job and of a Stop of it. */
export interface HeardGiven {
  readonly chat: string;
  readonly looked: boolean;
  readonly lines: ReadonlyMap<string, Pick<GivenTold, "mark" | "stop">>;
}

export const startGiven = (chat: string): HeardGiven => ({ chat, looked: false, lines: new Map() });

/** One thing to say of a line: whom the request went to, how its job stands now, or what became of a Stop. */
export interface GivenSay {
  readonly id: string;
  readonly of: "to" | "now" | "stop";
}

/** Looks at a chat's lines once more: what is to be said now, and what has been heard. How things stood when the chat was opened, or when a line
 *  came, is not said: only what changes while the person is there is, once each time, and all that changed at one moment together. While
 *  nothing is known of a job (`mark` is null) what was known before stays, so losing sight of it and seeing it as it was says nothing.
 *
 *  A line that comes as the answer to what the person sent is such a change, since nobody answers them in words. One that was there at the first
 *  look came while they were elsewhere, and is there to read. */
export function hearGiven(was: HeardGiven, chat: string, now: readonly GivenTold[]): { heard: HeardGiven; say: GivenSay[] } {
  const { looked, lines: before } = was.chat === chat ? was : startGiven(chat);
  const lines = new Map<string, Pick<GivenTold, "mark" | "stop">>();
  const say: GivenSay[] = [];
  for (const { id, fresh, mark, stop, quiet } of now) {
    const last = before.get(id);
    lines.set(id, { mark: mark ?? last?.mark ?? null, stop });
    if (!last) {
      if (fresh && looked) say.push({ id, of: "to" });
      continue;
    }
    if (mark !== null && last.mark !== null && mark !== last.mark) say.push({ id, of: "now" });
    if (stop !== null && stop !== "going" && stop !== last.stop && !quiet) say.push({ id, of: "stop" });
  }
  return { heard: { chat, looked: true, lines }, say };
}
