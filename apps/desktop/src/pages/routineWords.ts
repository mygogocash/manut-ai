// Item 237t on Customize's routines half, kept apart from the page so it can be tested without one: a routine said in the owner's
// own words, shown as a card to confirm; each routine's last run as a line; and Run it again, one run per press. Nothing here
// decides what a routine is or runs one: the runtime reads the words (`routine.propose`, which on Connected asks the workspace's allowance, item 237t2),
// keeps the routine only when the owner adds the card (`routine.create`), and runs it (`routine.run`), whose sends ask the owner
// through approval-core as any run's do.
import { lang, locale, t } from "../i18n";
import { MAX_WORDS, runReasonWords, type RoutineLastRun, type RoutineProposal, type RoutineRow, type RunProgress } from "../runtime/routines";
import { unavailable } from "./load";

// ---- the words and their card -------------------------------------------------------------------------------------------

/** What the words box holds: the words, a read on its way, the card Manut answered, an add on its way, and the last thing said. */
export interface WordsUi {
  text: string;
  reading: boolean;
  /** the routine Manut read from the words, as a card to confirm. Nothing is kept until the owner adds it. */
  proposal: RoutineProposal | null;
  adding: boolean;
  /** why the words were not read, or the card not added, in the runtime's words */
  problem: string | null;
  /** what was just added, for the live region */
  added: string | null;
}

export const WORDS_START: WordsUi = { text: "", reading: false, proposal: null, adding: false, problem: null, added: null };

export type WordsAction =
  | { type: "type"; text: string }
  | { type: "read" }
  | { type: "proposed"; proposal: RoutineProposal }
  | { type: "refused"; message: string }
  /** Cancel, Escape: the card goes, the words stay to change, and the list is exactly as it was */
  | { type: "cancel" }
  | { type: "add" }
  | { type: "added"; name: string }
  | { type: "addFailed"; message: string }
  /** another shop is shown, or the page closed: nothing typed or read for the last one stays */
  | { type: "reset" };

/** Moves the words box between typing, reading, the card and adding. One request at a time; while one is on its way the box holds
 *  still, so the card is always the answer to the words shown. */
export function wordsReduce(s: WordsUi, a: WordsAction): WordsUi {
  const busy = s.reading || s.adding;
  switch (a.type) {
    case "type":
      return busy ? s : { ...s, text: a.text, proposal: null, problem: null, added: null };
    case "read":
      return busy ? s : { ...s, reading: true, proposal: null, problem: null, added: null };
    case "proposed":
      return { ...s, reading: false, proposal: a.proposal, problem: null };
    case "refused":
      return { ...s, reading: false, proposal: null, problem: a.message };
    case "cancel":
      return s.adding ? s : { ...s, proposal: null, problem: null };
    case "add":
      return busy || !s.proposal ? s : { ...s, adding: true, problem: null };
    // Added: the card and the words go, since they are now a routine in the list.
    case "added":
      return { ...WORDS_START, added: a.name };
    // Not added: the card stays with why, so the owner can add it again or cancel.
    case "addFailed":
      return { ...s, adding: false, problem: a.message };
    case "reset":
      return WORDS_START;
  }
}

/** What is wrong with the words before anything is sent, or null: none, or more than a routine's name may be, counted as the package
 *  counts a name (code points). */
export function wordsProblem(text: string): string | null {
  const words = text.trim();
  if (!words) return t("routines.words.empty");
  if ([...words].length > MAX_WORDS) return t("routines.words.too_long", { max: MAX_WORDS });
  return null;
}

/** The answer of a request the page may no longer want: what it answered, or its refusal's code and words. */
export type Answer<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export async function answerOf<T>(call: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (e) {
    const why = unavailable(e);
    return why.kind === "unavailable" ? { ok: false, code: why.code, message: why.message } : { ok: false, code: "internal", message: "" };
  }
}

/** A counter of turns: each request takes one, and its answer counts only while no later turn was taken. A workspace switch, the
 *  page closing or a newer request takes a turn, so an answer from before is dropped (rules 1 and 5). */
