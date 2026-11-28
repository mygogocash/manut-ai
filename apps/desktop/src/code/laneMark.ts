// One mark a lane (item 167b; docs/paradev-ux.md, "An agent's state, and needing the person"): the state `laneStatus` decides, made
// into the one thing every place that lists a lane draws, so the side menu, the Lanes band, the palette and the open lane's header
// cannot say different things about one lane. Paradev rolls an agent's status up by priority and draws one glyph for a row (its
// `getHighestPriorityStatus`); here the priority is `laneStatus`'s own order (an ask, then a turn running, then a session that ended in
// an error, then a rewind, then what the lane's tests said), and this file adds only what each place needs to draw it: the tone, the
// words, whether it moves, and whether the person has looked at the lane since its turn ended.
//
// What may move is docs/motion.md's: only work in progress loops. The working mark pulses; Needs you and a failure appear and stay
// still (Paradev's pinging dots are kept out on purpose), and so does every other state.
//
// Not looked at is Paradev's ready for review, adapted: a lane whose turn ended while its chat was not on screen is not looked at until
// the person opens it. It has no colour of its own (colour keeps its four meanings): the mark stays the state's, the title is weight
// 600, the brand's one emphasis, and the line says when the turn finished. An ask always takes over, a turn that runs has not
// finished, and a session that ended in an error is already the loudest thing a lane can say, so the weight and the line show only
// over a lane that reads by its tests or by a rewind. Whether the person has looked is the sessions store's own `unseen` mark
// (sessions/sessions.ts `flag` and `seen`, which already never flag the session on screen), so this file only reads it.
import { dayTime } from "../app/time";
import { t, type Key } from "../i18n";
import { laneStatus, laneTag, type LaneFacts, type LaneStatus } from "./lane";

/** The kit's status tones: ok, err, run, warn, and the plain one. */
export type LaneTone = ReturnType<typeof laneTag>["tone"];

export interface LaneMark {
  /** The state, as `laneStatus` decided it. */
  status: LaneStatus;
  tone: LaneTone;
  /** The state's words (one dictionary key), which a mark with no room for them gives a screen reader. */
  words: Key;
  /** Whether the mark moves: only work in progress does. */
  pulses: boolean;
  /** The turn ended while the lane's chat was off screen, and the person has not opened it since. */
  notLooked: boolean;
}

/** The states a finished turn that was not looked at still shows: the ones a lane reads by its rewind or its tests. */
const LOOKED_AT_SHOWS: ReadonlySet<LaneStatus> = new Set<LaneStatus>(["reverted", "checked", "tests_failed", "unconfirmed", "not_run"]);

/** The one mark of a lane in `status`. `unseen`: the sessions store says its last turn ended while the person was not looking and they
 *  have not opened it since. */
export function laneMarkOf(status: LaneStatus, unseen = false): LaneMark {
  const tag = laneTag(status);
  return { status, tone: tag.tone, words: tag.key, pulses: status === "working", notLooked: unseen && LOOKED_AT_SHOWS.has(status) };
}

/** The same from the facts a lane's state is read from, in `laneStatus`'s order of priority. */
export const laneMarkFor = (facts: LaneFacts, unseen = false): LaneMark => laneMarkOf(laneStatus(facts), unseen);

/** The words beside the mark in an open lane's header. They are the state's own, and a lane with nothing to report is Ready, as the
 *  header has always said of a session waiting for its next message: the mark beside them is the plain one the other places draw
 *  for the same lane, which they call Not run yet. */
export const headWords = (m: LaneMark): Key => (m.status === "not_run" ? "ss.ready" : m.words);

/** "Finished at 14:32." for a lane that was not looked at, with the day first on any other day (`dayTime`); null when it was not, or
 *  when no time is known. `finishedAt`: when its last turn ended (ms), which `LaneRow` carries. */
export function finishedWords(notLooked: boolean, finishedAt: number | undefined, now: number): string | null {
  return notLooked && finishedAt !== undefined ? t("lane.line.finished", { when: dayTime(finishedAt, now) }) : null;
}
