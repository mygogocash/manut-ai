// A workflow's runs (item 77b): when each started, which step it reached and how it ended, kept on this computer
// (`localStorage` `manut.workflows.runs`) like the other per-computer records, and bounded. Each workflow keeps its newest
// RUNS_KEPT runs that did something, and its newest skipped runs up to Settings › Workflows' "Skipped runs kept" (T3 Code's
// Labs setting of the same name). A run still going is never dropped. A record that cannot be read is left out, never an error.
import { maskSecrets } from "../lib/secrets";
import { isHookEvent, type HookEvent } from "./hooks";
import type { ProjectWhy } from "./host";
import type { SkipWhy } from "./schedule";

/** How many runs that did something each workflow keeps. */
export const RUNS_KEPT = 20;
/** A reason's words from the agent are cut to this many characters (after any key in them is hidden). */
export const DETAIL_MAX = 300;

/** Why a run ended that was not done. */
export type EndWhy =
  /** the agent is not installed, is turned off on Settings › Providers, or has no chat here */
  | "agent"
  /** the lane could not start (the folder, the agent's start) */
  | "start"
  /** the next step could not be handed to the agent */
  | "send"
  /** a step's turn failed */
  | "turn"
  /** the agent ended in the middle */
  | "ended"
  /** the person stopped the turn */
  | "interrupted"
  /** the person asked the run to stop after its step */
  | "person"
  /** Workflows was turned off, so the run stopped after its step */
  | "off"
  /** the lane was closed */
  | "closed_lane"
  /** item 273: the person pressed End the run at one of its ask steps */
  | "asked"
  /** the app closed while it ran, and the run could not go on after it opened again (item 272: Workflows off, an old record, or
   *  its lane did not come back running) */
  | "app_closed"
  /** item 272: the app closed during a step that had asked before doing something, so that step is not sent again */
  | "resume_asked"
  /** item 272: the app closed during a step while the terminal helper kept its lane, so whether the step finished is not known
   *  and it is not sent again */
  | "resume_unsure";

/** Why a run did not start (item 91): it is kept as skipped, with this reason. */
export type BlockWhy =
  /** the person never allowed this file: a new file, a renamed one, or one that took over another workflow's name */
  | "not_allowed"
  /** the file is not the text the person allowed */
  | "changed"
  /** the project is not a folder a run may start in now (host.ts, src-tauri/src/workflows.rs `project`) */
  | ProjectWhy
  /** the project's real path is not the one allowed */
  | "moved"
  /** no lane of its own could be made in the project (no branch and folder), so the agent was never started */
  | "no_lane"
  /** item 114: the run started with nobody there, and the project's own git config names a program for git to run or another
   *  address to fetch from (the setting is the run's `detail`), so no lane was made and nothing ran */
  | "config"
  /** item 109: a webhook's delivery came for a workflow whose allowed file does not start on that event */
  | "event"
  /** item 109: a webhook's delivery came for a workflow whose file is not in the folder, or is not a workflow now */
  | "unreadable"
  /** item 109: the person stopped the webhook's address while its delivery waited to start, so nothing started */
  | "withdrawn"
  /** item 235: the project's folder was not, as the lane was made, the folder the run checked (a link put in its place), so the
   *  shell made no lane and nothing ran */
  | "swapped";

export type RunState = "running" | "done" | "failed" | "stopped" | "skipped";

