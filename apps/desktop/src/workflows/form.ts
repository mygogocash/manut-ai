// The form that writes a workflow file (item 271). It keeps what the person typed as a draft, turns the draft into the very
// JSON text a person would have written by hand, and checks that text with `readWorkflow`, the function the runner's own
// reading uses, so a draft the form accepts is a file the page lists as a workflow, and a draft it refuses is refused for the
// reason the page would give the file. There is no second grammar here: the name, project, agent, steps, time and zone rules
// all stay in file.ts and `@manut/routine-rules`.
//
// The form only makes the file. Allowing it to run stays on the card (item 91): a saved workflow is a new file the person has
// not allowed, and the form never writes an allowance.
import { isHookEvent, type HookEvent } from "./hooks";
import { readWorkflow, STEPS_MAX, type Workflow, type WorkflowFile, type WorkflowWhy } from "./file";
import { isWorkflowLevel, type WorkflowLevel } from "./level";
import type { WorkflowsHost, WriteWhy } from "./host";

export type ScheduleKind = "none" | "daily" | "weekly" | "monthly";

/** What the form holds while it is typed. Every field is text or a plain choice, as an input gives it. */
export interface Draft {
  name: string;
  project: string;
  agent: string;
  /** One text per step; a blank one is left out of the file. */
  steps: string[];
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

export const emptyDraft = (): Draft => ({ name: "", project: "", agent: "", steps: [""], schedule: "none", at: "09:00", weekdays: [1, 2, 3, 4, 5], day: "1", timeZone: "", webhook: "", level: "" });

/** The draft as the file's text: the same fields in the same order as the example in file.ts, two-space indented, ending in a
 *  newline. A blank step is left out and a text is trimmed, as the reader trims it, so the digest the person allows is that of
 *  a tidy file. */
export function draftText(d: Draft): string {
  const o: Record<string, unknown> = { name: d.name.trim(), project: d.project.trim(), agent: d.agent.trim(), steps: d.steps.map((s) => s.trim()).filter(Boolean) };
  if (d.schedule === "daily") o.schedule = { kind: "daily", at: d.at.trim() };
  if (d.schedule === "weekly") o.schedule = { kind: "weekly", at: d.at.trim(), weekdays: [...new Set(d.weekdays)].sort((a, b) => a - b) };
  if (d.schedule === "monthly") o.schedule = { kind: "monthly", at: d.at.trim(), day: d.day.trim() === "last" ? "last" : /^\d{1,2}$/.test(d.day.trim()) ? Number(d.day.trim()) : d.day.trim() };
  if (d.schedule !== "none" && d.timeZone.trim()) o.timeZone = d.timeZone.trim();
  if (isHookEvent(d.webhook)) o.webhook = d.webhook;
  if (isWorkflowLevel(d.level)) o.level = d.level;
  return `${JSON.stringify(o, null, 2)}\n`;
}

/** The draft an existing workflow opens the form on (item 271b), so an edit starts from what the file says and writes back the
 *  same fields. A time the file has is shown whatever its kind; a schedule none leaves the form's own defaults. */
export function draftOf(wf: Workflow): Draft {
  const d: Draft = { ...emptyDraft(), name: wf.name, project: wf.project, agent: wf.agent, steps: wf.steps.map((s) => (s.kind === "say" ? s.text : "")), timeZone: wf.timeZone ?? "", webhook: wf.webhook ?? "", level: wf.level ?? "" };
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
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "") || "workflow";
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

/** The draft with step `i` set to `text`. */
export const withStep = (d: Draft, i: number, text: string): Draft => ({ ...d, steps: d.steps.map((s, j) => (j === i ? text : s)) });

/** The draft with a blank step added at the end, up to the file's cap. */
export const withNewStep = (d: Draft): Draft => (d.steps.length >= STEPS_MAX ? d : { ...d, steps: [...d.steps, ""] });

/** The draft without step `i`; the form always keeps one step to type in. */
export const withoutStep = (d: Draft, i: number): Draft => {
  const steps = d.steps.filter((_, j) => j !== i);
  return { ...d, steps: steps.length ? steps : [""] };
};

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

/** Whether the form can edit `wf` without losing anything (item 273): the form holds plain messages only, so a workflow with an
 *  ask, a wait or an if step is edited in its file, as it was written, and the form never flattens it into messages. */
export const formCanEdit = (wf: Workflow): boolean => wf.steps.every((s) => s.kind === "say");
