// Practice's stand-in for the model that reads a routine from the owner's words (item 237t). Practice has no model, so it reads
// a few English shapes itself: how often ("every day", "weekdays", "every Monday and Friday", "on the 1st", "on the last day of
// the month", "every night"), a time ("at 9", "9:30", "9pm", "in the morning") and the kind of work ("reply", "post", "pay",
// "delete", "summary", "draft"). What it cannot read it refuses with the part it missed, never a guess. The routine itself is the
// package's: `createRoutine` checks the proposal, so a card is always a routine the package would make, and one that replies,
// sends, pays or deletes always asks first. The connected runtime has no such reader: it says the words need a model (row 304b).
import { createRoutine, describeTrigger, type ActionKind, type Trigger } from "@manut/routine-rules";
import { MAX_WORDS, type RoutineProposal } from "../routines";

export type WordsRefusal = "empty" | "too_long" | "unclear_when" | "unclear_what";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const SHORT = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** Work that is said so wherever its word stands: a routine that deletes or pays is one, even when it also "sends" a receipt. */
const WEIGHTY: ReadonlyArray<[RegExp, ActionKind]> = [
  [/\b(delete|remove|clear out|erase)\b/, "delete"],
  [/\b(pay|payment|transfer)\b/, "pay"],
];

/** The other kinds of work, read by the word that comes first: "draft a post" is a draft, "post a draft" a send. */
const WORK: ReadonlyArray<[RegExp, ActionKind]> = [
  [/\b(reply|replies|answer|respond)\b/, "reply"],
  [/\b(post|send|message|remind|announce|share)\b/, "send"],
  [/\b(summary|summari[sz]e|brief|report|recap|sum up)\b/, "brief"],
  [/\b(draft|write|prepare)\b/, "draft"],
];

const two = (n: number) => String(n).padStart(2, "0");

/** The time of day the words name, as "HH:MM", or null when they name none. "at 9" and "9:30" are the 24-hour clock unless am or
 *  pm follows; "morning" is 09:00 and "evening" 18:00 when no clock is given. */
function timeOf(words: string): string | null {
  // Three shapes of a clock: "at 9" (with or without minutes or am/pm), "9:30", and "9pm". A bare number ("the 15th", "2 posts")
  // is never a time.
  const clock = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b|\b(\d{1,2}):(\d{2})\s*(am|pm)?\b|\b(\d{1,2})\s*(am|pm)\b/.exec(words);
  if (clock) {
    let hour = Number(clock[1] ?? clock[4] ?? clock[7]);
    const minute = Number(clock[2] ?? clock[5] ?? 0);
    const half = clock[3] ?? clock[6] ?? clock[8];
    if (half && (hour < 1 || hour > 12)) return null;
    if (half === "pm" && hour < 12) hour += 12;
    if (half === "am" && hour === 12) hour = 0;
    return hour <= 23 && minute <= 59 ? `${two(hour)}:${two(minute)}` : null;
  }
  if (/\bmorning\b/.test(words)) return "09:00";
  if (/\b(evening|tonight)\b/.test(words)) return "18:00";
  if (/\bnoon\b/.test(words)) return "12:00";
  return null;
}

/** Whether the words give a clock, as `timeOf` reads one: "at 9", "9:30" (two digits of minutes, so a ratio such as "1:1
 *  messages" is not one, CodeRabbit on #939) or "9pm". */
function gaveAClock(words: string): boolean {
  return /\bat\s+\d|(?:^|\D)\d{1,2}:\d{2}(?!\d)|\d\s*(am|pm)\b/.test(words);
}

