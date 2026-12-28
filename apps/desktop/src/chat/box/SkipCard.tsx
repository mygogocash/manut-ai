// The card that turns on a mode that skips every ask, for a coding lane (item 355) or a chat with Buddy (item 356): what then
// runs unasked, and that Manut's own approvals still ask. One card for both, so the two say the same things the same way. The
// focus starts on Cancel; Cancel, Esc and a click outside leave the mode as it was, and only Turn on sets it. The opener hands
// the focus back to the approval chip on every way out.
import type { ReactNode } from "react";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { t } from "../../i18n";
import { modeLabel } from "../../sessions/controls";
import { agentDef } from "../../sessions/agents";

export interface SkipCardProps {
  /** Whether the card is open (defaults to `true` for conditionally mounted callers). */
  open?: boolean;
  /** the agent whose mode it is (`claude`, `codex`) */
  agent: string;
  mode: string;
  /** a coding lane's card, or a chat's: the title and the closing line say which */
  scope: "lane" | "chat";
  onCancel: () => void;
  onConfirm: () => void;
  /** what this scope's card says between its first line and Manut's own approvals (a chat's folder and servers) */
  children?: ReactNode;
}

export function SkipCard({ open = true, agent, mode, scope, onCancel, onConfirm, children }: SkipCardProps) {
  const name = modeLabel(mode, agent);
  const who = agentDef(agent).label;
  const lane = scope === "lane";
  return (
    <ConfirmDialog
      open={open}
      title={t(lane ? "ctl.skip.title" : "box.skip.title", { mode: name })}
      testId="skip-card"
      onCancel={onCancel}
      buttons={(primary) => (
        <>
          <button ref={primary} type="button" className="upd-dlg-btn primary" onClick={onCancel} data-testid="skip-card-cancel">
            {t("ctl.skip.cancel")}
          </button>
          <button type="button" className="upd-dlg-btn" onClick={onConfirm} data-testid="skip-card-on">
            {t("ctl.skip.on", { mode: name })}
          </button>
        </>
      )}
    >
      <p>{t(lane ? "ctl.skip.body" : "box.skip.body", { agent: who })}</p>
      {children}
      <p>{t(lane ? "ctl.skip.still" : "box.skip.still")}</p>
      <p>{t(lane ? "ctl.skip.after" : "box.skip.after")}</p>
    </ConfirmDialog>
  );
}
