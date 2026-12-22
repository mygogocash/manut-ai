import { t } from "../../i18n";

/** steer queue sessions: actions that are off, each with its one-line reason (a SESSIONS agent without its own
 *  steer; a message already handed to the agent). */
export type QueueOffReasons = Partial<Record<QueueChoice, string>>;

export type QueueChoice = "now" | "steer" | "edit" | "delete" | "send";

/** The buttons before a held message (steer queue), with no menu between the person and the action (khope: a menu
 *  for this is one step too many).
 *  - ↵ sends it now: Steer, into the running answer without stopping it; where the agent has no steer of its own,
 *    Send now (stop the answer, send this one first). A steer whose answer never came: send it again as a new one.
 *  - ↓ puts it back in the message box, to fix or add to.
 *  - × (shown on hover or focus) drops it.
 *  An action that is off says why in its tooltip and does nothing. */
export function QueueMark({
  onPick,
  busy = false,
  off = {},
  unknown = false,
}: {
  onPick: (c: QueueChoice) => void;
  busy?: boolean;
  off?: QueueOffReasons;
  /** A steer whose answer never came (it may be in the answer already): only Send or Delete. */
  unknown?: boolean;
}) {
  const go: QueueChoice = unknown ? "send" : off.steer ? "now" : "steer";
  const goTip = unknown ? t("sq.sendTip") : go === "steer" ? t("sq.steerTip") : t("sq.sendNowTip");
  const button = (c: QueueChoice, glyph: string, label: string, tip: string, testId: string, cls = "") => (
    <button
      type="button"
      className={`sq-mark${cls}${off[c] ? " off" : ""}`}
      aria-label={label}
      title={off[c] ?? tip}
      aria-disabled={off[c] ? true : undefined}
      disabled={busy}
      onClick={() => {
        if (!off[c]) onPick(c);
      }}
      data-testid={testId}
      data-choice={c}
    >
      {glyph}
    </button>
  );
  return (
    // × on the outside: hidden at rest, it leaves no gap between ↵ ↓ and the bubble
    <span className="sq-w" data-testid="queue-acts">
      {button("delete", "×", t("sq.delete"), t("sq.deleteTip"), "queue-delete", " sq-x")}
      {button(go, "↵", unknown ? t("sq.send") : go === "steer" ? t("sq.steer") : t("sq.sendNow"), goTip, "queue-mark")}
      {!unknown && button("edit", "↓", t("sq.edit"), t("sq.editTip"), "queue-edit")}
    </span>
  );
}

export type QueueActionMode = "steer" | "now" | "wait" | "unknown" | "unused";

/** Plain-language summary of what the one-click actions beside a held message will do (UX E08, #1122). */
export function queueActionSummary({
  off = {},
  unknown = false,
  unused = false,
}: {
  off?: QueueOffReasons;
  unknown?: boolean;
  unused?: boolean;
}): { mode: QueueActionMode; text: string } {
  if (unknown) {
    return unused
      ? { mode: "unused", text: t("sq.unusedDetail") }
      : { mode: "unknown", text: t("sq.unknownDetail") };
  }
  const go: QueueChoice = off.steer ? "now" : "steer";
  if (off[go]) {
    return { mode: "wait", text: off[go] || t("sq.labelHanded") };
  }
  return go === "steer"
    ? { mode: "steer", text: t("sq.labelSteer") }
    : { mode: "now", text: t("sq.labelNow") };
}

/** Plain-language follow-up status line drawn beside/under a held message without altering the × ↵ ↓ buttons. */
export function QueueExplain({
  off = {},
  unknown = false,
  unused = false,
}: {
  off?: QueueOffReasons;
  unknown?: boolean;
  unused?: boolean;
}) {
  const summary = queueActionSummary({ off, unknown, unused });
  return (
    <div className="sq-explain" data-testid="queue-action-label" data-mode={summary.mode}>
      {summary.text}
    </div>
  );
}