/** How often, as the package's trigger, or null when the words do not say. */
function triggerOf(words: string): Trigger | null {
  const at = timeOf(words);
  // A clock the words gave but that is no time ("at 27") is unclear, never quietly another time, for a night window too.
  const gaveClock = gaveAClock(words);
  if (at === null && gaveClock) return null;
  if (/\b(every night|overnight|each night|nightly)\b/.test(words)) {
    const range = /\bfrom\s+(\d{1,2})(?::(\d{2}))?\s+(?:to|until|till)\s+(\d{1,2})(?::(\d{2}))?/.exec(words);
    if (range) return { kind: "window", from: `${two(Number(range[1]))}:${range[2] ?? "00"}`, to: `${two(Number(range[3]))}:${range[4] ?? "00"}` };
    // A time after "until" or "till" is where the night ends, never where it starts ("every night until 6am"): the start is
    // the clock before it, or the default 22:00 when there is none (CodeRabbit on #939).
    // The whole endpoint token is taken and checked, so a malformed one ("until 6:999") is unclear and never read as the "6" it starts
    // with (CodeRabbit on #964). Only the words before "until" can give the start, so a later "at 9pm" is not the night's start.
    const end = /\b(?:until|till)\s+(\d[\d:]*(?:\s*(?:am|pm)\b)?)/.exec(words);
    if (end) {
      const shape = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(end[1]!);
      const to = shape ? timeOf(`at ${end[1]}`) : null;
      if (!to) return null;
      const before = words.slice(0, end.index);
      return { kind: "window", from: gaveAClock(before) ? timeOf(before) ?? "22:00" : "22:00", to };
    }
    // An explicit time is where the night starts; the default window is only for words that gave none.
    return { kind: "window", from: gaveClock && at ? at : "22:00", to: "08:00" };
  }
  const time = at ?? "09:00";
  if (/\blast day of (the|each|every) month\b/.test(words)) return { kind: "monthly", day: "last", at: time };
  const monthDay = /\b(?:on the|the)\s+(\d{1,2})(?:st|nd|rd|th)\b/.exec(words);
  if (monthDay && /\b(month|monthly)\b/.test(words)) return { kind: "monthly", day: Number(monthDay[1]), at: time };
  if (/\bweekdays\b/.test(words)) return { kind: "weekly", weekdays: [1, 2, 3, 4, 5], at: time };
  if (/\bweekends?\b/.test(words)) return { kind: "weekly", weekdays: [0, 6], at: time };
  const days = DAYS.flatMap((day, i) => (new RegExp(`\\b(${day}s?|${SHORT[i]})\\b`).test(words) ? [i] : []));
  if (days.length > 0) return { kind: "weekly", weekdays: days, at: time };
  if (/\b(every day|daily|each day|every morning|every evening|each morning|each evening)\b/.test(words)) return { kind: "daily", at: time };
  return null;
}

function firstWork(words: string): ActionKind | undefined {
  const found = WORK.flatMap(([pattern, kind]) => {
    const at = pattern.exec(words)?.index;
    return at === undefined ? [] : [{ at, kind }];
  });
  return found.sort((a, b) => a.at - b.at)[0]?.kind;
}

/** The owner's words read as a routine to confirm, or what could not be read. Its name is the words as typed, trimmed: the
 *  owner's own. Without a zone it is the package's own, as Practice's routines are made. */
export function proposeFromWords(raw: string, timeZone?: string): { ok: true; proposal: RoutineProposal } | { ok: false; reason: WordsRefusal } {
  const name = raw.trim();
  if (!name) return { ok: false, reason: "empty" };
  if ([...name].length > MAX_WORDS) return { ok: false, reason: "too_long" };
  const words = name.toLowerCase();
  const trigger = triggerOf(words);
  if (!trigger) return { ok: false, reason: "unclear_when" };
  const action = WEIGHTY.find(([pattern]) => pattern.test(words))?.[1] ?? firstWork(words);
  if (!action) return { ok: false, reason: "unclear_what" };
  // A window is how the package says "through the night", and only a reply waits for messages through one; any other work said
  // for the night runs once, at the window's start.
  const timing: Trigger = trigger.kind === "window" && action !== "reply" ? { kind: "daily", at: trigger.from } : trigger;
  const made = createRoutine({ id: "proposal", name, action, trigger: timing, ...(timeZone ? { timeZone } : {}) });
  if (!made.ok) return { ok: false, reason: made.reason === "invalid_name" ? "too_long" : "unclear_when" };
  const { routine } = made;
  return { ok: true, proposal: { name: routine.name, action: routine.action, trigger: routine.trigger, when: describeTrigger(routine), timeZone: routine.timeZone, asksFirst: routine.asksFirst } };
}
