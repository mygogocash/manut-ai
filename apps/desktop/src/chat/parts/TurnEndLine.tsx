import { t } from "../../i18n";
import { Icon } from "../../ui/icons";
import { endWords, type TurnEnd } from "./turnEnd";

/** The line after a turn that was stopped or failed (turnEnd.ts). A stopped turn gets the one quiet line the system's own notes
 *  have, between two hairlines; a failed one a red line that says why, with Try again when the person's message can go again as it
 *  stands. Try again is not a send of its own: the caller hands the words to the box's own send. */
export function TurnEndLine({ end, member, onRetry }: { end: TurnEnd; member: boolean; onRetry?: () => void }) {
  const words = endWords(end, member);
  if (end.kind === "stopped") {
    return (
      <div className="line sys" data-testid="turn-stopped" data-allowed={end.allowed}>
        <span className="line-t">{words}</span>
      </div>
    );
  }
  return (
    <div className="turn-failed" data-testid="turn-failed">
      <span className="turn-failed-ic" aria-hidden="true">
        <Icon name="circle-x" />
      </span>
      <span className="turn-failed-words">{words}</span>
      {onRetry && (
        <button type="button" className="turn-retry" onClick={onRetry} title={t("cmp.regenTip")} data-testid="turn-retry">
          {t("ans.tryAgain")}
        </button>
      )}
    </div>
  );
}
