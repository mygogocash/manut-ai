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
import type { TagTone } from "@manut/ui-kit";
import { dayTime } from "../app/time";
import { t, type Key } from "../i18n";
import type { CapsuleState } from "../ui/capsule";
import { laneStatus, laneTag, type LaneFacts, type LaneStatus } from "./lane";

/** The coding agent's status tones: ok, err, run, warn, and the plain one. */
export type LaneTone = ReturnType<typeof laneTag>["tone"];

/** The tone of the UI kit's tag that draws a mark's tone (item 328, code/LaneTag.tsx): the marks say ok, err, run and warn, and the tag says
 *  ok, bad, work and wait, drawing the dot that moves for work alone. A mark with no tone is idle. */
export const TAG_TONE: Readonly<Record<LaneTone, TagTone>> = { ok: "ok", err: "bad", run: "work", warn: "wait", "": "idle" };
export const tagTone = (tone: LaneTone): TagTone => TAG_TONE[tone];

export interface LaneMark {
  /** The state, as `laneStatus` decided it. */
  status: LaneStatus;
  tone: LaneTone;
  /** The state's words (one dictionary key), which a mark with no room for them gives a screen reader. */
  words: Key;
  /** The slot those words have: how many tests passed, for a Checked lane whose run gave a count ("Checked: 14 tests passed"). */
  vars?: { n: number };
  /** Whether the mark moves: only work in progress does. */
  pulses: boolean;
  /** The turn ended while the lane's chat was off screen, and the person has not opened it since. */
  notLooked: boolean;
  /** The step a working lane is on, when it is one of the status capsule's five states (item 168, ui/capsule.ts): the open lane's header
   *  draws that step's grid where the working dot pulsed. Only a lane that is working has one, so Needs you and a failure never do. */
  capsule?: CapsuleState;
}

/** The states a finished turn that was not looked at still shows: the ones a lane reads by its rewind or its tests. */
const LOOKED_AT_SHOWS: ReadonlySet<LaneStatus> = new Set<LaneStatus>(["reverted", "checked", "tests_failed", "unconfirmed", "stale", "not_run"]);

/** The one mark of a lane in `status`. `unseen`: the sessions store says its last turn ended while the person was not looking and they
 *  have not opened it since. `capsule`: the state of the lane's running turn (ui/capsule.ts `capsuleOf`), kept only for a lane that is
 *  working. `passed`: how many tests the last run passed (`passedOf`, a row's `passed`), which a Checked lane's words say. */
export function laneMarkOf(status: LaneStatus, unseen = false, capsule?: CapsuleState | null, passed?: number | null): LaneMark {
  const tag = laneTag(status, passed);
  return {
    status,
    tone: tag.tone,
    words: tag.key,
    ...(tag.vars ? { vars: tag.vars } : {}),
    pulses: status === "working",
    notLooked: unseen && LOOKED_AT_SHOWS.has(status),
    ...(status === "working" && capsule ? { capsule } : {}),
  };
}

/** The mark's words as a person reads them, with their slot filled: the one place every list of lanes says a lane's state in words, so no
 *  place can say a Checked lane without the count its neighbours say. */
export const markWords = (m: Pick<LaneMark, "words" | "vars">): string => t(m.words, m.vars);

/** The same from the facts a lane's state is read from, in `laneStatus`'s order of priority. */
export const laneMarkFor = (facts: LaneFacts, unseen = false): LaneMark => laneMarkOf(laneStatus(facts), unseen);

/** The states the open lane's header says with a tag after its branch, as the Code board's top bar draws them (code/LaneStep.tsx): what
 *  the lane's work showed once a turn is over. That tag is the lane's one mark there. Working, Needs you and an ending are the header's
 *  own words, which say them where the person looks first, and the dot beside those words is the mark. */
export const HEAD_TAGGED: readonly LaneStatus[] = ["checked", "tests_failed", "unconfirmed", "stale", "not_run", "reverted"];

/** Whether the open lane's header draws the dot: only for the states it does not say with a tag, so a lane has one mark there. */
export const headDot = (m: LaneMark): boolean => !HEAD_TAGGED.includes(m.status);

/** The words beside the dot in an open lane's header: the state's own (Working, Needs you), and Ready, as the header has always said
 *  of a session waiting for its next message, when the tag after the branch says the state. */
export const headWords = (m: LaneMark): Key => (headDot(m) ? m.words : "ss.ready");

/** "Finished at 14:32." for a lane that was not looked at, with the day first on any other day (`dayTime`); null when it was not, or
 *  when no time is known. `finishedAt`: when its last turn ended (ms), which `LaneRow` carries. */
export function finishedWords(notLooked: boolean, finishedAt: number | undefined, now: number): string | null {
  return notLooked && finishedAt !== undefined ? t("lane.line.finished", { when: dayTime(finishedAt, now) }) : null;
}
