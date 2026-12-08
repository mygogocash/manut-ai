// The form that writes a workflow file (item 271). It keeps what the person typed as a draft, turns the draft into the very
// JSON text a person would have written by hand, and checks that text with `readWorkflow`, the function the runner's own
// reading uses, so a draft the form accepts is a file the page lists as a workflow, and a draft it refuses is refused for the
// reason the page would give the file. There is no second grammar here: the name, project, agent, steps, time and zone rules
// all stay in file.ts and `@manut/routine-rules`.
//
// The form only makes the file. Allowing it to run stays on the card (item 91): a saved workflow is a new file the person has
// not allowed, and the form never writes an allowance.
import { trimChars, trimEndChars } from "../lib/linearText";
import { isHookEvent, type HookEvent } from "./hooks";
import { readWorkflow, STEPS_MAX, type Step, type Workflow, type WorkflowFile, type WorkflowWhy } from "./file";
import { isWorkflowLevel, type WorkflowLevel } from "./level";
import type { RemoveResult, WorkflowsHost, WriteWhy } from "./host";

export type ScheduleKind = "none" | "daily" | "weekly" | "monthly";

/** The four kinds of step the form writes (item 271c; item 273 made the file take them). */
export type StepKind = Step["kind"];
export const STEP_KINDS: readonly StepKind[] = ["say", "ask", "wait", "if"];

/** One step as it is typed (item 271c). Every field is text, as an input gives it, and a kind keeps the fields of the others, so
 *  changing a step's kind and back loses nothing the person typed. Only the fields of its own kind are written. */
export interface StepDraft {
  kind: StepKind;
  /** a message (`say`) or a question for the person (`ask`) */
  text: string;
  /** a wait's minutes, as typed */
  minutes: string;
  /** an `if` step's words to look for in the agent's last answer */
  has: string;
  /** an `if` step's jumps: a step's number as the form shows it, or "end" */
  yes: string;
  no: string;
}

/** A blank step of `kind`; an `if` step starts by ending the run on both answers, which is always a jump the file takes. */
export const blankStep = (kind: StepKind = "say"): StepDraft => ({ kind, text: "", minutes: "", has: "", yes: "end", no: "end" });
/** A message step holding `text`. */
export const say = (text: string): StepDraft => ({ ...blankStep("say"), text });

/** What the form holds while it is typed. Every field is text or a plain choice, as an input gives it. */
export interface Draft {
  name: string;
  project: string;
  agent: string;
  /** In the order they run. A blank message or question is left out of the file, and the jumps of the `if` steps are written
   *  as the numbers of the steps that are written (see `draftText`). */
  steps: StepDraft[];
  schedule: ScheduleKind;
  /** 24-hour HH:MM */
  at: string;
  /** 0 (Sunday) to 6, for a weekly time */
  weekdays: number[];
  /** "1" to "28" or "last", for a monthly time */
  day: string;
  /** An IANA zone name; empty: this computer's. */
  timeZone: string;
  /** item 271b: the event whose delivery may start it, or "" for none. The address itself is made on the card. */
  webhook: HookEvent | "";
  /** item 273: how much Kit may do alone in the lane, kept as the file had it so an edit never drops it; "" for none. */
  level: WorkflowLevel | "";
}

export const emptyDraft = (): Draft => ({ name: "", project: "", agent: "", steps: [blankStep()], schedule: "none", at: "09:00", weekdays: [1, 2, 3, 4, 5], day: "1", timeZone: "", webhook: "", level: "" });

/** Whether a step is written: a blank message or question is left out, as it always was; a wait or an `if` is always written, so
 *  one the person has not finished is refused by the reader for its own reason instead of vanishing. */
const written = (s: StepDraft): boolean => (s.kind === "say" || s.kind === "ask" ? s.text.trim() !== "" : true);

/** A jump as the file has it: "end", or the number the step has in the written list. The form numbers its steps as it shows
 *  them, blanks included, and a blank one is not written, so the number is moved past the blanks before it. A jump that is
 *  neither "end" nor a whole number is written as typed, for the reader to refuse. */
