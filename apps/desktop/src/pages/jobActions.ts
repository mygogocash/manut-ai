// The job page's three ways to answer "that was not quite it" (the design canvas's Job.dc.html, "A job, two depths"), kept
// apart from the page so they can be tested without one: Something was wrong, Do this whenever {when}, and Replay as a test.
// Each is a short exchange on the job's own page, and each ends in a step the owner takes on purpose:
//
// - Something was wrong: the owner's words go to the member who did the job, about that job, through the one path the page's
//   ask box uses, so the correction stays with the job's conversation. Only then is the owner offered to keep it as something
//   the team knows, in words they can change first, through `memory.remember` (which applies `@manut/shop-memory`'s rules).
//   Nothing is learned unless the owner presses Remember: a correction is never turned into a fact on its own.
// - Do this whenever: Customize's own New routine form, filled in from the job, on the job's page. Pressing the button only
//   opens the form; Add routine makes the routine through `routine.create`, whose package decides that anything which replies
//   or sends asks first; and a routine runs at its own time, never because of a press here.
// - Replay as a test: `jobs.replay`, which does the job again as a new job that drafts and sends nothing. Practice answers it;
//   the connected runtime says Not yet in its own words.
import { t, type Key } from "../i18n";
import { maskSecrets } from "../lib/secrets";
import type { Job } from "../runtime/mission";
import type { Actions } from "../state/store";
import { sendAsk } from "./home";
import { load } from "./load";
import { memoryStep } from "./memory";
import { FORM_START, memberCanDo, validZoneOrDefault, type RoutineForm } from "./routines";

/** The panel open under the job's actions, if any. One at a time, so what is on the page is one thing the owner is deciding. */
export type JobPanel = "wrong" | "again";

/** What the member reads: the owner's correction, naming the job it is about, in the owner's language. */
export const correctionText = (title: string, words: string): string => t("job.wrongAbout", { title, words: words.trim() });

/** The longest routine name `@manut/routine-rules` takes, in code points. */
const NAME_MAX = 80;

/** Job stages from which an owner may turn a finished task into a draft routine (#1126). Never includes proposed,
 *  approved, working, paused, failed, cancelled, drafted, or unconfirmed. */
const ROUTINE_ELIGIBLE_STAGES: ReadonlySet<string> = new Set(["sent", "checked", "partly"]);

/** Whether the entry to turn a finished task into a draft routine may be offered: only to the workspace's owner and only
 *  when the job finished in `sent`, `checked`, or `partly`. */
export function canMakeRoutine(job: Pick<Job, "stage"> | null | undefined, owner: boolean): boolean {
  return owner && job != null && ROUTINE_ELIGIBLE_STAGES.has(job.stage);
}

/** Honest outcome line for a partly finished job so the owner knows what went out and that a new routine will not resend
 *  missing items. Returns null for any other stage. */
export function partialOutcomeLine(job: Pick<Job, "stage" | "recipients">): string | null {
  if (job.stage !== "partly") return null;
  const total = job.recipients.length;
  const sent = job.recipients.filter((r) => r.status === "delivered" || r.status === "read").length;
  if (total > 0 && sent > 0 && sent < total) return t("job.routine.partlyOutcome", { sent, total });
  return t("job.routine.partlyOutcomeGeneric");
}

/** Customize's New routine form, filled in from the job: what it does is the job's goal with the rule it would keep ("When
 *  parcels are late: Reply to customers whose parcels are late."), masked first and then cut to the package's longest name
 *  (so a secret crossing character 80 is never left half-unmasked), and its kind is a reply when the job wrote to customers
 *  and a draft for the owner when it did not. The timing is the form's own start, for the owner to choose. */
