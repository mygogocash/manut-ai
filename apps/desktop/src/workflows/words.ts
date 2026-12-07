// What Settings › Workflows says (item 77b), kept apart from the page so each sentence can be tested: when a workflow runs, when it
// runs next, why a file is not a workflow, and one line for each run in the history. The times are a workflow's own, in its zone,
// which is named whenever it is not this computer's (`lib/zone.ts`), as a routine's are.
import { lang, listText, locale, t, type Key } from "../i18n";
import { computerZone, withZone } from "../lib/zone";
import { nextLine } from "../pages/routines";
import type { Standing } from "./allow";
import type { Jump, Step, Workflow, WorkflowWhy } from "./file";
import type { RunRec } from "./history";
import type { HookRefusal, RunRefusal } from "./runner";
import { hookKind, type HookEvent } from "./hooks";
import { nextAt, zoneOf } from "./schedule";

/** A weekday's name in the page's language, 0 being Sunday. 4 January 1970 was a Sunday. */
export const dayName = (d: number): string =>
  new Intl.DateTimeFormat(lang() === "en" ? "en-GB" : locale(), { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(1970, 0, 4 + d)));

/** When the workflow runs by itself, with its zone when that is not this computer's; how it runs when it has no time. */
export function whenWords(wf: Workflow, nowMs: number): string {
  const s = wf.schedule;
  if (!s) return t("wf.manual");
  const words =
    s.kind === "daily"
      ? t("wf.when.daily", { at: s.at })
      : s.kind === "weekly"
        ? new Set(s.weekdays).size === 7
          ? t("wf.when.daily", { at: s.at })
          : t("wf.when.weekly", { days: listText([...new Set(s.weekdays)].sort((a, b) => a - b).map(dayName)), at: s.at })
        : s.day === "last"
          ? t("wf.when.last", { at: s.at })
          : t("wf.when.monthly", { day: s.day, at: s.at });
  return withZone(words, zoneOf(wf), nowMs);
}

/** "Next: Monday 02:00", as a routine's next run is said; null without a schedule. */
export function nextWords(wf: Workflow, nowMs: number): string | null {
  const at = nextAt(wf, nowMs);
  return at === null ? null : nextLine({ next: Math.floor(at / 1000), enabled: true, timeZone: zoneOf(wf) }, nowMs);
}

/** Why a file is not a workflow, in words (`detail`: the field, the step's number or the other file). */
export const fileWhyWords = (why: WorkflowWhy, detail?: string): string => t(`wf.file.${why}` as Key, { detail: detail ?? "" });

/** Why a workflow cannot run yet (item 91): never allowed, or its file changed since it was. */
export const standingWords = (s: Exclude<Standing, "allowed">): string => t(`wf.stand.${s}` as Key);

/** Why a run did not start: Run now's own reasons (and Allow's, item 235), else the reason its skipped run keeps. */
export const refusedWords = (r: RunRefusal): string =>
  r === "off" || r === "running" || r === "unreadable" || r === "unkept" ? t(`wf.refused.${r}` as Key) : t(`wf.why.${r}` as Key);

/** What starts a workflow by webhook (item 109): "Starts when a pull request opens on GitHub." */
export const hookStartsWords = (event: HookEvent): string => t(`wf.hook.starts.${hookKind(event)}` as Key);

/** Why the card could not make or change a webhook address (item 109), in words. */
export function hookRefusalWords(why: HookRefusal): string {
  switch (why) {
    case "hooks_off":
      return t("wf.hook.serverOff");
    case "not_allowed":
      return t("wf.hook.allowFirst");
    case "bad_secret":
      return t("wf.hook.stripe.bad");
    case "binding_save_failed":
      return t("wf.hook.err.save");
    case "stop_unsaved":
      return t("wf.hook.err.stopSave");
    case "down":
    case "timeout":
    case "hook_limit":
      return t(`wf.hook.err.${why}`);
    case "hook_taken":
    case "hook_failed":
      return t("wf.hook.err.failed");
    default:
      // no_webhook, exists, gone: the file is not what the card drew
      return t("wf.hook.err.gone");
  }
}

/** "Done", "Failed", "Skipped", ... */
const stateWords = (r: Pick<RunRec, "state">): string => t(`wf.state.${r.state}` as Key);

/** Why a run ended as it did, or was skipped; empty for one that is done or still going. */
const whyWords = (r: Pick<RunRec, "why">): string => (r.why ? t(`wf.why.${r.why}` as Key) : "");

/** When a run started, or was due: the date and the 24-hour time, on this computer's clock. */
const atWords = (ms: number): string =>
  new Intl.DateTimeFormat(lang() === "en" ? "en-GB" : locale(), { timeZone: computerZone() ?? undefined, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));

/** One run of the history: "25 Nov, 02:00 · Done · step 3 of 3", "... · Skipped · The app was not open." */
export function runLine(r: RunRec): string {
  const parts = [atWords(r.at)];
  // item 109: a run a webhook's delivery started, or that was kept as skipped, says which event it was
  if (r.by === "webhook" && r.event) parts.push(t(`wf.hook.by.${hookKind(r.event)}` as Key));
  parts.push(stateWords(r));
  if (r.state !== "skipped") parts.push(t("wf.reached", { step: r.reached, steps: r.steps }));
  // item 272: a run picked up after a restart says so, since its lane's chat holds the step twice when it was sent again
  if (r.resumed) parts.push(t("wf.resumed"));
  const why = whyWords(r);
  if (why) parts.push(why);
  return parts.join(" · ");
}

/** Where an `if` step goes, in words: "step 4", "the end". */
const jumpWords = (j: Jump): string => (j === "end" ? t("wfstep.to.end") : t("wfstep.to.step", { n: j }));

/** One step as the card lists it (item 273): a message as written, in full; an ask, a wait and an if each in a sentence, so
 *  everything the run will do is read before it is allowed. */
export function stepWords(s: Step): string {
  switch (s.kind) {
    case "say":
      return s.text;
    case "ask":
      return t("wfstep.ask", { text: s.text });
    case "wait":
      return s.minutes === 1 ? t("wfstep.wait.one") : t("wfstep.wait.many", { n: s.minutes });
    case "if":
      return t("wfstep.if", { has: s.has, yes: jumpWords(s.yes), no: jumpWords(s.no) });
  }
}

/** The 24-hour time a wait ends, on this computer's clock. */
export const untilWords = (ms: number): string =>
  new Intl.DateTimeFormat(lang() === "en" ? "en-GB" : locale(), { timeZone: computerZone() ?? undefined, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
