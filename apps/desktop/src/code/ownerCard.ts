// A card of Kit's work in the Code room's Simple view (item 328; docs/design/redesign/flows/code.md, "Choose your view" and "The
// owner's lane: one button"). A card is the lane's one mark (laneMark.ts, item 167b) said in an owner's words: the state the mark
// decides and the tone it draws are the mark's, so a card is never another colour than the lane is in the side menu, the Lanes band
// or its own header; only the words are plainer, as the owner's one button says the lane's own step in plainer words (item 251d).
// The one thing a card adds is a merged request, which the mark does not know of and the owner reads as Done.
//
// A card has exactly one button, which opens the lane (`openLane`), and it is the primary one only when the card wants the person:
// the lane asks, Kit finished, a check failed, or Kit stopped. Opening a lane answers no ask, sends nothing and touches no approval,
// so whatever the person then does there (an answer, Send for review, Use this change) goes through the lane's own one path.
//
// Nothing here may say a file path, a branch or a log, which the Simple view never shows: a card's words are the app's own, and the
// only words of the lane's it carries are its title. The step the agent names (`row.step`), the ask's command (`row.line`) and an
// error's text (`row.error`) are left out on purpose, since each can hold a path or a log line.
import type { Key } from "../i18n";
import type { LaneStatus } from "./lane";
import { laneMarkOf, type LaneTone } from "./laneMark";
import type { LaneRow, Progress } from "./Lanes";
import type { RowPlace } from "../sidebar/rows";

export type CardKind = "building" | "needs" | "ready" | "check" | "stopped" | "back" | "done";

/** The card each state of the mark is. Every state a lane can be in is here, so a new state fails the type check until it has a card. */
const KIND: Record<LaneStatus, CardKind> = {
  needs_you: "needs",
  working: "building",
  failed: "stopped",
  reverted: "back",
  checked: "ready",
  tests_failed: "check",
  unconfirmed: "ready",
  stale: "ready",
  not_run: "ready",
};

/** The cards that want the person: their one button is the primary one, and a change into one is said aloud. */
const WANTS: ReadonlySet<CardKind> = new Set<CardKind>(["needs", "ready", "check", "stopped"]);

export interface OwnerCard {
  kind: CardKind;
  /** The mark's tone (Done: ok). */
  tone: LaneTone;
  /** Whether the dot beside the words moves: only work in progress does (docs/motion.md). */
  pulses: boolean;
  /** The state, in an owner's words. */
  state: Key;
  /** One sentence under it, in the app's own words. */
  line: Key;
  /** "3 of 5", while Kit is building and its agent keeps a todo list. */
  progress: Progress | null;
  /** Whether the card's one button is the primary one. */
  primary: boolean;
  /** The lane's last turn ended while the person was elsewhere, and they have not opened it since: the title is weight 600. */
  notLooked: boolean;
}

/** The card of one lane, in its place in the list. A lane that settled (merged, quiet for days, or put aside) never has the primary
 *  button: the person has already dealt with it, or chose to leave it. A row that does not say whether it was seen is read as seen, as
 *  the mark reads it. */
export function ownerCardOf(row: Pick<LaneRow, "status" | "merged" | "progress"> & Partial<Pick<LaneRow, "notLooked">>, place: RowPlace = "normal"): OwnerCard {
  const mark = laneMarkOf(row.status, row.notLooked);
  // a merged request is done, unless Kit is at work on the lane again or it asks: those are what the person needs to know first
  const done = row.merged === true && row.status !== "working" && row.status !== "needs_you";
  const kind: CardKind = done ? "done" : KIND[row.status];
  return {
    kind,
    tone: done ? "ok" : mark.tone,
    pulses: mark.pulses,
    state: `room.state.${kind}`,
    line: `room.line.${kind}`,
    progress: kind === "building" ? (row.progress ?? null) : null,
    primary: WANTS.has(kind) && place !== "settled",
    notLooked: mark.notLooked,
  };
}

/** What a screen reader is told when a card turns into one that wants the person, as the flow's "Order form is ready for you": such a
 *  change among `cards`, against the kinds they had before (`was`, by lane id), the last in the list's order when two change at once (a
 *  polite region says one thing at a time, and each card still says its own state). A card that is new to the list says nothing, so
 *  opening the room reads out nothing; nor does a card that stays as it was. */
export function cardNews(was: ReadonlyMap<string, CardKind>, cards: readonly { id: string; title: string; kind: CardKind }[]): { key: Key; title: string } | null {
  let news: { key: Key; title: string } | null = null;
  for (const c of cards) {
    const before = was.get(c.id);
    if (before === undefined || before === c.kind || !WANTS.has(c.kind)) continue;
    news = { key: `room.news.${c.kind as "needs" | "ready" | "check" | "stopped"}`, title: c.title };
  }
  return news;
}

/** What the polite region holds next to say `words`, after it held `was`. A live region speaks when its text changes, so the same words
 *  again (a lane ready for the person a second time, after they asked Kit for more) get a no-break space added, or taken away when they
 *  had one: a screen reader does not read it, and the text has changed. */
export function sayAgain(was: string, words: string): string {
  return was === words ? `${words} ` : words;
}
