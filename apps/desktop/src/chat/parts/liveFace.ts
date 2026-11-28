import { answerSoFar, askOpen, turnHasActivity, type Chat, type TimelineItem, type Turn } from "../../state/store";
import { t } from "../../i18n";

/** Whether a running turn waits on a card of its own (item 167b): an approval or a question is open and the turn's status says it
 *  waits (the reducer sets "Needs you" or "Waiting for your answer" when the card comes, and takes it off when the last one is
 *  answered). A shop's request is no turn's and leaves the turn's status alone, so it is not a wait; the status tells the two apart.
 *  While a turn waits nothing is being worked on, so no working ring turns, no spinner spins and no line shimmers, and the face shows
 *  its waiting look (docs/motion.md: only work in progress loops, and approvals and errors do not bounce). */
export function turnWaits(chat: Pick<Chat, "turn" | "items"> | undefined): boolean {
  const turn = chat?.turn;
  if (!chat || !turn || (turn.status !== t("live.waitApproval") && turn.status !== t("live.waitAnswer"))) return false;
  return chat.items.some((i) => (i.kind === "approval" || i.kind === "clarify") && askOpen(chat.items, i));
}

/** Which row of a running turn carries the bot's ringed face: the typing bubble until the answer starts (it stays
 *  through statuses and tool steps, the activity line under it; owner 2026-11-19), the live activity line while an
 *  ask card hides the dots, then the answer being written (once a whole line of it shows). One face in the live
 *  run at every moment, in the
 *  same column, so the face never blinks out when the first status ("OMH — recalled 2 memories") arrives. While an
 *  ask card waits on the person the line keeps it (it says "Waiting for approval"). A bot bubble that landed after
 *  the line (an answer mid-turn, an away session) carries its own face, so the line then has none. */
export function liveFaceRow(items: TimelineItem[], turn: Turn | null | undefined, typing: boolean): "typing" | "activity" | "streaming" | null {
  if (!turn) return null;
  if (answerSoFar(turn)) return "streaming";
  if (typing) return "typing";
  if (!turnHasActivity(turn)) return null;
  const at = items.findIndex((i) => i.kind === "activity" && i.id === turn.id);
  if (at < 0) return null;
  for (let k = at + 1; k < items.length; k++) if (items[k].kind === "assistant") return null;
  return "activity";
}
