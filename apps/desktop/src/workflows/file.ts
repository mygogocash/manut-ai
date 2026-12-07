// A workflow file (item 77b), read and checked. A workflow is one JSON file in `~/.manut/workflows/`: a name, the project folder
// it works in, the coding agent, the steps in order (each a message to the agent, plain text) and, optionally, when it runs by
// itself and in which zone. JSON, not T3 Code's TypeScript workflows: a file that is only data runs no code of its own, every
// other file the app keeps is JSON, and the browser reads it with no new parser.
//
//   {
//     "name": "Nightly tests",
//     "project": "/Users/nam/code/shop-site",
//     "agent": "claude",
//     "steps": ["Run the tests and list the ones that fail.", "Fix the failing tests, then run them again."],
//     "schedule": { "kind": "daily", "at": "02:00" },
//     "timeZone": "Asia/Bangkok"
//   }
//
// `webhook` (item 109) names the one event whose delivery may start the workflow, through an address made on its card
// (hooks.ts): "github.pull_request.opened" or "stripe.payment_intent.succeeded". It is part of the file, so it is part of the
// text the person allows: a trigger kept anywhere else could change what starts a workflow without the person reading it.
//
// The schedule is a routine's trigger (`@manut/routine-rules`): every day, chosen days or a day of the month, each at a time,
// checked by that package rather than by a second grammar. Every field is checked, and a file that fails says the first reason
// in plain words; nothing here writes or removes a file (the shell does, only for the form's Save and the card's Rename and
// Delete, each on the exact text the person looked at, src-tauri/src/workflows.rs).
//
// Each workflow carries the digest of its file's exact text (item 91). A run starts only while that digest is the one the person
// allowed (allow.ts), so the steps that run are always the ones they looked at: any change to the file, a space included, is a
// file to look at again.
//
// Item 273: a step may also be one of three objects beside a message (a plain string, as before):
//
//   { "ask": "Look at the list of failing tests. Go on?" }   the run waits until the person presses Go on, or ends it
//   { "wait": 30 }                                            the run waits that many minutes (1 to 1,440) before the next step
//   { "if": "ALL TESTS PASS", "yes": 5, "no": 3 }             the next step is 5 when the agent's last answer holds those words,
//                                                             else 3; a step number, or "end" to end the run as done
//
// `yes` and `no`, not `then` and `else`: an object with a `then` field reads as a promise to anything that awaits it.
//
// A jump only goes forward (to a later step's number) or ends the run, so a run never comes back to a step it has done: every
// run has at most as many steps as the file, and no file can make a loop that keeps an agent working while nobody watches. Step
// 1 is always a message, since it is the lane's first message.
//
// Item 273 too: `level` names how much Kit may do alone in the workflow's lane, one of the dial's three lower levels
// ("asks_every_time", "edits_alone", "edits_and_safe_commands"). Without one the lane asks every time, as before. The lane
// reads its asks at the lower of that level and the project's own dial, never above it (code/kitAsks.ts `workflowLevel`), and
// with no kept rule, so a workflow file can never let Kit do more than the person let it do in that project by hand, and the
// top level, which pushes and deletes alone, is not one a workflow may name.
import { createRoutine, type RoutineRefusal, type Trigger } from "@manut/routine-rules";
import { isWorkflowLevel, type WorkflowLevel } from "./level";
import { sha256Hex } from "../runtime/http/sha256";
import { isHookEvent, type HookEvent } from "./hooks";

/** The file's format version. A file may leave it out. */
const WORKFLOW_VERSION = 1;
/** At most this many steps: a workflow is a short list of messages, not a script. */
export const STEPS_MAX = 20;
/** A step's length cap, in characters. */
export const STEP_MAX = 4000;
/** A wait step's longest wait, in minutes: a day. A longer gap is a schedule's job. */
export const WAIT_MAX = 1440;
/** The words an `if` step looks for: at most this many characters. */
export const IF_MAX = 200;
/** The fields a workflow file may have. Any other is refused by name, so a misspelt `shedule` is not quietly ignored. */
const FIELDS = ["version", "name", "project", "agent", "steps", "schedule", "timeZone", "webhook", "level"] as const;

/** Where an `if` step goes: a step's number (1-based, as the person counts them on the card), or the run's end. */
export type Jump = number | "end";

/** One step of a workflow (item 273). `say` is a message to the agent, the only kind there was before. */
export type Step =
  | { kind: "say"; text: string }
  | { kind: "ask"; text: string }
  | { kind: "wait"; minutes: number }
  | { kind: "if"; has: string; yes: Jump; no: Jump };

type ScheduleTrigger = Extract<Trigger, { kind: "daily" | "weekly" | "monthly" }>;