export function routineFormFor(job: Pick<Job, "goal" | "again" | "recipients">): RoutineForm {
  const raw = job.again ? t("job.routineName", { when: job.again, goal: job.goal }) : job.goal;
  const masked = maskSecrets(raw);
  return {
    ...FORM_START,
    weekdays: [...FORM_START.weekdays],
    name: [...masked].slice(0, NAME_MAX).join("").trim(),
    action: job.recipients.length > 0 ? "reply" : "draft",
  };
}

/** Editable draft routine prefilled from a finished job (#1126): carries only the masked name, kind of work, timing fields,
 *  explicit workspace time zone, and the job's member (only if on the team and able to do this kind of work). Never carries
 *  recipients, draft text, files, job id, approval id, or allowance id. */
export interface RoutineDraft extends RoutineForm {
  /** selected worker id (`nam`, `pim`, `ton`), or `""` when unset for the owner to choose */
  member: string;
  /** explicit workspace IANA time zone sent on save so the saved routine matches the preview */
  timeZone: string;
}

export interface RoutineDraftContext {
  teamMembers: readonly string[];
  timeZone?: string | null;
}

export function routineDraftFor(
  job: Pick<Job, "goal" | "again" | "recipients" | "bot">,
  ctx: RoutineDraftContext,
): RoutineDraft {
  const base = routineFormFor(job);
  const member = ctx.teamMembers.includes(job.bot) && memberCanDo(job.bot, base.action) ? job.bot : "";
  const timeZone = validZoneOrDefault(ctx.timeZone);
  return { ...base, member, timeZone };
}

/** Something was wrong, as the page holds it: the words typed, the words the member was given (once they went), the words to
 *  keep as something the team knows, and how that offer ended. */
export interface WrongUi {
  text: string;
  /** a request on its way: the correction or the Remember */
  busy: boolean;
  /** the correction the member was given; null until it went */
  sent: string | null;
  /** the words the owner may keep for the team, which start as their correction and which they can change */
  keep: string;
  /** how the offer to remember ended: still open, remembered, or declined with Not now */
  kept: "open" | "remembered" | "declined";
  error: string | null;
}

export const WRONG_START: WrongUi = { text: "", busy: false, sent: null, keep: "", kept: "open", error: null };

export type WrongAction =
  | { type: "text"; text: string }
  | { type: "keep"; text: string }
  | { type: "begin" }
  | { type: "sent" }
  | { type: "remembered" }
  | { type: "declined" }
  | { type: "failed"; message: string }
  /** another job is shown, or the owner starts a new correction once the last one went */
  | { type: "reset" };

/** Something was wrong's three quick picks (flows/team.md, "Stop, do it again, something was wrong, replay", step 3: the tone,
 *  wrong facts, should not have done it), in the order they stand. Each has a short label for its chip and the words it puts in
 *  the box, which the owner then changes as they like (item 237o). */
export const WRONG_PICKS = [
  { id: "tone", label: "job.pick.tone", words: "job.pick.toneWords" },
  { id: "facts", label: "job.pick.facts", words: "job.pick.factsWords" },
  { id: "notThis", label: "job.pick.notThis", words: "job.pick.notThisWords" },
] as const satisfies readonly { id: string; label: Key; words: Key }[];

export type WrongPick = (typeof WRONG_PICKS)[number]["id"];

/** The box's words after a pick. An empty box, or one that holds only another pick's words, takes the pick's words; words the
 *  owner typed are kept, and the pick's words go after them on a line of their own; a pick whose words are already there
 *  changes nothing. The box stays editable whatever it holds. */
export function pickWords(text: string, pick: WrongPick): string {
  const words = t(WRONG_PICKS.find((p) => p.id === pick)!.words);
  const typed = text.trim();
  if (!typed || WRONG_PICKS.some((p) => t(p.words) === typed)) return words;
  if (typed.includes(words)) return text;
  return `${text.trimEnd()}\n${words}`;
}

/** Moves Something was wrong along: typing, telling the member, then the offer to remember. One request at a time, and the
 *  owner's words stay through a refusal so they can try again. */
