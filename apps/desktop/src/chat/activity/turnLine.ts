// What a finished turn's one line says (design rule 6). The line is the same words in both views of a lane (item 251c): the developer's
// opens into its steps, and the owner's is this and nothing more. Row 250 replaces these words with "Edited 3 files and ran 14 tests"
// by changing this one function, so neither view has to change.
import { t as tr } from "../../i18n";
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