const jumpOut = (v: string, steps: readonly StepDraft[]): string | number => {
  const j = v.trim();
  if (!/^\d{1,3}$/.test(j)) return j;
  const n = Number(j);
  // the steps written before the target, then the target itself (or the next one written, when the target is blank)
  return steps.slice(0, Math.max(0, n - 1)).filter(written).length + 1;
};

/** One step as the file writes it: a message is a plain string, the others the objects item 273 describes. */
function stepOut(s: StepDraft, all: readonly StepDraft[]): unknown {
  if (s.kind === "say") return s.text.trim();
  if (s.kind === "ask") return { ask: s.text.trim() };
  // a wait that is not a whole number of minutes is written as typed, so the reader refuses it
  if (s.kind === "wait") return { wait: /^\d{1,6}$/.test(s.minutes.trim()) ? Number(s.minutes.trim()) : s.minutes.trim() };
  return { if: s.has.trim(), yes: jumpOut(s.yes, all), no: jumpOut(s.no, all) };
}

/** The draft as the file's text: the same fields in the same order as the example in file.ts, two-space indented, ending in a
 *  newline. A blank step is left out and a text is trimmed, as the reader trims it, so the digest the person allows is that of
 *  a tidy file. */
export function draftText(d: Draft): string {
  const o: Record<string, unknown> = { name: d.name.trim(), project: d.project.trim(), agent: d.agent.trim(), steps: d.steps.filter(written).map((s) => stepOut(s, d.steps)) };
  if (d.schedule === "daily") o.schedule = { kind: "daily", at: d.at.trim() };
  if (d.schedule === "weekly") o.schedule = { kind: "weekly", at: d.at.trim(), weekdays: [...new Set(d.weekdays)].sort((a, b) => a - b) };
  if (d.schedule === "monthly") o.schedule = { kind: "monthly", at: d.at.trim(), day: d.day.trim() === "last" ? "last" : /^\d{1,2}$/.test(d.day.trim()) ? Number(d.day.trim()) : d.day.trim() };
  if (d.schedule !== "none" && d.timeZone.trim()) o.timeZone = d.timeZone.trim();
  if (isHookEvent(d.webhook)) o.webhook = d.webhook;
  if (isWorkflowLevel(d.level)) o.level = d.level;
  return `${JSON.stringify(o, null, 2)}\n`;
}

/** A step of a workflow as the form holds it (item 271c). A file's jumps are already the numbers of its steps, as the form shows. */
function stepDraftOf(s: Step): StepDraft {
  if (s.kind === "say" || s.kind === "ask") return { ...blankStep(s.kind), text: s.text };
  if (s.kind === "wait") return { ...blankStep("wait"), minutes: String(s.minutes) };
  return { ...blankStep("if"), has: s.has, yes: String(s.yes), no: String(s.no) };
}

/** The draft an existing workflow opens the form on (item 271b), so an edit starts from what the file says and writes back the
 *  same fields. A time the file has is shown whatever its kind; a schedule none leaves the form's own defaults. */
export function draftOf(wf: Workflow): Draft {
  const d: Draft = { ...emptyDraft(), name: wf.name, project: wf.project, agent: wf.agent, steps: wf.steps.map(stepDraftOf), timeZone: wf.timeZone ?? "", webhook: wf.webhook ?? "", level: wf.level ?? "" };
  const s = wf.schedule;
  if (s?.kind === "daily") return { ...d, schedule: "daily", at: s.at };
  if (s?.kind === "weekly") return { ...d, schedule: "weekly", at: s.at, weekdays: [...s.weekdays] };
  if (s?.kind === "monthly") return { ...d, schedule: "monthly", at: s.at, day: String(s.day) };
  return d;
}