export class Turns {
  private n = 0;
  take(): () => boolean {
    const turn = ++this.n;
    return () => this.n === turn;
  }
  /** Drops every answer on its way. */
  drop(): void {
    this.n += 1;
  }
}

/** The reads of the words box, keyed by workspace (rule 5; item 237t2). Each Enter makes one request id before the call, which goes
 *  with it to the runtime, so a second delivery of that request (the session layer's second post after a 401) spends the
 *  workspace's allowance once (rule 3). While one read is on its way for a workspace a second Enter there sends nothing, even when
 *  it comes before the page has drawn the box as busy. A new Enter after an answer, a lost one included, is a new request: the
 *  owner asked again, and nothing is ever asked again by itself (rule 7). An answer from before a reset (a workspace switch, the
 *  page closing, sign-out) is dropped (rule 1). */
export class WordsReads {
  private busy = new Set<string>();
  private generation = 0;
  constructor(private readonly newId: () => string) {}

  private static key(shop: string | null): string {
    return JSON.stringify([shop]);
  }

  /** Forgets every read on its way. */
  reset(): void {
    this.generation += 1;
    this.busy.clear();
  }

  /** One Enter: `busy` while a read for this workspace is on its way, `dropped` when the page reset before the answer, else the
   *  answer. */
  async read<T>(shop: string | null, call: (request: string) => Promise<T>): Promise<Answer<T> | "busy" | "dropped"> {
    const key = WordsReads.key(shop);
    if (this.busy.has(key)) return "busy";
    const request = this.newId();
    const generation = this.generation;
    this.busy.add(key);
    const answer = await answerOf(() => call(request));
    // The reset already cleared this read's flag, and a newer read of the same workspace may hold it now.
    if (generation !== this.generation) return "dropped";
    this.busy.delete(key);
    return answer;
  }
}

// ---- the last run -------------------------------------------------------------------------------------------------------

/** When a run was, in the viewer's own zone (`zone` is for tests, which keep off the host's), with the date and the 24-hour clock. */
export function runTime(at: number, zone?: string): string {
  const tag = lang() === "en" ? "en-GB" : locale();
  return new Intl.DateTimeFormat(tag, { timeZone: zone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at * 1000));
}

/** Partial delivery progress text ("2 of 3 sent") when a run sent some and not all; null otherwise. */
export function partialProgressText(progress: RunProgress | null | undefined): string | null {
  if (!progress || !Number.isSafeInteger(progress.sent) || !Number.isSafeInteger(progress.total)) return null;
  if (progress.total < 1 || progress.sent <= 0 || progress.sent >= progress.total) return null;
  return t("routines.last.partial", { sent: progress.sent, total: progress.total });
}

/** A routine's last run as its row says it: the words, whether it went badly (Failed, Missed, or the read failed), and the job See
 *  the run opens. Partial delivery progress ("2 of 3 sent") is shown whenever a run sent some and not all. Never ran and could not
 *  be read are two lines; a row the runtime keeps no runs for (a schedule) has none. */
export function lastRunLine(lastRun: RoutineRow["lastRun"], zone?: string): { text: string; bad: boolean; job: string | null } | null {
  if (lastRun === undefined) return null;
  if (lastRun === null) return { text: t("routines.last.never"), bad: false, job: null };
  if (lastRun === "unknown") return { text: t("routines.last.unknown"), bad: true, job: null };
  const when = runTime(lastRun.at, zone);
  if (partialProgressText(lastRun.progress) !== null && lastRun.progress) {
    return {
      text: t("routines.last.partialAt", { sent: lastRun.progress.sent, total: lastRun.progress.total, when }),
      bad: lastRun.status === "failed",
      job: lastRun.job,
    };
  }
  const why = (lastRun.reason && runReasonWords(lastRun.reason)) || t("routines.run.why.other");
  const text =
    lastRun.status === "done" ? t("routines.last.done", { when })
      : lastRun.status === "failed" ? t("routines.last.failed", { when, why })
        : lastRun.status === "skipped" ? t("routines.last.skipped", { when, why })
          : lastRun.status === "missed" ? t("routines.last.missed", { when })
            : t("routines.last.running", { when });
  return { text, bad: lastRun.status === "failed" || lastRun.status === "missed", job: lastRun.job };
}