export interface RunRec {
  id: string;
  /** the workflow's file */
  file: string;
  /** its name when it ran */
  name: string;
  /** who started it: a person's press, the clock, or a webhook's delivery (item 109) */
  by: "person" | "schedule" | "webhook";
  /** item 109: the event of the delivery that started it, or that was kept as skipped */
  event?: HookEvent;
  /** when it started, or (skipped) when it was due; ms */
  at: number;
  /** the time it was due, for a run the schedule started or skipped */
  due?: number;
  /** how many steps the workflow had */
  steps: number;
  /** the step it reached, 1-based (0: none sent) */
  reached: number;
  state: RunState;
  why?: EndWhy | SkipWhy | BlockWhy;
  /** the agent's own words for a failure, keys hidden and cut */
  detail?: string;
  /** the lane's session, while the app knows it */
  session?: string;
  ended?: number;
  /** item 272: the digest of the allowed file the run started from, so a run is picked up after a restart only from that text */
  digest?: string;
  /** item 272: how many steps ended done. A step reached but not done was in flight. */
  done?: number;
  /** item 272: the 1-based step in which the agent first asked before doing something. Written in the task the ask arrives in,
   *  before the person, or Kit's dial after it reads the saved changes or the git settings, can answer it, so a step that may have
   *  sent, posted or paid is known to have asked even if the app closes at once; an answer the dial gives at once goes a moment
   *  earlier in that same task (item 272c's decisions). Item 272c: an ask Kit reads as a read inside the lane (askVerdict.ts),
   *  which sends, posts and pays nothing, is not counted. */
  asked?: number;
  /** item 272: the person pressed Stop after this step while the run went. Kept with the run, so a restart in the middle of that
   *  step ends the run when it ends, as the person asked, and does not send the next. */
  stop?: "person" | "off";
  /** item 272: how many times the run went on after the app opened again */
  resumed?: number;
}

const STATES: readonly RunState[] = ["running", "done", "failed", "stopped", "skipped"];
const WHYS: readonly string[] = ["agent", "start", "send", "turn", "ended", "interrupted", "person", "off", "closed_lane", "app_closed", "resume_asked", "resume_unsure", "closed", "asleep", "busy", "not_allowed", "changed", "missing", "link", "too_broad", "app_folder", "not_repo", "no_git", "unchecked", "moved", "no_lane", "config", "event", "unreadable", "withdrawn", "swapped", "asked"];
const BY: readonly string[] = ["person", "schedule", "webhook"];
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const short = (v: unknown, max: number): string | undefined => (typeof v === "string" && v && v.length <= max ? v : undefined);

/** A reason's words as the history keeps them: any key hidden by the app's one masker, then cut, so a cut never leaves part of
 *  a key the masker could not know. */
export const detailOf = (text: string): string => {
  const masked = maskSecrets(text.replace(/\s+/g, " ").trim());
  return masked.length > DETAIL_MAX ? `${masked.slice(0, DETAIL_MAX - 1)}…` : masked;
};

function parseRun(v: unknown): RunRec | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const id = short(o.id, 64);
  const file = short(o.file, 100);
  const name = short(o.name, 200);
  if (!id || !file || !name || !BY.includes(o.by as string) || !num(o.at) || !num(o.steps) || !num(o.reached)) return null;
  if (!STATES.includes(o.state as RunState)) return null;
  const r: RunRec = { id, file, name, by: o.by as RunRec["by"], at: o.at, steps: o.steps, reached: o.reached, state: o.state as RunState };
  if (r.by === "webhook" && isHookEvent(o.event)) r.event = o.event;
  if (num(o.due)) r.due = o.due;
  if (typeof o.why === "string" && WHYS.includes(o.why)) r.why = o.why as RunRec["why"];
  const detail = short(o.detail, DETAIL_MAX + 1);
  if (detail) r.detail = detail;
  const session = short(o.session, 16);
  if (session) r.session = session;
  if (num(o.ended)) r.ended = o.ended;
  if (typeof o.digest === "string" && /^[0-9a-f]{64}$/.test(o.digest)) r.digest = o.digest;
  const count = (v: unknown): v is number => num(v) && Number.isInteger(v) && v >= 0 && v <= r.steps;
  if (count(o.done)) r.done = o.done;
  if (count(o.asked) && (o.asked as number) > 0) r.asked = o.asked as number;
  if (o.stop === "person" || o.stop === "off") r.stop = o.stop;
  if (num(o.resumed) && Number.isInteger(o.resumed) && o.resumed > 0) r.resumed = o.resumed;
  return r;
}

/** The saved runs, newest first; what cannot be read is left out. */
export function parseRuns(text: string | null): RunRec[] {
  try {
    const v: unknown = text ? JSON.parse(text) : [];
    return Array.isArray(v) ? v.map(parseRun).filter((r): r is RunRec => !!r).sort((a, b) => b.at - a.at) : [];
  } catch {
    return [];
  }
}

/** The runs kept: for each workflow, the newest RUNS_KEPT that did something and the newest `skippedKept` skipped ones, and every
 *  run still going. Newest first. */