/** A file name for a workflow's name: its ASCII letters and digits, lower case, joined by hyphens, ending in `.json`; `workflow`
 *  when the name has none (a name in Thai or Japanese). One already in `taken` gets `-2`, `-3`, ... so a save never meets a file
 *  of the person's own. The shell's own name rule (workflows.rs `plain_name`) is the one this keeps. */
export function fileNameFor(name: string, taken: readonly string[]): string {
  const base = trimEndChars(trimChars(name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), "-").slice(0, 60), "-") || "workflow";
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let file = `${base}.json`;
  for (let n = 2; used.has(file); n++) file = `${base}-${n}.json`;
  return file;
}

export type Checked = { ok: true; file: string; text: string; workflow: Workflow } | { ok: false; why: WorkflowWhy; detail?: string; file: string };

/** Checks the draft as the page will read the file once it is saved. `existing` is the folder as the page lists it now: its
 *  file names make the new file's name, and its workflows' names refuse a second workflow of the same name, as the page does. */
export function checkDraft(d: Draft, existing: readonly WorkflowFile[], editing?: string): Checked {
  // an edit keeps its file's name and is not a second workflow of its own name
  const file = editing ?? fileNameFor(d.name, existing.map((f) => f.file));
  existing = editing ? existing.filter((f) => f.file !== editing) : existing;
  const text = draftText(d);
  // read in a folder of its own with the others, so the duplicate rule is the page's: the first file of a name wins
  const others = existing.flatMap((f) => ("workflow" in f ? [f.workflow] : []));
  const read = readWorkflow(file, text);
  if (!("workflow" in read)) return { ok: false, why: read.why, ...(read.detail !== undefined ? { detail: read.detail } : {}), file };
  const same = others.find((w) => w.name.toLocaleLowerCase() === read.workflow.name.toLocaleLowerCase());
  if (same) return { ok: false, why: "duplicate", detail: same.file, file };
  return { ok: true, file, text, workflow: read.workflow };
}

/** Whether the person has typed anything yet, so a fresh form does not open on a list of reasons. */
export const touched = (d: Draft): boolean => JSON.stringify(d) !== JSON.stringify(emptyDraft());

/** The draft with step `i` changed by `patch`. The first step stays a message: the lane's first message is always one, and the
 *  reader refuses a file that starts with anything else. */
export const withStep = (d: Draft, i: number, patch: Partial<StepDraft>): Draft => ({
  ...d,
  steps: d.steps.map((s, j) => (j === i ? { ...s, ...patch, ...(i === 0 ? { kind: "say" as const } : {}) } : s)),
});

/** The draft with a blank step of `kind` added at the end, up to the file's cap. */
export const withNewStep = (d: Draft, kind: StepKind = "say"): Draft => (d.steps.length >= STEPS_MAX ? d : { ...d, steps: [...d.steps, blankStep(kind)] });

/** The draft without step `i`; the form always keeps one step to type in. A jump to a step after it follows that step to its new
 *  number, so removing a step never moves an `if` to a different step. A jump to the removed step now lands on the one that
 *  followed it, which is the nearest step that is still there. */
export const withoutStep = (d: Draft, i: number): Draft => {
  const shift = (v: string): string => (/^\d{1,3}$/.test(v.trim()) && Number(v.trim()) > i + 1 ? String(Number(v.trim()) - 1) : v);
  const steps = d.steps.filter((_, j) => j !== i).map((s) => (s.kind === "if" ? { ...s, yes: shift(s.yes), no: shift(s.no) } : s));
  return { ...d, steps: steps.length ? steps : [blankStep()] };
};

/** The draft with the lane's level set; "" for none. */
export const withLevel = (d: Draft, level: WorkflowLevel | ""): Draft => ({ ...d, level });

/** The draft with weekday `day` on or off. */
export const withDay = (d: Draft, day: number, on: boolean): Draft => ({ ...d, weekdays: on ? [...new Set([...d.weekdays, day])].sort((a, b) => a - b) : d.weekdays.filter((x) => x !== day) });

