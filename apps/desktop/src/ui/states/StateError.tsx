// U10 shared error state primitive: distinct from empty state and full-page crash. Covers both task/read failures
// ("card", with plain explanation, bad-tone summary banner, masked collapsible details, and retry/report actions) and
// unsent message failures ("inline", keeping the unsent draft visible with send-again and edit actions). Errors stay
// still on arrival and mask any technical details through @manut/mask-secrets before rendering.
import { maskSecrets } from "@manut/mask-secrets";
import { Button } from "@manut/ui-kit";
import type { Lang } from "../../i18n";
import { Icon } from "../icons";
import { StateActionButton, StateFace, type StateAction, type StateMemberId } from "./StateFace";
import { stateText } from "./statesCopy";
import "@manut/ui-kit/controls.css";
import "./statesU10.css";

export type StateErrorVariant = "card" | "inline";

export interface StateErrorProps {
  readonly variant?: StateErrorVariant | undefined;
  /** Optional team member reporting the failure in card mode. */
  readonly member?: StateMemberId | undefined;
  /** Optional speaker name above the explanation (for example "Arm"). */
  readonly who?: string | undefined;
  /** Short heading when no speaker name is used. */
  readonly title?: string | undefined;
  /** Plain explanation of what failed and what stayed safe. */
  readonly message?: string | undefined;
  /** Concise failure summary shown in the tinted bad banner (for example a file that could not open). */
  readonly summary?: string | undefined;
  /** Optional technical diagnostic line; always passed through maskSecrets before rendering inside collapsed details. */
  readonly details?: string | undefined;
  /** Optional primary recovery action ahead of Try again. */
  readonly primaryAction?: StateAction | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly retryLabel?: string | undefined;
  readonly retryBusy?: boolean | undefined;
  readonly onReport?: (() => void) | undefined;
  readonly reportLabel?: string | undefined;
  /** For `variant="inline"`: unsent message text kept as a draft so nothing the person typed is lost. */
  readonly draftText?: string | undefined;
  /** For `variant="inline"`: lets the person edit the saved draft before sending again. */
  readonly onEdit?: (() => void) | undefined;
  readonly editLabel?: string | undefined;
  /** Announces with role="alert" only when the failure interrupts the active flow; defaults to polite role="status". */
  readonly urgent?: boolean | undefined;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}

export function StateError({
  variant = "card",
  member,
  who,
  title,
  message,
  summary,
  details,
  primaryAction,
  onRetry,
  retryLabel,
  retryBusy = false,
  onReport,
  reportLabel,
  draftText,
  onEdit,
  editLabel,
  urgent = false,
  lang,
  className,
  testId = "state-error",
}: StateErrorProps) {
  const safeDetails = details ? maskSecrets(details) : "";
  const liveRole = urgent ? "alert" : "status";

  if (variant === "inline") {
    const inlineMessage = message ?? stateText("error.inline", undefined, lang);
    return (
      <div
        className={`u10-state u10-error-inline${className ? ` ${className}` : ""}`}
        data-variant="inline"
        data-testid={testId}
      >
        <div className="u10-sys" role={liveRole} aria-live={urgent ? "assertive" : "polite"}>
          <Icon name="circle-alert" />
          <span>{inlineMessage}</span>
        </div>
        {draftText ? (
          <div className="u10-draft-preview" data-testid={`${testId}-draft`}>
            {draftText}
          </div>
        ) : null}
        {onRetry || onEdit ? (
          <div className="u10-actions">
            {onRetry ? (
              <Button kind="secondary" onClick={onRetry} busy={retryBusy} testId={`${testId}-retry`}>
                <Icon name="rotate-cw" />
                {retryLabel ?? stateText("error.sendAgain", undefined, lang)}
              </Button>
            ) : null}
            {onEdit ? (
              <Button kind="quiet" onClick={onEdit} disabled={retryBusy} testId={`${testId}-edit`}>
                {editLabel ?? stateText("error.edit", undefined, lang)}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const resolvedTitle = title ?? (who ? undefined : stateText("error.title", undefined, lang));
  const resolvedMessage = message ?? stateText("error.body", undefined, lang);

  return (
    <div
      className={`u10-state u10-error${className ? ` ${className}` : ""}`}
      data-variant="card"
      data-testid={testId}
    >
      {member ? <StateFace member={member} state="ask" size={34} testId={`${testId}-face`} /> : null}
      <div className="u10-error-body">
        {who ? <span className="u10-error-who">{who}</span> : null}
        {resolvedTitle ? <h3 className="u10-error-title">{resolvedTitle}</h3> : null}
        <p className="u10-error-msg">{resolvedMessage}</p>
        <div
          className="u10-ban u10-ban-bad"
          role={liveRole}
          aria-live={urgent ? "assertive" : "polite"}
          data-testid={`${testId}-banner`}
        >
          <span className="u10-ban-ic" aria-hidden="true">
            <Icon name="circle-x" />
          </span>
          <span className="u10-ban-text">{summary ?? resolvedTitle ?? resolvedMessage}</span>
        </div>
        {safeDetails ? (
          <details className="u10-details" data-testid={`${testId}-details`}>
            <summary>{stateText("error.details", undefined, lang)}</summary>
            <code className="u10-details-code" data-testid={`${testId}-details-code`}>
              {safeDetails}
            </code>
          </details>
        ) : null}
        {primaryAction || onRetry || onReport ? (
          <div className="u10-actions">
            {primaryAction ? <StateActionButton action={{ ...primaryAction, kind: primaryAction.kind ?? "primary" }} /> : null}
            {onRetry ? (
              <Button kind="secondary" onClick={onRetry} busy={retryBusy} testId={`${testId}-retry`}>
                <Icon name="rotate-cw" />
                {retryLabel ?? stateText("error.retry", undefined, lang)}
              </Button>
            ) : null}
            {onReport ? (
              <Button kind="quiet" onClick={onReport} testId={`${testId}-report`}>
                {reportLabel ?? stateText("error.report", undefined, lang)}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