export function keepRuns(list: readonly RunRec[], skippedKept: number): RunRec[] {
  const sorted = [...list].sort((a, b) => b.at - a.at);
  const done = new Map<string, number>();
  const skipped = new Map<string, number>();
  return sorted.filter((r) => {
    if (r.state === "running") return true;
    const seen = r.state === "skipped" ? skipped : done;
    const n = seen.get(r.file) ?? 0;
    seen.set(r.file, n + 1);
    return n < (r.state === "skipped" ? skippedKept : RUNS_KEPT);
  });
}

/** Item 272: whether a run an earlier run of the app left going could go on now. It needs its lane's session, the digest of the
 *  file it started from and its count of finished steps; a record from before item 272 has no count, so where it stood is not
 *  known and it is settled as before. */
export const resumable = (r: RunRec): boolean => r.state === "running" && !!r.session && !!r.digest && r.done !== undefined && r.reached > 0 && r.reached <= r.steps;

/** Runs saved as still going by an earlier run of the app that cannot go on (`resumable`): it closed while they ran, so they
 *  ended then. `all`: every run still going, as when Workflows is off. `barred`: ids of runs whose step asked but whose `asked`
 *  marker the storage would not keep; such a run ends `resume_asked` however its stored record reads. */
export function settleLeftovers(list: readonly RunRec[], now: number, all = true, barred: ReadonlySet<string> = new Set()): RunRec[] {
  return list.map((r) => {
    if (r.state !== "running") return r;
    if (barred.has(r.id)) return { ...r, state: "stopped", why: "resume_asked", ended: now };
    return all || !resumable(r) ? { ...r, state: "stopped", why: "app_closed", ended: now } : r;
  });
}

/** What a resumed run does once its lane is running again (item 272). `step` is 0-based. */
export type ResumePlan = { go: "wait"; step: number } | { go: "send"; step: number } | { go: "done" } | { go: "end"; why: EndWhy };

/**
 * Where a run picks up after the app opened again (item 272), given its lane as it is now: `turn`, a turn of it still running;
 * `kept`, the terminal helper kept its agent going while the app was closed (item 153h).
 *
 * The rule that settles it is the one promise: a step that sends, posts or pays is never run twice. Every such action goes
 * through an ask first (CLAUDE.md, "Approvals settle once"), and a workflow's lane asks before every change (item 89), so a step
 * whose turn never asked did nothing public and can be sent again. A step that did ask may have acted, and is not. An ask Kit
 * reads as a read inside the lane is not counted as one (item 272c, askVerdict.ts): by Kit's rules such a read may look something
 * up on the project's host or registry, read the machine's state or one of git's settings, and judges a shell command's paths by
 * their text, but it sends, posts and pays nothing, so a step whose only asks were such reads is planned as one that never asked.
 * A check (the tests) still counts, since Kit reads it as a check, which runs the project's code.
 *
 * - A turn still running is the step itself, kept going by the helper: the run waits for its end as before the restart.
 * - The last step sent had ended done: the next one goes, which is the run's last finished step and no further.
 * - The step sent had not ended and had asked: the run ends, `resume_asked`, and the person decides.
 * - The step sent had not ended in a lane the helper kept: it may have finished or asked while the app was closed, which the app
 *   did not see, so the run ends, `resume_unsure`.
 * - Otherwise the step had not ended and never asked: it is sent again.
 */
export function resumePlan(r: RunRec, lane: { turn: boolean; kept: boolean }): ResumePlan {
  const done = r.done ?? 0;
  if (done >= r.steps) return { go: "done" };
  if (lane.turn) return { go: "wait", step: r.reached - 1 };
  if (r.reached <= done) return { go: "send", step: done };
  if (r.asked === r.reached) return { go: "end", why: "resume_asked" };
  if (lane.kept) return { go: "end", why: "resume_unsure" };
  return { go: "send", step: r.reached - 1 };
}

/** Item 272b: whether the person may choose to go on from the step after one the run did not send again. The run ended
 *  `resume_asked` or `resume_unsure`, so a step was left unsent on purpose; it is never sent again, and the run goes on from the
 *  step after it. Needs its lane's session and the digest, as `resumable` does, and a step after the one left. */
export const canGoOn = (r: RunRec): boolean =>
  r.state === "stopped" && (r.why === "resume_asked" || r.why === "resume_unsure") && !!r.session && !!r.digest && r.reached > 0 && r.reached < r.steps;