/** What the page does when a save finishes. A form that was cancelled before its write came back is no longer the open one, and
 *  a newer form may be, so only a form still open is told it saved (which closes it); the folder is read again either way, so
 *  the new file still shows. */
export function settleSave(stillOpen: boolean, file: string, onSaved: (file: string) => void, refresh: () => void): void {
  if (stillOpen) onSaved(file);
  else refresh();
}

/** Saves a checked draft as an EDIT of `editing` (item 271b): the file's text is replaced only while it is still the text whose
 *  digest the card was drawn from. The new text has another digest, so the allowance the person gave the old text no longer
 *  holds and the card asks again (item 91); nothing here writes an allowance. */
export async function saveEdit(
  checked: Extract<Checked, { ok: true }>,
  was: Pick<Workflow, "file" | "digest">,
  host: Pick<WorkflowsHost, "replace">,
): Promise<{ ok: true; file: string } | { ok: false; why: WriteWhy }> {
  // the form must not rename: the text is for the file the card was read from
  if (checked.file !== was.file) return { ok: false, why: "name" };
  const wrote = await host.replace(was.file, checked.text, was.digest);
  return wrote.ok ? { ok: true, file: was.file } : { ok: false, why: wrote.why };
}

/** Saves a checked draft as a new file through `host`. The text was read by `readWorkflow` in `checkDraft`, so the page lists it
 *  as a workflow when it reads the folder again. Nothing is allowed here: the new file waits for the person's Allow. */
export async function saveChecked(
  checked: Extract<Checked, { ok: true }>,
  host: Pick<WorkflowsHost, "write">,
): Promise<{ ok: true; file: string } | { ok: false; why: WriteWhy }> {
  const wrote = await host.write(checked.file, checked.text);
  return wrote.ok ? { ok: true, file: checked.file } : { ok: false, why: wrote.why };
}

/** The longest file name the shell takes, in bytes (workflows.rs `NAME_MAX`). */
export const FILE_NAME_MAX = 100;

export type RenameCheck = { ok: true; file: string } | { ok: false; why: "name" | "same" | "exists" };

/** The file name typed for a rename (item 271c) as the shell would take it: `.json` is added when it was left off, and it must
 *  be a plain name (a letter or digit first, then letters, digits, `.`, `_` and `-`), not the file's own name and not one the
 *  folder lists already, whatever its case, a file that is not a workflow included. The shell checks each again at the move. */
export function checkRename(typed: string, current: string, existing: readonly WorkflowFile[]): RenameCheck {
  const t = typed.trim();
  const file = /\.json$/i.test(t) ? t : `${t}.json`;
  if (file.length > FILE_NAME_MAX || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(file)) return { ok: false, why: "name" };
  if (file === current) return { ok: false, why: "same" };
  if (existing.some((f) => f.file.toLowerCase() === file.toLowerCase())) return { ok: false, why: "exists" };
  return { ok: true, file };
}

/** Deletes the workflow the card was drawn from (item 271c): the shell removes the file only while its text still has the digest
 *  the card showed, and drops its allowance with it. Nothing else is touched: a webhook address made for the file is listed on
 *  the page as one with no workflow, for the person to stop. */
export function saveRemove(was: Pick<Workflow, "file" | "digest">, host: Pick<WorkflowsHost, "remove">): Promise<RemoveResult> {
  return host.remove(was.file, was.digest);
}

/** Renames the workflow the card was drawn from (item 271c) to the checked name. The text is not changed, and the shell moves
 *  the file only while it still has the digest the card showed; the allowance is kept by file name, so the person allows the
 *  workflow again under its new name. */
export async function saveRename(
  to: Extract<RenameCheck, { ok: true }>,
  was: Pick<Workflow, "file" | "digest">,
  host: Pick<WorkflowsHost, "rename">,
): Promise<{ ok: true; file: string } | { ok: false; why: WriteWhy }> {
  const moved = await host.rename(was.file, to.file, was.digest);
  return moved.ok ? { ok: true, file: to.file } : { ok: false, why: moved.why };
}
