// What a finished turn's one line says (design rule 6). The line is the same words in both views of a lane (item 251c): the developer's
// opens into its steps, and the owner's is this and nothing more. Row 250 replaces these words with "Edited 3 files and ran 14 tests"
// by changing this one function, so neither view has to change.
import { t as tr } from "../../i18n";
import { elapsed } from "../../app/time";
import type { Turn } from "../../state/types";

export type TurnLineState = "live" | "done" | "interrupted" | "ended" | "error";

/** The state a turn's line is drawn in: working, or how the turn ended. */
export const turnLineState = (turn: Pick<Turn, "outcome">, live: boolean): TurnLineState =>
  live ? "live" : turn.outcome === "interrupted" || turn.outcome === "ended" || turn.outcome === "error" ? turn.outcome : "done";

/** The words of a line that is not working any more: `total` is the turn's time already worded, `n` the count of its steps. A live
 *  turn has no summary here: its line is the ticker. */
export function turnSummary(state: TurnLineState, total: string, n: number, error?: string): string {
  if (state === "done") return n === 0 ? tr("act.worked0", { t: total }) : n === 1 ? tr("act.worked1", { t: total }) : tr("act.worked", { t: total, n });
  if (state === "interrupted") return tr("act.stopped", { t: total });
  if (state === "ended") return tr("act.ended", { t: total });
  if (state === "error") return `${tr("act.failedAfter", { t: total })}${error ? ` · ${error}` : ""}`;
  return "";
}

/** The count of a turn's steps as its line says it: a delegate_task that handed out dag parts is one step per part. */
export const stepCount = (turn: Pick<Turn, "steps">): number => turn.steps.reduce((k, st) => k + (st.name === "delegate_task" && st.dag?.length ? st.dag.length : 1), 0);

/** The line of a turn that has ended, for a window that has no clock and no steps to open (item 251q): the same words the lane's
 *  owner-view line says, from the same function. A turn that is still working has none here, since the window cannot tick, and a turn
 *  with neither an end nor an outcome is still working. */
export function finishedLine(turn: Turn): string {
  if (turn.endedAt === undefined && turn.outcome === undefined) return "";
  return turnSummary(turnLineState(turn, false), elapsed(Math.max(0, (turn.endedAt ?? turn.startedAt) - turn.startedAt)), stepCount(turn), turn.error);
}