/** What the row says after Run it again answered a run, saying only what is known (rule 7): Started for a run that started; a run the
 *  runtime answers as failed, skipped or missed says that, with why, and never that it started. */
export function ranNote(run: RoutineLastRun, name: string, zone?: string): { text: string; bad: boolean } {
  if (run.status === "done" || run.status === "running") return { text: t("routines.run.started", { name }), bad: false };
  return { text: lastRunLine(run, zone)?.text ?? t("routines.run.why.other"), bad: true };
}

// ---- Run it again -------------------------------------------------------------------------------------------------------

/** How a press of Run it again went: the run, a refusal in words, or a lost answer, when it may have started. */
export type RunOutcome =
  | { kind: "ran"; run: RoutineLastRun }
  | { kind: "refused"; code: string; message: string }
  | { kind: "lost"; message: string };

/** Whether the page must read the routines again after a press that did not run. A lost answer may have started a run; a press refused
 *  as already taken or too old means another device pressed or ran it, so the card's last run is from before and would sit beside
 *  words that tell the person to check it (CodeRabbit on #1036). Any other refusal changed nothing. */
export function pressNeedsReread(outcome: Exclude<RunOutcome, { kind: "ran" }>): boolean {
  if (outcome.kind === "lost") return true;
  return outcome.code === "already_pressed" || outcome.code === "press_expired";
}

/** Refusals that do not say whether the run started: the answer was lost on the way. */
const LOST = new Set(["unavailable", "offline", "disconnected", "timeout", "unknown", "internal"]);

/** One press of Run it again: its id, and the time it was made, which the API binds to the id and expires it by
 *  (docs/decisions/crpress-press-expiry.md), so a retry sends both unchanged. */
type Press = { id: string; at: number };

/** The presses of Run it again, keyed by workspace and routine (rule 5). One press is on its way per routine at a time, so a double
 *  press starts one run; a press whose answer was lost keeps its id and its time, so pressing again is the same press, which the
 *  runtime runs at most once (rule 3); an answer from a press the page dropped (a workspace switch) is not applied (rule 1). A press
 *  the API refused as expired is a refusal like any other: its id is dropped and nothing is sent again by itself. */
export class RunPresses {
  private busy = new Set<string>();
  private kept = new Map<string, Press>();
  /** Moves on at each reset: a press from an older generation was for a page that is gone. */
  private generation = 0;
  constructor(private readonly newId: () => string, private readonly now: () => number = Date.now) {}

  private static key(shop: string | null, routine: string): string {
    return JSON.stringify([shop, routine]);
  }

  /** Whether a press of this routine is on its way. */
  running(shop: string | null, routine: string): boolean {
    return this.busy.has(RunPresses.key(shop, routine));
  }

  /** Forgets every press on its way and every kept id: another workspace is shown, or the page closed. */
  reset(): void {
    this.generation += 1;
    this.busy.clear();
    this.kept.clear();
  }

  /** Presses Run it again: `busy` while one is already on its way for this routine, `dropped` when the page reset before the
   *  answer, else how it went. */
  async press(shop: string | null, routine: string, call: (press: string, pressedAt: number) => Promise<{ run: RoutineLastRun }>): Promise<RunOutcome | "busy" | "dropped"> {
    const key = RunPresses.key(shop, routine);
    if (this.busy.has(key)) return "busy";
    const press = this.kept.get(key) ?? { id: this.newId(), at: this.now() };
    const generation = this.generation;
    this.busy.add(key);
    const answer = await answerOf(() => call(press.id, press.at));
    // The reset already cleared this press's flag and kept ids, and a newer press of the same routine may hold the flag now.
    if (generation !== this.generation) return "dropped";
    this.busy.delete(key);
    if (answer.ok) {
      this.kept.delete(key);
      return { kind: "ran", run: answer.value.run };
    }
    if (LOST.has(answer.code)) {
      this.kept.set(key, press);
      return { kind: "lost", message: t("routines.run.lost") };
    }
    this.kept.delete(key);
    return { kind: "refused", code: answer.code, message: answer.message || t("routines.run.refused", { why: t("routines.run.why.other") }) };
  }
}
