/// A model's reading of a routine from the owner's own words (item 237t2), and the strict reader of that answer. The model
/// only proposes: its answer is untrusted text, so it is read here against one fixed list of shapes, and anything else is
/// refused rather than repaired. What it proposes then goes through `createRoutine` like any other proposal, so whether the
/// routine asks first is this package's call and never the model's: the answer has no `asksFirst`, and one that carries
/// any field outside the list is refused.
///
/// The shapes taken, each a single JSON object and nothing else (no text around it, no code fence):
///   { "action": <kind>, "trigger": { "kind": "daily", "at": "HH:MM" } }
///   { "action": <kind>, "trigger": { "kind": "weekly", "weekdays": [0..6, ...], "at": "HH:MM" } }
///   { "action": <kind>, "trigger": { "kind": "monthly", "day": 1..28 | "last", "at": "HH:MM" } }
///   { "action": <kind>, "trigger": { "kind": "window", "from": "HH:MM", "to": "HH:MM" } }
///   { "unclear": "when" } or { "unclear": "what" }
/// where <kind> is one of `brief`, `draft`, `reply`, `send`, `pay`, `delete`. A stock trigger is not taken: words alone
/// cannot be checked against a shop's stock, and Practice's reader never proposes one either.
import type { ActionKind, Trigger } from "./index";

/// The longest answer read, in UTF-16 code units (the unit a JavaScript string counts). The longest valid answer, a weekly
/// trigger on all seven days with spaces, is under 120, so only a model that went wrong passes it; past it the answer is
/// refused whole, never cut, since a cut JSON object is not one.
export const MAX_ROUTINE_ANSWER_CHARS = 400;

/// The model's reading: a routine's kind of work and timing, or which of the two the words did not say.
export type RoutineAnswer =
  | { action: ActionKind; trigger: Exclude<Trigger, { kind: "stockBelow" }> }
  | { unclear: "when" | "what" };

const KINDS: readonly ActionKind[] = ["brief", "draft", "reply", "send", "pay", "delete"];
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

function plain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/// Whether `value` has exactly these own keys, no more and no fewer.
function exactly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

const clock = (value: unknown): value is string => typeof value === "string" && CLOCK.test(value);

function triggerOf(value: unknown): Exclude<Trigger, { kind: "stockBelow" }> | null {
  if (!plain(value)) return null;
  switch (value.kind) {
    case "daily":
      return exactly(value, ["kind", "at"]) && clock(value.at) ? { kind: "daily", at: value.at } : null;
    case "weekly": {
      if (!exactly(value, ["kind", "weekdays", "at"]) || !clock(value.at) || !Array.isArray(value.weekdays)) return null;
      const days = value.weekdays as unknown[];
      if (days.length === 0 || days.length > 7) return null;
      if (!days.every((day) => typeof day === "number" && Number.isInteger(day) && day >= 0 && day <= 6)) return null;
      // A day named twice is an answer that went wrong, not a routine that runs twice that day.
      if (new Set(days).size !== days.length) return null;
      return { kind: "weekly", weekdays: [...(days as number[])].sort((a, b) => a - b), at: value.at };
    }
    case "monthly": {
      if (!exactly(value, ["kind", "day", "at"]) || !clock(value.at)) return null;
      const day = value.day;
      if (day === "last") return { kind: "monthly", day, at: value.at };
      // The package's own range (`checkTrigger`): days past the 28th do not come every month.
      return typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 28 ? { kind: "monthly", day, at: value.at } : null;
    }
    case "window":
      return exactly(value, ["kind", "from", "to"]) && clock(value.from) && clock(value.to) && value.from !== value.to
        ? { kind: "window", from: value.from, to: value.to }
        : null;
    default:
      return null;
  }
}

/// The answer as one of the shapes above, or null for anything else. A new object is built from the fields read, so nothing
/// else the value carried can travel on.
export function routineAnswerOf(value: unknown): RoutineAnswer | null {
  if (!plain(value)) return null;
  if (exactly(value, ["unclear"])) return value.unclear === "when" || value.unclear === "what" ? { unclear: value.unclear } : null;
  if (!exactly(value, ["action", "trigger"])) return null;
  if (!KINDS.includes(value.action as ActionKind)) return null;
  const trigger = triggerOf(value.trigger);
  return trigger ? { action: value.action as ActionKind, trigger } : null;
}

/// A model's answer text read as a routine answer, or null: not a string, empty, over `MAX_ROUTINE_ANSWER_CHARS`, not one
/// JSON object with only white space around it, or not one of the shapes.
export function readRoutineAnswer(text: unknown): RoutineAnswer | null {
  if (typeof text !== "string" || text.length > MAX_ROUTINE_ANSWER_CHARS) return null;
  const trimmed = text.trim();
  // JSON.parse would take a bare string or number too; only an object is an answer.
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  return routineAnswerOf(parsed);
}

/// The timing a proposal is made with. A window is how the package says "through the night", and only a reply waits for
/// messages through one; any other work said for the night runs once, at the window's start (item 237t's rule, kept in one
/// place so Practice's reader, the API and the connected runtime make the same routine of the same reading).
export function proposedTiming(action: ActionKind, trigger: Trigger): Trigger {
  return trigger.kind === "window" && action !== "reply" ? { kind: "daily", at: trigger.from } : trigger;
}
