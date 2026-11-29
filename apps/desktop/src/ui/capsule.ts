// The status capsule's logic (item 168; the design canvas's Components: status capsule board, `KitCapsule`): which of five states an
// agent at work is in, the dots each state lights, and the one word it says. Nothing here is a new state. A state is read from what the
// activity line already says of the turn (`liveLabel`): the latest tool's own text, or the "Thinking…" status a turn gets from its
// thinking. Any other status (asking a subagent, using a skill, a retry, a lost connection, a wait on the person) is not one of the five,
// so it has no capsule and keeps the line's spinner.
//
// Only work in progress wears it. A turn that waits on a card (Needs you, Waiting for your answer), a turn that ended, a lost connection
// and a step that failed all read as null here, so no caller can draw a capsule for one by forgetting a check: those stay the still marks
// item 167b made (docs/decisions/167b-one-mark.md).
import { t, type Key } from "../i18n";
import { activityText, THINKING } from "../state/activity";
import type { Turn } from "../state/types";

export type CapsuleState = "thinking" | "reading" | "writing" | "running" | "searching";

/** The five states, in the order the design canvas shows them. */
export const CAPSULE_STATES: readonly CapsuleState[] = ["thinking", "reading", "writing", "running", "searching"];

/** The grid is 3 rows by 5 columns of round dots. A dot is numbered 1 to 15 along the rows (1 is top left, 5 top right, 15 bottom right),
 *  as the stylesheet's `:nth-child` counts them. */
export const CAPSULE_COLS = 5;
export const CAPSULE_ROWS = 3;
export const CAPSULE_DOT_COUNT = CAPSULE_COLS * CAPSULE_ROWS;

/** How many steps a loop is cut into: each lit dot starts a twelfth of the Pulse's 1.6 s after the one before it, so a light travels
 *  along the shape. */
export const CAPSULE_STEPS = 12;

/** The dots each state lights, and the step each starts on (0 to 11). A dot that is not here is off and stays dim. The shapes: a bloom
 *  from the middle (thinking), three lines of text read left to right and top to bottom (reading), a stroke drawn up and to the right
 *  (writing), a prompt and then its cursor (running), a light round a ring (searching). capsule.css holds the same table as rules, and
 *  capsule.test.ts fails when the two differ, or when the kit's `app.css` (the canvas's) holds another. */
export const CAPSULE_DOTS: Record<CapsuleState, Readonly<Record<number, number>>> = {
  thinking: { 8: 0, 3: 3, 7: 3, 9: 3, 13: 3 },
  reading: { 1: 0, 2: 1, 3: 2, 4: 3, 6: 4, 7: 5, 8: 6, 9: 7, 10: 8, 11: 9, 12: 10, 13: 11 },
  writing: { 11: 0, 12: 2, 8: 4, 9: 6, 5: 8 },
  running: { 1: 0, 7: 2, 11: 4, 14: 8, 15: 8 },
  searching: { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 10: 5, 15: 6, 14: 7, 13: 8, 12: 9, 11: 10, 6: 11 },
};

/** The word each state says: the activity line's own word for that step, so the bubble and the line under it never name one step two
 *  ways. A file written or patched is Editing there, so the state the canvas calls writing says Editing; changing the word is this one
 *  line. */
const WORDS: Record<CapsuleState, Key> = {
  thinking: "row.thinking",
  reading: "live.reading",
  writing: "live.editing",
  running: "live.running",
  searching: "live.searching",
};
export const capsuleWord = (state: CapsuleState): string => t(WORDS[state]);

/** The tools whose step a state stands for, by the names the activity line already knows (`VERBS` in state/activity.ts). Asking a
 *  subagent and using a skill are not here: they are not one of the five. */
const STEP_STATE: Readonly<Record<string, CapsuleState>> = {
  read_file: "reading",
  web_extract: "reading",
  search_files: "searching",
  web_search: "searching",
  write_file: "writing",
  patch: "writing",
  terminal: "running",
};

/** The state a running turn is in, from what the activity line says of it; null for a turn that has none of the five, that ended, or whose
 *  latest step failed. A wait on the person (Needs you, Waiting for your answer) and a lost connection are statuses of their own, which
 *  are neither a step's text nor Thinking, so they read null here without a check of theirs (capsule.test.ts drives the reducer into each). */
export function capsuleOf(turn: Pick<Turn, "status" | "steps" | "endedAt" | "outcome"> | null | undefined): CapsuleState | null {
  if (!turn || turn.endedAt !== undefined || turn.outcome !== undefined) return null;
  const last = turn.steps[turn.steps.length - 1];
  // the line names a step while its status is that step's own text (`liveLabel`); a failed step is a failure, which stays still
  if (last && turn.status === activityText(last.name, last.detail)) return last.ok === false ? null : (STEP_STATE[last.name] ?? null);
  return turn.status === THINKING ? "thinking" : null;
}