export interface Workflow {
  /** The file's name in the folder, which is the workflow's id. */
  file: string;
  name: string;
  /** The project's folder, absolute. */
  project: string;
  /** The coding agent's id, as Settings › Providers lists it (`claude`, `codex`, ...). */
  agent: string;
  steps: Step[];
  /** item 273: how much Kit may do alone in its lane, never above the project's own dial; none: it asks every time. */
  level?: WorkflowLevel;
  /** When it runs by itself; none: only when Run now is pressed. */
  schedule?: ScheduleTrigger;
  /** The zone its time is in; none: this computer's. */
  timeZone?: string;
  /** item 109: the event whose delivery may start it, through an address made on its card; none: no webhook starts it. */
  webhook?: HookEvent;
  /** SHA-256 of the file's exact text, as lowercase hex: what the person allows (allow.ts), and what a run is held to. */
  digest: string;
}

/** Why a file is not a workflow. The shell's own reasons come first (src-tauri/src/workflows.rs). */
export type WorkflowWhy =
  | "link"
  | "too_big"
  | "not_text"
  | "unreadable"
  | "file_name"
  | "json"
  | "shape"
  | "version"
  | "field"
  | "name"
  | "project"
  | "agent"
  | "steps"
  | "step"
  | "schedule"
  | "time"
  | "weekdays"
  | "day"
  | "zone"
  /** item 109: `webhook` is not one of the events an address takes */
  | "webhook"
  | "duplicate"
  /** item 91: a character the card cannot show as it is read */
  | "unseen"
  /** item 273: an object step that is not an ask, a wait or an if as file.ts reads them (`detail`: the step's number) */
  | "stepform"
  /** item 273: step 1 is not a message */
  | "first"
  /** item 273: an `if` step's jump is not a later step's number or "end" (`detail`: the step's number) */
  | "jump"
  /** item 273: `level` is not one of the levels a workflow may name */
  | "level";

/** One file of the folder as the page lists it: a workflow, or why it is not one (`detail`: the field, the step's number or the
 *  other file, as the reason's words need it). */
export type WorkflowFile = { file: string; workflow: Workflow } | { file: string; why: WorkflowWhy; detail?: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A character the card cannot show as an agent reads it (item 91): a control other than a line break or a tab, a format
 *  character (zero-width marks and joiners, bidirectional overrides and isolates, the invisible tag letters, a soft hyphen), a
 *  private-use or unassigned code point, or a lone surrogate. A step holding one could say more to the agent than the person
 *  read, so the whole file is refused rather than cleaned: what runs is exactly what was shown. */
const UNSEEN = /(?![\n\t])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}]/u;
/** Whether any text in `v`, at any depth, holds an UNSEEN character. */
const hasUnseen = (v: unknown): boolean =>
  typeof v === "string" ? UNSEEN.test(v) : Array.isArray(v) ? v.some(hasUnseen) : isObject(v) ? Object.values(v).some(hasUnseen) : false;

/** An absolute folder path, written plainly: no control characters and no `..` part, so the project named is the one that is read. */
export function plainFolder(p: unknown): p is string {
  if (typeof p !== "string" || p.length > 1024 || /[\u0000-\u001f]/.test(p)) return false;
  if (!(p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p))) return false;
  const parts = p.split(/[\\/]+/).filter(Boolean);
  // the disk's top is no project
  if (parts.length === 0 || (parts.length === 1 && /^[A-Za-z]:$/.test(parts[0]))) return false;
  return !parts.some((x) => x === ".." || x === ".");
}

const ROUTINE_WHY: Partial<Record<RoutineRefusal, WorkflowWhy>> = {
  invalid_name: "name",
  invalid_trigger: "schedule",
  invalid_time: "time",
  invalid_weekdays: "weekdays",
  invalid_day: "day",
  invalid_time_zone: "zone",
};

/** The first reason routine-rules gives for this name, schedule and zone, as a workflow's reason; null when it takes them. */
function routineWhy(name: string, trigger: unknown, timeZone: string): WorkflowWhy | null {
  const made = createRoutine({ id: "workflow", name, action: "brief", timeZone, trigger: trigger as Trigger });
  return made.ok ? null : (ROUTINE_WHY[made.reason] ?? "schedule");
}

/** A text of 1 to `max` characters once trimmed, or null. */
const textOf = (v: unknown, max: number): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s && s.length <= max ? s : null;
};

/** Whether `keys` are exactly `want`, in any order: an `ask` with a stray `yes` is refused, not half read. */
const exactly = (o: Record<string, unknown>, ...want: string[]) => Object.keys(o).length === want.length && want.every((k) => k in o);

/** Step `i` (0-based) of `count` as written, or null when it is no step, or "jump" when it is an `if` whose jump goes back, to
 *  itself or past the last step. */