export function wrongReduce(s: WrongUi, a: WrongAction): WrongUi {
  switch (a.type) {
    case "text":
      return s.busy || s.sent !== null ? s : { ...s, text: a.text, error: null };
    case "keep":
      return s.busy || s.kept !== "open" ? s : { ...s, keep: a.text, error: null };
    case "begin":
      return s.busy ? s : { ...s, busy: true, error: null };
    case "sent": {
      const words = s.text.trim();
      return { ...s, busy: false, sent: words, keep: words, error: null };
    }
    case "remembered":
      return { ...s, busy: false, kept: "remembered", error: null };
    case "declined":
      return s.busy ? s : { ...s, kept: "declined", error: null };
    case "failed":
      return { ...s, busy: false, error: a.message };
    case "reset":
      return WRONG_START;
  }
}

/** Replay as a test, as the page holds it: on its way, the test job it made, or why it was not made. */
export interface ReplayUi {
  busy: boolean;
  made: { id: string; title: string } | null;
  error: string | null;
}

export const REPLAY_START: ReplayUi = { busy: false, made: null, error: null };

// ---- the steps, as the page takes them -----------------------------------------------------------------------------------

/** Tells the member who did the job what was wrong, in a thread about it, through the path the ask box uses (`sendAsk`). The
 *  page stays where it is (`away`), so the offer to remember can follow. It answers how the panel moves on: the store reports a
 *  thread that could not be made only through lastError, so the caller passes it in. */
export async function tellStep(actions: Pick<Actions, "sendTo" | "sendAway" | "newThreadWith">, job: Pick<Job, "bot" | "title">, words: string, lastError: () => string): Promise<WrongAction> {
  const sent = await sendAsk(actions, { to: "thread", bot: job.bot }, correctionText(job.title, words), true);
  if (!sent) return { type: "failed", message: lastError() || t("card.notTaken") };
  // Making the thread is not delivery: a message the runtime did not take means the member got nothing, and one whose answer was lost may
  // not have reached them. Either way the panel says which, in the runtime's own words, and the owner keeps theirs to try again.
  return sent.to === "thread" && sent.refused !== undefined ? { type: "failed", message: sent.refused.error } : { type: "sent" };
}

/** The owner pressed Remember: the words they chose become something the team knows, through `memory.remember` (which applies
 *  `@manut/shop-memory`'s rules in the runtime) for the shop the switcher shows. Its refusals are said in the memory page's words. */
export async function rememberStep(actions: Pick<Actions, "memoryRemember">, shop: string | null, words: string): Promise<WrongAction> {
  const done = await memoryStep(() => actions.memoryRemember(shop, words.trim()), false);
  return done.ok ? { type: "remembered" } : { type: "failed", message: done.message || t("rt.change.refused") };
}

/** Replay as a test, and how the page holds its answer: the test job it made, or the runtime's own words for why not. */
export async function replayStep(actions: Pick<Actions, "missionReplay">, job: string): Promise<ReplayUi> {
  const r = await load(() => actions.missionReplay(job));
  if (r.kind === "ready") return { busy: false, made: { id: r.value.id, title: r.value.title }, error: null };
  return { busy: false, made: null, error: r.kind === "unavailable" ? r.message : t("rt.change.refused") };
}

// ---- answers that arrive late ----------------------------------------------------------------------------------------------

/** Tells a step whether the page still wants its answer. The job page keeps one instance when the owner opens another job, and a
 *  correction, a Remember, a routine or a replay on its way would otherwise land on the job now shown. Each step takes a `ticket`
 *  when it starts and applies its result only if the ticket is still current; the page moves on (`next`) when another job is
 *  shown and when a new correction replaces one whose Remember is still pending. The request itself still completes. */
export function answerGuard(): { ticket: () => () => boolean; next: () => void } {
  let generation = 0;
  return {
    ticket: () => {
      const mine = generation;
      return () => mine === generation;
    },
    next: () => {
      generation += 1;
    },
  };
}