function readStep(s: unknown, i: number, count: number): Step | null | "jump" {
  if (typeof s === "string") {
    const text = textOf(s, STEP_MAX);
    return text === null ? null : { kind: "say", text };
  }
  if (!isObject(s)) return null;
  if (exactly(s, "ask")) {
    const text = textOf(s.ask, STEP_MAX);
    return text === null ? null : { kind: "ask", text };
  }
  if (exactly(s, "wait")) {
    const m = s.wait;
    return typeof m === "number" && Number.isInteger(m) && m >= 1 && m <= WAIT_MAX ? { kind: "wait", minutes: m } : null;
  }
  if (exactly(s, "if", "yes", "no")) {
    const has = textOf(s.if, IF_MAX);
    if (has === null) return null;
    // forward only: a later step's number (this step is number i + 1), or the end
    const jump = (j: unknown): Jump | null => (j === "end" ? "end" : typeof j === "number" && Number.isInteger(j) && j > i + 1 && j <= count ? j : null);
    const yes = jump(s.yes);
    const no = jump(s.no);
    return yes === null || no === null ? "jump" : { kind: "if", has, yes, no };
  }
  return null;
}

/** Reads file `file`'s text as a workflow, checking every field. */
export function readWorkflow(file: string, text: string): WorkflowFile {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { file, why: "json" };
  }
  if (!isObject(v)) return { file, why: "shape" };
  const extra = Object.keys(v).find((k) => !(FIELDS as readonly string[]).includes(k));
  if (extra !== undefined) return { file, why: "field", detail: extra.slice(0, 40) };
  if (hasUnseen(v)) return { file, why: "unseen" };
  if (v.version !== undefined && v.version !== WORKFLOW_VERSION) return { file, why: "version" };
  const name = typeof v.name === "string" ? v.name.trim() : "";
  // the name's rule is a routine's (1 to 80 characters): asked of the package with a schedule it always takes
  if (!name || routineWhy(name, { kind: "daily", at: "00:00" }, "UTC") === "name") return { file, why: "name" };
  if (!plainFolder(v.project)) return { file, why: "project" };
  if (typeof v.agent !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(v.agent)) return { file, why: "agent" };
  if (!Array.isArray(v.steps) || v.steps.length === 0 || v.steps.length > STEPS_MAX) return { file, why: "steps" };
  const steps: Step[] = [];
  for (const [i, s] of v.steps.entries()) {
    const step = readStep(s, i, v.steps.length);
    if (step === "jump") return { file, why: "jump", detail: String(i + 1) };
    if (!step) return { file, why: isObject(s) ? "stepform" : "step", detail: String(i + 1) };
    steps.push(step);
  }
  if (steps[0].kind !== "say") return { file, why: "first" };
  if (v.level !== undefined && !isWorkflowLevel(v.level)) return { file, why: "level" };
  if (v.timeZone !== undefined && (typeof v.timeZone !== "string" || routineWhy(name, { kind: "daily", at: "00:00" }, v.timeZone) === "zone")) return { file, why: "zone" };
  const workflow: Workflow = { file, name, project: v.project, agent: v.agent, steps, digest: sha256Hex(text) };
  if (typeof v.timeZone === "string") workflow.timeZone = v.timeZone;
  if (isWorkflowLevel(v.level)) workflow.level = v.level;
  if (v.webhook !== undefined) {
    if (!isHookEvent(v.webhook)) return { file, why: "webhook" };
    workflow.webhook = v.webhook;
  }
  if (v.schedule !== undefined) {
    const s = v.schedule;
    // a workflow runs at a time: a routine's window and stock triggers are not a workflow's
    if (!isObject(s) || (s.kind !== "daily" && s.kind !== "weekly" && s.kind !== "monthly")) return { file, why: "schedule" };
    const why = routineWhy(name, s, workflow.timeZone ?? "UTC");
    if (why) return { file, why };
    workflow.schedule = s as ScheduleTrigger;
  }
  return { file, workflow };
}

/** The shell's reason for a file it did not read, as a workflow's. */
const SHELL_WHY: Record<string, WorkflowWhy> = { link: "link", too_big: "too_big", not_text: "not_text", unreadable: "unreadable", name: "file_name" };

/** Every file the shell listed, read in its order. Two files with the same name are told apart by the first one: the later one is
 *  listed with the reason, so "Run workflow: Nightly tests" always means one file. */
export function readFolder(files: readonly { name: string; text?: string; why?: string }[]): WorkflowFile[] {
  const out: WorkflowFile[] = [];
  const byName = new Map<string, string>();
  for (const f of files) {
    if (f.text === undefined) {
      out.push({ file: f.name, why: SHELL_WHY[f.why ?? ""] ?? "unreadable" });
      continue;
    }
    const read = readWorkflow(f.name, f.text);
    if ("workflow" in read) {
      const key = read.workflow.name.toLocaleLowerCase();
      const first = byName.get(key);
      if (first !== undefined) {
        out.push({ file: f.name, why: "duplicate", detail: first });
        continue;
      }
      byName.set(key, f.name);
    }
    out.push(read);
  }
  return out;
}
